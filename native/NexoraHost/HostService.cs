using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
using System.Text.Json;

namespace Nexora.Host;

/// <summary>
/// Newline-delimited JSON-RPC 2.0. Threads: the reader answers halt, epoch and cancel itself, so nothing can delay them;
/// one action thread runs everything that changes the machine, in order; reads run on the thread pool; one writer owns stdout.
/// </summary>
sealed class HostService
{
    readonly string _version;
    readonly BlockingCollection<byte[]> _outbox = new(4096);
    readonly BlockingCollection<Action> _actions = [];
    readonly ConcurrentDictionary<string, CancellationTokenSource> _running = new();
    readonly InputInjector _input = new();
    readonly Gate _gate;
    readonly WindowManager _windows = new();
    readonly UiaService _uia = new();
    readonly AppCatalog _apps = new();
    readonly ScreenCapture _capture = new();
    readonly OcrService _ocr = new();
    readonly Metrics _metrics = new();
    readonly CursorTint _cursor = new();
    readonly AudioActivity _audio;
    readonly ScreenWatcher _watcher;
    readonly UserWatch _user;
    readonly Thread _writer;
    readonly Timer _sizes;

    public HostService(string version, Stream output)
    {
        _version = version;
        _gate = new Gate(_input.ReleaseHeld);
        _watcher = new ScreenWatcher(_capture, (ratio, regions) => Notify("event.screenChanged", new { changedRatio = ratio, regions }));
        _audio = new AudioActivity(level => Notify("event.pcSound", new { level }));
        _user = new UserWatch(_input.Hand, OnUserInput, OnHotkey, OnForeground);
        CursorTint.Restore();
        _writer = new Thread(() => WriteLoop(output)) { IsBackground = true, Name = "writer" };
        _writer.Start();
        new Thread(() => { foreach (var action in _actions.GetConsumingEnumerable()) action(); }) { IsBackground = true, Name = "actions" }.Start();
        _user.Start();
        _sizes = new Timer(WatchSize, null, 1000, 1000);
        _apps.Warm();
        // Creating the GPU device takes a few hundred ms; the first look at the screen should not pay for it.
        ThreadPool.QueueUserWorkItem(_ => { try { _capture.Device(); } catch (Exception e) { Console.Error.WriteLine($"graphics device: {e.Message}"); } });
    }

    public void RecoverStuckInput() => _input.RecoverStuckInput();

    public void Shutdown()
    {
        _gate.Halt(null);
        _cursor.Dispose();
        _audio.Dispose();
        _outbox.CompleteAdding();
        _writer.Join(300);
    }

    // These run on the hook thread, which Windows expects back within milliseconds.
    void OnUserInput(string kind)
    {
        Notify("event.userInput", new { kind });
        ReleaseCursor();
    }

    void ReleaseCursor() => ThreadPool.QueueUserWorkItem(_ => _cursor.Hide());

    void OnHotkey(string name)
    {
        if (name == "emergencyStop") { _gate.Halt(null); ReleaseCursor(); }
        Notify("event.hotkey", new { name });
    }

    void OnForeground(nint hwnd) => ThreadPool.QueueUserWorkItem(_ =>
    {
        var window = _windows.Active();
        if (window is null && hwnd != 0 && WindowManager.IsOverlay(hwnd)) return;
        _front = window;
        Notify("event.windowChanged", new { window });
    });

    WindowInfo? _front;

    /// <summary>A video that goes full screen stays the same window, so Windows announces nothing.</summary>
    void WatchSize(object? _)
    {
        try
        {
            var window = _windows.Active();
            if (window is null || _front is null || window.WindowId != _front.WindowId || window.Bounds == _front.Bounds) return;
            _front = window;
            Notify("event.windowChanged", new { window });
        }
        catch (Exception e) { Console.Error.WriteLine($"window size: {e.Message}"); }
    }

    // ── Transport ──

