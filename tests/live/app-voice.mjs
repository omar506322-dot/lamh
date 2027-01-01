/**
 * The real app, the real speech engine and the real Blender, driven only by a (synthetic) voice in Chromium's fake microphone.
 * Usage: npm run build; node tests/live/run.mjs voice-scene; node tests/live/app-voice.mjs
 * Opens Blender in front, so not while the PC is in use for something else.
 */
import './idle.mjs'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const require = createRequire(join(root, 'package.json'))
const { _electron } = require('playwright-core')
const out = join(root, 'test-results/app')
mkdirSync(join(out, 'data'), { recursive: true })
const scene = JSON.parse(readFileSync(join(out, 'scene.json'), 'utf8'))
const total = scene.at(-1).end + 8

/** PACKED=release/win-unpacked/LAMH.exe tries the built program instead of the source. */
const packed = process.env.PACKED && resolve(process.env.PACKED)
const env = { ...process.env, NEXORA_DATA: join(out, 'data') }
delete env.ELECTRON_RUN_AS_NODE
const app = await _electron.launch({
  executablePath: packed ?? require('electron'), env, timeout: 30_000,
  args: [...(packed ? [] : [root]), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${join(out, 'scene.wav')}%noloop`, '--mute-audio']
})
const guard = setTimeout(() => { console.log('took too long'); app.process().kill(); process.exit(1) }, (total + 90) * 1000)
const find = async (name) => { for (;;) { const w = app.windows().find((x) => x.url().includes(`${name}.html`)); if (w) return w; await new Promise((r) => setTimeout(r, 50)) } }
const notch = await find('notch')
await notch.waitForSelector('.content')
// The app listens by itself. Stopped here and started again below, so the recording begins when the log is ready for it.
await notch.evaluate(() => nexora.session.stop())
await notch.evaluate(() => {
  window.__log = []
  const put = (kind, v) => window.__log.push({ at: Date.now(), kind, ...v })
  nexora.on('voice', (e) => { if (['speech_start', 'partial', 'speech_end', 'final', 'assistant_text', 'error'].includes(e.type)) put(e.type, { text: e.text ?? e.message, done: e.done }) })
  nexora.on('intent', (i) => put('intent', { intent: i.kind, what: i.tool ?? i.target ?? i.interrupt ?? i.text, args: i.args ?? i.patch }))
  const seen = {}
  nexora.on('task', (t) => { for (const s of t.steps) if (seen[s.id] !== s.status) { seen[s.id] = s.status; put('step', { tool: s.tool, status: s.status, args: s.args, summary: s.result?.summary, verified: s.result?.verified }) } })
  nexora.on('session', (s) => put('session', { text: `active ${s.active} starting ${s.starting}` }))
  nexora.on('state', (s) => put('state', { text: s.state }))
})
const started = Date.now()
await notch.evaluate(() => nexora.session.start())
console.log(`session ready after ${Date.now() - started} ms`)
const shots = scene.map((s, i) => new Promise((r) => setTimeout(() => notch.screenshot({ path: join(out, `scene-${i + 1}.png`), omitBackground: true, timeout: 3000 }).catch(() => {}).finally(r), (s.end + 0.4) * 1000)))
await new Promise((r) => setTimeout(r, total * 1000))
await Promise.all(shots)
const log = await notch.evaluate(() => window.__log)
const facts = await notch.evaluate(() => nexora.diagnostics())
writeFileSync(join(out, 'scene-log.json'), JSON.stringify({ log, metrics: facts.metrics }, null, 1))
const zero = log.find((e) => e.kind === 'session' && e.text.startsWith('active true'))?.at ?? started
for (const e of log) console.log(((e.at - zero) / 1000).toFixed(2).padStart(7), e.kind.padEnd(14), JSON.stringify({ ...e, at: undefined, kind: undefined }))
console.log(facts.metrics.map((m) => `${m.name} n=${m.count ?? m.n} p50=${Math.round(m.p50)} p95=${Math.round(m.p95)}`).join('\n'))
// Blender stays open on purpose and keeps the pipes of the test busy, so the end of the app itself is what counts.
const gone = new Promise((r) => app.process().once('exit', r))
void app.close().catch(() => {})
await gone
clearTimeout(guard)
process.exit(0)
