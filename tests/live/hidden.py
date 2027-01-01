"""Runs a live check on a desktop that is never shown: the user's screen, mouse and open programs are not touched.
python tests/live/hidden.py polyboard-carpenter | notch-approval --app"""
import ctypes, os, subprocess, sys
from ctypes import wintypes as W
u = ctypes.WinDLL('user32', use_last_error=True); u.CreateDesktopW.restype = W.HANDLE
u.CreateDesktopW.argtypes = [W.LPCWSTR, W.LPCWSTR, ctypes.c_void_p, W.DWORD, W.DWORD, ctypes.c_void_p]
desk = u.CreateDesktopW('lamh-test', None, None, 0, 0x10000000, None)
k = ctypes.WinDLL('kernel32', use_last_error=True)


class Startup(ctypes.Structure):
    _fields_ = [('cb', W.DWORD), ('r', W.LPWSTR), ('desk', W.LPWSTR), ('title', W.LPWSTR)] + [(f'd{i}', W.DWORD) for i in range(8)] + [('show', W.WORD), ('c2', W.WORD), ('r2', ctypes.c_void_p), ('a', W.HANDLE), ('b', W.HANDLE), ('c', W.HANDLE)]


class Process(ctypes.Structure): _fields_ = [('p', W.HANDLE), ('t', W.HANDLE), ('pid', W.DWORD), ('tid', W.DWORD)]


s, p = Startup(), Process(); s.cb = ctypes.sizeof(s); s.desk = 'lamh-test'
name = sys.argv[1]
line = ctypes.create_unicode_buffer(f"cmd /c node tests/live/run.mjs {' '.join(sys.argv[2:])} {name} > test-results\\{name}.log 2>&1 & cmd /c echo exit ^%errorlevel^% >> test-results\\{name}.log")
if not k.CreateProcessW(None, line, None, None, False, 0x08000000, None, None, ctypes.byref(s), ctypes.byref(p)): sys.exit(f'not started: {ctypes.get_last_error()}')
k.WaitForSingleObject.argtypes = [W.HANDLE, W.DWORD]
if k.WaitForSingleObject(p.p, 100_000) != 0: subprocess.run(['taskkill', '/pid', str(p.pid), '/t', '/f'], capture_output=True)
sys.stdout.reconfigure(encoding='utf-8')
print(open(next(p for p in (f'test-results/{name}.txt', f'test-results/{name}.log') if os.path.exists(p)), encoding='utf-8', errors='replace').read())
