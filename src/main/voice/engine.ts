/**
 * Entry of the speech process. It owns the voice detector, the synthesiser and whisper-server, so neither a slow
 * inference nor a crash inside a native library can touch the main process.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { BRAIN_MB, CohereStt, FirstWorking, hasCohere, SPARE_MB } from './cohere'
import { VoicePipeline } from './pipeline'
import type { EngineConfig, FromEngine, ToEngine } from './protocol'
import { RATE, WINDOW } from './segmenter'
import { freeVideoMemory, hasWhisper, type Stt, type SttBackend, WhisperServer } from './stt'
import { loadSherpa, type SherpaModule, SherpaTts } from './tts'

/**
 * Whisper holds over 1 GB of video memory. When nobody has talked for this long and a game, Blender or Unreal has filled
 * the card, they get it back; otherwise the model stays, because loading it again is what the first sentence waits for.
 */
const UNLOAD_AFTER_MS = 5 * 60_000
const FULL_MB = 1500

interface ParentPort { postMessage(m: unknown): void; on(name: 'message', fn: (e: { data: unknown }) => void): void }
const port = (process as unknown as { parentPort?: ParentPort }).parentPort
const send = (m: FromEngine): void => {
  if (port) port.postMessage(m)
  else process.send?.(m)
}

/** One detector per sensitivity: the threshold is fixed when sherpa creates it. The lowest setting still hears a normal voice. */
export function createDetector(sherpa: SherpaModule, model: string, sensitivity: number): (w: Float32Array) => boolean {
  const vad = new sherpa.Vad(
    {
      sileroVad: { model, threshold: sensitivity < 0.5 ? 0.6 - 0.2 * sensitivity : 0.75 - 0.5 * sensitivity, minSpeechDuration: 0.03, minSilenceDuration: 0.06, windowSize: WINDOW, maxSpeechDuration: 3600 },
      sampleRate: RATE,
      numThreads: 1,
      provider: 'cpu'
    },
    60
  )
  return (w) => {
    vad.acceptWaveform(w)
    // Only the live flag is used; finished segments would otherwise pile up.
    while (!vad.isEmpty()) vad.pop()
    return vad.isDetected()
  }
}

class Engine {
  private readonly texts = new Map<number, { push(d: string): void; end(): void }>()
  private lastUse = Date.now()
  private readonly questions = new Map<number, (text: string | null) => void>()
  private asked = 0
  private readonly sherpa: SherpaModule
  private detect: (w: Float32Array) => boolean
  readonly pipeline: VoicePipeline
  readonly tts: SherpaTts

  constructor(private readonly runtimeDir: string, private config: EngineConfig, readonly stt: Stt) {
    const sherpa = loadSherpa()
    this.sherpa = sherpa
    this.detect = createDetector(sherpa, this.vadModel, config.sensitivity)
    this.tts = new SherpaTts(runtimeDir, sherpa)
    this.pipeline = new VoicePipeline({
      detect: (w) => this.detect(w),
      stt: this.stt,
      tts: this.tts,
      emit: (e) => {
        if (e.type === 'speech_start' || e.type === 'final') this.lastUse = Date.now()
        send({ t: 'event', e })
      },
      play: (chunk) => send({ t: 'play', chunk }),
      flush: () => send({ t: 'flush' }),
      exact: (pcm) => new Promise((ok) => {
        const id = ++this.asked
        this.questions.set(id, ok)
        send({ t: 'exact', id, pcm })
      }),
      config: () => this.config
    })
    setInterval(() => void this.makeRoom(), 60_000).unref()
  }

  private async makeRoom(): Promise<void> {
    const idle = (): boolean => this.stt.backend === 'cuda' && Date.now() - this.lastUse > UNLOAD_AFTER_MS
    // Without an answer from the driver nothing is known, and the model stays.
    if (idle() && ((await freeVideoMemory()) ?? FULL_MB) < FULL_MB && idle()) this.stt.stop()
  }

  private get vadModel(): string {
    const path = join(this.runtimeDir, 'models/silero_vad.onnx')
    if (!existsSync(path)) throw new Error('voice detector model is not installed')
    return path
  }

  get brainLoaded(): boolean { return this.config.brainLoaded === true }

