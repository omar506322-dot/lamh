/** whisper.cpp as a private child process on the loopback interface. */
import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import { RATE } from './segmenter'
import type { SttSegment } from './text'
import { normalize } from './text'

export type SttBackend = 'cuda' | 'gpu' | 'cpu'
export interface SttResult { segments: SttSegment[]; ms: number }
export interface Stt {
  readonly backend: SttBackend | null
  /** Starts the engine if needed. Safe to call repeatedly. */
  ready(): Promise<void>
  transcribe(pcm: Float32Array, o: { language: string; prompt: string; signal: AbortSignal }): Promise<SttResult>
  stop(): void
}

/**
 * Whisper pads every request to 30 s. Encoding less of the padding is much cheaper, but not every length is safe:
 * on this model 512 and 768 matched the full context on our clips, while 256 looped and 300-384 produced garbage
 * (see AUDIO-ENGINE.md). One second of audio is 50 context frames; 0 means the full context.
 */
export function audioContextFor(samples: number): number {
  const seconds = samples / RATE
  if (seconds <= 9) return 512
  if (seconds <= 14) return 768
  return 0
}

/** Whisper reads at most 224 prompt tokens; Arabic runs at roughly two characters a token. */
export function buildPrompt(vocabulary: string[], language: string): string {
  const intro = language === 'en' ? 'Commands for a computer assistant:' : 'أوامر لمساعد الكمبيوتر:'
  const seen = new Set<string>()
  let out = intro
  for (const raw of vocabulary) {
    const w = raw.replace(/\s+/g, ' ').trim()
    if (!w || seen.has(w.toLowerCase())) continue
    if (out.length + w.length + 2 > 380) break
    seen.add(w.toLowerCase())
    out += `${out === intro ? ' ' : '، '}${w}`
  }
  return `${out}.`
}

export function encodeWav(pcm: Float32Array): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(44 + pcm.length * 2)
  const v = new DataView(bytes.buffer)
  const ascii = (o: number, s: string): void => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
  ascii(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); ascii(8, 'WAVEfmt ')
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true)
  v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); ascii(36, 'data'); v.setUint32(40, pcm.length * 2, true)
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, pcm[i]!)) * 32767), true)
  return bytes
}

interface Piece { word: string; probability?: number }
interface VerboseJson { segments?: { text: string; no_speech_prob?: number; avg_logprob?: number; words?: Piece[] }[]; error?: string }

/** Whisper reports pieces of words; a piece that starts with a space starts a word. The weakest piece decides. */
export function lastWordProb(pieces: readonly Piece[]): number {
  let least = 1
  let seen = false
  for (const { word, probability = 1 } of [...pieces].reverse()) {
    // Closing punctuation says nothing about the word. A letter split over two pieces decodes to U+FFFD.
    if (!normalize(word) && !word.includes('\ufffd')) {
      if (seen) break
      continue
    }
    seen = true
    least = Math.min(least, probability)
    if (/^\s/.test(word)) break
  }
  return least
}

async function freePort(): Promise<number> {
  const s = createServer()
  await new Promise<void>((ok, fail) => s.once('error', fail).listen(0, '127.0.0.1', ok))
  const { port } = s.address() as { port: number }
  await new Promise((ok) => s.close(ok))
  return port
}

/** Which device the server really runs on. The CUDA build starts without complaint on the CPU when a DLL is missing. */
export function deviceFromLog(log: string): SttBackend | null {
  if (/no GPU found/i.test(log)) return 'cpu'
  if (/whisper_backend_init_gpu: using CUDA/i.test(log)) return 'cuda'
  return null
}

interface CudaBuild { exe: string; /** Folder of the graphics libraries, when they are not next to the program. */ libraries?: string }

/**
 * The graphics build of whisper.cpp, or null when no copy of its libraries is on this PC. The published CUDA 11.8
 * archive leaves out NVIDIA's cuBLAS, and without it the program silently runs on the processor, 35 times slower. The
 * language model engine brings the same ggml library with cuBLAS, so its copy is used when whisper's is incomplete.
 */