    void WriteLoop(Stream output)
    {
        try
        {
            foreach (var line in _outbox.GetConsumingEnumerable())
            {
                output.Write(line);
                if (_outbox.Count == 0) output.Flush();
            }
        }
        catch (IOException) { } // The parent is gone; the reader notices and ends the process.
    }

    void Send(object message)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(message, Json.Options);
        Array.Resize(ref bytes, bytes.Length + 1);
        bytes[^1] = (byte)'\n';
        try { _outbox.Add(bytes); } catch (InvalidOperationException) { } // Shutting down.
    }

    void Notify(string method, object @params)
    {
        // Events may be lost when the parent stops reading, responses may not; the hook thread must never wait.
        if (_outbox.Count < 1024) Send(new { jsonrpc = "2.0", method, @params });
    }

    void Reply(JsonElement id, object result) => Send(new { jsonrpc = "2.0", id, result });

    void Fail(JsonElement? id, Exception e)
    {
        if (e is AggregateException { InnerException: { } inner }) e = inner;
        var (code, data) = e is RpcException rpc ? (rpc.Code, rpc.ErrorData) : (ErrorCode.Internal, null);
        if (e is not RpcException) Console.Error.WriteLine(e);
        Send(new { jsonrpc = "2.0", id, error = new { code, message = e.Message, data } });
    }

    public void Run(Stream input)
    {
        using var reader = new StreamReader(input, new UTF8Encoding(false), false, 1 << 16);
        while (reader.ReadLine() is { } line)
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            try { Receive(line); }
            catch (JsonException e) { Fail(null, new RpcException(ErrorCode.Parse, e.Message)); }
        }
    }

    void Receive(string line)
    {
        using var doc = JsonDocument.Parse(line);
        var root = doc.RootElement.Clone();
        if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("method", out var m) || m.ValueKind != JsonValueKind.String)
        {
            Fail(null, new RpcException(ErrorCode.InvalidRequest, "a method is required"));
            return;
        }
        var method = m.GetString()!;
        var args = new Args(root.TryGetProperty("params", out var p) ? p : default);
        if (method == "$/cancel")
        {
            if (_running.TryGetValue(args.String("id"), out var cts)) cts.Cancel();
            return;
        }
        if (!root.TryGetProperty("id", out var id)) return; // Unknown notifications are ignored, as JSON-RPC asks.
        try { Dispatch(id, method, args); } catch (Exception e) { Fail(id, e); }
    }

    // ── Methods ──

    void Dispatch(JsonElement id, string method, Args a)
    {
        switch (method)
        {
            // Answered right here on the reader thread: a running action cannot delay them.
            case "host.setEpoch": Reply(id, new { epoch = _gate.SetEpoch(a.Epoch()) }); break;
            case "host.halt":
                var clock = Stopwatch.StartNew();
                _gate.Halt(a.Epoch());
                ReleaseCursor();
                Reply(id, new { halted = true, tookMs = Math.Round(clock.Elapsed.TotalMilliseconds, 2) });
                break;
            case "host.resume": _gate.Resume(a.Epoch()); Reply(id, new { halted = false }); break;

            case "host.hello": Read(id, _ => Hello()); break;
            case "input.cursor": Read(id, _ => { Native.GetCursorPos(out var c); return new { x = c.X, y = c.Y }; }); break;
            case "windows.list": Read(id, _ => new { windows = _windows.List() }); break;
            case "windows.active": Read(id, _ => new { window = _windows.Active() }); break;
            case "windows.waitFor": Read(id, cancel => new { window = _windows.WaitFor(a.OptString("processName"), a.OptString("titleContains"), a.Int("timeoutMs", 5000, 0, 120_000), cancel) }); break;
            case "apps.search": Read(id, _ => new { apps = _apps.Search(a.String("query"), a.Int("limit", 10, 1, 5000)) }); break;
            case "ui.tree":
                Read(id, cancel =>
                {
                    var (root, truncated) = _uia.Tree(WindowManager.Resolve(a.String("windowId")), a.Int("maxDepth", 14, 1, 40), a.Int("maxNodes", 400, 1, 4000), cancel);
                    return new { root, truncated };
                });
                break;
            case "ui.find": Read(id, cancel => new { elements = _uia.Find(OptWindow(a), a.OptString("name"), a.OptString("role"), a.Int("limit", 20, 1, 200), cancel) }); break;
            case "ui.get": Read(id, _ => new { element = _uia.Get(a.String("elementId")) }); break;
            case "windows.parts": Read(id, _ => new { parts = _windows.Parts(a.String("windowId")) }); break;
            case "screen.capture": Read(id, _ => Capture(a)); break;
            case "screen.ocr": Read(id, _ => Recognise(a)); break;
            case "screen.spaces": Read(id, _ => new { spaces = Boxes.Find(_capture.Take(OptWindow(a), a.OptRect("region")), int.MaxValue).Select(b => new { b.Bounds, b.Color }) }); break;
            case "screen.watch":
                Read(id, _ => { var on = a.Bool("enabled"); _watcher.Set(on, a.Int("intervalMs", 700, 200, 60_000)); return new { enabled = on }; });
                break;
            case "audio.watch": Read(id, _ => _audio.Watch(a.Bool("enabled"))); break;
            case "metrics.sample": Read(id, _ => _metrics.Sample()); break;

            case "apps.launch": Mutate(id, a, t => new { pid = _apps.Launch(t, a.OptString("appId"), a.OptString("path"), a.OptStrings("args") ?? [], a.OptString("cwd")) }); break;
            case "windows.focus": Mutate(id, a, t => new { focused = _windows.Focus(t, a.String("windowId"), _input) }); break;
            case "windows.close":
                Mutate(id, a, t =>
                {
                    var (closed, blockedBy, open) = _windows.Close(t, a.String("windowId"), _uia);
                    return blockedBy is null ? new { closed } : new { closed, blockedBy, open };
                });
                break;
            case "windows.command": Mutate(id, a, t => new { ok = _windows.Command(t, a.String("windowId"), a.Int("command", 0, 1, 0xEFFF)) }); break;
            case "windows.setState": Mutate(id, a, t => new { ok = _windows.SetState(t, a.String("windowId"), a.String("state")) }); break;
            case "ui.act": Mutate(id, a, t => { _cursor.Show(); return _uia.Act(t, a.String("elementId"), a.String("action"), a.OptString("value"), _windows, _input); }); break;
            case "input.move": Mutate(id, a, t => { _cursor.Show(); _input.Move(t, a.Coordinate("x"), a.Coordinate("y")); return Ok; }); break;
            case "input.click": Mutate(id, a, t => { _cursor.Show(); Click(t, a); return Ok; }); break;
            case "input.drag":
                Mutate(id, a, t => { Args from = a.Object("from"), to = a.Object("to"); _cursor.Show(); _input.Drag(t, from.Coordinate("x"), from.Coordinate("y"), to.Coordinate("x"), to.Coordinate("y")); return Ok; });
                break;
            case "input.type":
                Mutate(id, a, t =>
                {
                    var text = a.String("text");
                    if (_uia.FocusedIsPassword()) throw new RpcException(ErrorCode.Protected, "a password field has the focus; NEXORA never types into one");
                    _cursor.Show();
                    return new { typed = _input.Type(t, text, a.Has("fast") && a.Bool("fast")) };
                });
                break;
            case "input.hotkey": Mutate(id, a, t => { _input.Hotkey(t, a.OptStrings("keys") is { Length: > 0 } k ? k : throw new RpcException(ErrorCode.InvalidParams, "keys must not be empty"), a.Has("fast") && a.Bool("fast")); return Ok; }); break;
            case "input.scroll":
                Mutate(id, a, t => { _cursor.Show(); _input.Scroll(t, a.Has("x") ? a.Coordinate("x") : null, a.Has("y") ? a.Coordinate("y") : null, a.Int("dx", 0, -100, 100), a.Int("dy", 0, -100, 100)); return Ok; });
                break;

            default: throw new RpcException(ErrorCode.MethodNotFound, $"unknown method '{method}'");
        }
    }

    /// <summary>With a window, the click lands in that window or nowhere: it is brought to the front when another one covers it.</summary>
    void Click(Gate.Ticket ticket, Args a)
    {
        int x = a.Coordinate("x"), y = a.Coordinate("y");
        Func<bool>? reachable = OptWindow(a) is { } hwnd ? () => _windows.Uncover(ticket, hwnd, x, y, _input) : null;
        _input.Click(ticket, x, y, a.OptString("button") ?? "left", a.Int("count", 1, 1, 3), a.OptStrings("modifiers") ?? [], reachable);
    }

    object Recognise(Args a)
    {
        var picture = _capture.Take(OptWindow(a), a.OptRect("region"));
        if (!a.Has("boxes") || !a.Bool("boxes")) return new { lines = _ocr.Read(picture, a.OptStrings("languages")) };
        var boxes = Task.Run(() => Boxes.Find(picture));
        return new { lines = _ocr.Read(picture, a.OptStrings("languages")), boxes = boxes.GetAwaiter().GetResult() };
    }

    static readonly object Ok = new { ok = true };

    static nint? OptWindow(Args a) => a.OptString("windowId") is { } w ? WindowManager.Resolve(w) : null;

    void Read(JsonElement id, Func<CancellationToken, object> work)
    {
        var cancel = Track(id);
        ThreadPool.QueueUserWorkItem(_ => Complete(id, () => work(cancel)));
    }

    void Mutate(JsonElement id, Args a, Func<Gate.Ticket, object> work)
    {
        var epoch = a.Epoch();
        var cancel = Track(id);
        // The ticket is taken on arrival: whatever is queued when a halt comes is refused, also after a quick resume.
        Gate.Ticket ticket;
        try { ticket = _gate.Enter(epoch, cancel); } catch { Untrack(id); throw; }
        _actions.Add(() => Complete(id, () => { ticket.Check(); return work(ticket); }));
    }

    void Complete(JsonElement id, Func<object> work)
    {
        try { Reply(id, work()); }
        catch (Exception e) { Fail(id, e); }
        finally { Untrack(id); }
    }

    CancellationToken Track(JsonElement id) => (_running[id.ToString()] = new CancellationTokenSource()).Token;
    void Untrack(JsonElement id) { if (_running.TryRemove(id.ToString(), out var cts)) cts.Dispose(); }

    object Hello() => new
    {
        version = _version,
        pid = Environment.ProcessId,
        elevated = Native.IsElevated(Environment.ProcessId),
        monitors = WindowManager.Monitors().Select(m => new { m.Bounds.X, m.Bounds.Y, m.Bounds.Width, m.Bounds.Height, scale = m.Scale, primary = m.Primary }),
        ocrLanguages = OcrService.Languages(),
        // Beyond the contract: false means another program owns the shortcut and the keyboard hook answers it instead.
        hotkeys = new { emergencyStop = _user.EmergencyStopRegistered, toggleListen = _user.ToggleListenRegistered, hook = _user.HooksInstalled }
    };

    object Capture(Args a)
    {
        var picture = _capture.Take(OptWindow(a), a.OptRect("region"));
        var (jpeg, width, height) = ScreenCapture.Encode(picture, a.Int("maxWidth", 1600, 64, 8192), a.Int("quality", 78, 10, 100));
        return new
        {
            dataUrl = "data:image/jpeg;base64," + Convert.ToBase64String(jpeg),
            width,
            height,
            // screen = origin + picture / scale
            scale = Math.Round((double)width / picture.Width, 6),
            origin = new { x = picture.Source.X, y = picture.Source.Y },
            hash = ScreenCapture.Hash(picture)
        };
    }
}
