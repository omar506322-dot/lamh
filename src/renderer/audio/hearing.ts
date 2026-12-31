import type { VoiceEvent } from '@shared/contracts'

/** A transcript that never comes must not leave the app believing that the user is still talking. */
const LATEST_FINAL_MS = 5000

/**
 * Turns the loose events of a cloud voice into utterances with a strict order: speech_start, partials, speech_end,
 * and exactly one final.
 */
export class Hearing {
  private count = 0
  private id = ''
  private text = ''
  private endedAt = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly prefix: string, private readonly emit: (e: VoiceEvent) => void) {}

  /** Waiting for more words or for the final transcript. */
  get open(): boolean { return this.id !== '' }
  /** The person is still talking. */
  get talking(): boolean { return this.open && !this.endedAt }
  get heard(): string { return this.text }

  begin(): void {
    this.finish()
    this.id = `${this.prefix}-${Date.now().toString(36)}-${++this.count}`
    this.text = ''
    this.endedAt = 0
    this.emit({ type: 'speech_start', utteranceId: this.id, at: Date.now() })
  }
  /** The whole utterance so far. */
  partial(text: string): void {
    const clean = text.trim()
    if (!this.open || !clean || clean === this.text) return
    this.text = clean
    this.emit({ type: 'partial', utteranceId: this.id, text: clean, at: Date.now() })
  }
  end(): void {
    if (!this.talking) return
    this.endedAt = Date.now()
    this.emit({ type: 'speech_end', utteranceId: this.id, at: this.endedAt })
    this.timer = setTimeout(() => this.finish(), LATEST_FINAL_MS)
  }
  /** Closes the utterance with this transcript, or with the last partial. */
  finish(text = this.text): void {
    if (!this.open) return
    this.end()
    clearTimeout(this.timer)
    const at = Date.now()
    const utteranceId = this.id
    this.id = ''
    this.emit({ type: 'final', utteranceId, text: text.trim(), at, sttMs: at - this.endedAt })
  }
}