export function findCuda(runtimeDir: string, appData = join(process.env['LOCALAPPDATA'] ?? join(homedir(), 'AppData/Local'), 'NEXORA')): CudaBuild | null {
  const own = join(runtimeDir, 'whisper/Release')
  if (!existsSync(join(own, 'whisper-server.exe'))) return null
  const complete = (dir: string): boolean => {
    const files = existsSync(dir) ? readdirSync(dir).map((f) => f.toLowerCase()) : []
    return ['ggml.dll', 'ggml-base.dll', 'ggml-cuda.dll'].every((f) => files.includes(f)) && [/^cublas64_\d+\.dll$/, /^cublaslt64_\d+\.dll$/, /^cudart64_\d+\.dll$/].every((re) => files.some((f) => re.test(f)))
  }
  if (complete(own)) return { exe: join(own, 'whisper-server.exe') }
  const engines = [join(runtimeDir, 'brain/engine')]
  try {
    engines.push(dirname((JSON.parse(readFileSync(join(appData, 'engine/current.json'), 'utf8')) as { exe: string }).exe))
  } catch { /* no language model engine there */ }
  const libraries = engines.find(complete)
  if (!libraries) return null
  // Windows looks next to the program first, so it must not start beside whisper's own incomplete ggml.
  const dir = join(runtimeDir, '.run/whisper-cuda')
  mkdirSync(dir, { recursive: true })
  for (const f of ['whisper-server.exe', 'whisper.dll']) {
    const [from, to] = [statSync(join(own, f)), statSync(join(dir, f), { throwIfNoEntry: false })]
    // Windows checks a program again after every copy, which would delay each start.
    if (to?.size !== from.size || to.mtimeMs < from.mtimeMs) copyFileSync(join(own, f), join(dir, f))
  }
  return { exe: join(dir, 'whisper-server.exe'), libraries }
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Windows does not end children with their parent. If the whole app was killed, its whisper-server still holds the
 * video memory: stop it, but only when its owner is really gone and the process id still belongs to whisper-server.
 * Each server has a note named after its process id that holds its owner's.
 */
async function reapOrphans(notes: string): Promise<void> {
  for (const file of existsSync(notes) ? readdirSync(notes) : []) {
    const pid = Number(/^whisper-(\d+)\.pid$/.exec(file)?.[1])
    if (!pid || alive(Number(readFileSync(join(notes, file), 'utf8')))) continue
    rmSync(join(notes, file), { force: true })
    if (!alive(pid)) continue
    const { stdout } = await promisify(execFile)('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true })
    if (/^"whisper-server\.exe"/i.test(stdout.trim())) process.kill(pid)
  }
}

/** Free video memory in MB, or null when the driver does not say. */
export async function freeVideoMemory(): Promise<number | null> {
  try {
    const { stdout } = await promisify(execFile)('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 5000 })
    const free = Number(stdout.trim().split('\n')[0])
    return Number.isFinite(free) && stdout.trim() ? free : null
  } catch {
    return null
  }
}

/**
 * Reads the model once from start to end so that Windows has it in memory by the time whisper-server, which first spends
 * a second on the graphics driver, asks for it. In a thread of its own: loading the voice detector blocks this one.
 */
function readAhead(file: string): Worker {
  const code = `const { openSync, readSync } = require('node:fs')
const fd = openSync(require('node:worker_threads').workerData, 'r')
const block = Buffer.allocUnsafeSlow(8 << 20)
while (readSync(fd, block, 0, block.length, null) > 0);`
  const w = new Worker(code, { eval: true, workerData: file })
  w.on('error', () => undefined).unref()
  return w
}

function withPath(folders: (string | null | undefined)[]): NodeJS.ProcessEnv {
  const { PATH, Path, ...rest } = process.env
  return { ...rest, PATH: [...folders, PATH ?? Path].filter(Boolean).join(';') }
}

/** Microsoft's C++ library, brought along for PCs that do not have it; without it none of these engines starts. */
export function vcRuntime(runtimeDir: string): string | null {
  const root = join(runtimeDir, 'vc')
  const dir = existsSync(root) ? readdirSync(root).find((f) => f.endsWith('.data')) : undefined
  return dir ? join(root, dir, 'data') : null
}

interface Server {
  child: ChildProcess
  url: string
  device: SttBackend | null
  requests: number
  /** Another server has taken over; this one leaves with its last answer. */
  retired: boolean
}

/** The model with its buffers took 905 MB. In a full card Windows would move video memory to the disk, and the PC stalls. */
const VIDEO_MEMORY_MB = 1000
/** How long to wait before trying the graphics card again; the last value repeats. */
const RETRY_MS = [15_000, 30_000, 60_000, 120_000]

export interface WhisperEvents {
  /** `reason` says why the graphics card is not used. */
  backend(b: SttBackend, reason?: string): void
  /** Every process that is running now, so that they can be stopped if this one dies. */
  pids(pids: number[]): void
}

const MODEL = 'models/ggml-large-v3-turbo-q5_0.bin'
export const hasWhisper = (runtimeDir: string): boolean => existsSync(join(runtimeDir, MODEL))

export class WhisperServer implements Stt {
  private server: Server | null = null
  private readonly children = new Set<ChildProcess>()
  private starting: Promise<void> | null = null
  /** Raised by stop(): whatever was being started before belongs to nobody. */
  private generation = 0
  private retry: ReturnType<typeof setTimeout> | undefined
  private retries = 0
  /** The server on the graphics card died in the middle of a request, so the next one does not start there. */
  private crashed = false

  constructor(private readonly runtimeDir: string, private readonly on: WhisperEvents) {}

  get backend(): SttBackend | null { return this.server?.device ?? null }

  ready(): Promise<void> {
    if (this.server) return Promise.resolve()
    if (!this.starting) {
      const mine: Promise<void> = this.start().finally(() => { if (this.starting === mine) this.starting = null })
      this.starting = mine
    }
    return this.starting
  }

  private get model(): string { return join(this.runtimeDir, MODEL) }

  private async start(): Promise<void> {
    if (!existsSync(this.model)) throw new Error('whisper model is not installed')
    const { generation } = this
    const reader = readAhead(this.model)
    try {
      await reapOrphans(join(this.runtimeDir, '.run')).catch(() => undefined)
      const own = join(this.runtimeDir, 'whisper/Release/whisper-server.exe')
      let reason: string | undefined
      if (existsSync(own)) {
        const next = this.crashed ? 'the graphics card stopped answering' : await this.onGraphicsCard(generation, this.room()).catch((e: unknown) => (e instanceof Error ? e.message : String(e)))
        if (this.generation !== generation) throw new Error('stopped')
        if (typeof next !== 'string') return this.use(next)
        reason = next
      }
      // PCs with an NVIDIA card may only have the CUDA build installed; it runs on the processor too.
      const cpu = [join(this.runtimeDir, 'whisper-cpu/Release/whisper-server.exe'), own].find((f) => existsSync(f))
      if (!cpu) throw new Error('whisper-server is not installed')
      const server = await this.launch(cpu, generation)
      server.device = 'cpu'
      this.use(server, reason)
      if (reason) this.tryAgainLater()
    } finally {
      void reader.terminate()
    }
  }

  private async room(): Promise<void> {
    const free = await freeVideoMemory()
    if (free !== null && free < VIDEO_MEMORY_MB) throw new Error('video memory is full')
  }

  /** `allowed` may still be open: the server needs a second for the driver before it takes any video memory. */
  private async onGraphicsCard(generation: number, allowed: Promise<void>): Promise<Server> {
    allowed.catch(() => undefined)
    const build = findCuda(this.runtimeDir)
    if (!build) throw new Error('cuBLAS is missing')
    const server = await this.launch(build.exe, generation, build.libraries, allowed)
    if (server.device === 'cuda') return server
    server.child.kill()
    throw new Error('no usable GPU found')
  }

  private use(server: Server, reason?: string): void {
    const old = this.server
    this.server = server
    if (old) this.retire(old)
    this.on.backend(server.device ?? 'cpu', reason)
    // The first request on a fresh server takes three times as long; the person has not finished a word by then.
    if (server.device === 'cuda') this.request(server, new Float32Array(RATE), { language: 'ar', prompt: '', signal: new AbortController().signal }, 0).catch(() => undefined)
  }

  /** What kept the graphics card away, such as another model being loaded or a full video memory, usually passes. */
  private tryAgainLater(): void {
    clearTimeout(this.retry)
    this.retry = setTimeout(() => void this.upgrade(), RETRY_MS[Math.min(this.retries++, RETRY_MS.length - 1)]).unref()
  }

  private async upgrade(): Promise<void> {
    const { generation } = this
    const wanted = (): boolean => this.generation === generation && this.server?.device === 'cpu'
    if (!wanted()) return
    try {
      // Nothing is started while a game fills the card: even a short attempt would make it stutter.
      const room = this.room()
      await room
      if (!wanted()) return
      const server = await this.onGraphicsCard(generation, room)
      if (!wanted()) return void server.child.kill()
      this.retries = 0
      this.crashed = false
      this.use(server)
    } catch {
      if (wanted()) this.tryAgainLater()
    }
  }

  private retire(server: Server): void {
    server.retired = true
    if (!server.requests) server.child.kill()
  }

  private async launch(exe: string, generation: number, libraries?: string, allowed?: Promise<void>): Promise<Server> {
    const port = await freePort()
    if (this.generation !== generation) throw new Error('stopped')
    // The random path keeps web pages and other local programs from posting audio to the server.
    const path = `/${randomBytes(16).toString('hex')}`
    const child = spawn(exe, ['-m', this.model, '--host', '127.0.0.1', '--port', String(port), '--request-path', path, '-t', '6', '-nt'], {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
      // ggml looks for its backends in the working folder, and Windows for their dependencies on the path.
      ...(libraries && { cwd: libraries }),
      env: withPath([libraries, vcRuntime(this.runtimeDir)])
    })
    const server: Server = { child, url: `http://127.0.0.1:${port}${path}`, device: null, requests: 0, retired: false }
    const note = join(this.runtimeDir, `.run/whisper-${child.pid}.pid`)
    const report = (): void => this.on.pids([...this.children].flatMap((c) => c.pid ?? []))
    let log = ''
    let gone: string | null = null
    child.stderr.setEncoding('utf8').on('data', (d: string) => { if (log.length < 20000) log += d })
    child.once('error', (e) => { gone = e.message })
    child.once('exit', (code) => {
      gone ??= `whisper-server exited with code ${code}`
      this.children.delete(child)
      rmSync(note, { force: true })
      if (this.server === server) this.server = null
      report()
    })
    if (child.pid !== undefined) {
      this.children.add(child)
      report()
      mkdirSync(join(this.runtimeDir, '.run'), { recursive: true })
      writeFileSync(note, String(process.pid))
    }
    allowed?.catch((e: Error) => {
      gone ??= e.message
      child.kill()
    })
    // The model may sit on a hard disk: the first load after a reboot can take a while.
    for (const deadline = Date.now() + 120_000; Date.now() < deadline; ) {
      if (gone) throw new Error(gone)
      try {
        const r = await fetch(`${server.url}/`, { signal: AbortSignal.timeout(1000) })
        await r.arrayBuffer()
        // The log line was written before the port opened, but it may still be in the pipe.
        for (let i = 0; i < 20 && !deviceFromLog(log); i++) await new Promise((ok) => setTimeout(ok, 25))
        server.device = deviceFromLog(log)
        return server
      } catch {
        await new Promise((ok) => setTimeout(ok, 25))
      }
    }
    child.kill()
    throw new Error('whisper-server did not become ready')
  }

  async transcribe(pcm: Float32Array, o: { language: string; prompt: string; signal: AbortSignal }): Promise<SttResult> {
    await this.ready()
    const t0 = performance.now()
    const first = this.server
    try {
      if (!first) throw new Error('whisper-server stopped')
      return await this.request(first, pcm, o, t0)
    } catch (e) {
      // A server that died in the middle of a request, for example after a driver reset, gets one more try.
      if (o.signal.aborted || (this.server && this.server === first)) throw e
      if (first?.device === 'cuda' && !this.server) this.crashed = true
      await this.ready()
      if (!this.server) throw e
      return await this.request(this.server, pcm, o, t0)
    }
  }

  private async request(server: Server, pcm: Float32Array, o: { language: string; prompt: string; signal: AbortSignal }, t0: number): Promise<SttResult> {
    const form = new FormData()
    form.append('file', new Blob([encodeWav(pcm)]), 'a.wav')
    form.append('response_format', 'verbose_json')
    form.append('language', o.language)
    form.append('prompt', o.prompt)
    form.append('temperature', '0')
    form.append('temperature_inc', '0')
    form.append('no_timestamps', 'true')
    // Otherwise the server runs the encoder a second time, only to report how sure it is of the language.
    form.append('no_language_probabilities', 'true')
    form.append('audio_ctx', String(audioContextFor(pcm.length)))
    server.requests++
    try {
      const res = await fetch(`${server.url}/inference`, { method: 'POST', body: form, signal: AbortSignal.any([o.signal, AbortSignal.timeout(90_000)]) })
      const json = (await res.json()) as VerboseJson
      if (!res.ok || json.error) throw new Error(json.error ?? `whisper-server HTTP ${res.status}`)
      const segments = (json.segments ?? []).map((s) => ({ text: s.text, noSpeechProb: s.no_speech_prob ?? 0, avgLogprob: s.avg_logprob ?? 0, lastWordProb: lastWordProb(s.words ?? []) }))
      return { segments, ms: performance.now() - t0 }
    } finally {
      server.requests--
      if (server.retired) this.retire(server)
    }
  }

  stop(): void {
    this.generation++
    clearTimeout(this.retry)
    this.retries = 0
    this.crashed = false
    this.server = null
    this.starting = null
    for (const child of this.children) child.kill()
  }
}
