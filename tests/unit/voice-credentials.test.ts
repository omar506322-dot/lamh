import { afterEach, expect, it, vi } from 'vitest'
import { geminiSetup, mintGeminiLive, mintOpenAIRealtime } from '../../src/main/voice/credentials'

afterEach(() => vi.unstubAllGlobals())
const tool = { name: 'open_app', description: 'Opens an app', parameters: { type: 'object', properties: {} } }
function server(status: number, body: object) {
  const fn = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }))
  vi.stubGlobal('fetch', fn)
  return { url: () => fn.mock.calls[0]![0], headers: () => fn.mock.calls[0]![1].headers as Record<string, string>, body: () => JSON.parse(String(fn.mock.calls[0]![1].body)) as Record<string, any> }
}
const openai = () => mintOpenAIRealtime({ apiKey: 'test-key', model: 'gpt-realtime-2.1-mini', voice: 'marin', speed: 1.1, instructions: 'Be brief.', tools: [tool], safetyId: 'anon' })

it('mints an OpenAI secret for one minute, with turns left to the client', async () => {
  const s = server(200, { value: 'ek_1', expires_at: 1000 })
  await expect(openai()).resolves.toMatchObject({ token: 'ek_1', expiresAt: 1_000_000, model: 'gpt-realtime-2.1-mini' })
  expect(s.url()).toBe('https://api.openai.com/v1/realtime/client_secrets')
  expect(s.headers()).toMatchObject({ authorization: 'Bearer test-key', 'OpenAI-Safety-Identifier': 'anon' })
  expect(s.body()).toMatchObject({
    expires_after: { anchor: 'created_at', seconds: 60 },
    session: { type: 'realtime', audio: { input: { turn_detection: null, transcription: { model: 'gpt-live-transcribe', languages: ['ar', 'en'] } }, output: { voice: 'marin', speed: 1.1 } }, tools: [{ type: 'function', name: 'open_app' }] }
  })
  expect(JSON.stringify(s.body())).not.toContain('test-key')
})

it('mints a single-use Gemini token whose mask leaves session resumption to the client', async () => {
  const s = server(200, { name: 'auth_tokens/1' })
  const setup = geminiSetup({ model: 'gemini-4-live', voice: 'Kore', instructions: 'Be brief.', tools: [tool], vocabulary: ['بلندر'] })
  await expect(mintGeminiLive({ apiKey: 'test-key', model: 'gemini-4-live', setup })).resolves.toMatchObject({ token: 'auth_tokens/1', session: setup })
  expect(s.url()).not.toContain('test-key')
  expect(s.body()).toMatchObject({ uses: 1, bidiGenerateContentSetup: { model: 'models/gemini-4-live', inputAudioTranscription: { languageCodes: ['ar', 'en'], customVocabulary: ['بلندر'] } } })
  expect(s.body()['fieldMask'].split(',')).toEqual(Object.keys(setup))
  expect(s.body()['fieldMask']).not.toContain('sessionResumption')
})

it.each([[401, {}, 'غير صحيح'], [429, {}, 'حد الاستخدام'], [429, { error: { code: 'insufficient_quota' } }, 'رصيد'], [500, {}, 'HTTP 500'], [200, {}, 'رمز جلسة']])('explains HTTP %i in Arabic without leaking the key', async (status, body, words) => {
  server(status, body)
  const e = await openai().catch((x: Error) => x) as Error
  expect(e.message).toContain(words)
  expect(e.message).not.toContain('test-key')
})
it('says that the network is down', async () => {
  vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed') })
  await expect(openai()).rejects.toThrow('تأكد من اتصال الإنترنت')
})
