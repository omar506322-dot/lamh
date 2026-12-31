import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrainDelta, BrainProvider, ChatMessage } from '@shared/contracts'
import { BrainError } from '../../src/main/brain/http'
import { createAnthropic } from '../../src/main/brain/providers/anthropic'
import { createChat } from '../../src/main/brain/providers/chat'
import { createGemini } from '../../src/main/brain/providers/gemini'
import { createOpenAI } from '../../src/main/brain/providers/openai'

const KEY = 'test-key-not-real'
interface Sent { url: string; headers: Record<string, string>; body: any }
let sent: Sent[] = []

/** Answers every request with these events, cut into odd pieces, as a network does (also inside a multi-byte letter). */
function serve(events: (object | string)[], status = 200, named = false): void {
  const text = status === 200 ? events.map((e) => (typeof e === 'string' ? e : `${named ? `event: ${(e as any).type}\r\n` : ''}data: ${JSON.stringify(e)}\r\n\r\n`)).join('') : JSON.stringify(events[0])
  const bytes = new TextEncoder().encode(text)
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) })
    return new Response(new ReadableStream({
      start(c) {
        for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7))
        c.close()
      }
    }), { status })
  })
}
afterEach(() => { vi.unstubAllGlobals(); sent = [] })

const tools = [{ name: 'app_open', description: 'Open', parameters: { type: 'object' } }]
const ask: ChatMessage[] = [{ role: 'system', content: 'S' }, { role: 'user', content: [{ type: 'text', text: 'افتح' }] }]
async function collect(p: BrainProvider, messages = ask, model = 'm1', signal = new AbortController().signal) {
  const all: BrainDelta[] = []
  for await (const d of p.stream({ model, messages, tools, signal, effort: 'medium' })) all.push(d)
  return { text: all.map((d) => d.text ?? '').join(''), calls: all.flatMap((d) => (d.toolCall ? [d.toolCall] : [])), usage: all.find((d) => d.usage)?.usage, state: all.find((d) => d.done)?.providerState, done: all.some((d) => d.done) }
}
const failure = async (work: Promise<unknown>): Promise<BrainError> => {
  try { await work } catch (e) { return e as BrainError }
  throw new Error('should have failed')
}
const image = 'data:image/png;base64,AAAA'

describe('OpenAI Responses', () => {
  const events = [
    { type: 'response.created', response: {} },
    { type: 'response.output_item.done', item: { type: 'reasoning', id: 'rs_1', encrypted_content: 'xyz' } },
    { type: 'response.output_text.delta', delta: 'تما' }, { type: 'response.output_text.delta', delta: 'م' },
    { type: 'response.output_item.done', item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'app_open', arguments: '{"name":"الرسام"}' } },
    { type: 'response.completed', response: { usage: { input_tokens: 100, input_tokens_details: { cached_tokens: 60 }, output_tokens: 9 } } }
  ]
  it('streams text, calls and usage, stateless, with the key only in the header', async () => {
    serve(events)
    const r = await collect(createOpenAI(() => KEY))
    expect(r.text).toBe('تمام')
    expect(r.calls).toEqual([{ id: 'call_1', name: 'app_open', args: { name: 'الرسام' } }])
    expect(r.usage).toEqual({ provider: 'openai', model: 'm1', inputTokens: 100, cachedTokens: 60, outputTokens: 9 })
    expect(sent[0]!.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(JSON.stringify([sent[0]!.url, sent[0]!.body])).not.toContain(KEY)
    expect(sent[0]!.body).toMatchObject({ store: false, stream: true, instructions: 'S', reasoning: { effort: 'medium' }, tools: [{ type: 'function', strict: false }] })
  })
  it('returns reasoning untouched to the same model and plain calls to another one', async () => {
    serve(events)
    const p = createOpenAI(() => KEY)
    const { calls, state } = await collect(p)
    const next: ChatMessage[] = [...ask, { role: 'assistant', content: 'تمام', toolCalls: calls, providerState: state }, { role: 'tool', callId: 'call_1', name: 'app_open', result: 'done', image }]
    await collect(p, next)
    expect(sent[1]!.body.input.slice(1)).toEqual([
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'xyz' }, events[4]!.item,
      { type: 'function_call_output', call_id: 'call_1', output: [{ type: 'input_text', text: 'done' }, { type: 'input_image', image_url: image, detail: 'auto' }] }
    ])
    await collect(p, next, 'm2')
    expect(sent[2]!.body.input[1]).toEqual({ role: 'assistant', content: [{ type: 'output_text', text: 'تمام' }] })
    expect(sent[2]!.body.input[2]).toEqual({ type: 'function_call', call_id: 'call_1', name: 'app_open', arguments: '{"name":"الرسام"}' })
  })
  it('never takes a stream that broke off for a complete answer', async () => {
    serve(events.slice(0, 4))
    expect((await failure(collect(createOpenAI(() => KEY)))).code).toBe('network')
  })
})

