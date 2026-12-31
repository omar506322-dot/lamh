/** Turn taking on top of a frame-level voice detector. Pure: time is counted in samples, never read from a clock. */

export const RATE = 16000
/** Silero works on 512-sample windows at 16 kHz: 32 ms. */
export const WINDOW = 512
const WINDOW_MS = (WINDOW / RATE) * 1000

export interface SegmenterOptions {
  /** Audio kept from before the detector fired, so the first syllable is never clipped. */
  preRollMs: number
  /** Speech needed to open a turn while nothing is playing; quiet windows count against it. */
  minSpeechMs: number
  /** The same while the assistant is talking: longer, because residual echo comes in short bursts. */
  minSpeechPlayingMs: number
  /** Silence that ends a turn. */
  hangoverMs: number
  /** The same once the words are known and can end a sentence. */
  hangoverSettledMs: number
  /** Silence allowed when the words so far cannot end a sentence ("افتح بلندر و…"). */
  hangoverOpenMs: number
  /** Silence after which it is worth transcribing ahead. */
  pauseMs: number
  maxTurnMs: number
}

export const SEGMENTER_DEFAULTS: SegmenterOptions = {
  preRollMs: 480,
  minSpeechMs: 64,
  minSpeechPlayingMs: 160,
  hangoverMs: 640,
  hangoverSettledMs: 480,
  hangoverOpenMs: 1400,
  pauseMs: 96,
  maxTurnMs: 28000
}

export type SegmentEvent =
  /** `bargeIn` when the assistant was audible. `onsetMsAgo` says how long ago the speech really began. */
  | { type: 'start'; bargeIn: boolean; onsetMsAgo: number }
  /** The first quiet moment inside a turn: a good time to transcribe ahead of the turn's end. */
  | { type: 'pause' }
  | { type: 'end'; voicedMs: number; rms: number; reason: 'silence' | 'length' | 'stopped' }

export function rmsOf(x: Float32Array): number {
  let e = 0
  for (const s of x) e += s * s
  return Math.sqrt(e / Math.max(1, x.length))
}

export class Segmenter {
  private readonly o: SegmenterOptions
  private pre: Float32Array[] = []
  private turn: Float32Array[] = []
  private run = 0
  private silence = 0
  private voiced = 0
  private voicedEnergy = 0
  private paused = false
  private speaking = false
  private playing = false
  /** Level of our own voice that survives echo cancellation. */
  private echoFloor = 0.003
  /** Set by the owner from the latest partial transcript. */
  openEnded = false
  /** Set by the owner when everything said so far has been transcribed; more speech clears it. */
  settled = false

  constructor(options: Partial<SegmenterOptions> = {}) {
    this.o = { ...SEGMENTER_DEFAULTS, ...options }
  }

  get active(): boolean { return this.speaking }
  /** Speech so far has been followed by at least this much silence. */
  get silenceMs(): number { return this.silence * WINDOW_MS }

  setPlaying(on: boolean): void {
    if (on && !this.playing) this.echoFloor = 0.003
    this.playing = on
  }

  /** Everything heard in this turn, including the pre-roll. */
  audio(): Float32Array {
    const out = new Float32Array(this.turn.length * WINDOW)
    this.turn.forEach((w, i) => out.set(w, i * WINDOW))
    return out
  }

  get turnMs(): number { return this.turn.length * WINDOW_MS }

  push(window: Float32Array, speech: boolean): SegmentEvent[] {
    if (this.speaking) return this.inTurn(window, speech)
    const level = rmsOf(window)
    // While we are talking, the microphone also carries what is left of our own voice. A person speaking over it is
    // clearly louder than that residue; the floor follows the residue.
    const loud = !this.playing || level > Math.max(0.01, this.echoFloor * 2.5)
    if (this.playing && !loud) this.echoFloor += (level - this.echoFloor) * (level > this.echoFloor ? 0.3 : 0.05)
    this.pre.push(window)
    if (speech && loud) {
      this.run++
      this.voicedEnergy += level * level
    } else if (this.run > 0) {
      // Counting down instead of restarting: the closed consonants inside "وقف" are short gaps, not the end of speech.
      this.voicedEnergy -= this.voicedEnergy / this.run
      this.run--
    }
    const need = this.playing ? this.o.minSpeechPlayingMs : this.o.minSpeechMs
    if (this.run * WINDOW_MS < need) {
      const keep = Math.ceil(this.o.preRollMs / WINDOW_MS) + this.run
      if (this.pre.length > keep) this.pre.splice(0, this.pre.length - keep)
      return []
    }
    this.speaking = true
    this.turn = this.pre
    this.pre = []
    this.voiced = this.run
    this.silence = 0
    this.paused = false
    this.openEnded = false
    this.settled = false
    const start: SegmentEvent = { type: 'start', bargeIn: this.playing, onsetMsAgo: this.run * WINDOW_MS }
    this.run = 0
    return [start]
  }

  private inTurn(window: Float32Array, speech: boolean): SegmentEvent[] {
    this.turn.push(window)
    if (speech) {
      const level = rmsOf(window)
      this.voiced++
      this.voicedEnergy += level * level
      this.silence = 0
      this.paused = false
      this.settled = false
    } else this.silence++
    if (this.turnMs >= this.o.maxTurnMs) return [this.finish('length')]
    if (this.silenceMs >= (this.openEnded ? this.o.hangoverOpenMs : this.settled ? this.o.hangoverSettledMs : this.o.hangoverMs)) return [this.finish('silence')]
    if (!this.paused && this.silenceMs >= this.o.pauseMs) {
      this.paused = true
      return [{ type: 'pause' }]
    }
    return []
  }

  /** Ends the turn now, e.g. when the microphone is muted. The audio stays readable until the next turn. */
  finish(reason: 'silence' | 'length' | 'stopped'): SegmentEvent {
    const end: SegmentEvent = { type: 'end', voicedMs: this.voiced * WINDOW_MS, rms: Math.sqrt(this.voicedEnergy / Math.max(1, this.voiced)), reason }
    this.speaking = false
    this.pre = []
    this.run = 0
    this.voicedEnergy = 0
    return end
  }
}
