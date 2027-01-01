using System.Collections.Concurrent;
using System.Runtime.InteropServices;
using Interop.UIAutomationClient;

namespace Nexora.Host;

sealed record UiNode(string ElementId, string Role, string Name, string? Value, bool Enabled, Rect Bounds, string[] Actions, List<UiNode>? Children)
{
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] public string? Value { get; init; } = Value;
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] public List<UiNode>? Children { get; init; } = Children;
}

/// <summary>
/// UI Automation through the COM client. Calls run on a worker that is abandoned when a hung application holds it
/// longer than the timeout, so one frozen window never freezes the host.
/// </summary>
sealed class UiaService
{
    // UI Automation identifiers (UIAutomationClient.h).
    const int RuntimeId = 30000, BoundingRectangle = 30001, ControlType = 30003, NameProp = 30005, IsEnabled = 30010, IsPassword = 30019, IsOffscreen = 30022;
    const int HasExpandCollapse = 30028, HasInvoke = 30031, HasScroll = 30037, HasSelectionItem = 30036, HasToggle = 30041, HasValue = 30043, HasText = 30040;
    const int ValueValue = 30045, ValueIsReadOnly = 30046, ExpandState = 30070, IsSelected = 30079, ToggleState = 30086, IsDialog = 30174;
    const int LegacyDefaultAction = 30100;
    const int InvokePattern = 10000, ValuePattern = 10002, ExpandCollapsePattern = 10005, SelectionItemPattern = 10010, TextPattern = 10014, TogglePattern = 10015, LegacyPattern = 10018;

    const int MaxIds = 20000, MaxValue = 500, MaxFocusedValue = 60000;

    static readonly int[] CachedProperties =
        [RuntimeId, BoundingRectangle, ControlType, NameProp, IsEnabled, IsPassword, IsOffscreen, HasExpandCollapse, HasInvoke, HasScroll, HasSelectionItem, HasToggle,
         HasValue, HasText, ValueValue, ValueIsReadOnly, ExpandState, IsSelected, ToggleState, LegacyDefaultAction];

    static readonly string[] Roles =
        ["button", "calendar", "checkbox", "combobox", "edit", "link", "image", "listitem", "list", "menu", "menubar", "menuitem", "progressbar", "radio", "scrollbar", "slider",
         "spinner", "statusbar", "tab", "tabitem", "text", "toolbar", "tooltip", "tree", "treeitem", "custom", "group", "thumb", "datagrid", "dataitem", "document", "splitbutton",
         "window", "pane", "header", "headeritem", "table", "titlebar", "separator", "semanticzoom", "appbar"];

    readonly ConcurrentDictionary<string, string> _idByRuntime = new();
    readonly ConcurrentDictionary<string, IUIAutomationElement> _elements = new();
    readonly Lock _workerLock = new();
    Worker _worker = new();
    int _nextId;

    sealed class Worker
    {
        public readonly BlockingCollection<Action<Worker>> Queue = [];
        public IUIAutomation Automation = null!;
        public IUIAutomationCacheRequest Cache = null!;

        public Worker()
        {
            var thread = new Thread(() =>
            {
                var automation = (IUIAutomation2)new CUIAutomation8();
                automation.ConnectionTimeout = 1500;
                automation.TransactionTimeout = 1500;
                Automation = automation;
                Cache = automation.CreateCacheRequest();
                foreach (var p in CachedProperties) Cache.AddProperty(p);
                foreach (var work in Queue.GetConsumingEnumerable()) work(this);
            }) { IsBackground = true, Name = "uia" };
            thread.SetApartmentState(ApartmentState.MTA);
            thread.Start();
        }
    }