describe('Anthropic Messages', () => {
  const start = { type: 'message_start', message: { usage: { input_tokens: 10, cache_read_input_tokens: 80, cache_creation_input_tokens: 5 } } }
  const events = (stop: string) => [
    start, { type: 'ping' },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } }, { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'هلا' } }, { type: 'content_block_stop', index: 1 },
    { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'tu_1', name: 'app_open', input: {} } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"name":' } },
    { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"Paint"}' } }, { type: 'content_block_stop', index: 2 },
    { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 42 } }, { type: 'message_stop' }
  ]
  it('assembles blocks, counts cached input, and sends no sampling or budget fields', async () => {
    serve(events('tool_use'), 200, true)
    const r = await collect(createAnthropic(() => KEY))
    expect(r.text).toBe('هلا')
    expect(r.calls).toEqual([{ id: 'tu_1', name: 'app_open', args: { name: 'Paint' } }])
    expect(r.usage).toMatchObject({ inputTokens: 95, cachedTokens: 80, outputTokens: 42 })
    const { headers, body } = sent[0]!
    expect(headers).toMatchObject({ 'x-api-key': KEY, 'anthropic-version': '2026-10-21' })
    expect(body).toMatchObject({ thinking: { type: 'adaptive' }, output_config: { effort: 'medium' }, stream: true })
    for (const gone of ['temperature', 'top_p', 'top_k', 'tool_choice']) expect(body).not.toHaveProperty(gone)
  })
  it('returns signed thinking exactly, and puts results before what the user added, in one message', async () => {
    serve(events('tool_use'))
    const p = createAnthropic(() => KEY)
    const { calls, state } = await collect(p)
    await collect(p, [...ask, { role: 'assistant', content: 'هلا', toolCalls: calls, providerState: state }, { role: 'tool', callId: 'tu_1', name: 'app_open', result: 'done', image }, { role: 'user', content: [{ type: 'text', text: 'لا، غيره' }] }])
    const [, assistant, user] = sent[1]!.body.messages
    expect(sent[1]!.body.messages).toHaveLength(3)
    expect(assistant.content[0]).toEqual({ type: 'thinking', thinking: '', signature: 'sig' })
    expect(user.content.map((b: any) => b.type)).toEqual(['tool_result', 'text'])
    expect(user.content[0].content[1].source).toEqual({ type: 'base64', media_type: 'image/png', data: 'AAAA' })
  })
  it('runs no call from an answer that was cut off, and reports a refusal', async () => {
    serve(events('max_tokens'))
    const r = await collect(createAnthropic(() => KEY))
    expect(r.calls).toEqual([])
    expect(JSON.stringify(r.state)).not.toContain('tool_use')
    serve(events('refusal'))
    expect((await failure(collect(createAnthropic(() => KEY)))).code).toBe('refused')
  })
})

describe('Gemini generateContent', () => {
  const part = { functionCall: { id: 'g1', name: 'app_open', args: { name: 'Paint' } }, thoughtSignature: 'SIG' }
  const events = [
    { candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: 'هلا' }] } }] },
    { candidates: [{ content: { parts: [part] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 50, cachedContentTokenCount: 20, candidatesTokenCount: 5, thoughtsTokenCount: 7 } }
  ]
  it('hides thoughts, counts them as output, and keeps the key out of the URL', async () => {
    serve(events)
    const r = await collect(createGemini(() => KEY), ask, 'gemini-3.8-flash')
    expect(r.text).toBe('هلا')
    expect(r.calls).toEqual([{ id: 'g1', name: 'app_open', args: { name: 'Paint' } }])
    expect(r.usage).toMatchObject({ inputTokens: 50, cachedTokens: 20, outputTokens: 12 })
    expect(sent[0]!.url).toContain('/models/gemini-3.8-flash:streamGenerateContent?alt=sse')
    expect(sent[0]!.url).not.toContain(KEY)
    expect(sent[0]!.headers['x-goog-api-key']).toBe(KEY)
    expect(sent[0]!.body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'medium' })
  })
  it('returns every part with its signature, and retells calls made by another model', async () => {
    serve(events)
    const p = createGemini(() => KEY)
    const { calls, state } = await collect(p)
    const next: ChatMessage[] = [...ask, { role: 'assistant', content: 'هلا', toolCalls: calls, providerState: state }, { role: 'tool', callId: 'g1', name: 'app_open', result: 'done', image }]
    await collect(p, next)
    expect(sent[1]!.body.contents[1].parts).toContainEqual(part)
    expect(sent[1]!.body.contents[2].parts[0].functionResponse).toMatchObject({ id: 'g1', name: 'app_open', response: { result: 'done', image: { $ref: 'screen' } }, parts: [{ inlineData: { displayName: 'screen', mimeType: 'image/png' } }] })
    await collect(p, next, 'other')
    expect(JSON.stringify(sent[2]!.body.contents)).not.toMatch(/functionCall|functionResponse/)
    expect(JSON.stringify(sent[2]!.body.contents)).toContain('called app_open')
  })
  it('reports a blocked prompt', async () => {
    serve([{ promptFeedback: { blockReason: 'SAFETY' } }])
    expect((await failure(collect(createGemini(() => KEY)))).code).toBe('refused')
  })
})

