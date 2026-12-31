/**
 * Checks the renderer's audio code in a real Electron window: worklet, gapless playback, flush, WebRTC and WebSocket.
 * Usage: node tests/live/voice-renderer.mjs [microphone|unplug|player|openai|gemini]...
 * No microphone, no sound and no internet: Chromium's fake device plays a file, output is muted, both services are local.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'

const file = import.meta.filename
const root = resolve(import.meta.dirname, '../..')
const out = join(root, 'test-results/voice/renderer')

/** Just enough of RFC 6455 for one client: masked text in, unmasked text and binary out. */
function socketServer(onMessage) {
  const server = createServer()
  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
    // Google sends JSON in binary frames.
    const send = (m) => {
      const body = Buffer.from(JSON.stringify(m))
      const head = body.length < 126 ? Buffer.from([0x82, body.length]) : body.length < 65536 ? Buffer.from([0x82, 126, body.length >> 8, body.length & 255]) : (() => { const h = Buffer.alloc(10); h[0] = 0x82; h[1] = 127; h.writeBigUInt64BE(BigInt(body.length), 2); return h })()
      socket.write(Buffer.concat([head, body]))
    }
    let data = Buffer.alloc(0)
    socket.on('error', () => undefined)
    socket.on('data', (d) => {
      data = Buffer.concat([data, d])
      while (data.length >= 6) {
        let size = data[1] & 127
        let at = 2
        if (size === 126) { size = data.readUInt16BE(2); at = 4 } else if (size === 127) { size = Number(data.readBigUInt64BE(2)); at = 10 }
        if (data.length < at + 4 + size) return
        const mask = data.subarray(at, at + 4)
        const body = Buffer.from(data.subarray(at + 4, at + 4 + size))
        for (let i = 0; i < size; i++) body[i] ^= mask[i & 3]
        const op = data[0] & 15
        data = data.subarray(at + 4 + size)
        if (op === 8) return socket.end(Buffer.from([0x88, 0]))
        if (op === 1) onMessage(JSON.parse(body.toString()), send)
      }
    })
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ port: server.address().port, close: () => server.close() })))
}

if (!process.versions.electron) {
  const { build } = await import('vite')
  mkdirSync(out, { recursive: true })
  await build({
    root: join(root, 'tests/live'), configFile: false, logLevel: 'warn', base: './',
    resolve: { alias: { '@shared': join(root, 'src/shared') } },
    build: { outDir: join(out, 'page'), emptyOutDir: true, minify: false, target: 'chrome140', rollupOptions: { input: join(root, 'tests/live/voice-renderer.ts'), preserveEntrySignatures: 'strict', output: { entryFileNames: 'page.js' } } }
  })
  // The app's own policy, plus the address of the local stand-in for Google.
  const csp = readFileSync(join(root, 'src/renderer/index.html'), 'utf8').match(/Content-Security-Policy" content="([^"]+)"/)[1].replace('connect-src', 'connect-src ws://127.0.0.1:*')
  writeFileSync(join(out, 'page/index.html'), `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><script type="module" src="./page.js"></script>`)
  // A phrase, then quiet; Chromium repeats the file.
  const wav = readFileSync(join(root, 'test-results/voice/16_c2.wav'))
  const speech = wav.subarray(wav.indexOf('data') + 8)
  const pcm = Buffer.concat([Buffer.alloc(32000), speech, Buffer.alloc(64000)])
  const head = Buffer.alloc(44)
  head.write('RIFF')
  head.writeUInt32LE(36 + pcm.length, 4)
  head.write('WAVEfmt ', 8)
  wav.copy(head, 16, 16, 36)
  head.write('data', 36)
  head.writeUInt32LE(pcm.length, 40)
  writeFileSync(join(out, 'mic.wav'), Buffer.concat([head, pcm]))
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(createRequire(join(root, 'package.json'))('electron'), [file, '--mute-audio', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${join(out, 'mic.wav')}`, `--user-data-dir=${join(out, 'profile')}`, '--', ...process.argv.slice(2)], { env, stdio: 'inherit' })
  const guard = setTimeout(() => child.kill(), 80_000)
  child.on('exit', (code) => { clearTimeout(guard); process.exitCode = code ?? 1 })
} else {
  const { app, BrowserWindow } = await import('electron')
  const wanted = process.argv.slice(process.argv.indexOf('--') + 1)
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } })
    win.webContents.on('console-message', (e) => { if (e.level === 'warning' || e.level === 'error') console.log('page:', e.message) })
    await win.loadFile(join(out, 'page/index.html'))
    const run = (code) => win.webContents.executeJavaScript(`(async () => { try { return await (${code}) } catch (e) { return { failed: String(e) } } })()`)
    const reply = await run('checks.replyAudio')
    let sent = 0
    let voiced = false
    let quiet = 0
    let frames = 0
    const google = await socketServer((m, send) => {
      if (m.setup) return send({ setupComplete: {} })
      if (!m.realtimeInput?.audio) return
      frames++
      const pcm = Buffer.from(m.realtimeInput.audio.data, 'base64')
      let e = 0
      for (let i = 0; i < pcm.length; i += 2) e += (pcm.readInt16LE(i) / 32768) ** 2
      const loud = Math.sqrt(e / (pcm.length / 2)) > 0.02
      if (loud) { voiced = true; quiet = 0 } else quiet++
      if (sent || !voiced || quiet < 25) return
      sent++
      send({ serverContent: { inputTranscription: { text: 'وقف وقف' } } })
      // Faster than real time, as Google does.
      for (let i = 0; i < 20; i++) send({ serverContent: { modelTurn: { parts: [{ inlineData: { data: reply, mimeType: 'audio/pcm;rate=24000' } }] }, outputTranscription: { text: 'كلمة ' } } })
    })
    let failed = false
    for (const name of wanted.length ? wanted : ['microphone', 'unplug', 'player', 'openai', 'gemini']) {
      const result = await run(`checks.${name}(${google.port})`)
      failed ||= !!result.failed
      console.log(name, JSON.stringify(result, null, 1))
    }
    console.log('frames that reached the local stand-in for Google:', frames)
    google.close()
    app.exit(failed ? 1 : 0)
  }).catch((e) => { console.error(e); app.exit(1) })
}
