using System.Diagnostics;
using System.Runtime.InteropServices;
using static Nexora.Host.Native;

namespace Nexora.Host;

/// <summary>Mouse and keyboard injection. Every sub-step goes through the ticket, and everything held is tracked for release.</summary>
sealed unsafe class InputInjector
{
    /// <summary>Marks our events ("NXSD") so the hook can tell them from the user's.</summary>
    public const nuint Tag = 0x4E585344;

    /// <summary>
    /// Units per burst and the pause after it. Injected characters cannot be recalled from the target's queue, so the
    /// pace is what bounds how much text can still appear after a halt.
    /// </summary>
    const int TypeBurst = 4, FastBurst = 128, TypePauseMs = 6;

    readonly HashSet<KeyMap.Key> _heldKeys = [];
    readonly HashSet<string> _heldButtons = [];

    /// <summary>What the user is doing right now; our input waits for a gap in it.</summary>
    public UserHand Hand { get; } = new(IsDown);

    /// <summary>Called by the gate, inside its input lock.</summary>
    public void ReleaseHeld()
    {
        // One refused event (e.g. on the secure desktop) must not keep the others held.
        foreach (var b in _heldButtons.ToArray()) try { SendButton(b, false); } catch (RpcException) { }
        foreach (var k in _heldKeys.ToArray()) try { SendKey(k, false); } catch (RpcException) { }
    }

    /// <summary>A crashed predecessor may have left keys or buttons logically down.</summary>
    public void RecoverStuckInput()
    {
        foreach (var name in (string[])["ctrl", "shift", "alt", "win"])
        {
            var key = KeyMap.Resolve(name);
            if (IsDown(key.Vk)) SendKey(key, false);
        }
        foreach (var (vk, button) in ((int, string)[])[(1, "left"), (2, "right"), (4, "middle")]) if (IsDown(vk)) SendButton(button, false);
    }

    static bool IsDown(int vk) => (GetAsyncKeyState(vk) & 0x8000) != 0;

    static void Send(ReadOnlySpan<INPUT> inputs)
    {
        fixed (INPUT* p = inputs)
        {
            var sent = SendInput((uint)inputs.Length, p, sizeof(INPUT));
            if (sent != inputs.Length) throw new RpcException(ErrorCode.Failed, $"Windows accepted {sent} of {inputs.Length} input events (error {Marshal.GetLastWin32Error()})");
        }
    }

    void SendKey(KeyMap.Key key, bool down)
    {
        var flags = (key.Extended ? KEYEVENTF_EXTENDEDKEY : 0) | (down ? 0 : KEYEVENTF_KEYUP);
        INPUT input = new() { Type = INPUT_KEYBOARD, Key = new() { Vk = key.Vk, Scan = (ushort)MapVirtualKeyW(key.Vk, 0), Flags = flags, ExtraInfo = Tag } };
        // Recorded before a press and forgotten after a release: a failure in between errs towards releasing again.
        if (down) _heldKeys.Add(key);
        Send([input]);
        if (!down) _heldKeys.Remove(key);
    }

    void SendButton(string button, bool down)
    {
        // Injected buttons are physical ones; with swapped buttons the logical left button is the physical right one.
        var physical = GetSystemMetrics(23) != 0 ? button switch { "left" => "right", "right" => "left", _ => button } : button;
        uint flags = (physical, down) switch
        {
            ("left", true) => 2, ("left", false) => 4,
            ("right", true) => 8, ("right", false) => 0x10,
            ("middle", true) => 0x20, ("middle", false) => 0x40,
            _ => throw new RpcException(ErrorCode.InvalidParams, $"unknown button '{button}'")
        };
        if (down) _heldButtons.Add(button);
        Send([Mouse(flags)]);
        if (!down) _heldButtons.Remove(button);
    }

    static INPUT Mouse(uint flags, int dx = 0, int dy = 0, int data = 0) =>
        new() { Type = INPUT_MOUSE, Mouse = new() { Dx = dx, Dy = dy, MouseData = data, Flags = flags, ExtraInfo = Tag } };

