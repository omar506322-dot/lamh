/**
 * The local conversation loop: microphone windows in, VoiceEvents and speech out.
 * Detector, recogniser and voice are injected, so every timing and barge-in rule is testable without models.
 */
import type { VoiceEvent } from '@shared/contracts'
import { RATE, type SegmentEvent, Segmenter, type SegmenterOptions, WINDOW } from './segmenter'
import { plausible } from './exact'
import { toSpeakable } from './speakable'
import type { Stt, SttResult } from './stt'
import { buildPrompt } from './stt'
import { echoSimilarity, isInterruption, judge, looksUnfinished, SentenceStream, words } from './text'
import type { Tts } from './tts'

export interface PlayChunk { pcm: Float32Array; sampleRate: number; id: string; last: boolean }
export interface PlaybackEvent { type: 'start' | 'end'; id: string; interrupted?: boolean }

export interface PipelineConfig {
  language: string
  vocabulary: string[]
  voice: string
  speed: number
  speakReplies: boolean
  /** Somebody else can give the exact words of a finished sentence (see PipelineDeps.exact). */
  exact?: boolean
}

export interface PipelineDeps {
  /** Classifies one 512-sample window at 16 kHz. */
  detect(window: Float32Array): boolean
  stt: Stt
  tts: Tts
  emit(e: VoiceEvent): void
  play(chunk: PlayChunk): void
  flush(): void
  /** The exact words of a finished sentence, or null when they did not come in time. */
  exact?(pcm: Float32Array): Promise<string | null>
  config(): PipelineConfig
  now?(): number
  segmenter?: Partial<SegmenterOptions>
}

/** A request takes about 200 ms on the graphics card, so this keeps it busy for as long as somebody talks. */
const PARTIAL_EVERY_MS = 200
/** Speech in the first request. With less, Whisper guesses. */
const PARTIAL_FIRST_MS = 300
/** Partials are only worth it when they come back faster than people finish a phrase. */
const TOO_SLOW_FOR_PARTIALS_MS = 1200
/** A word cut in the middle by the end of the recording is reported only when Whisper is this sure of it. */
const SURE = 0.9
/** A voice over a playing PC that is this much quieter than the user usually is, is not the user. */
const FAR = 0.3

interface Turn {
  id: string
  bargeIn: boolean
  /** Other programs were playing when it began, so the words may be theirs. */
  overPc: boolean
  /** Speech while our own voice was audible, so the words may be echo. */
  spokenThen: string
  text: string
  /** Length of the recording when the detector fired. */
  openedMs: number
  /** Everything Whisper heard last time, including a word that was held back. */
  heard: string[]
}

interface Job { turn: Turn; samples: number; controller: AbortController; done: Promise<SttResult | null> }

export class VoicePipeline {
  private readonly seg: Segmenter
  private readonly now: () => number
  private carry = new Float32Array(0)
  private turn: Turn | null = null
  private job: Job | null = null
  /** The newest finished transcription of the current turn and how much audio it covered. */
  private latest: { samples: number; result: SttResult } | null = null
  private lastRequestAt = 0
  private voicedUntil = 0
  private latency = 0
  private counter = 0
  private userLevel = 0
  /** Ends the sentence that still waits for its exact words, with the words this PC heard. */
  private closeWaiting: (() => void) | null = null

  private readonly pending = new Set<AbortController>()
  private speech: { id: string; controller: AbortController } | null = null
  private queue: Promise<void> = Promise.resolve()
  private audible: string | null = null
  private ended = new Map<string, (interrupted: boolean) => void>()
  private recent: { text: string; at: number }[] = []
  private quiet: (() => void)[] = []

  constructor(private readonly d: PipelineDeps) {
    this.seg = new Segmenter(d.segmenter)
    this.now = d.now ?? Date.now
  }

  // ── Listening ──

  pushMic(frame: Float32Array): void {
    let data = frame
    if (this.carry.length) {
      data = new Float32Array(this.carry.length + frame.length)
      data.set(this.carry)
      data.set(frame, this.carry.length)
    }
    let o = 0
    for (; o + WINDOW <= data.length; o += WINDOW) this.window(data.slice(o, o + WINDOW))
    this.carry = data.slice(o)
  }

  /** How loud the other programs of this PC are, 0..1. */
  setPcSound(level: number): void {
    this.seg.setPcSound(level)
  }

