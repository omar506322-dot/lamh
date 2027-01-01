using System.Globalization;
using static Nexora.Host.Native;

namespace Nexora.Host;

sealed class WindowManager
{
    /// <summary>Click-through windows of the application itself, titled in src/main/windows.ts: never listed, never watched.</summary>
    static readonly string[] OwnOverlays = ["LAMH Overlay", "LAMH Notch"];

    /// <summary>The pid is part of the id because Windows reuses handles: an old id can then never hit a new window.</summary>
    static string IdOf(nint hwnd, int pid) => $"{hwnd:x}-{pid}";

    public static nint Resolve(string windowId)
    {
        var dash = windowId.IndexOf('-');
        if (dash > 0 && long.TryParse(windowId.AsSpan(0, dash), NumberStyles.HexNumber, null, out var raw) && int.TryParse(windowId.AsSpan(dash + 1), out var pid))
        {
            var hwnd = (nint)raw;
            if (IsWindow(hwnd) && GetWindowThreadProcessId(hwnd, out var owner) != 0 && owner == pid) return hwnd;
        }
        throw new RpcException(ErrorCode.NotFound, $"window '{windowId}' no longer exists");
    }

    /// <summary>
    /// Everything a person could name or point at, front to back: the windows of Alt+Tab, the dialogs that belong to them,
    /// and the menus and nameless panels of the program in front.
    /// </summary>
    public List<WindowInfo> List()
    {
        var active = ActiveRoot();
        GetWindowThreadProcessId(active, out var frontPid);
        var found = new List<WindowInfo>();
        foreach (var hwnd in TopLevel())
        {
            var window = Describe(hwnd, active);
            if (window.Kind != "popup" || window.Pid == frontPid) found.Add(window);
        }
        return found;
    }

    /// <summary>The visible top-level windows, front to back, without what is only decoration.</summary>
    public static List<nint> TopLevel()
    {
        var found = new List<nint>();
        EnumWindows((hwnd, _) =>
        {
            if (IsSeen(hwnd)) found.Add(hwnd);
            return true;
        }, 0);
        return found;
    }

    /// <summary>Windows of a program that were not there before: the dialog, menu or window an action has opened.</summary>
    public static List<nint> NewOf(int pid, HashSet<nint> before) =>
        [.. TopLevel().Where(h => !before.Contains(h) && GetWindowThreadProcessId(h, out var owner) != 0 && owner == pid)];

    public WindowInfo? Active()
    {
        var hwnd = ActiveRoot();
        return hwnd == 0 || IsOverlay(hwnd) ? null : Describe(hwnd, hwnd);
    }

    static nint ActiveRoot()
    {
        var hwnd = GetForegroundWindow();
        return hwnd == 0 ? 0 : GetAncestor(hwnd, GA_ROOT);
    }

    public static bool IsOverlay(nint hwnd) => OwnOverlays.Contains(WindowText(hwnd));

    public static WindowInfo Describe(nint hwnd, nint active)
    {
        GetWindowThreadProcessId(hwnd, out var pid);
        var (kind, owner) = KindOf(hwnd);
        var ownerId = owner != 0 && GetWindowThreadProcessId(owner, out var ownerPid) != 0 ? IdOf(owner, ownerPid) : null;
        return new WindowInfo(IdOf(hwnd, pid), WindowText(hwnd), ProcessName(hwnd, pid), pid, VisibleBounds(hwnd), hwnd == active, IsIconic(hwnd), kind, ownerId, !IsWindowEnabled(hwnd));
    }

    static readonly string[] Decoration =
        ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow", "SysShadow", "tooltips_class32", "THintWindow", "IME", "MSCTFIME UI", "SysDragImage"];

    static bool IsSeen(nint hwnd)
    {
        if (!IsWindowVisible(hwnd) || IsCloaked(hwnd)) return false;
        if (Decoration.Contains(ClassName(hwnd)) || IsOverlay(hwnd)) return false;
        const long clickThrough = WS_EX_LAYERED | WS_EX_TRANSPARENT;
        if ((GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & clickThrough) == clickThrough) return false;
        // An empty window is only seen when it stands in the taskbar for a minimised program.
        return IsIconic(hwnd) ? WindowText(hwnd).Length > 0 : !IsEmpty(hwnd);
    }

    static bool IsEmpty(nint hwnd) => !GetWindowRect(hwnd, out var r) || r.Right - r.Left < 8 || r.Bottom - r.Top < 8;

    static (string Kind, nint Owner) KindOf(nint hwnd)
    {
        var style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        var titled = WindowText(hwnd).Length > 0;
        if ((style & WS_EX_APPWINDOW) != 0 && titled) return ("window", 0);
        var owner = GetWindow(hwnd, GW_OWNER);
        if (owner != 0 && titled && IsEmpty(owner) && !IsIconic(owner))
        {
            // Delphi programs hang every window, the main one too, on an invisible window of no size.
            var main = MainOf(owner);
            return main == hwnd || main == 0 ? ("window", 0) : ("dialog", main);
        }
        if (!titled) return ("popup", owner);
        return owner != 0 ? ("dialog", owner) : (style & WS_EX_TOOLWINDOW) != 0 ? ("popup", 0) : ("window", 0);
    }

