/** Local voices through sherpa-onnx: Supertonic 3 (reads Arabic text) and Piper kareem (needs phonemes, see g2p.ts). */
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { toCodepoints } from './g2p'

export interface Speech { pcm: Float32Array; sampleRate: number }
export interface Tts {
  synth(text: string, o: { voice: string; speed: number }): Promise<Speech>
  /** Loads the voice ahead of the first sentence. */
  warm(voice: string): Promise<void>
}

export interface SherpaModule {
  Vad: new (config: object, bufferSeconds: number) => {
    acceptWaveform(x: Float32Array): void
    isDetected(): boolean
    isEmpty(): boolean
    pop(): void
    reset(): void
  }
  OfflineTts: { createAsync(config: object): Promise<OfflineTts> }
}
interface OfflineTts {
  sampleRate: number
  generateAsync(o: object): Promise<{ samples: Float32Array; sampleRate: number }>
}

/** Electron forbids external array buffers, hence enableExternalBuffer: false everywhere. */
export const loadSherpa = (): SherpaModule => createRequire(import.meta.url)('sherpa-onnx-node') as SherpaModule

/** The ids used in the settings: "supertonic:<speaker>" and "kareem". */
export const VOICES: readonly string[] = [...Array.from({ length: 10 }, (_, i) => `supertonic:${i}`), 'kareem']
export const DEFAULT_VOICE = 'supertonic:0'

const KAREEM = 'tts/vits-piper-ar_JO-kareem-medium'
const SUPERTONIC = 'tts/sherpa-onnx-supertonic-3-tts-int8-2026-05-11'

export class SherpaTts implements Tts {
  private readonly loaded = new Map<'kareem' | 'supertonic', Promise<OfflineTts>>()

  constructor(private readonly runtimeDir: string, private readonly sherpa: SherpaModule) {}

  private engine(voice: string): Promise<OfflineTts> {
    const kind = voice === 'kareem' ? 'kareem' : 'supertonic'
    let p = this.loaded.get(kind)
    if (!p) {
      const f = (dir: string, file: string): string => {
        const path = join(this.runtimeDir, dir, file)
        if (!existsSync(path)) throw new Error(`voice file is missing: ${path}`)
        return path
      }
      const model =
        kind === 'kareem'
          ? { vits: { model: f(KAREEM, 'ar_JO-kareem-medium.onnx'), tokens: f(KAREEM, 'tokens.txt') }, numThreads: 2 }
          : {
              supertonic: {
                durationPredictor: f(SUPERTONIC, 'duration_predictor.int8.onnx'),
                textEncoder: f(SUPERTONIC, 'text_encoder.int8.onnx'),
                vectorEstimator: f(SUPERTONIC, 'vector_estimator.int8.onnx'),
                vocoder: f(SUPERTONIC, 'vocoder.int8.onnx'),
                ttsJson: f(SUPERTONIC, 'tts.json'),
                unicodeIndexer: f(SUPERTONIC, 'unicode_indexer.bin'),
                voiceStyle: f(SUPERTONIC, 'voice.bin')
              },
              numThreads: 4
            }
      p = this.sherpa.OfflineTts.createAsync({ model: { ...model, provider: 'cpu' }, maxNumSentences: 1 })
      p.catch(() => this.loaded.delete(kind))
      this.loaded.set(kind, p)
    }
    return p
  }

  async warm(voice: string): Promise<void> {
    await this.synth('جاهز', { voice, speed: 1 })
  }

  async synth(text: string, o: { voice: string; speed: number }): Promise<Speech> {
    const tts = await this.engine(o.voice)
    const kareem = o.voice === 'kareem'
    const sid = kareem ? 0 : Number(o.voice.split(':')[1]) || 0
    const generationConfig = kareem
      ? { sid: 0, speed: o.speed, phonemeCodepoints: [toCodepoints(text)] }
      : { sid, speed: o.speed, numSteps: 5, extra: { lang: /[\u0600-\u06ff]/.test(text) ? 'ar' : 'en' } }
    const a = await tts.generateAsync({ text: kareem ? '' : text, sid, speed: o.speed, enableExternalBuffer: false, generationConfig })
    return { pcm: trimSilence(a.samples, a.sampleRate), sampleRate: a.sampleRate }
  }
}

/** Voices pad each sentence with silence; trimming the lead makes the reply start sooner. */
export function trimSilence(x: Float32Array, rate: number): Float32Array {
  const quiet = 0.004
  let a = 0
  let b = x.length
  while (a < b && Math.abs(x[a]!) < quiet) a++
  while (b > a && Math.abs(x[b - 1]!) < quiet) b--
  return x.slice(Math.max(0, a - Math.round(rate * 0.01)), Math.min(x.length, b + Math.round(rate * 0.12)))
}