  private window(w: Float32Array): void {
    const speech = this.d.detect(w)
    for (const e of this.seg.push(w, speech)) this.segment(e)
    if (!this.turn || !this.seg.active) return
    if (speech && !this.seg.silenceMs) this.voicedUntil = this.seg.turnMs
    this.askAhead()
  }

  /** Asks for the next partial as soon as there is something new to hear and the engine is free. */
  private askAhead(): void {
    if (!this.turn || !this.seg.active || this.seg.silenceMs || this.job || this.latency >= TOO_SLOW_FOR_PARTIALS_MS) return
    const due = this.lastRequestAt ? this.now() - this.lastRequestAt >= PARTIAL_EVERY_MS : this.seg.turnMs - this.turn.openedMs >= PARTIAL_FIRST_MS
    if (due) this.transcribe(this.turn)
  }

  /** Another engine or device answers from now on: how long the old one took says nothing about it. */
  recogniserChanged(): void {
    this.latency = 0
  }

  private segment(e: SegmentEvent): void {
    const at = this.now()
    if (e.type === 'start') {
      this.turn = { id: `local-${at.toString(36)}-${++this.counter}`, bargeIn: e.bargeIn, overPc: this.seg.pcPlaying, spokenThen: this.spokenRecently(at), text: '', openedMs: this.seg.turnMs - e.onsetMsAgo, heard: [] }
      this.latest = null
      this.lastRequestAt = 0
      this.voicedUntil = this.seg.turnMs
      if (e.bargeIn) this.interruptSpeech()
      this.d.emit({ type: 'speech_start', utteranceId: this.turn.id, at })
      // Brings an unloaded model back while the person is still talking. Failure surfaces in the final pass.
      this.d.stt.ready().catch(() => undefined)
      return
    }
    const turn = this.turn
    if (!turn) return
    if (e.type === 'pause') {
      // Transcribe ahead: if nobody speaks again, this result is already the final one.
      if (!this.covers(this.job?.samples) && !this.covers(this.latest?.samples)) {
        this.job?.controller.abort()
        this.transcribe(turn)
      }
      return
    }
    this.turn = null
    this.d.emit({ type: 'speech_end', utteranceId: turn.id, at })
    const waiting = this.quiet
    this.quiet = []
    for (const go of waiting) go()
    void this.finalise(turn, this.seg.audio(), e, at)
  }

  private covers(samples: number | undefined): boolean {
    return samples !== undefined && (samples / RATE) * 1000 >= this.voicedUntil
  }