  configure(config: EngineConfig): void {
    if (config.sensitivity !== this.config.sensitivity) this.detect = createDetector(this.sherpa, this.vadModel, config.sensitivity)
    if (config.speakReplies && (!this.config.speakReplies || config.voice !== this.config.voice)) this.tts.warm(config.voice).catch(() => undefined)
    this.config = config
  }

  answer(id: number, text: string | null): void {
    this.questions.get(id)?.(text)
    this.questions.delete(id)
  }

  say(id: number, delta: string | undefined, end: boolean | undefined): void {
    let text = this.texts.get(id)
    if (!text) {
      const parts: string[] = []
      let done = false
      let wake = (): void => undefined
      text = {
        push: (d) => { parts.push(d); wake() },
        end: () => { done = true; this.texts.delete(id); wake() }
      }
      this.texts.set(id, text)
      const stream = async function* (): AsyncGenerator<string> {
        for (;;) {
          while (parts.length) yield parts.shift()!
          if (done) return
          await new Promise<void>((ok) => { wake = ok })
        }
      }
      void this.pipeline.say(stream()).then(({ interrupted }) => send({ t: 'said', id, interrupted }))
    }
    if (delta) text.push(delta)
    if (end) text.end()
  }
}

let engine: Engine | null = null
let stt: Stt | null = null
/** What arrived before the engine was there to take it: the first words are said while everything still loads. */
const early: ToEngine[] = []

async function handle(m: ToEngine): Promise<void> {
  if (m.t === 'init') {
    try {
      let spawned = (): void => undefined
      const running = new Promise<void>((ok) => { spawned = ok })
      const backend = (b: SttBackend, reason?: string): void => {
        engine?.pipeline.recogniserChanged()
        send({ t: 'backend', backend: b, ...(reason ? { reason } : {}) })
      }
      const list: Stt[] = []
      // A crash inside the native library ends this process; the next one does without the graphics card, and the one after that without the library.
      if (hasCohere(m.runtimeDir) && (m.crashes < 2 || !hasWhisper(m.runtimeDir))) list.push(new CohereStt(m.runtimeDir, { onReady: backend, graphics: m.crashes === 0, reserved: () => (engine?.brainLoaded ? SPARE_MB : BRAIN_MB) }))
      if (hasWhisper(m.runtimeDir)) {
        list.push(new WhisperServer(m.runtimeDir, {
          backend,
          pids(pids) {
            send({ t: 'whisper', pids })
            spawned()
          }
        }))
      }
      stt = new FirstWorking(list, (e) => console.error('speech recogniser:', e instanceof Error ? e.message : e))
      // The slowest part goes first. Loading the detector's native library then blocks only this process.
      const ready = stt.ready()
      ready.catch(() => undefined)
      await Promise.race([running, ready, new Promise((ok) => setTimeout(ok, 100))])
      engine = new Engine(m.runtimeDir, m.config, stt)
      for (const waiting of early.splice(0)) await handle(waiting)
      if (m.config.speakReplies) engine.tts.warm(m.config.voice).catch(() => undefined)
      await ready
      send({ t: 'ready', backend: stt.backend ?? 'cpu' })
    } catch (e) {
      send({ t: 'failed', message: e instanceof Error ? e.message : String(e) })
    }
    return
  }
  // Leaving through exit() lets the exit hook stop whisper-server; a kill from outside would orphan it.
  if (m.t === 'shutdown') process.exit(0)
  if (!engine) return void early.push(m)
  if (m.t === 'mic') engine.pipeline.pushMic(m.frame)
  else if (m.t === 'config') engine.configure(m.config)
  else if (m.t === 'say') engine.say(m.id, m.delta, m.end)
  else if (m.t === 'pcSound') engine.pipeline.setPcSound(m.level)
  else if (m.t === 'exact') engine.answer(m.id, m.text)
  else if (m.t === 'stopSpeaking') engine.pipeline.stopSpeaking()
  else if (m.t === 'stopListening') engine.pipeline.stopListening()
  else engine.pipeline.onPlayback(m.e)
}

if (port) port.on('message', (e) => void handle(e.data as ToEngine))
else if (process.send) {
  process.on('message', (m) => void handle(m as ToEngine))
  process.on('disconnect', () => process.exit(0))
}
process.on('exit', () => stt?.stop())