    /// <param name="leave">Asked while waiting: a value ends the wait, although the application still holds the call.</param>
    T Run<T>(int timeoutMs, Func<Worker, T> work, Func<T?>? leave = null) where T : notnull
    {
        var done = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        Worker worker;
        var abandoned = 0;
        lock (_workerLock)
        {
            worker = _worker;
            worker.Queue.Add(w =>
            {
                // A caller that already gave up must not see its action happen later.
                if (Volatile.Read(ref abandoned) != 0) return;
                try { done.SetResult(work(w)); }
                catch (COMException e) { done.SetException(Translate(e)); }
                catch (Exception e) { done.SetException(e); }
            });
        }
        var early = default(T);
        var left = false;
        try
        {
            if (leave is null) { if (done.Task.Wait(timeoutMs)) return done.Task.Result; }
            else
                for (var until = Environment.TickCount64 + timeoutMs; !left && Environment.TickCount64 < until;)
                {
                    if (done.Task.Wait(60)) return done.Task.Result;
                    early = leave();
                    left = early is not null && !early.Equals(default(T));
                }
        }
        catch (AggregateException e) { System.Runtime.ExceptionServices.ExceptionDispatchInfo.Throw(e.InnerException!); }
        Volatile.Write(ref abandoned, 1);
        lock (_workerLock)
        {
            if (_worker == worker) { worker.Queue.CompleteAdding(); _worker = new Worker(); }
        }
        return left ? early! : throw new RpcException(ErrorCode.Timeout, "the application did not answer in time");
    }

    static RpcException Translate(COMException e) => unchecked((uint)e.HResult) switch
    {
        0x80040201 or 0x80010108 or 0x800706BA => new(ErrorCode.NotFound, "the element no longer exists"),
        0x80040200 => new(ErrorCode.Failed, "the element is disabled"),
        0x80131505 => new(ErrorCode.Timeout, "the application did not answer in time"),
        0x80070005 => new(ErrorCode.Elevated, "access denied by the target application"),
        var code => new(ErrorCode.Failed, $"UI Automation error 0x{code:X8}")
    };

    // ── Reading ──

    public (UiNode Root, bool Truncated) Tree(nint hwnd, int maxDepth, int maxNodes, CancellationToken cancel)
    {
        InputInjector.GuardTarget(hwnd);
        return Run(6000, w =>
        {
            var walk = new Walk(this, w, maxDepth, maxNodes, 4000, cancel);
            var root = w.Automation.ElementFromHandleBuildCache(hwnd, w.Cache);
            return (walk.Build(root), walk.Truncated);
        });
    }

    /// <summary>Breadth first, so a budget that runs out costs deep details and not the second half of the window.</summary>
    sealed class Walk(UiaService service, Worker worker, int maxDepth, int maxNodes, int budgetMs, CancellationToken cancel)
    {
        readonly long _until = Environment.TickCount64 + budgetMs;
        public bool Truncated { get; private set; }

        public UiNode Build(IUIAutomationElement root)
        {
            var top = service.Describe(root, MaxValue) with { Children = [] };
            var count = 1;
            // `Into` is the nearest reported ancestor: nameless containers are skipped and their children move up.
            var queue = new Queue<(IUIAutomationElement Element, List<UiNode> Into, int Depth)>();
            queue.Enqueue((root, top.Children!, 1));
            while (queue.TryDequeue(out var item))
            {
                if (cancel.IsCancellationRequested) throw new RpcException(ErrorCode.Cancelled, "cancelled");
                if (Environment.TickCount64 > _until) { Truncated = true; break; }
                IUIAutomationElementArray children;
                try { children = item.Element.FindAllBuildCache(TreeScope.TreeScope_Children, worker.Automation.ControlViewCondition, worker.Cache); }
                catch (COMException) { continue; } // It vanished while we were reading.
                var n = children?.Length ?? 0;
                for (var i = 0; i < n; i++)
                {
                    if (count >= maxNodes) { Truncated = true; return Trim(top); }
                    var child = children!.GetElement(i);
                    if (IsTrue(child, IsOffscreen)) continue;
                    var node = service.Describe(child, MaxValue);
                    var into = item.Into;
                    if (!IsNoise(node))
                    {
                        node = node with { Children = [] };
                        into.Add(node);
                        into = node.Children!;
                        count++;
                    }
                    if (item.Depth < maxDepth) queue.Enqueue((child, into, item.Depth + 1));
                    else Truncated = true;
                }
            }
            return Trim(top);
        }

        static bool IsNoise(UiNode n) => n.Name.Length == 0 && string.IsNullOrEmpty(n.Value) && n.Actions.All(a => a == "scroll") && n.Role is "pane" or "group" or "custom" or "image" or "text" or "thumb" or "separator";