  private transcribe(turn: Turn): Job {
    const pcm = this.seg.audio()
    const midWord = this.seg.silenceMs === 0
    const controller = new AbortController()
    const c = this.d.config()
    this.lastRequestAt = this.now()
    const done = this.d.stt
      .transcribe(pcm, { language: c.language, prompt: buildPrompt(c.vocabulary, c.language), signal: controller.signal })
      .then((result) => {
        this.latency = this.latency ? this.latency * 0.7 + result.ms * 0.3 : result.ms
        if (this.turn === turn) {
          this.latest = { samples: pcm.length, result }
          const voicedMs = (pcm.length / RATE) * 1000
          const v = judge(result.segments, { voicedMs, rms: 1 })
          if (v.ok) {
            this.seg.openEnded = looksUnfinished(v.text)
            this.seg.settled = this.covers(pcm.length)
            const text = midWord ? this.withoutCutWord(turn, v.text, result.segments.at(-1)?.lastWordProb ?? 1) : v.text
            turn.heard = words(v.text)
            // Holding a word back must not take back one that was already reported.
            const known = midWord && turn.text.startsWith(text)
            if (text && text !== turn.text && !known) {
              turn.text = text
              // What was said before "وقف" has to be known before it, or it would be carried out afterwards.
              if (isInterruption(text)) this.closeWaiting?.()
              this.d.emit({ type: 'partial', utteranceId: turn.id, text, at: this.now() })
            }
          }
        }
        return result
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) this.fail(e)
        return null
      })
      .finally(() => {
        if (this.job !== job) return
        this.job = null
        this.askAhead()
      })
    const job: Job = { turn, samples: pcm.length, controller, done }
    this.job = job
    return job
  }

  /**
   * The recording ended while somebody was speaking, so its last word may be half a word: "افتح بل". It counts once
   * Whisper is sure of it or has heard the same word there twice; until then the words before it are reported.
   */
  private withoutCutWord(turn: Turn, text: string, prob: number): string {
    const heard = words(text)
    const last = heard.length - 1
    if (prob >= SURE || turn.heard[last] === heard[last]) return text
    return text.slice(0, Math.max(0, text.trimEnd().lastIndexOf(' '))).trimEnd()
  }

  private async finalise(turn: Turn, pcm: Float32Array, end: Extract<SegmentEvent, { type: 'end' }>, endedAt: number): Promise<void> {
    let result: SttResult | null = null
    const c = this.d.config()
    // Clicks and coughs: too little voice to be a word.
    if (end.voicedMs >= 130) {
      if (this.covers(this.latest?.samples)) result = this.latest!.result
      else if (this.job?.turn === turn && this.covers(this.job.samples)) result = await this.job.done
      if (!result) {
        this.job?.controller.abort()
        try {
          result = await this.d.stt.transcribe(pcm, { language: c.language, prompt: buildPrompt(c.vocabulary, c.language), signal: new AbortController().signal })
          this.latency = this.latency ? this.latency * 0.7 + result.ms * 0.3 : result.ms
        } catch (e) {
          this.fail(e)
        }
      }
    }
    let text = ''
    if (result) {
      const v = judge(result.segments, { voicedMs: end.voicedMs, rms: end.rms })
      if (v.ok && turn.overPc && end.rms < this.userLevel * FAR) this.seg.wasPc(end.rms)
      else if (v.ok && !this.isEcho(turn, v.text, end.rms)) text = v.text
    }
    if (text && !turn.bargeIn && !turn.overPc) this.seg.userLevel = this.userLevel = this.userLevel ? this.userLevel * 0.8 + end.rms * 0.2 : end.rms
    let open = true
    const close = (words: string): void => {
      if (!open) return
      open = false
      this.closeWaiting = null
      const at = this.now()
      // An empty final closes the turn: it was noise, echo or an invented sentence.
      this.d.emit({ type: 'final', utteranceId: turn.id, text: words, language: c.language, at, sttMs: Math.round(at - endedAt) })
    }
    this.closeWaiting?.()
    // "وقف" must not wait for the network, and noise is nobody's business.
    if (!text || !c.exact || !this.d.exact || isInterruption(text)) return close(text)
    this.closeWaiting = () => close(text)
    const exact = await this.d.exact(pcm).catch(() => null)
    close(exact && plausible(exact, text) ? exact : text)
  }

  private isEcho(turn: Turn, text: string, rms: number): boolean {
    if (!turn.bargeIn || isInterruption(text)) return false
    // Repeating the assistant's words is a normal way to answer ("نعم احذف الملف"), so similar words only count as echo
    // when the voice is also quieter than this person normally is.
    return echoSimilarity(text, turn.spokenThen) >= 0.7 && rms < (this.userLevel ? this.userLevel * 0.5 : 0.015)
  }

  private fail(e: unknown): void {
    this.d.emit({ type: 'error', message: `تعذّر التعرف على الكلام: ${e instanceof Error ? e.message : String(e)}`, fatal: false, at: this.now() })
  }

  /** Ends an open turn when the microphone closes; what was said so far is still transcribed. */
  stopListening(): void {
    if (this.seg.active) this.segment(this.seg.finish('stopped'))
    this.carry = new Float32Array(0)
  }

  // ── Speaking ──

  /** Speaks after whatever is already queued. Resolves when it has been heard or was cut off. */
  say(input: string | AsyncIterable<string>): Promise<{ interrupted: boolean }> {
    const id = `say-${++this.counter}`
    const controller = new AbortController()
    this.pending.add(controller)
    const run = this.queue.then(() => this.speak(id, input, controller))
    this.queue = run.then(() => undefined, () => undefined)
    return run.finally(() => this.pending.delete(controller))
  }

  private async speak(id: string, input: string | AsyncIterable<string>, controller: AbortController): Promise<{ interrupted: boolean }> {
    const { signal } = controller
    if (signal.aborted) return { interrupted: true }
    const c = this.d.config()
    const split = new SentenceStream()
    const pieces: string[] = []
    let wake = (): void => undefined
    let finished = false
    let full = ''
    const reader = (async () => {
      const add = (list: string[]): void => { if (list.length) { pieces.push(...list); wake() } }
      try {
        for await (const delta of typeof input === 'string' ? [input] : input) {
          if (signal.aborted) break
          full += delta
          this.d.emit({ type: 'assistant_text', text: full, done: false, at: this.now() })
          add(split.push(delta))
        }
        add(split.flush())
      } finally {
        finished = true
        this.d.emit({ type: 'assistant_text', text: full, done: true, at: this.now() })
        wake()
      }
    })()
    // Without this, a failing text stream would be an unhandled rejection until it is awaited below.
    reader.catch(() => undefined)

    const next = async (): Promise<string | undefined> => {
      while (!pieces.length && !finished && !signal.aborted) {
        await new Promise<void>((ok) => {
          wake = ok
          signal.addEventListener('abort', () => ok(), { once: true })
        })
      }
      return signal.aborted ? undefined : pieces.shift()
    }

    let heard: Promise<boolean> | null = null
    let seconds = 0
    if (c.speakReplies) {
      this.speech = { id, controller }
      try {
        // The voice stays one sentence ahead: while one plays, the next is synthesised.
        for (let piece = await next(); piece !== undefined; ) {
          const text = toSpeakable(piece)
          const following = next()
          if (text) {
            const audio = await this.d.tts.synth(text, { voice: c.voice, speed: c.speed })
            await this.userIsQuiet(signal)
            if (signal.aborted) break
            heard ??= new Promise((ok) => this.ended.set(id, ok))
            this.recent.push({ text, at: this.now() })
            seconds += audio.pcm.length / audio.sampleRate
            // From here on the microphone may hear us, even before the player reports its start.
            this.seg.setPlaying(true)
            this.d.play({ pcm: audio.pcm, sampleRate: audio.sampleRate, id, last: false })
          }
          piece = await following
        }
      } catch (e) {
        this.d.emit({ type: 'error', message: `تعذّر تشغيل الصوت: ${e instanceof Error ? e.message : String(e)}`, fatal: false, at: this.now() })
      }
      if (heard && !signal.aborted) {
        this.d.play({ pcm: new Float32Array(0), sampleRate: 16000, id, last: true })
        // A player that vanished (window reloaded) must not leave the conversation waiting for ever.
        const lost = setTimeout(() => this.onPlayback({ type: 'end', id, interrupted: true }), (seconds + 5) * 1000)
        void heard.finally(() => clearTimeout(lost))
      }
    }
    await reader
    const interrupted = heard ? await heard : signal.aborted
    if (this.speech?.id === id) this.speech = null
    return { interrupted }
  }

  /** Never starts talking over the person; a reply that is ready waits for the end of their sentence. */
  private userIsQuiet(signal: AbortSignal): Promise<void> {
    if (!this.turn) return Promise.resolve()
    return new Promise((ok) => {
      this.quiet.push(ok)
      signal.addEventListener('abort', () => ok(), { once: true })
    })
  }

  /** Cuts the voice off at once and forgets everything queued. */
  stopSpeaking(): void {
    this.interruptSpeech()
  }

  private interruptSpeech(): void {
    const had = this.speech !== null || this.audible !== null
    for (const c of this.pending) c.abort()
    if (!had) return
    this.d.flush()
    const audible = this.audible
    this.audible = null
    this.speech = null
    this.seg.setPlaying(false)
    if (audible) this.d.emit({ type: 'playback_end', interrupted: true, at: this.now() })
    for (const done of this.ended.values()) done(true)
    this.ended.clear()
  }

  onPlayback(e: PlaybackEvent): void {
    // Reports about speech that was already cut off arrive late and must not reopen it.
    if (!this.ended.has(e.id)) return
    if (e.type === 'start') {
      this.audible = e.id
      this.d.emit({ type: 'playback_start', at: this.now() })
      return
    }
    this.seg.setPlaying(false)
    if (this.audible === e.id) {
      this.audible = null
      this.d.emit({ type: 'playback_end', interrupted: e.interrupted ?? false, at: this.now() })
    }
    this.ended.get(e.id)?.(e.interrupted ?? false)
    this.ended.delete(e.id)
  }

  private spokenRecently(at: number): string {
    this.recent = this.recent.filter((r) => at - r.at < 20_000)
    return this.recent.map((r) => r.text).join(' ')
  }
}
