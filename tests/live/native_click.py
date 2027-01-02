"""Which window would take a click at this point of the desktop, and a click given to exactly that window.
usage: native_click.py x y (physical pixels). Runs on the desktop of its parent, so also on one that is never shown."""
import ctypes, json, sys, time
from ctypes import wintypes as w
u = ctypes.windll.user32
u.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
u.WindowFromPoint.argtypes = [w.POINT]; u.WindowFromPoint.restype = w.HWND
u.GetAncestor.argtypes = [w.HWND, w.UINT]; u.GetAncestor.restype = w.HWND
u.ScreenToClient.argtypes = [w.HWND, ctypes.POINTER(w.POINT)]
u.PostMessageW.argtypes = [w.HWND, w.UINT, w.WPARAM, w.LPARAM]
u.GetWindowTextW.argtypes = [w.HWND, w.LPWSTR, ctypes.c_int]
u.GetClassNameW.argtypes = [w.HWND, w.LPWSTR, ctypes.c_int]
x, y = int(sys.argv[1]), int(sys.argv[2])
hwnd = u.WindowFromPoint(w.POINT(x, y))
title, cls = ctypes.create_unicode_buffer(200), ctypes.create_unicode_buffer(200)
if hwnd:
    u.GetWindowTextW(u.GetAncestor(hwnd, 2), title, 200); u.GetClassNameW(hwnd, cls, 200)
    at = w.POINT(x, y); u.ScreenToClient(hwnd, ctypes.byref(at))
    place = (at.y << 16) | (at.x & 0xFFFF)
    for message, keys in ((0x200, 0), (0x201, 1), (0x202, 0)):
        u.PostMessageW(hwnd, message, keys, place); time.sleep(0.03)
print(json.dumps({"window": title.value, "class": cls.value}))