        static UiNode Trim(UiNode n) => n with { Children = n.Children is { Count: > 0 } c ? [.. c.Select(Trim)] : null };
    }

    public List<UiNode> Find(nint? hwnd, string? name, string? role, int limit, CancellationToken cancel)
    {
        if (role == "focused")
        {
            // Not a UIA control type: lets a caller read back the field that has the keyboard focus.
            return Run(2000, w =>
            {
                var focused = w.Automation.GetFocusedElementBuildCache(w.Cache);
                return focused is null ? [] : new List<UiNode> { Describe(focused, MaxFocusedValue) };
            });
        }
        if (name is null && role is null) throw new RpcException(ErrorCode.InvalidParams, "name or role is required");
        var target = hwnd ?? InputInjector.GuardForeground();
        InputInjector.GuardTarget(target);
        var wanted = name is null ? null : TextMatch.Normalise(name);
        return Run(6000, w =>
        {
            var root = new Walk(this, w, 25, 4000, 4000, cancel).Build(w.Automation.ElementFromHandleBuildCache(target, w.Cache));
            return Flatten(root)
                .Where(n => (role is null || n.Role == role) && (wanted is null || TextMatch.Normalise(n.Name).Contains(wanted)))
                .OrderBy(n => wanted is null || TextMatch.Normalise(n.Name) == wanted ? 0 : 1).ThenBy(n => n.Actions.Length == 0 ? 1 : 0)
                .Take(limit).Select(n => n with { Children = null }).ToList();
        });
    }

    static IEnumerable<UiNode> Flatten(UiNode n) => n.Children is null ? [n] : n.Children.SelectMany(Flatten).Prepend(n);

    public bool FocusedIsPassword()
    {
        // An application without a responsive provider cannot tell us; typing there is still the user's request.
        try { return Run(700, w => IsTrue(w.Automation.GetFocusedElementBuildCache(w.Cache), IsPassword)); }
        catch (RpcException) { return false; }
    }

    public string? InWindowDialog(nint hwnd)
    {
        try
        {
            return Run(2500, w =>
            {
                var root = w.Automation.ElementFromHandle(hwnd);
                var dialog = root.FindFirst(TreeScope.TreeScope_Descendants, w.Automation.CreatePropertyCondition(IsDialog, true))
                          ?? root.FindFirst(TreeScope.TreeScope_Descendants, w.Automation.CreatePropertyCondition(ControlType, 50032));
                return dialog is null ? "" : dialog.CurrentName is { Length: > 0 } name ? name : "dialog";
            }) is { Length: > 0 } found ? found : null;
        }
        catch (RpcException) { return null; }
    }

    static bool IsTrue(IUIAutomationElement? e, int property) => e?.GetCachedPropertyValue(property) is true;

    UiNode Describe(IUIAutomationElement e, int maxValue)
    {
        var password = IsTrue(e, IsPassword);
        var actions = new List<string>(4);
        var toggles = IsTrue(e, HasToggle);
        var selects = IsTrue(e, HasSelectionItem);
        var expandState = IsTrue(e, HasExpandCollapse) && e.GetCachedPropertyValue(ExpandState) is int s ? s : 3;
        if (IsTrue(e, HasInvoke) || (!toggles && !selects && e.GetCachedPropertyValue(LegacyDefaultAction) is string { Length: > 0 })) actions.Add("invoke");
        if (toggles) actions.Add("toggle");
        if (IsTrue(e, HasValue) && !password && e.GetCachedPropertyValue(ValueIsReadOnly) is false) actions.Add("setValue");
        if (selects) actions.Add("select");
        if (expandState != 3) actions.Add("expand");
        if (IsTrue(e, HasScroll)) actions.Add("scroll");

        string? value = null;
        if (password) value = "(password)";
        else if (IsTrue(e, HasValue)) value = e.GetCachedPropertyValue(ValueValue) as string;
        if (string.IsNullOrEmpty(value) && !password && IsTrue(e, HasText)) value = DocumentText(e, maxValue);
        if (string.IsNullOrEmpty(value) && toggles) value = e.GetCachedPropertyValue(ToggleState) is 1 ? "on" : "off";
        if (string.IsNullOrEmpty(value) && selects && IsTrue(e, IsSelected)) value = "selected";
        if (string.IsNullOrEmpty(value) && expandState != 3) value = expandState == 0 ? "collapsed" : "expanded";
        if (value?.Length > maxValue) value = value[..maxValue] + "…";

        var type = (e.GetCachedPropertyValue(ControlType) as int? ?? 50025) - 50000;
        return new UiNode(IdOf(e), type >= 0 && type < Roles.Length ? Roles[type] : "custom", e.CachedName ?? "", value, IsTrue(e, IsEnabled), BoundsOf(e.CachedBoundingRectangle), [.. actions], null);
    }