describe('chat completions (OpenRouter, llama.cpp, Ollama)', () => {
  const connect = async () => ({ url: 'http://127.0.0.1:1/v1', headers: { authorization: 'Bearer one-time' }, vision: true })
  const chat = () => createChat('local', connect, () => ({ temperature: 0.2 }), () => true)
  const piece = (delta: object, finish_reason: string | null = null) => ({ choices: [{ delta, finish_reason }] })
  const events = (finish: string) => [
    ': keep-alive\n\n', piece({ role: 'assistant', content: null }),
    piece({ tool_calls: [{ index: 0, id: 'c1', function: { name: 'app_open', arguments: '{"na' } }] }),
    piece({ tool_calls: [{ index: 1, id: 'c2', function: { name: 'app_open', arguments: '{}' } }] }),
    piece({ tool_calls: [{ index: 0, function: { arguments: 'me":"Paint"}' } }] }), piece({}, finish),
    { choices: [], usage: { prompt_tokens: 30, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 25 } } }, 'data: [DONE]\n\n'
  ]
  it('joins interleaved call fragments', async () => {
    serve(events('tool_calls'))
    const r = await collect(chat())
    expect(r.calls).toEqual([{ id: 'c1', name: 'app_open', args: { name: 'Paint' } }, { id: 'c2', name: 'app_open', args: {} }])
    expect(r.usage).toMatchObject({ provider: 'local', inputTokens: 30, cachedTokens: 25, outputTokens: 4 })
  })
  it('runs nothing when the answer hit the length limit', async () => {
    serve(events('length'))
    expect((await collect(chat())).calls).toEqual([])
  })
  it('sends pictures after the whole round of results', async () => {
    serve(events('tool_calls'))
    await collect(chat(), [...ask, { role: 'assistant', content: '', toolCalls: [{ id: 'a', name: 'x', args: {} }, { id: 'b', name: 'y', args: {} }] }, { role: 'tool', callId: 'a', name: 'x', result: '1', image }, { role: 'tool', callId: 'b', name: 'y', result: '2' }])
    expect(sent[0]!.body.messages.map((m: any) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'tool', 'user'])
    expect(sent[0]!.body.messages[5].content[1]).toEqual({ type: 'image_url', image_url: { url: image } })
  })
})

describe('failures', () => {
  it.each([
    [401, { error: { message: 'bad key' } }, 'auth'], [400, { error: { message: 'API key not valid. Please pass a valid API key.' } }, 'auth'],
    [429, { error: { message: 'slow down' } }, 'quota'], [402, { error: { message: 'pay' } }, 'billing'], [404, { error: { message: 'no such model' } }, 'model'], [503, { error: { message: 'busy' } }, 'overloaded']
  ])('HTTP %i becomes a clear Arabic message', async (status, body, code) => {
    serve([body], status)
    const e = await failure(collect(createGemini(() => KEY)))
    expect(e).toMatchObject({ code })
    expect(e.message).toMatch(/[\u0600-\u06ff]/)
    expect(e.detail).toContain(body.error.message)
  })
  it('does not leak a key that a server echoes back', async () => {
    serve([{ error: { message: 'Incorrect API key provided: sk-proj-abcdefghijklmnop1234567890' } }], 401)
    expect((await failure(collect(createOpenAI(() => KEY)))).detail).not.toContain('abcdefghijklmnop')
  })
  it('stops at once when the user stops', async () => {
    const stop = new AbortController()
    vi.stubGlobal('fetch', (_: string, init: RequestInit) => new Promise((_ok, fail) => init.signal!.addEventListener('abort', () => fail(init.signal!.reason))))
    const work = failure(collect(createOpenAI(() => KEY), ask, 'm1', stop.signal))
    stop.abort(new Error('user stop'))
    expect((await work).message).toBe('user stop')
  })
})
