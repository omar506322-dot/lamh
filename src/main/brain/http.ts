import type { BrainProviderId } from '@shared/contracts'
import { redactText } from '../policy/secrets'

export type BrainErrorCode = 'no_key' | 'auth' | 'billing' | 'quota' | 'network' | 'overloaded' | 'model' | 'bad_request' | 'refused' | 'local_missing' | 'local_failed' | 'no_room'

/** `message` is what the user hears; `detail` is for the log. */
export class BrainError extends Error {
  readonly detail: string
  constructor(readonly code: BrainErrorCode, message: string, detail = '', readonly retryAfterMs?: number) {
    super(message)
    this.name = 'BrainError'
    this.detail = redactText(detail).slice(0, 600)
  }
}

export const NAMES: Record<BrainProviderId, string> = { openai: 'OpenAI', gemini: 'Gemini', anthropic: 'Claude', openrouter: 'OpenRouter', local: 'النموذج المحلي' }

const CONNECT_MS = 60_000
const IDLE_MS = 90_000

export function errorFor(provider: BrainProviderId, status: number, body: string, retryAfter: string | null): BrainError {
  const name = NAMES[provider]
  let detail = body
  try {
    const parsed = JSON.parse(body)
    detail = parsed.error?.message ?? parsed.message ?? body
  } catch { /* not JSON: a proxy or gateway page */ }
  detail = `HTTP ${status} ${detail}`
  const wait = retryAfter && Number.isFinite(Number(retryAfter)) ? Number(retryAfter) * 1000 : undefined
  if (provider === 'local') return new BrainError('local_failed', 'لم يستطع النموذج المحلي أن يجيب.', detail)
  // Google answers a wrong key with 400, not 401.
  if (status === 401 || status === 403 || /api[ _]key not valid/i.test(detail)) return new BrainError('auth', `مفتاح ${name} غير صحيح أو لا يملك الصلاحية. راجعه في الإعدادات.`, detail)
  if (status === 402 || /credit balance|insufficient_quota/i.test(detail)) return new BrainError('billing', `لا يوجد رصيد في حساب ${name}.`, detail)
  if (status === 429) return new BrainError('quota', `بلغنا حد الاستخدام لدى ${name}. حاول بعد قليل.`, detail, wait)
  if (status === 404) return new BrainError('model', `النموذج المختار غير متوفر لدى ${name}.`, detail)
  if (status >= 500 || status === 408) return new BrainError('overloaded', `${name} مشغول الآن.`, detail, wait)
  return new BrainError('bad_request', `لم يقبل ${name} الطلب.`, detail)
}

const unreachable = (provider: BrainProviderId, detail: string): BrainError =>
  provider === 'local' ? new BrainError('local_failed', 'توقف النموذج المحلي عن الرد.', detail) : new BrainError('network', `تعذّر الوصول إلى ${NAMES[provider]}. تأكد من اتصال الإنترنت.`, detail)

/** POSTs JSON and yields the payload of every server-sent event. Ends quietly at the end of the stream. */
export async function* postStream(provider: BrainProviderId, url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): AsyncGenerator<any> {
  signal.throwIfAborted()
  // One controller for the caller's stop and for our own timeouts; the reason tells them apart.
  const control = new AbortController()
  const stop = (): void => control.abort(signal.reason)
  signal.addEventListener('abort', stop, { once: true })
  let timer: NodeJS.Timeout | undefined
  const expect = (ms: number): void => {
    clearTimeout(timer)
    timer = setTimeout(() => control.abort(unreachable(provider, `no data for ${ms} ms`)), ms)
  }
  try {
    expect(CONNECT_MS)
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: control.signal, redirect: 'error' })
    if (!response.ok || !response.body) throw errorFor(provider, response.status, (await response.text()).slice(0, 4000), response.headers.get('retry-after'))
    expect(IDLE_MS)
    const decoder = new TextDecoder()
    let buffer = ''
    let data: string[] = []
    const flush = (): any => {
      const text = data.join('\n')
      data = []
      if (!text || text === '[DONE]') return undefined
      try {
        return JSON.parse(text)
      } catch {
        throw unreachable(provider, `malformed event: ${text.slice(0, 200)}`)
      }
    }
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      expect(IDLE_MS)
      buffer += decoder.decode(chunk, { stream: true })
      let at: number
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).replace(/\r$/, '')
        buffer = buffer.slice(at + 1)
        if (line.startsWith('data:')) data.push(line.slice(line[5] === ' ' ? 6 : 5))
        else if (line === '') {
          const event = flush()
          if (event !== undefined) yield event
        }
      }
    }
    const last = flush()
    if (last !== undefined) yield last
  } catch (error) {
    if (signal.aborted) throw signal.reason
    if (error instanceof BrainError) throw error
    if (control.signal.reason instanceof BrainError) throw control.signal.reason
    throw unreachable(provider, error instanceof Error ? `${error.message} ${(error.cause as Error | undefined)?.message ?? ''}` : String(error))
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    // Leaving the loop early (a steer or a stop) must also end the request.
    if (!control.signal.aborted) control.abort()
  }
}

/** Tool arguments as the model wrote them. Broken JSON is passed on as text; the agent reports it back to the model. */
export function parseArgs(text: string): unknown {
  if (!text.trim()) return {}
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

export function splitDataUrl(url: string): { mime: string; data: string } | null {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/s.exec(url)
  return m ? { mime: m[1]!, data: m[2]! } : null
}