    static string? DocumentText(IUIAutomationElement e, int max)
    {
        try { return (e.GetCurrentPattern(TextPattern) as IUIAutomationTextPattern)?.DocumentRange.GetText(max + 1); }
        catch (COMException) { return null; }
    }

    static Rect BoundsOf(tagRECT r) => new(r.left, r.top, r.right - r.left, r.bottom - r.top);

    string IdOf(IUIAutomationElement e)
    {
        var runtime = e.GetCachedPropertyValue(RuntimeId) as int[] ?? e.GetRuntimeId() as int[];
        if (_elements.Count > MaxIds) { _elements.Clear(); _idByRuntime.Clear(); }
        var id = runtime is { Length: > 0 } ? _idByRuntime.GetOrAdd(string.Join('.', runtime), _ => NextId()) : NextId();
        _elements[id] = e;
        return id;
    }

    // Never reused, not even after the table was cleared: an old id must not point at another button.
    string NextId() => "e" + Interlocked.Increment(ref _nextId);

    // ── Acting ──

    /// <summary>What the element holds now, or null when it is gone.</summary>
    public UiNode? Get(string elementId)
    {
        if (!_elements.TryGetValue(elementId, out var element)) return null;
        try { return Run(2000, w => Describe(element.BuildUpdatedCache(w.Cache), MaxFocusedValue)); }
        catch (RpcException e) when (e.Code == ErrorCode.NotFound) { return null; }
    }

    /// <param name="Opened">The program opened a dialog or menu and keeps the call until that is closed again.</param>
    public sealed record Acted(bool Ok, Rect Bounds, string How, bool Opened);

    /// <summary>
    /// Presses with the real mouse wherever the element can be reached: a button that opens a dialog holds the accessibility
    /// call until the dialog closes, and with it every later question to that program. The pattern is for what no mouse reaches.
    /// </summary>
    public Acted Act(Gate.Ticket ticket, string elementId, string action, string? value, WindowManager windows, InputInjector input)
    {
        if (!_elements.TryGetValue(elementId, out var element)) throw new RpcException(ErrorCode.NotFound, $"unknown element '{elementId}'; read the window again");
        var (root, bounds, seen) = Run(2500, w =>
        {
            var e = element.BuildUpdatedCache(w.Cache);
            var hwnd = RootWindow(w, e);
            InputInjector.GuardTarget(hwnd);
            if (!IsTrue(e, IsEnabled)) throw new RpcException(ErrorCode.Failed, "the element is disabled");
            if (IsTrue(e, IsPassword) && action is "setValue") throw new RpcException(ErrorCode.Protected, "password fields are never filled");
            return (hwnd, BoundsOf(e.CachedBoundingRectangle), !IsTrue(e, IsOffscreen));
        });
        ticket.Check();

        if (action == "invoke" && seen && root != 0 && bounds is { Width: > 0, Height: > 0 })
        {
            int x = bounds.X + bounds.Width / 2, y = bounds.Y + bounds.Height / 2;
            if (InputInjector.VirtualScreen.Contains(x, y) && windows.Uncover(ticket, root, x, y, input))
            {
                try
                {
                    input.Click(ticket, x, y, "left", 1, []);
                    return new Acted(true, bounds, "mouse", false);
                }
                // Nothing was pressed yet: the user moved the mouse, or something slid over the point.
                catch (RpcException e) when (e.Code == ErrorCode.Failed) { }
            }
        }

        Native.GetWindowThreadProcessId(root, out var pid);
        var before = WindowManager.TopLevel().ToHashSet();
        return Run(5000, w =>
        {
            var e = element.BuildUpdatedCache(w.Cache);
            // Last moment before the application is touched: this work may have waited in the queue.
            ticket.Check();
            var ok = action switch
            {
                "invoke" => Invoke(e),
                "toggle" => Toggle(e),
                "setValue" => SetValue(e, value ?? throw new RpcException(ErrorCode.InvalidParams, "setValue needs a value")),
                "select" => Select(e),
                "expand" => Expand(e),
                "focus" => Focus(e),
                _ => throw new RpcException(ErrorCode.InvalidParams, $"unknown action '{action}'")
            };
            return new Acted(ok, bounds, "pattern", false);
        }, () => pid != 0 && WindowManager.NewOf(pid, before).Count > 0 ? new Acted(true, bounds, "pattern", true) : null);
    }

