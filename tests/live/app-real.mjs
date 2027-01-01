/**
 * The built program, its own brain and the real programs, driven by sentences as a user says them.
 * PACKED=release/win-unpacked/LAMH.exe node tests/live/app-real.mjs "افتح بولي بورد" "سوي كابينت جديد" ...
 * Runs only when nobody has touched the PC for 90 s and no game is open. Saves nothing.
 */
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const require = createRequire(join(root, 'package.json'))
const { _electron } = require('playwright-core')
const PROBE = `Add-Type 'using System; using System.Runtime.InteropServices; public class Idle { [StructLayout(LayoutKind.Sequential)] struct L { public uint s, t; } [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref L l); public static long Seconds() { var l = new L { s = 8 }; GetLastInputInfo(ref l); return (uint)(Environment.TickCount - (int)l.t) / 1000; } }'
"$([Idle]::Seconds())|$((Get-Process javaw, Minecraft.Windows, RobloxPlayerBeta, PolyBoard_ -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object -ExpandProperty Name) -join ',')"`
const [idle, open] = spawnSync('powershell.exe', ['-NoProfile', '-Command', PROBE], { encoding: 'utf8', windowsHide: true }).stdout.trim().split('|')
if (!(Number(idle) >= 90) || open) { console.log(`NOT RUN  idle ${idle} s, open: ${open}`); process.exit(3) }

const out = join(root, 'test-results/real')
mkdirSync(join(out, 'data'), { recursive: true })
const packed = process.env.PACKED && resolve(process.env.PACKED)
const env = { ...process.env, NEXORA_DATA: join(out, 'data') }
delete env.ELECTRON_RUN_AS_NODE
const silence = join(root, 'test-results/first-run/silence.wav')
const app = await _electron.launch({ executablePath: packed ?? require('electron'), env, timeout: 30_000, args: [...(packed ? [] : [root]), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${silence}`, '--mute-audio'] })
const guard = setTimeout(() => { console.log('took too long'); app.process().kill(); process.exit(1) }, 400_000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let notch
while (!(notch = app.windows().find((w) => w.url().includes('notch.html')))) await sleep(50)
await notch.waitForSelector('.content')
await notch.evaluate(() => {
  window.__log = []; window.__busy = 0; window.__last = Date.now()
  const put = (v) => { window.__last = Date.now(); window.__log.push({ at: Date.now(), ...v }) }
  const tasks = {}
  nexora.on('voice', (e) => { if (e.type === 'assistant_text' && e.done && e.text) put({ say: e.text }); if (e.type === 'error') put({ error: e.message }) })
  nexora.on('task', (t) => { tasks[t.id] = t.status; window.__busy = Object.values(tasks).filter((s) => s === 'active').length; window.__last = Date.now(); for (const s of t.steps) if (s.result && !tasks[s.id]) { tasks[s.id] = 'seen'; put({ tool: s.tool, args: s.args, ok: s.result.ok, verified: s.result.verified, summary: s.result.summary }) } })
  nexora.on('state', (s) => { window.__state = s.state })
})
for (let i = 0; i < 600; i++) { const s = await notch.evaluate(async () => ({ s: (await nexora.snapshot()).session, h: (await nexora.diagnostics()).health })); if (s.s.active && !s.s.starting && /brain/.test(JSON.stringify(s.h))) break; await sleep(200) }
await sleep(3000)
const all = []
for (const text of process.argv.slice(2)) {
  const began = Date.now()
  await notch.evaluate((t) => { window.__log = []; window.__last = Date.now(); return nexora.sendText(t) }, text)
  for (;;) {
    await sleep(100)
    const s = await notch.evaluate(() => ({ quiet: Date.now() - window.__last, busy: window.__busy, state: window.__state, n: window.__log.length }))
    if ((s.n && !s.busy && s.quiet > 2500 && !/think|plan|execut|act/i.test(s.state ?? '')) || Date.now() - began > 60_000) break
  }
  const log = await notch.evaluate(() => window.__log)
  all.push({ text, log: log.map((l) => ({ ...l, at: l.at - began })) })
  console.log(`\n«${text}»`)
  for (const l of log) console.log(`  ${String(l.at - began).padStart(6)} ms  ${l.tool ? `${l.ok ? 'ok' : 'FAILED'}${l.verified ? ' verified' : ''}  ${l.tool} ${JSON.stringify(l.args)} → ${l.summary}` : l.say ? `says: ${l.say}` : `error: ${l.error}`}`)
}
writeFileSync(join(out, 'log.json'), JSON.stringify(all, null, 1))
await app.close()
clearTimeout(guard)
process.exit(0)