    public static Rect VirtualScreen => new(GetSystemMetrics(76), GetSystemMetrics(77), GetSystemMetrics(78), GetSystemMetrics(79));

    /// <summary>SendInput's 0..65535 space over the whole virtual desktop; rounding up is what maps back to the exact pixel.</summary>
    public static int Normalise(int value, int origin, int size) => (int)(((long)(value - origin) * 65536 + size - 1) / size);

    static void SendMove(int x, int y)
    {
        var v = VirtualScreen;
        Send([Mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, Normalise(x, v.X, v.Width), Normalise(y, v.Y, v.Height))]);
    }

    public void Move(Gate.Ticket ticket, int x, int y)
    {
        var v = VirtualScreen;
        if (x < v.X || y < v.Y || x >= v.Right || y >= v.Bottom) throw new RpcException(ErrorCode.InvalidParams, $"({x}, {y}) is outside the desktop");
        Hand.Yield(ticket, mouse: true);
        GetCursorPos(out var from);
        double distance = Math.Sqrt(Math.Pow(x - from.X, 2) + Math.Pow(y - from.Y, 2));
        if (distance >= 1)
        {
            // The user follows this movement with their eyes: a slight arc, paced by the clock so that a busy PC shortens
            // the number of steps and never the journey.
            var duration = GlideMs(distance);
            double bow = Math.Min(distance * 0.06, 34), sideX = -(y - from.Y) / distance * bow, sideY = (x - from.X) / distance * bow;
            var clock = Stopwatch.StartNew();
            for (double t; (t = clock.Elapsed.TotalMilliseconds / duration) < 1; ticket.Sleep(4))
            {
                double eased = EaseInOut(t), arc = Math.Sin(Math.PI * eased);
                int px = Math.Clamp((int)Math.Round(from.X + (x - from.X) * eased + sideX * arc), v.X, v.Right - 1), py = Math.Clamp((int)Math.Round(from.Y + (y - from.Y) * eased + sideY * arc), v.Y, v.Bottom - 1);
                ticket.Inject(() => SendMove(px, py));
            }
            ticket.Inject(() => SendMove(x, y));
        }
        WaitForCursor(ticket, x, y);
    }

    /// <summary>Long enough to be seen, short enough not to be waited for.</summary>
    public static double GlideMs(double distance) => Math.Clamp(70 + distance * 0.16, 80, 280);

    static void WaitForCursor(Gate.Ticket ticket, int x, int y)
    {
        for (var i = 0; ; i++)
        {
            GetCursorPos(out var p);
            if (Math.Abs(p.X - x) <= 1 && Math.Abs(p.Y - y) <= 1) return;
            if (i == 160) throw new RpcException(ErrorCode.Failed, $"the cursor is at ({p.X}, {p.Y}) instead of ({x}, {y}); the user or another program is moving it");
            // The user has pushed the mouse meanwhile: put back, not given up.
            if (i % 8 == 7) ticket.Inject(() => SendMove(x, y));
            ticket.Sleep(5);
        }
    }

    public static double EaseInOut(double t) => t < 0.5 ? 4 * t * t * t : 1 - Math.Pow(-2 * t + 2, 3) / 2;

    /// <param name="reachable">Asked with the mouse already there: something may have covered the point meanwhile.</param>
    /// <summary>A game looks at the mouse and the keys once per frame: a shorter press falls between two frames and is never seen.</summary>
    const int FrameMs = 40;

    public void Click(Gate.Ticket ticket, int x, int y, string button, int count, string[] modifiers, Func<bool>? reachable = null)
    {
        var keys = modifiers.Select(KeyMap.Resolve).ToArray();
        if (keys.Any(k => !KeyMap.IsModifier(k.Vk))) throw new RpcException(ErrorCode.InvalidParams, "modifiers may only be ctrl, shift, alt or win");
        Move(ticket, x, y);
        if (reachable?.Invoke() == false) throw new RpcException(ErrorCode.Failed, "another window covers this point");
        GuardAt(x, y);
        Hold(ticket, keys, () =>
        {
            for (var i = 0; i < count; i++)
            {
                // Again right before the button goes down: the notch may have grown under the mouse meanwhile.
                GuardAt(x, y);
                ticket.Inject(() => SendMove(x, y));
                HoldButton(ticket, button, () => ticket.Sleep(FrameMs));
                if (i + 1 < count) ticket.Sleep(40);
            }
        });
    }

    public void Drag(Gate.Ticket ticket, int fromX, int fromY, int toX, int toY)
    {
        Move(ticket, fromX, fromY);
        GuardAt(fromX, fromY);
        HoldButton(ticket, "left", () =>
        {
            ticket.Sleep(40);
            // Leaving the system drag threshold first makes applications start the drag from the right place.
            Move(ticket, fromX + Math.Sign(toX - fromX) * Math.Min(8, Math.Abs(toX - fromX)), fromY + Math.Sign(toY - fromY) * Math.Min(8, Math.Abs(toY - fromY)));
            Move(ticket, toX, toY);
            ticket.Sleep(40);
        });
    }

    public void Scroll(Gate.Ticket ticket, int? x, int? y, int dx, int dy)
    {
        if (x is { } px && y is { } py) Move(ticket, px, py);
        for (; dy != 0; dy -= Math.Sign(dy)) { var data = -Math.Sign(dy) * 120; ticket.Inject(() => Send([Mouse(MOUSEEVENTF_WHEEL, data: data)])); ticket.Sleep(12); }
        for (; dx != 0; dx -= Math.Sign(dx)) { var data = Math.Sign(dx) * 120; ticket.Inject(() => Send([Mouse(MOUSEEVENTF_HWHEEL, data: data)])); ticket.Sleep(12); }
    }

    /// <param name="fast">A short press, for a program that reads key messages instead of looking at the keyboard once per frame.</param>
    public void Hotkey(Gate.Ticket ticket, string[] names, bool fast = false)
    {
        var keys = names.Select(KeyMap.Resolve).Distinct().ToArray();
        if (KeyMap.IsReserved(keys)) throw new RpcException(ErrorCode.InvalidParams, "this shortcut belongs to NEXORA itself");
        Hand.Yield(ticket, mouse: false);
        GuardForeground();
        WaitForUserModifiers(ticket);
        // Modifiers go down first whatever order they were given in.
        Hold(ticket, [.. keys.Where(k => KeyMap.IsModifier(k.Vk)), .. keys.Where(k => !KeyMap.IsModifier(k.Vk))], () => ticket.Sleep(fast ? 1 : FrameMs));
    }

    /// <summary>Presses an unassigned key: it means nothing to any application but counts as input from this process.</summary>
    public void TapNeutralKey(Gate.Ticket ticket)
    {
        var key = new KeyMap.Key(0xE8, false);
        ticket.Inject(() => { SendKey(key, true); SendKey(key, false); });
    }

    /// <summary>Types into whatever has the focus and stops, reporting the count, if the focused window changes.</summary>
    /// <param name="fast">Large bursts, for a program known to keep up with them: the chat of a game.</param>
    public int Type(Gate.Ticket ticket, string text, bool fast = false)
    {
        Hand.Yield(ticket, mouse: false);
        var target = GuardForeground();
        WaitForUserModifiers(ticket);
        var typed = 0;
        foreach (var burst in Bursts(text, fast ? FastBurst : TypeBurst))
        {
            if (GetForegroundWindow() != target) throw new RpcException(ErrorCode.Failed, "the active window changed while typing", new { typed });
            ticket.Inject(() => TypeBurstNow(burst));
            typed += burst.Length;
            ticket.Sleep(TypePauseMs);
        }
        return typed;
    }

    /// <summary>Splits into short bursts that never cut a surrogate pair; line breaks are normalised to a single \n.</summary>
    public static IEnumerable<string> Bursts(string text, int size = TypeBurst)
    {
        text = text.Replace("\r\n", "\n").Replace('\r', '\n');
        for (var i = 0; i < text.Length;)
        {
            var n = Math.Min(size, text.Length - i);
            if (i + n < text.Length && char.IsHighSurrogate(text[i + n - 1])) n++;
            yield return text.Substring(i, n);
            i += n;
        }
    }

    void TypeBurstNow(string burst)
    {
        foreach (var c in burst)
        {
            // Applications expect real Enter and Tab keys, not characters.
            if (c is '\n' or '\t')
            {
                var key = KeyMap.Resolve(c == '\n' ? "enter" : "tab");
                SendKey(key, true);
                SendKey(key, false);
                continue;
            }
            if (char.IsControl(c)) continue;
            INPUT down = new() { Type = INPUT_KEYBOARD, Key = new() { Scan = c, Flags = KEYEVENTF_UNICODE, ExtraInfo = Tag } };
            var up = down;
            up.Key.Flags |= KEYEVENTF_KEYUP;
            Send([down, up]);
        }
    }

    void Hold(Gate.Ticket ticket, IReadOnlyList<KeyMap.Key> keys, Action body)
    {
        try
        {
            foreach (var key in keys) ticket.Inject(() => SendKey(key, true));
            body();
        }
        finally
        {
            foreach (var key in keys.Reverse()) ticket.Release(() => { if (_heldKeys.Contains(key)) SendKey(key, false); });
        }
    }

    void HoldButton(Gate.Ticket ticket, string button, Action body)
    {
        try { ticket.Inject(() => SendButton(button, true)); body(); }
        finally { ticket.Release(() => { if (_heldButtons.Contains(button)) SendButton(button, false); }); }
    }

    /// <summary>A Ctrl the user is still holding would turn our text into shortcuts.</summary>
    void WaitForUserModifiers(Gate.Ticket ticket)
    {
        for (var waited = 0; IsDown(0x11) || IsDown(0x12) || IsDown(0x5B) || IsDown(0x5C); waited += 20)
        {
            // Running in a game keeps Ctrl down for minutes. It is let go for this one moment instead of giving the work up.
            if (waited >= 1500)
            {
                foreach (var name in (string[])["ctrl", "alt", "win"]) if (KeyMap.Resolve(name) is var key && IsDown(key.Vk)) ticket.Inject(() => SendKey(key, false));
                ticket.Sleep(20);
                return;
            }
            ticket.Sleep(20);
        }
    }

    static readonly bool SelfElevated = IsElevated(Environment.ProcessId);

    /// <summary>Windows silently drops input sent to an elevated window, so say it instead of pretending.</summary>
    public static nint GuardForeground()
    {
        var hwnd = GetForegroundWindow();
        if (hwnd == 0) throw new RpcException(ErrorCode.NotFound, "no active window");
        GuardTarget(hwnd);
        return hwnd;
    }

    public static void GuardTarget(nint hwnd)
    {
        GuardOwner(hwnd);
        GetWindowThreadProcessId(hwnd, out var pid);
        if (!SelfElevated && IsElevated(pid)) throw new RpcException(ErrorCode.Elevated, "the target window runs as administrator");
    }

    /// <summary>The application this service works for. 0: unknown.</summary>
    public static int Owner { get; set; }

    /// <summary>The assistant must never press its own approve button or change its own settings: those answers are the user's.</summary>
    static void GuardOwner(nint hwnd)
    {
        if (Owner == 0) return;
        // A page is drawn by helper processes; the window around it belongs to the application.
        GetWindowThreadProcessId(GetAncestor(hwnd, GA_ROOT) is var root and not 0 ? root : hwnd, out var pid);
        if (pid == Owner) throw new RpcException(ErrorCode.Failed, "this is the assistant's own window");
    }

    static void GuardAt(int x, int y)
    {
        var hwnd = WindowFromPoint(new POINT { X = x, Y = y });
        if (hwnd == 0) return;
        GuardTarget(hwnd);
    }
}
