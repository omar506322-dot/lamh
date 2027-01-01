/**
 * The exact words of a finished sentence from Gemini, for people who chose it in the settings (voice.hearing).
 * One request of the free tier per sentence. Whatever goes wrong, the answer is null and this PC's own text counts.
 */
import { encodeWav } from './stt'
import { normalize, words } from './text'

export const EXACT_MODEL = 'gemini-transcribe-1'
const URL = 'https://generativelanguage.googleapis.com/v1beta/interactions'
/** Nobody waits longer than this for a better spelling. */
const LIMIT_MS = 1200
/** After "too many requests", a wrong key, or no answer: how long to leave the service alone; the last value repeats. */
const REST_MS = [30_000, 5 * 60_000, 30 * 60_000]
const WRONG_KEY_MS = 60 * 60_000

export interface ExactOptions {
  getKey(): string | undefined
  /** Throws when the settings do not allow this model, for example because it would cost money. */
  assertFree?(provider: string, model: string): void
  /** One word about why the service is left alone, for the log. Never contains the key or what was said. */
  note?(message: string): void
  fetch?: typeof fetch
  now?(): number
  limitMs?: number
}

export interface Exact {
  /** Worth asking now: a key is there and the service is not resting. */
  ready(): boolean
  transcribe(pcm: Float32Array, o: { language: string; vocabulary: string[] }): Promise<string | null>
}

interface Interaction { status?: string; steps?: { type?: string; content?: { type?: string; text?: string }[] }[] }

/** The codes this model knows; there is no Jordanian or Levantine one. English is there for names of programs. */
const languages = (language: string): string[] => (language === 'en' ? ['en-US'] : ['ar-EG', 'en-US'])

export function exactRequest(pcm: Float32Array, o: { language: string; vocabulary: string[] }): object {
  return {
    model: EXACT_MODEL,
    input: [{ type: 'audio', data: Buffer.from(encodeWav(pcm)).toString('base64'), mime_type: 'audio/wav' }],
    generation_config: { transcription_config: { language_codes: languages(o.language), custom_vocabulary: o.vocabulary.slice(0, 200), mode: { type: 'verbatim' } } },
    // Google keeps nothing for later retrieval.
    store: false
  }
}

export function exactText(answer: unknown): string {
  const steps = (answer as Interaction | null)?.steps
  if (!Array.isArray(steps)) return ''
  return steps.filter((s) => s?.type === 'model_output').flatMap((s) => s.content ?? []).filter((c) => c?.type === 'text' && typeof c.text === 'string').map((c) => c.text!.trim()).join(' ').replace(/\s+/g, ' ').trim()
}

/**
 * Whether the better text may replace the local one. Both heard the same sound, so they may differ in every word but not
 * in how much was said; a transcript that is much longer is an invention.
 */
export function plausible(exact: string, local: string): boolean {
  const n = words(exact).length
  return normalize(exact) !== '' && n <= words(local).length * 2 + 3
}

export function createExact(o: ExactOptions): Exact {
  const now = o.now ?? Date.now
  let restUntil = 0
  let failures = 0
  let forKey = ''
  const rest = (ms: number, why: string): null => {
    restUntil = now() + ms
    o.note?.(`Gemini transcription rests for ${Math.round(ms / 1000)} s: ${why}`)
    return null
  }
  const failed = (why: string): null => rest(REST_MS[Math.min(failures++, REST_MS.length - 1)]!, why)
  return {
    ready() {
      const key = o.getKey()
      if (!key) return false
      // A new key deserves a new try.
      if (key !== forKey) {
        forKey = key
        restUntil = failures = 0
      }
      return now() >= restUntil
    },
    async transcribe(pcm, about) {
      const key = this.ready() ? o.getKey() : undefined
      if (!key) return null
      try {
        o.assertFree?.('gemini', EXACT_MODEL)
      } catch {
        return rest(WRONG_KEY_MS, 'not allowed by the settings')
      }
      let status = 0
      try {
        const response = await (o.fetch ?? fetch)(URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(exactRequest(pcm, about)),
          // A redirect would carry the key to another address.
          redirect: 'error',
          signal: AbortSignal.timeout(o.limitMs ?? LIMIT_MS)
        })
        status = response.status
        const body = await response.text()
        if (response.ok) {
          failures = 0
          return exactText(JSON.parse(body)) || null
        }
        if (status === 401 || status === 403 || /api[ _]key not valid/i.test(body)) return rest(WRONG_KEY_MS, 'the key is not accepted')
        return failed(`HTTP ${status}`)
      } catch (e) {
        // One slow answer is normal on a bad connection; only several in a row mean that it is not worth the wait.
        if (e instanceof Error && e.name === 'TimeoutError' && ++failures < 3) return null
        return failed(status ? 'unreadable answer' : 'no answer in time')
      }
    }
  }
}
