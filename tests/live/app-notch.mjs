/**
 * Starts the real app the way a user does and checks that the notch is all there is, that it listens by itself, and how fast.
 * Usage: npm run build; node tests/live/app-notch.mjs [first-run]
 * first-run: with an empty engine folder, so the hearing engine is really downloaded (about 0.9 GB).
 * The microphone is Chromium's fake one, fed with silence.
 */
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const require = createRequire(join(root, 'package.json'))
const { _electron } = require('playwright-core')
const first = process.argv[2] === 'first-run'
/** PACKED=release/win-unpacked/LAMH.exe tries the built program instead of the source. */
const packed = process.env.PACKED && resolve(process.env.PACKED)
const out = join(root, 'test-results', first ? 'first-run' : 'notch')
rmSync(join(out, 'data'), { recursive: true, force: true })
mkdirSync(join(out, 'data'), { recursive: true })
if (first) mkdirSync(join(out, 'runtime'), { recursive: true })
const wav = Buffer.alloc(44 + 96_000 * 2)
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22)
wav.writeUInt32LE(48_000, 24); wav.writeUInt32LE(96_000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
writeFileSync(join(out, 'silence.wav'), wav)

const env = { ...process.env, NEXORA_DATA: join(out, 'data'), ...(first && { NEXORA_RUNTIME: join(out, 'runtime') }) }
delete env.ELECTRON_RUN_AS_NODE
const started = Date.now()
const since = () => `${Date.now() - started} ms`
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const app = await _electron.launch({
  executablePath: packed ?? require('electron'), env, timeout: 30_000,
  args: [...(packed ? [] : [root]), '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${join(out, 'silence.wav')}`, '--mute-audio']
})
const guard = setTimeout(() => { console.log('took too long'); app.process().kill(); process.exit(1) }, first ? 580_000 : 100_000)
const errors = []
const watch = (w) => { w.on('pageerror', (e) => errors.push(e.message)); w.on('console', (m) => m.type() === 'error' && errors.push(m.text())) }
app.on('window', watch); app.windows().forEach(watch)
const find = async (name) => { for (;;) { const w = app.windows().find((x) => x.url().includes(`${name}.html`)); if (w) return w; await sleep(20) } }
const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ title: w.getTitle(), visible: w.isVisible() })))
const shot = (page, name) => page.screenshot({ path: join(out, `${name}.png`), omitBackground: true, timeout: 4000 }).catch((e) => console.log('no picture', name, e.message.split('\n')[0]))

const notch = await find('notch')
await notch.waitForSelector('.content')
console.log('notch drawn after', since())
await shot(notch, '1-start')
let last = ''
for (let i = 0; ; i++) {
  const s = await notch.evaluate(() => nexora.snapshot())
  if (s.session.active && !s.session.starting) break
  const line = await notch.evaluate(() => document.querySelector('.content').innerText.replace(/\s+/g, ' '))
  if (line !== last && i % (first ? 20 : 1) === 0) console.log(since(), (last = line))
  if (first && i === 30) await shot(notch, '2-fetching')
  await sleep(100)
}
console.log('listening after', since())
await sleep(500)
await shot(notch, '3-listening')
console.log('windows', JSON.stringify(await windows()))
await notch.mouse.move(380, 12)
await sleep(900)
await shot(notch, '4-open')
await notch.click('button[aria-label="الإعدادات"]')
const settings = await find('index')
await settings.waitForSelector('.settings')
await sleep(700)
await shot(settings, '5-settings')
await settings.click('nav button:nth-of-type(2)')
await sleep(300)
await shot(settings, '6-voice')
console.log('health', JSON.stringify((await settings.evaluate(() => nexora.diagnostics())).health))
await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.getTitle() === 'LAMH').close())
await sleep(300)
console.log('after closing settings', JSON.stringify(await windows()))
console.log('page errors', JSON.stringify(errors))
const closing = Date.now()
await app.close()
console.log('closed in', Date.now() - closing, 'ms')
clearTimeout(guard)
console.log(readFileSync(join(out, 'data/logs/nexora.log'), 'utf8').slice(-2500))
process.exit(0)
