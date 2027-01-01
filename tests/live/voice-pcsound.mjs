/**
 * Inside a real, hidden Electron.
 *   node tests/live/voice-pcsound.mjs engine <runtimeDir> <16 kHz wav>
 *     The speech process of the app takes a recording as if it came from the microphone. No sound, no microphone.
 *   node tests/live/voice-pcsound.mjs echo <wav> [volume 0..1] [output of the PC, a part of its name]
 *     How much of what ANOTHER program plays reaches the microphone without echo removal, with Chromium's plain one and
 *     with the one that knows all sound of the PC. It listens to the room for some seconds and plays the file three
 *     times: only when nobody is at the PC. Only levels are kept; nothing that was heard is written anywhere.
 */
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const file = import.meta.filename
const root = resolve(import.meta.dirname, '../..')
const out = join(root, 'test-results/voice/pcsound')

if (!process.versions.electron) {
  const { build } = await import('vite')
  mkdirSync(out, { recursive: true })
  await build({
    root, configFile: false, logLevel: 'warn', resolve: { alias: { '@shared': join(root, 'src/shared') } },
    ssr: { external: ['sherpa-onnx-node', 'electron', 'transcribe-cpp'] },
    build: { ssr: true, outDir: join(out, 'app'), emptyOutDir: true, minify: false, rollupOptions: { input: { engine: join(root, 'src/main/voice/engine.ts') }, output: { format: 'es', entryFileNames: '[name].mjs' } } }
  })
  writeFileSync(join(out, 'page.html'), '<!doctype html><meta charset="utf-8">')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(createRequire(join(root, 'package.json'))('electron'), [file, `--user-data-dir=${join(out, 'profile')}`, '--', ...process.argv.slice(2)], { env, stdio: 'inherit' })
  const guard = setTimeout(() => child.kill(), 90_000)
  child.on('exit', (code) => { clearTimeout(guard); process.exitCode = code ?? 1 })
} else {
  const { app, BrowserWindow, utilityProcess } = await import('electron')
  const [mode, ...args] = process.argv.slice(process.argv.indexOf('--') + 1)

  async function engine(runtimeDir, wav) {
    const b = readFileSync(resolve(root, wav))
    let p = 12
    while (b.toString('ascii', p, p + 4) !== 'data') p += 8 + b.readUInt32LE(p + 4)
    const pcm = Float32Array.from({ length: (b.length - p - 8) >> 1 }, (_, i) => b.readInt16LE(p + 8 + i * 2) / 32768)
    const t0 = Date.now()
    const proc = utilityProcess.fork(join(out, 'app/engine.mjs'), [], { stdio: 'inherit' })
    const config = { language: 'ar', vocabulary: ['PolyBoard'], voice: 'supertonic:0', speed: 1, speakReplies: false, sensitivity: 0.5 }
    await new Promise((ok, fail) => {
      proc.on('exit', (code) => fail(new Error(`the speech process ended: ${code}`)))
      proc.on('message', async (m) => {
        console.log(`${Date.now() - t0} ms`, JSON.stringify(m).slice(0, 300))
        if (m.t === 'failed') fail(new Error(m.message))
        if (m.t === 'event' && m.e.type === 'final') ok()
        if (m.t !== 'ready') return
        const silence = new Float32Array(16_000)
        for (const part of [silence, pcm, silence, silence]) {
          for (let i = 0; i + 512 <= part.length; i += 512) {
            proc.postMessage({ t: 'mic', frame: part.slice(i, i + 512) })
            await new Promise((r) => setTimeout(r, 32))
          }
        }
      })
      proc.postMessage({ t: 'init', runtimeDir: resolve(root, runtimeDir), config, crashes: 0 })
    })
    proc.postMessage({ t: 'shutdown' })
  }

  async function echo(wav, volume = '0.3') {
    const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } })
    win.webContents.session.setPermissionRequestHandler((_w, permission, ok) => ok(permission === 'media'))
    await win.loadURL(pathToFileURL(join(out, 'page.html')).href)
    const run = (code) => win.webContents.executeJavaScript(`(async () => { try { return await (${code})() } catch (e) { return { failed: e.name + ': ' + e.message } } })()`)
    console.log('this PC offers', await run(`async () => { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); const t = s.getAudioTracks()[0]; const c = t.getCapabilities().echoCancellation; const l = t.label; t.stop(); return { echoCancellation: c, microphone: l } }`))
    for (const wanted of ['false', 'true', `{ exact: 'all' }`]) {
      const opened = await run(`async () => {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: ${wanted}, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
        const ctx = new AudioContext(); await ctx.resume()
        const a = new AnalyserNode(ctx, { fftSize: 2048 }); ctx.createMediaStreamSource(s).connect(a)
        const x = new Float32Array(2048); const levels = []
        const timer = setInterval(() => { a.getFloatTimeDomainData(x); let e = 0; for (const v of x) e += v * v; levels.push(Math.sqrt(e / x.length)) }, 40)
        window.stop = () => { clearInterval(timer); s.getTracks().forEach((t) => t.stop()); return ctx.close() }
        window.take = () => levels.splice(0)
        return s.getAudioTracks()[0].getSettings().echoCancellation }`)
      if (opened?.failed) { console.log(wanted, opened); continue }
      await new Promise((r) => setTimeout(r, 1500))
      await run('async () => take()')
      await new Promise((r) => setTimeout(r, 1500))
      const quiet = await run('async () => take()')
      await new Promise((ok) => spawn('ffplay', ['-v', 'error', '-nodisp', '-autoexit', '-af', `volume=${Number(volume)}`, resolve(root, wav)], { windowsHide: true }).on('exit', ok))
      const played = await run('async () => take()')
      await run('async () => stop()')
      const at = (l, q) => Number([...l].sort((a, b) => a - b)[Math.floor((l.length - 1) * q)].toFixed(5))
      const db = (a, b) => Math.round(200 * Math.log10(a / b)) / 10
      console.log(`echoCancellation ${wanted} (got ${opened}): quiet median ${at(quiet, 0.5)}, while playing median ${at(played, 0.5)} p90 ${at(played, 0.9)} => ${db(at(played, 0.9), at(quiet, 0.9))} dB above the quiet room`)
    }
  }

  app.whenReady().then(() => (mode === 'engine' ? engine(...args) : echo(...args))).then(() => app.exit(0)).catch((e) => { console.error(e); app.exit(1) })
}
