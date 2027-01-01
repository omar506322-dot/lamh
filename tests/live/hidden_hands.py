"""Mouse and keyboard for a program on a desktop that is never shown: real input only reaches the visible one, so clicks and
keys are posted to the windows. Lines of JSON in, one line out for each. Started by hidden.py, on its desktop."""
import ctypes, json, sys, time
from ctypes import wintypes as W
u = ctypes.WinDLL('user32', use_last_error=True)
CB = ctypes.WINFUNCTYPE(W.BOOL, W.HWND, W.LPARAM)
u.EnumWindows.argtypes = [CB, W.LPARAM]; u.EnumChildWindows.argtypes = [W.HWND, CB, W.LPARAM]
u.PostMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]; u.SendMessageW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
u.GetWindowRect.argtypes = [W.HWND, ctypes.c_void_p]; u.IsWindowVisible.argtypes = [W.HWND]; u.IsWindowEnabled.argtypes = [W.HWND]
u.GetClassNameW.argtypes = [W.HWND, W.LPWSTR, ctypes.c_int]; u.ScreenToClient.argtypes = [W.HWND, ctypes.c_void_p]


class Gui(ctypes.Structure):
    _fields_ = [('cb', W.DWORD), ('flags', W.DWORD)] + [(n, W.HWND) for n in ('active', 'focus', 'capture', 'menu', 'move', 'caret')] + [('rc', W.RECT)]


KEYS = {'home': 0x24, 'end': 0x23, 'down': 0x28, 'up': 0x26, 'enter': 13, 'escape': 27}
pid = int(sys.argv[1])


def cls(h): b = ctypes.create_unicode_buffer(200); u.GetClassNameW(h, b, 200); return b.value
def rect(h): r = W.RECT(); u.GetWindowRect(h, ctypes.byref(r)); return r.left, r.top, r.right, r.bottom


def tops():
    out = []
    def each(h, _):
        p = W.DWORD(); u.GetWindowThreadProcessId(h, ctypes.byref(p))
        if p.value == pid and u.IsWindowVisible(h): out.append(h)
        return True
    u.EnumWindows(CB(each), 0)
    return out


def inside(h, x, y): l, t, r, b = rect(h); return l <= x < r and t <= y < b


def target(x, y):
    top = next((h for h in tops() if u.IsWindowEnabled(h) and inside(h, x, y)), None)
    if top is None: return None
    best, size = top, 1 << 60
    def each(h, _):
        nonlocal best, size
        if u.IsWindowVisible(h) and inside(h, x, y):
            l, t, r, b = rect(h)
            if (r - l) * (b - t) <= size: best, size = h, (r - l) * (b - t)
        return True
    u.EnumChildWindows(top, CB(each), 0)
    return best


def focus():
    for h in tops():
        g = Gui(); g.cb = ctypes.sizeof(Gui)
        if u.GetGUIThreadInfo(u.GetWindowThreadProcessId(h, None), ctypes.byref(g)) and g.focus: return g.focus


for line in sys.stdin:
    a = json.loads(line)
    if 'click' in a:
        x, y, n = a['click']
        h = target(x, y)
        if h:
            p = W.POINT(x, y); u.ScreenToClient(h, ctypes.byref(p)); at = (p.y << 16) | (p.x & 0xffff)
            u.PostMessageW(h, 0x200, 0, at); time.sleep(.03)
            for i in range(n):
                u.PostMessageW(h, 0x203 if i % 2 else 0x201, 1, at); time.sleep(.02); u.PostMessageW(h, 0x202, 0, at); time.sleep(.02)
    elif 'type' in a:
        for c in a['type']: u.PostMessageW(focus(), 0x102, ord(c), 0); time.sleep(.01)
    elif 'keys' in a:
        f = focus()
        if a['keys'] == ['shift', 'end']: u.SendMessageW(f, 0xB1, 0, -1)
        else:
            k = KEYS[a['keys'][-1]]; u.PostMessageW(f, 0x100, k, 0); time.sleep(.01); u.PostMessageW(f, 0x101, k, -0x3FFFFFFF)
    time.sleep(.03)
    print('{}', flush=True)