    static nint MainOf(nint owner)
    {
        nint main = 0;
        long size = 0;
        EnumWindows((hwnd, _) =>
        {
            if (GetWindow(hwnd, GW_OWNER) != owner || !IsWindowVisible(hwnd) || WindowText(hwnd).Length == 0) return true;
            GetWindowRect(hwnd, out var r);
            if (r.ToRect().Area > size) (main, size) = (hwnd, r.ToRect().Area);
            return true;
        }, 0);
        return main;
    }

    static string ProcessName(nint hwnd, int pid)
    {
        var name = Path.GetFileNameWithoutExtension(ProcessPath(pid) ?? "");
        if (!name.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase)) return name;
        // Store apps are hosted in a frame that belongs to another process; report the app itself.
        EnumChildWindows(hwnd, (child, _) =>
        {
            GetWindowThreadProcessId(child, out var childPid);
            if (childPid == pid) return true;
            name = Path.GetFileNameWithoutExtension(ProcessPath(childPid) ?? name);
            return false;
        }, 0);
        return name;
    }

    public bool Focus(Gate.Ticket ticket, string windowId, InputInjector input)
    {
        var hwnd = Resolve(windowId);
        ticket.Check();
        if (IsIconic(hwnd)) { ShowWindowAsync(hwnd, 9); ticket.Sleep(60); }
        if (Reached(hwnd)) return true;
        for (var attempt = 0; attempt < 3; attempt++)
        {
            // Windows only lets the process behind the latest input event change the foreground window.
            input.TapNeutralKey(ticket);
            SetForegroundWindow(hwnd);
            for (var i = 0; i < 15; i++) { if (Reached(hwnd)) return true; ticket.Sleep(20); }
        }
        return false;
    }

    /// <summary>A modal dialog of the window takes its place in front, which is the window being focused as far as the user can tell.</summary>
    static bool Reached(nint hwnd)
    {
        var active = ActiveRoot();
        return active != 0 && (active == hwnd || (active == GetWindow(hwnd, GW_ENABLEDPOPUP) && !IsWindowEnabled(hwnd)));
    }

    /// <summary>Brings the window to the front when something else covers the point; false when it stays covered.</summary>
    public bool Uncover(Gate.Ticket ticket, nint hwnd, int x, int y, InputInjector input)
    {
        if (Receives(hwnd, x, y)) return true;
        GetWindowThreadProcessId(hwnd, out var pid);
        Focus(ticket, IdOf(hwnd, pid), input);
        for (var i = 0; i < 10; i++) { if (Receives(hwnd, x, y)) return true; ticket.Sleep(20); }
        return false;
    }

    /// <summary>Would a click at this point reach the window, or a menu or panel of the same program?</summary>
    static bool Receives(nint hwnd, int x, int y)
    {
        var under = WindowFromPoint(new POINT { X = x, Y = y });
        if (under == 0) return false;
        var root = GetAncestor(under, GA_ROOT);
        if (root == GetAncestor(hwnd, GA_ROOT)) return true;
        GetWindowThreadProcessId(root, out var underPid);
        GetWindowThreadProcessId(hwnd, out var pid);
        return underPid == pid && KindOf(root).Kind == "popup";
    }

    /// <param name="Open">The question was already open: the window was not asked to close at all.</param>
    public (bool Closed, string? BlockedBy, bool Open) Close(Gate.Ticket ticket, string windowId, UiaService uia)
    {
        var hwnd = Resolve(windowId);
        InputInjector.GuardTarget(hwnd);
        ticket.Check();
        // Closing the window under an open dialog throws away what is in the dialog, or does nothing at all.
        if (Question(hwnd) is { } open) return (false, open, true);
        if (!PostMessageW(hwnd, WM_CLOSE, 0, 0)) throw new RpcException(ErrorCode.Failed, "the window refused the close request");
        for (var waited = 0; waited < 3000; waited += 50)
        {
            ticket.Sleep(50);
            if (!IsWindow(hwnd) || !IsWindowVisible(hwnd) || IsCloaked(hwnd)) return (true, null, false);
            if (Question(hwnd) is { } asked) return (false, asked, false);
        }
        // Modern apps draw the "save?" question inside the window itself.
        return (false, IsHungAppWindow(hwnd) ? "not responding" : uia.InWindowDialog(hwnd), false);
    }

    /// <summary>
    /// The controls of a classic window with the numbers its program gave them. They are the same in every language and are there
    /// at once, where the accessibility tree of the same window can take seconds.
    /// </summary>
    public List<WindowPart> Parts(string windowId)
    {
        var found = new List<WindowPart>();
        EnumChildWindows(Resolve(windowId), (child, _) =>
        {
            if (IsWindowVisible(child))
            {
                var parent = GetParent(child);
                var kind = ClassName(child);
                var (items, selected) = kind == "ComboBox" ? Offered(child) : (null, null);
                found.Add(new WindowPart(GetDlgCtrlID(child), kind, WindowText(child), VisibleBounds(child), IsWindowEnabled(child), parent == 0 ? 0 : GetDlgCtrlID(parent), items, selected));
            }
            return found.Count < 400;
        }, 0);
        return found;
    }

    /// <summary>The entries of a drop-down list and the chosen one. A program that does not answer at once has none.</summary>
    static (string[]?, int?) Offered(nint list)
    {
        const uint count = 0x146, chosen = 0x147, text = 0x148, length = 0x149;
        nint Ask(uint message, nint at = 0) => SendMessageTimeoutW(list, message, at, 0, SMTO_ABORTIFHUNG, 200, out var answer) == 0 ? -1 : answer;
        if (Ask(count) is var n && n is <= 0 or > 1000) return (null, null);
        var items = new string[(int)n];
        for (var i = 0; i < items.Length; i++)
        {
            // 32-bit programs answer "error" as a positive number.
            if (Ask(length, i) is var size && size is < 0 or > 2000) return (null, null);
            var buffer = new char[(int)size + 1];
            if (SendMessageTimeoutW(list, text, i, buffer, SMTO_ABORTIFHUNG, 200, out _) == 0) return (null, null);
            items[i] = new string(buffer).TrimEnd('\0');
        }
        return (items, (int)Ask(chosen));
    }

    /// <summary>What choosing a menu entry does, without the menu. A program ignores an entry that is greyed out. False: a dialog is in the way.</summary>
    public bool Command(Gate.Ticket ticket, string windowId, int command)
    {
        var hwnd = Resolve(windowId);
        InputInjector.GuardTarget(hwnd);
        if (command is < 1 or > 0xDFFF and not (>= 0xE100 and < 0xF000)) throw new RpcException(ErrorCode.InvalidParams, "not a menu command");
        ticket.Check();
        return IsWindowEnabled(hwnd) && PostMessageW(hwnd, WM_COMMAND, command, 0);
    }

    static string? Question(nint hwnd) =>
        !IsWindowEnabled(hwnd) && GetWindow(hwnd, GW_ENABLEDPOPUP) is var popup && popup != 0 && popup != hwnd
            ? WindowText(popup) is { Length: > 0 } title ? title : "dialog"
            : null;

    public bool SetState(Gate.Ticket ticket, string windowId, string state)
    {
        var hwnd = Resolve(windowId);
        ticket.Check();
        var command = state switch { "minimize" => 6, "maximize" => 3, "restore" => 9, _ => throw new RpcException(ErrorCode.InvalidParams, $"unknown state '{state}'") };
        ShowWindowAsync(hwnd, command);
        for (var i = 0; i < 40; i++)
        {
            var reached = state switch { "minimize" => IsIconic(hwnd), "maximize" => IsZoomed(hwnd), _ => !IsIconic(hwnd) && !IsZoomed(hwnd) };
            if (reached) return true;
            ticket.Sleep(25);
        }
        // Restoring a window that was maximised before it was minimised brings it back maximised.
        return state == "restore" && !IsIconic(hwnd);
    }

    public WindowInfo? WaitFor(string? processName, string? titleContains, int timeoutMs, CancellationToken cancel)
    {
        if (processName is null && titleContains is null) throw new RpcException(ErrorCode.InvalidParams, "processName or titleContains is required");
        var process = processName is null ? null : Path.GetFileNameWithoutExtension(processName);
        var until = Environment.TickCount64 + timeoutMs;
        while (true)
        {
            var hit = List().FirstOrDefault(w =>
                (process is null || w.ProcessName.Equals(process, StringComparison.OrdinalIgnoreCase)) &&
                (titleContains is null || w.Title.Contains(titleContains, StringComparison.CurrentCultureIgnoreCase)));
            if (hit is not null || Environment.TickCount64 >= until || cancel.IsCancellationRequested) return hit;
            Thread.Sleep(80);
        }
    }

    public static List<(nint Handle, Rect Bounds, double Scale, bool Primary)> Monitors()
    {
        var list = new List<(nint, Rect, double, bool)>();
        EnumDisplayMonitors(0, 0, (monitor, _, _, _) =>
        {
            var info = new MONITORINFO();
            unsafe { info.Size = sizeof(MONITORINFO); }
            if (GetMonitorInfoW(monitor, ref info))
            {
                var scale = GetDpiForMonitor(monitor, 0, out var dpi, out _) == 0 ? dpi / 96.0 : 1;
                list.Add((monitor, info.Monitor.ToRect(), scale, (info.Flags & 1) != 0));
            }
            return true;
        }, 0);
        return list;
    }
}
