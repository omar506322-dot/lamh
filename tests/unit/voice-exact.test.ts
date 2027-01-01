import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import prices from '../../src/main/telemetry/prices.json'
import { createExact, EXACT_MODEL, exactRequest, exactText, plausible } from '../../src/main/voice/exact'

const answer = (text: string) => ({ id: 'interactions/1', status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text, annotations: [] }] }] })
const about = { language: 'ar', vocabulary: ['PolyBoard', 'بولي بورد'] }
const pcm = new Float32Array(1600)

function rig(reply: (n: number) => Response | Promise<Response>, o: { key?: string | undefined; free?: () => void } = {}) {
  let at = 1_000_000
  let n = 0
  let key: string | undefined = 'key' in o ? o.key : 'test-key'
  const notes: string[] = []
  const fetched = vi.fn(async (_u: unknown, _i?: RequestInit) => reply(++n))
  const exact = createExact({ getKey: () => key, fetch: fetched as typeof fetch, now: () => at, note: (m) => notes.push(m), ...(o.free && { assertFree: o.free }) })
  return { exact, fetched, notes, later: (ms: number) => { at += ms }, setKey: (k: string) => { key = k } }
}
const ok = (text: string) => new Response(JSON.stringify(answer(text)))

describe('the exact words from Gemini', () => {
  it('sends the request the documentation describes, once, to a free model', async () => {
    const t = rig(() => ok(' افتح بولي بورد '))
    await expect(t.exact.transcribe(pcm, about)).resolves.toBe('افتح بولي بورد')
    const [url, init] = t.fetched.mock.calls[0]!
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', headers: { 'x-goog-api-key': 'test-key' } })
    const body = JSON.parse(String(init!.body))
    expect(body).toMatchObject({
      model: 'gemini-transcribe-1', store: false, input: [{ type: 'audio', mime_type: 'audio/wav' }],
      generation_config: { transcription_config: { language_codes: ['ar-EG', 'en-US'], custom_vocabulary: about.vocabulary, mode: { type: 'verbatim' } } }
    })
    expect(Buffer.from(body.input[0].data, 'base64').subarray(0, 4).toString()).toBe('RIFF')
    expect(String(init!.body)).not.toContain('test-key')
    expect(t.fetched).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(prices)).toContain(EXACT_MODEL)
  })
  it('does nothing without a key or when the model would cost money', async () => {
    const none = rig(() => ok('x'), { key: undefined })
    expect(none.exact.ready()).toBe(false)
    await expect(none.exact.transcribe(pcm, about)).resolves.toBeNull()
    const paid = rig(() => ok('x'), { free: () => { throw new Error('paid') } })
    await expect(paid.exact.transcribe(pcm, about)).resolves.toBeNull()
    expect(none.fetched).not.toHaveBeenCalled()
    expect(paid.fetched).not.toHaveBeenCalled()
  })
  it('leaves the service alone for a while after "too many requests", and longer each time', async () => {
    const t = rig((n) => (n <= 2 ? new Response('{}', { status: 429 }) : ok('نعم')))
    await expect(t.exact.transcribe(pcm, about)).resolves.toBeNull()
    expect(t.exact.ready()).toBe(false)
    await t.exact.transcribe(pcm, about)
    expect(t.fetched).toHaveBeenCalledTimes(1)
    t.later(30_000)
    await t.exact.transcribe(pcm, about)
    t.later(30_000)
    expect(t.exact.ready()).toBe(false)
    t.later(5 * 60_000)
    await expect(t.exact.transcribe(pcm, about)).resolves.toBe('نعم')
    expect(t.notes.join()).not.toContain('test-key')
  })
  it('waits for a new key after a wrong one', async () => {
    const t = rig((n) => (n === 1 ? new Response('{"error":{"message":"API key not valid."}}', { status: 400 }) : ok('نعم')))
    await t.exact.transcribe(pcm, about)
    t.later(10 * 60_000)
    expect(t.exact.ready()).toBe(false)
    t.setKey('another-key')
    await expect(t.exact.transcribe(pcm, about)).resolves.toBe('نعم')
  })
  it('gives up in time on a server that does not answer', async () => {
    const server = createServer(() => undefined)
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
    const exact = createExact({ getKey: () => 'test-key', limitMs: 120, fetch: (_u, init) => fetch(url, init) })
    const t0 = performance.now()
    for (let i = 0; i < 3; i++) {
      expect(exact.ready()).toBe(true)
      await expect(exact.transcribe(pcm, about)).resolves.toBeNull()
    }
    expect(performance.now() - t0).toBeLessThan(1500)
    // Three in a row: the connection is not worth waiting for.
    expect(exact.ready()).toBe(false)
    server.closeAllConnections()
    server.close()
  })
  it('reads only what the model wrote and survives any answer', () => {
    expect(exactText({ steps: [{ type: 'thought', content: [{ type: 'text', text: 'hmm' }] }, ...answer('افتح').steps] })).toBe('افتح')
    for (const odd of [null, {}, { steps: 1 }, { steps: [null, { type: 'model_output' }] }]) expect(exactText(odd)).toBe('')
    expect(plausible('افتح بولي بورد', 'افتح بلي')).toBe(true)
    expect(plausible('', 'افتح')).toBe(false)
    expect(exactRequest(pcm, { language: 'en', vocabulary: [] })).toMatchObject({ generation_config: { transcription_config: { language_codes: ['en-US'] } } })
  })
})
