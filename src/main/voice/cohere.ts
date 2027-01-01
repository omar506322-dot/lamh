/**
 * Cohere Transcribe 2.0 nano through transcribe.cpp, inside the speech process. It understands spoken Arabic dialects
 * and Arabic mixed with English far better than Whisper and is small enough for the processor (AUDIO-ENGINE.md).
 */
import { existsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { RATE, rmsOf } from './segmenter'
import { type Stt, type SttBackend, type SttResult, vcRuntime } from './stt'

export const COHERE_MODEL = 'models/cohere-transcribe-2.0-nano-Q8_0.gguf'
/** Its big sister hears a sixth of the remaining mistakes less, but only a graphics card runs it fast enough. */
export const COHERE_LARGE = 'models/cohere-transcribe-2.0-Q5_K_M.gguf'

/** The part of the transcribe-cpp package that is used here. */
interface Session { run(pcm: Float32Array, o: object): Promise<{ text: string }>; dispose(): void }
interface Device { kind: string; deviceType: string; memoryFree: number }
interface Model { createSession(o: { nThreads: number }): Session; readonly device: Device; dispose(): void }
export interface TranscribeCpp {
  TranscribeModel: { load(path: string, o: { backend: string; device?: Device }): Promise<Model> }
  getAvailableBackendsAsync(): Promise<Device[]>
}

const native = (runtimeDir: string): string => join(runtimeDir, 'transcribe/transcribe-native-windows-x86_64-cpu-vulkan/transcribe.dll')
export const hasCohere = (runtimeDir: string): boolean => existsSync(native(runtimeDir)) && existsSync(join(runtimeDir, COHERE_MODEL))

async function load(runtimeDir: string): Promise<TranscribeCpp> {
  process.env['TRANSCRIBE_LIBRARY'] = native(runtimeDir)
  const vc = vcRuntime(runtimeDir)
  // Windows looks into its own folder first, so a newer copy there is not replaced.
  if (vc && !process.env['PATH']?.includes(vc)) process.env['PATH'] = `${process.env['PATH'] ?? ''};${vc}`
  // The name is a variable because the package is optional while developing: without it Whisper listens.
  const name = 'transcribe-cpp'
  return (await import(/* @vite-ignore */ name)) as TranscribeCpp
}

/** The model takes 560 MB of the graphics card. Beyond that some room is left, or Windows moves video memory to the disk. */
const ROOM_MB = 1500
/** What the large model takes, and what the language model still wants to have when it is not loaded yet. */
const LARGE_MB = 1900
const SMALL_MB = 600
export const BRAIN_MB = 5300
export const SPARE_MB = 900
/** An answer this fast is never worth trading for a worse one. */
const QUICK_MS = 300
/** Below this the card is needed by something else, and the processor takes over again. */
const FULL_MB = 500
/** The card has to beat the processor this often before it answers: its first runs compile programs and take seconds. */
const TRIALS = 3
const CHECK_MS = 60_000
/** Quieter than any microphone: the model writes a sentence for perfect silence. */
const NOTHING = 0.0002

export interface CohereOptions {
  /** false: the processor only, for example after a crash of the graphics driver. */
  graphics?: boolean
  threads?: number
  onReady?(b: SttBackend): void
  /** Video memory in MB that the large model has to leave to the others. */
  reserved?(): number
  hasLarge?(): boolean
  library?: () => Promise<TranscribeCpp>
}

interface Engine { model: Model; session: Session; last: Promise<unknown>; large: boolean }

/**
 * Starts on the processor, which works on every PC, and moves to the graphics card once that has proven to be faster
 * with real speech. The processor's copy stays: when the card fails or fills up, the next answer comes from there.
 */
export class CohereStt implements Stt {
  private lib: TranscribeCpp | null = null
  private cpu: Engine | null = null
  private gpu: Engine | null = null
  private testing = false
  private wins = 0
  private losses = 0
  /** The large model was too slow for this card, or did not start. */
  private noLarge = false
  private generation = 0
  private timer: ReturnType<typeof setInterval> | undefined
  private starting: Promise<void> | null = null

  constructor(private readonly runtimeDir: string, private readonly o: CohereOptions = {}) {}

  get backend(): SttBackend | null { return !this.cpu ? null : this.gpuLeads ? 'gpu' : 'cpu' }
  private get gpuLeads(): boolean { return this.gpu !== null && this.wins >= TRIALS }

  ready(): Promise<void> {
    return (this.starting ??= this.start().catch((e: unknown) => {
      this.starting = null
      throw e
    }))
  }

  private async open(o: { backend: string; device?: Device }, large = false): Promise<Engine> {
    const model = await this.lib!.TranscribeModel.load(join(this.runtimeDir, large ? COHERE_LARGE : COHERE_MODEL), o)
    // Half of the logical processors are the real ones; the rest of the PC wants to run too.
    return { model, session: model.createSession({ nThreads: this.o.threads ?? Math.min(6, Math.max(2, availableParallelism() >> 1)) }), last: Promise.resolve(), large }
  }

  private async start(): Promise<void> {
    const { generation } = this
    this.lib = await (this.o.library ?? (() => load(this.runtimeDir)))()
    const cpu = await this.open({ backend: 'cpu' })
    // The first request reads the model from the disk; nobody should have to wait for that.
    await warm(cpu)
    if (this.generation !== generation) return close(cpu)
    this.cpu = cpu
    this.o.onReady?.('cpu')
    if (this.o.graphics === false) return
    void this.look()
    this.timer = setInterval(() => void this.look(), CHECK_MS)
    this.timer.unref()
  }

  /** Takes the graphics card when it has room, and gives it back when something else needs it. */
  private async look(): Promise<void> {
    const { generation, gpu } = this
    if (gpu && gpu.model.device.memoryFree / 1e6 < FULL_MB) return this.leaveCard()
    const better = !this.noLarge && (this.o.hasLarge ?? (() => existsSync(join(this.runtimeDir, COHERE_LARGE))))()
    if (gpu && (gpu.large || !better || !this.gpuLeads)) return
    // A card that was slower three times stays slower; a weak one shares the processor's memory anyway.
    if (!gpu && this.losses >= TRIALS) return
    let large = false
    try {
      const device = (await this.lib!.getAvailableBackendsAsync()).find((d) => d.kind === 'vulkan' && d.deviceType === 'gpu')
      if (!device || this.generation !== generation) return
      const free = device.memoryFree / 1e6 + (gpu ? SMALL_MB : 0)
      large = better && free >= LARGE_MB + (this.o.reserved?.() ?? BRAIN_MB)
      if (!large && (gpu || free < ROOM_MB)) return
      const next = await this.open({ backend: 'vulkan', device }, large)
      // The small one went on answering while the large one was read from the disk.
      if (large) {
        await warm(next)
        // It takes the place of one that has proven itself, so it shows its speed before it answers anybody.
        const from = performance.now()
        await warm(next)
        if (performance.now() - from > QUICK_MS) this.noLarge = true
      }
      if (this.generation !== generation || this.gpu !== gpu || (large && this.noLarge)) return close(next)
      if (gpu) void close(gpu)
      // Whoever follows a small one on the same card does not have to prove the card again.
      else this.wins = 0
      this.gpu = next
    } catch {
      if (large) this.noLarge = true
      else this.losses++
    }
  }

  private leaveCard(): void {
    const { gpu } = this
    const led = this.gpuLeads
    this.gpu = null
    this.wins = 0
    if (gpu) void close(gpu)
    if (led) this.o.onReady?.('cpu')
  }

  /** One request at a time for each engine. */
  private run(engine: Engine, pcm: Float32Array, language: string, signal?: AbortSignal): Promise<{ text: string; ms: number }> {
    const mine = engine.last.then(async () => {
      signal?.throwIfAborted()
      const t0 = performance.now()
      const { text } = await engine.session.run(pcm, { language, transcriptStyle: 'verbatim', ...(signal && { signal }) })
      return { text: text.trim(), ms: performance.now() - t0 }
    })
    engine.last = mine.catch(() => undefined)
    return mine
  }

  /** The card hears the same words as the processor, without anybody waiting for it. */
  private async trial(pcm: Float32Array, language: string, processorMs: number): Promise<void> {
    const { gpu } = this
    if (!gpu || this.testing) return
    this.testing = true
    try {
      const { ms } = await this.run(gpu, pcm, language)
      if (this.gpu !== gpu) return
      if (ms < Math.max(processorMs * 0.8, gpu.large ? QUICK_MS : 0)) {
        if (++this.wins === TRIALS) this.o.onReady?.('gpu')
      } else if (++this.losses >= TRIALS * 2) {
        if (gpu.large) { this.noLarge = true; this.losses = 0 }
        this.leaveCard()
      }
    } catch {
      this.losses = TRIALS
      if (this.gpu === gpu) this.leaveCard()
    } finally {
      this.testing = false
    }
  }

  async transcribe(pcm: Float32Array, o: { language: string; prompt: string; signal: AbortSignal }): Promise<SttResult> {
    if (rmsOf(pcm) < NOTHING) return { segments: [], ms: 0 }
    await this.ready()
    // The model does not say how sure it is. 0 for the last word: it counts once it was heard twice or followed by silence.
    const result = ({ text, ms }: { text: string; ms: number }): SttResult => ({ segments: text ? [{ text, noSpeechProb: 0, avgLogprob: 0, lastWordProb: 0 }] : [], ms })
    const { gpu } = this
    if (gpu && this.gpuLeads) {
      try {
        return result(await this.run(gpu, pcm, o.language, o.signal))
      } catch (e) {
        if (o.signal.aborted) throw e
        this.losses = TRIALS
        if (this.gpu === gpu) this.leaveCard()
      }
    }
    if (!this.cpu) throw new Error('stopped')
    const heard = await this.run(this.cpu, pcm, o.language, o.signal)
    void this.trial(pcm, o.language, heard.ms)
    return result(heard)
  }

  stop(): void {
    this.generation++
    clearInterval(this.timer)
    const open = [this.cpu, this.gpu]
    this.cpu = this.gpu = this.starting = null
    this.wins = this.losses = 0
    for (const engine of open) if (engine) void close(engine)
  }
}

/** The first run reads the file and compiles the programs of the card. */
const warm = (e: Engine): Promise<unknown> => e.session.run(new Float32Array(RATE).map(() => (Math.random() - 0.5) * 0.02), { language: 'ar' }).catch(() => undefined)

/** The library must not lose a model that is still working. */
async function close(engine: Engine): Promise<void> {
  await engine.last
  engine.session.dispose()
  engine.model.dispose()
}

/** Uses the first recogniser that starts, and stays with it. */
export class FirstWorking implements Stt {
  private current: Stt
  private starting: Promise<void> | null = null

  constructor(private readonly rest: Stt[], private readonly gaveUp: (e: unknown) => void) {
    const first = rest.shift()
    if (!first) throw new Error('speech recognition is not installed')
    this.current = first
  }

  get backend(): SttBackend | null { return this.current.backend }

  ready(): Promise<void> {
    if (this.current.backend) return this.current.ready()
    this.starting ??= this.start().finally(() => { this.starting = null })
    return this.starting
  }

  private async start(): Promise<void> {
    for (;;) {
      try {
        return await this.current.ready()
      } catch (e) {
        const next = this.rest.shift()
        if (!next) throw e
        this.gaveUp(e)
        this.current.stop()
        this.current = next
      }
    }
  }

  async transcribe(pcm: Float32Array, o: { language: string; prompt: string; signal: AbortSignal }): Promise<SttResult> {
    await this.ready()
    return this.current.transcribe(pcm, o)
  }

  stop(): void { this.current.stop() }
}
