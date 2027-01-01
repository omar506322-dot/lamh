/** Checks with real windows run only when nobody has touched the PC for 90 s and no game is open. Prints why not, and ends. */
import { spawnSync } from 'node:child_process'

const PROBE = `Add-Type 'using System; using System.Runtime.InteropServices; public class Idle { [StructLayout(LayoutKind.Sequential)] struct L { public uint s, t; } [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref L l); public static long Seconds() { var l = new L { s = 8 }; GetLastInputInfo(ref l); return (uint)(Environment.TickCount - (int)l.t) / 1000; } }'
"$([Idle]::Seconds())|$((Get-Process javaw, Minecraft.Windows, RobloxPlayerBeta, PolyBoard_ -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object -ExpandProperty Name) -join ',')"`
const [idle, open] = spawnSync('powershell.exe', ['-NoProfile', '-Command', PROBE], { encoding: 'utf8', windowsHide: true }).stdout.trim().split('|')
if (!(Number(idle) >= 90) || open) { console.log(`NOT RUN  idle ${idle} s, open: ${open}`); process.exit(3) }
