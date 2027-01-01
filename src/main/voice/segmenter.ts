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
  /** The same while other programs play sound: a video must not open a turn with one short burst that leaks through. */
  minSpeechBackgroundMs: number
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
  minSpeechBackgroundMs: 128,
  hangoverMs: 640,
  hangoverSettledMs: 480,
  hangoverOpenMs: 1400,
  pauseMs: 96,
  maxTurnMs: 28000
}

/** What other programs play counts as sound in the room from this level on, on the 0..1 scale of the volume mixer. */
export const PC_AUDIBLE = 0.02
/** The microphone hears a video later than Windows meters it: echo removal alone holds its signal back by 170 ms. */
const PC_TAIL_MS = 800
/** How long the level of what leaks through is learnt when a program starts to play; nobody opens a turn meanwhile. */
const PC_LEARN_MS = 256
/** Quieter than this, a voice over a playing PC is not taken for the user. */
const NEAR = 0.006
/**
 * What leaks through is learnt from the microphone, and the user may be talking right then: a game that makes a sound
 * as a sentence begins must not teach the floor the user's own voice. It never rises above this part of it.
 */
const LEAK_OF_USER = 0.25
/** The same before the user has been heard for the first time, once the leak has been measured without a voice in it. */
const LEAK_UNKNOWN = 0.012
/** So much music or noise of a game, in windows without speech, measures the leak. A video that only talks never does. */
const LEAK_WINDOWS = 8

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
  /** Milliseconds for which other programs still count as playing, and for which they have been. */
  private pcFor = 0
  private pcSince = 0
  /** Level at which their sound arrives in the microphone after echo removal. */
  private pcFloor = 0
  /** Windows without speech since their sound began. */
  private pcPlain = 0
  /** How loud the user usually is, 0 while nobody knows. Set by the owner. */
  userLevel = 0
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

  /** How loud the other programs of this PC are now, 0..1. Not telling it means that they are silent. */
  setPcSound(level: number): void {
    if (level >= PC_AUDIBLE) this.pcFor = PC_TAIL_MS
  }

  /** Other programs are playing, or were a moment ago. */
  get pcPlaying(): boolean { return this.pcFor > 0 }

  /** The last turn was the PC and not the user: from now on a voice has to be louder than that. */
  wasPc(rms: number): void { this.pcFloor = Math.max(this.pcFloor, rms) }

  /** The windows of this turn, oldest first, including the pre-roll. */
  get recorded(): readonly Float32Array[] { return this.turn }

  /** Everything heard in this turn, including the pre-roll. */
  audio(): Float32Array {
    const out = new Float32Array(this.turn.length * WINDOW)
    this.turn.forEach((w, i) => out.set(w, i * WINDOW))
    return out
  }

  get turnMs(): number { return this.turn.length * WINDOW_MS }

  push(window: Float32Array, speech: boolean): SegmentEvent[] {
    const level = rmsOf(window)
    const pc = this.pcPlaying
    if (pc) {
      this.pcFor -= WINDOW_MS
      this.pcSince += WINDOW_MS
      if (!speech) this.pcPlain++
    } else this.pcSince = this.pcFloor = this.pcPlain = 0
    if (this.speaking) return this.inTurn(window, level, speech && this.isUser(level, pc))
    // While something plays, the microphone also carries what is left of it. A person speaking over it is clearly louder
    // than that residue; the floors follow the residue.
    const overUs = !this.playing || level > Math.max(0.01, this.echoFloor * 2.5)
    const learning = pc && this.pcSince <= PC_LEARN_MS
    const most = this.userLevel ? this.userLevel * LEAK_OF_USER : this.pcPlain >= LEAK_WINDOWS && speech ? LEAK_UNKNOWN : Infinity
    const overPc = !pc || level > Math.max(NEAR, this.pcFloor * 2.5, learning ? most * 2.5 : 0)
    if (this.playing && !overUs) this.echoFloor += (level - this.echoFloor) * (level > this.echoFloor ? 0.3 : 0.05)
    // Falls slowly: a video pauses between its sentences and goes on just as loud.
    else if (pc && !overPc) this.pcFloor = level > this.pcFloor ? Math.max(this.pcFloor, Math.min(most, this.pcFloor + (level - this.pcFloor) * 0.3)) : this.pcFloor + (level - this.pcFloor) * 0.005
    this.pre.push(window)
    if (speech && overUs && overPc) {
      this.run++
      this.voicedEnergy += level * level
    } else if (this.run > 0) {
      // Counting down instead of restarting: the closed consonants inside "وقف" are short gaps, not the end of speech.
      this.voicedEnergy -= this.voicedEnergy / this.run
      this.run--
    }
    const need = this.playing ? this.o.minSpeechPlayingMs : pc ? this.o.minSpeechBackgroundMs : this.o.minSpeechMs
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

  /** A video that goes on after the user has finished must not keep the turn open. */
  private isUser(level: number, pc: boolean): boolean {
    return !pc || (level > this.pcFloor * 1.5 && level > 0.2 * Math.sqrt(this.voicedEnergy / Math.max(1, this.voiced)))
  }

  private inTurn(window: Float32Array, level: number, speech: boolean): SegmentEvent[] {
    this.turn.push(window)
    if (speech) {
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
