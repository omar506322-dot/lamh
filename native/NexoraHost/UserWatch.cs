using System.Runtime.InteropServices;
using static Nexora.Host.Native;

namespace Nexora.Host;

/// <summary>
/// Dedicated message-loop thread for the low-level hooks, the global hotkeys and foreground changes. It reports only
/// that the user used the mouse or the keyboard; which key was pressed never leaves the callback.
/// </summary>
sealed class UserWatch
{
    const int ThrottleMs = 150;

    readonly Action<string> _onInput, _onHotkey;
    readonly Action<nint> _onForeground;
    readonly ManualResetEventSlim _ready = new();
    readonly MouseActivity _mouse = new();
    // Kept in fields: the garbage collector must not take the delegates Windows is calling.
    readonly HookProc _mouseProc, _keyProc;
    readonly WinEventProc _foregroundProc;
    long _lastMouse, _lastKey;
    bool _ctrl, _alt;

    public bool EmergencyStopRegistered { get; private set; }
    public bool ToggleListenRegistered { get; private set; }
    public bool HooksInstalled { get; private set; }

    readonly UserHand _hand;

    public UserWatch(UserHand hand, Action<string> onInput, Action<string> onHotkey, Action<nint> onForeground)
    {
        _hand = hand;
        (_onInput, _onHotkey, _onForeground) = (onInput, onHotkey, onForeground);
        (_mouseProc, _keyProc, _foregroundProc) = (OnMouse, OnKey, (_, _, hwnd, _, _, _, _) => _onForeground(hwnd));
    }

    public void Start()
    {
        new Thread(Loop) { IsBackground = true, Name = "user-watch", Priority = ThreadPriority.Highest }.Start();
        _ready.Wait(3000);
    }

    void Loop()
    {
        var module = GetModuleHandleW(null);
        var mouse = SetWindowsHookExW(14, _mouseProc, module, 0);
        var keyboard = SetWindowsHookExW(13, _keyProc, module, 0);
        HooksInstalled = mouse != 0 && keyboard != 0;
        const uint controlAltNoRepeat = 0x4003;
        EmergencyStopRegistered = RegisterHotKey(0, 1, controlAltNoRepeat, 0x20);
        ToggleListenRegistered = RegisterHotKey(0, 2, controlAltNoRepeat, 'N');
        SetWinEventHook(3, 3, 0, _foregroundProc, 0, 0, 0); // EVENT_SYSTEM_FOREGROUND, out of context
        _ready.Set();
        while (GetMessageW(out var msg, 0, 0, 0) > 0)
        {
            if (msg.Message == WM_HOTKEY) _onHotkey(msg.WParam == 1 ? "emergencyStop" : "toggleListen");
            else DispatchMessageW(ref msg);
        }
        UnhookWindowsHookEx(mouse);
        UnhookWindowsHookEx(keyboard);
    }

    nint OnMouse(int code, nint wParam, nint lParam)
    {
        if (code >= 0)
        {
            var e = Marshal.PtrToStructure<MSLLHOOKSTRUCT>(lParam);
            var injected = (e.Flags & 3) != 0 || e.ExtraInfo == InputInjector.Tag;
            if (_mouse.IsDeliberate(wParam == 0x200, injected, e.Pt.X, e.Pt.Y, Environment.TickCount64)) { _hand.Mouse(Environment.TickCount64); Report(ref _lastMouse, "mouse"); }
        }
        return CallNextHookEx(0, code, wParam, lParam);
    }

    nint OnKey(int code, nint wParam, nint lParam)
    {
        if (code >= 0)
        {
            var e = Marshal.PtrToStructure<KBDLLHOOKSTRUCT>(lParam);
            if ((e.Flags & 0x12) == 0 && e.ExtraInfo != InputInjector.Tag)
            {
                var down = wParam is 0x100 or 0x104;
                _hand.Key((int)e.Vk, down, Environment.TickCount64);
                if (e.Vk is 0xA2 or 0xA3) _ctrl = down;
                else if (e.Vk is 0xA4 or 0xA5) _alt = down;
                // Another program may own the shortcut; the emergency stop has to work anyway, so it is taken here.
                else if (_ctrl && _alt && down && ((e.Vk == 0x20 && !EmergencyStopRegistered) || (e.Vk == 'N' && !ToggleListenRegistered)))
                {
                    _onHotkey(e.Vk == 0x20 ? "emergencyStop" : "toggleListen");
                    return 1;
                }
                if (down) Report(ref _lastKey, "keyboard");
            }
        }
        return CallNextHookEx(0, code, wParam, lParam);
    }

    void Report(ref long last, string kind)
    {
        var now = Environment.TickCount64;
        if (now - last < ThrottleMs) return;
        last = now;
        _onInput(kind);
    }
}

/// <summary>Separates a hand on the mouse from desk vibration: movement counts once it adds up within a short window.</summary>
sealed class MouseActivity
{
    const int WindowMs = 250, ThresholdPx = 14;
    int _x, _y;
    long _windowStart = long.MinValue / 2;
    double _travelled;
    bool _known;

    public bool IsDeliberate(bool isMove, bool injected, int x, int y, long now)
    {
        // Injected events still update the position, so the next real movement is measured from where we left the cursor.
        double step = _known ? Math.Abs(x - _x) + Math.Abs(y - _y) : 0;
        (_x, _y, _known) = (x, y, true);
        if (injected) return false;
        if (!isMove) return true;
        if (now - _windowStart > WindowMs) (_windowStart, _travelled) = (now, 0);
        _travelled += step;
        return _travelled >= ThresholdPx;
    }
}
