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

    public List<WindowInfo> List()
    {
        var active = ActiveRoot();
        var found = new List<WindowInfo>();
        EnumWindows((hwnd, _) =>
        {
            if (IsTaskWindow(hwnd)) found.Add(Describe(hwnd, active));
            return true;
        }, 0);
        return found;
    }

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
        return new WindowInfo(IdOf(hwnd, pid), WindowText(hwnd), ProcessName(hwnd, pid), pid, VisibleBounds(hwnd), hwnd == active, IsIconic(hwnd));
    }

    /// <summary>The windows a person would see in Alt+Tab.</summary>
    static bool IsTaskWindow(nint hwnd)
    {
        if (!IsWindowVisible(hwnd) || IsCloaked(hwnd)) return false;
        var style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if ((style & WS_EX_APPWINDOW) == 0 && ((style & WS_EX_TOOLWINDOW) != 0 || GetWindow(hwnd, GW_OWNER) != 0)) return false;
        var title = WindowText(hwnd);
        if (title.Length == 0 || OwnOverlays.Contains(title)) return false;
        return ClassName(hwnd) is not ("Progman" or "WorkerW" or "Shell_TrayWnd" or "Windows.UI.Core.CoreWindow");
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

    public (bool Closed, string? BlockedBy) Close(Gate.Ticket ticket, string windowId, UiaService uia)
    {
        var hwnd = Resolve(windowId);
        InputInjector.GuardElevated(hwnd);
        ticket.Check();
        if (!PostMessageW(hwnd, WM_CLOSE, 0, 0)) throw new RpcException(ErrorCode.Failed, "the window refused the close request");
        for (var waited = 0; waited < 3000; waited += 50)
        {
            ticket.Sleep(50);
            if (!IsWindow(hwnd) || !IsWindowVisible(hwnd) || IsCloaked(hwnd)) return (true, null);
            if (!IsWindowEnabled(hwnd) && GetWindow(hwnd, GW_ENABLEDPOPUP) is var popup && popup != 0 && popup != hwnd)
                return (false, WindowText(popup) is { Length: > 0 } title ? title : "dialog");
        }
        // Modern apps draw the "save?" question inside the window itself.
        return (false, IsHungAppWindow(hwnd) ? "not responding" : uia.InWindowDialog(hwnd));
    }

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