    static nint RootWindow(Worker w, IUIAutomationElement e)
    {
        var walker = w.Automation.ControlViewWalker;
        for (var current = e; current is not null; current = walker.GetParentElement(current))
            if (current.CurrentNativeWindowHandle is var hwnd && hwnd != 0) return Native.GetAncestor(hwnd, Native.GA_ROOT) is var top and not 0 ? top : hwnd;
        return 0;
    }

    static T Pattern<T>(IUIAutomationElement e, int id, string action) where T : class =>
        e.GetCurrentPattern(id) as T ?? throw new RpcException(ErrorCode.Failed, $"the element does not support {action}");

    static bool Invoke(IUIAutomationElement e)
    {
        if (e.GetCurrentPattern(InvokePattern) is IUIAutomationInvokePattern invoke) invoke.Invoke();
        else Pattern<IUIAutomationLegacyIAccessiblePattern>(e, LegacyPattern, "invoke").DoDefaultAction();
        return true;
    }

    static bool Toggle(IUIAutomationElement e)
    {
        var pattern = Pattern<IUIAutomationTogglePattern>(e, TogglePattern, "toggle");
        var before = pattern.CurrentToggleState;
        pattern.Toggle();
        return Eventually(() => pattern.CurrentToggleState != before);
    }

    static bool SetValue(IUIAutomationElement e, string value)
    {
        var pattern = Pattern<IUIAutomationValuePattern>(e, ValuePattern, "setValue");
        if (pattern.CurrentIsReadOnly != 0) throw new RpcException(ErrorCode.Failed, "the element is read-only");
        // Classic edit controls show a lone \n as nothing at all, which would silently join the lines.
        pattern.SetValue(e.CurrentFrameworkId is "Win32" or "WinForm" ? value.ReplaceLineEndings("\r\n") : value);
        return Eventually(() => SameText(pattern.CurrentValue, value));
    }

    static bool Select(IUIAutomationElement e)
    {
        var pattern = Pattern<IUIAutomationSelectionItemPattern>(e, SelectionItemPattern, "select");
        pattern.Select();
        return Eventually(() => pattern.CurrentIsSelected != 0);
    }

    static bool Expand(IUIAutomationElement e)
    {
        var pattern = Pattern<IUIAutomationExpandCollapsePattern>(e, ExpandCollapsePattern, "expand");
        pattern.Expand();
        return Eventually(() => pattern.CurrentExpandCollapseState is ExpandCollapseState.ExpandCollapseState_Expanded or ExpandCollapseState.ExpandCollapseState_PartiallyExpanded);
    }

    static bool Focus(IUIAutomationElement e)
    {
        e.SetFocus();
        return Eventually(() => e.CurrentHasKeyboardFocus != 0);
    }

    static bool SameText(string? a, string b) => string.Equals(a?.ReplaceLineEndings("\n").TrimEnd('\n'), b.ReplaceLineEndings("\n").TrimEnd('\n'), StringComparison.Ordinal);

    static bool Eventually(Func<bool> condition)
    {
        for (var i = 0; ; i++)
        {
            if (condition()) return true;
            if (i == 10) return false;
            Thread.Sleep(40);
        }
    }
}
