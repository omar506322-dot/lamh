import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type NexoraApi, settingsSchema, type VoiceEvent } from '@shared/contracts'
import { type CloudProvider, type Command, createCloudVoice, type Credentials, type OpenLink, plainError } from '../../src/renderer/audio/cloud'
import { forgetSession, geminiUsage, openGemini } from '../../src/renderer/audio/geminiLive'
import type { MicOptions } from '../../src/renderer/audio/mic'
import { openOpenAI } from '../../src/renderer/audio/openaiRealtime'
import { toPcm16Base64 } from '../../src/renderer/audio/pcm'
import type { PcmChunk, PlayerOptions } from '../../src/renderer/audio/player'

vi.mock('../../src/renderer/audio/capture.worklet?worker&url', () => ({ default: 'capture.js' }))

const WINDOW_MS = 32
type Json = Record<string, any>

/** The app around a client: IPC, microphone and settings, all scripted. */
function rig(provider: CloudProvider, open: OpenLink, speakReplies = true) {
  const settings = settingsSchema.parse({ voice: { provider, speakReplies } })
  const events: VoiceEvent[] = []
  let command: ((c: Command) => void) | undefined
  let mic: MicOptions | undefined
  let micOpen = false
  const listeners = new Map<string, (p: unknown) => void>()
  const credentials = vi.fn(async (): Promise<Credentials> => ({ token: 'ephemeral', model: 'the-model', expiresAt: Date.now() + 60_000, session: { model: 'models/the-model' }, toolNames: { open_app: 'open.app' } }))
  const api = {
    on: (name: string, fn: (p: never) => void) => { listeners.set(name, fn as (p: unknown) => void); return () => undefined },
    realtime: { credentials, report: (e: VoiceEvent) => events.push(e), onCommand: (fn: (c: Command) => void) => { command = fn; return () => { command = undefined } } }
  } as unknown as NexoraApi
  const client = createCloudVoice({
    provider, api, settings, open,
    openMic: async (o) => {
      mic = o
      micOpen = true
      return { pcSound: () => undefined, track: () => ({ stop: () => undefined }) as unknown as MediaStreamTrack, close: () => { micOpen = false } }
    }
  })
  const hear = async (ms: number, level: number): Promise<void> => {
    for (let t = 0; t < ms; t += WINDOW_MS) {
      mic!.onWindow(new Float32Array(512).fill(level))
      await vi.advanceTimersByTimeAsync(WINDOW_MS)
    }
  }
  const of = <T extends VoiceEvent['type']>(type: T) => events.filter((e): e is Extract<VoiceEvent, { type: T }> => e.type === type)
  return { client, events, of, hear, credentials, command: (c: Command) => command?.(c), micOpen: () => micOpen, pcSound: (level: number) => listeners.get('pcSound')?.({ level }) }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('navigator', { onLine: true })
  forgetSession()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('OpenAI Realtime', () => {
  class Peer {
    connectionState = 'new'
    localDescription: { sdp: string } | null = null
    ontrack: ((e: unknown) => void) | null = null
    onconnectionstatechange: (() => void) | null = null
    closed = false
    sent: Json[] = []
    channel = {
      readyState: 'connecting', onopen: null as (() => void) | null, onmessage: null as ((e: { data: string }) => void) | null, onclose: null as (() => void) | null, onerror: null,
      send: (s: string) => { this.sent.push(JSON.parse(s) as Json) }, close: () => { this.channel.readyState = 'closed' }
    }
    createDataChannel() { return this.channel }
    addTrack() { /* nothing to do */ }
    async createOffer() { return { type: 'offer', sdp: 'offer' } }
    async setLocalDescription(d: { sdp: string }) { this.localDescription = d }
    async setRemoteDescription() {
      this.channel.readyState = 'open'
      this.ontrack?.({ streams: [{}] })
      queueMicrotask(() => this.channel.onopen?.())
    }
    close() { this.closed = true }
    event(e: Json) { this.channel.onmessage!({ data: JSON.stringify(e) }) }
    types() { return this.sent.map((e) => e['type'] as string) }
  }

  function setup(speakReplies = true) {
    const peers: Peer[] = []
    const mutes: boolean[] = []
    const fetched = vi.fn(async (_url: string, _init: RequestInit) => new Response('answer', { status: 201 }))
    const r = rig('openai-realtime', openOpenAI({
      peer: () => { const p = new Peer(); peers.push(p); return p as unknown as RTCPeerConnection },
      fetch: fetched as unknown as typeof fetch,
      speaker: () => ({ mute: (on) => mutes.push(on), level: () => 0, close: () => undefined })
    }), speakReplies)
    return { ...r, peers, mutes, fetched, peer: () => peers.at(-1)! }
  }
  /** One question, up to the model starting to answer aloud. */
  async function ask(t: ReturnType<typeof setup>, response = 'r1'): Promise<void> {
    await t.hear(320, 0)
    await t.hear(960, 0.1)
    await t.hear(900, 0)
    t.peer().event({ type: 'input_audio_buffer.committed', item_id: 'i1' })
    t.peer().event({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'i1', transcript: 'افتح بلندر', usage: { type: 'duration', seconds: 2 } })
    t.peer().event({ type: 'response.created', response: { id: response } })
    t.peer().event({ type: 'output_audio_buffer.started', response_id: response })
    t.peer().event({ type: 'response.output_audio_transcript.delta', response_id: response, delta: 'حاضر' })
  }

  it('connects with the short-lived token and commits turns itself', async () => {
    const t = setup()
    await t.client.start()
    expect(t.fetched.mock.calls[0]![1].headers).toMatchObject({ Authorization: 'Bearer ephemeral' })
    expect(t.peer().sent[0]).toMatchObject({ type: 'session.update', session: { output_modalities: ['audio'], audio: { input: { turn_detection: null, transcription: { model: 'gpt-live-transcribe' } } } } })
    await ask(t)
    const types = t.peer().types()
    expect(types.indexOf('input_audio_buffer.clear')).toBeLessThan(types.indexOf('input_audio_buffer.commit'))
    expect(types.indexOf('input_audio_buffer.commit')).toBeLessThan(types.indexOf('response.create'))
    expect(t.events.map((e) => e.type).filter((x) => x !== 'usage')).toEqual(['connected', 'speech_start', 'speech_end', 'final', 'playback_start', 'assistant_text'])
    expect(t.of('final')[0]!.text).toBe('افتح بلندر')
    expect(t.of('usage')[0]!.record).toEqual({ provider: 'openai-realtime', model: 'gpt-live-transcribe', audioSeconds: 2 })
  })

  it('shows words while the person is still talking', async () => {
    const t = setup()
    await t.client.start()
    await t.hear(320, 0)
    await t.hear(640, 0.1)
    t.peer().event({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'i1', delta: 'افتح' })
    t.peer().event({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'i1', delta: ' بلندر' })
    expect(t.of('partial').map((e) => e.text)).toEqual(['افتح', 'افتح بلندر'])
    expect(t.of('final')).toHaveLength(0)
  })

  it('goes silent on barge-in before the server answers', async () => {
    const t = setup()
    await t.client.start()
    await ask(t)
    t.peer().sent = []
    await t.hear(320, 0.1)
    expect(t.mutes.at(-1)).toBe(true)
    expect(t.peer().types()).toEqual(['response.cancel', 'output_audio_buffer.clear', 'input_audio_buffer.clear'])
    expect(t.of('playback_end')).toMatchObject([{ interrupted: true }])
    // Audio of the reply that was cut must stay silent.
    t.peer().event({ type: 'output_audio_buffer.started', response_id: 'r1' })
    expect(t.mutes.at(-1)).toBe(true)
  })

  it('runs a tool under its registry name and answers after the result', async () => {
    const t = setup()
    await t.client.start()
    await ask(t)
    t.peer().event({ type: 'response.output_item.done', item: { type: 'function_call', status: 'completed', call_id: 'c1', name: 'open_app', arguments: '{"name":"blender"}' } })
    expect(t.of('tool_call')).toMatchObject([{ callId: 'c1', name: 'open.app', args: { name: 'blender' } }])
    t.peer().event({ type: 'output_audio_buffer.stopped', response_id: 'r1' })
    t.peer().event({ type: 'response.done', response: { id: 'r1', status: 'completed', usage: { input_token_details: { text_tokens: 50, audio_tokens: 20, cached_tokens: 10 }, output_token_details: { text_tokens: 5, audio_tokens: 30 } } } })
    expect(t.of('usage').at(-1)!.record).toEqual({ provider: 'openai-realtime', model: 'the-model', inputTokens: 50, cachedTokens: 10, audioInputTokens: 20, outputTokens: 5, audioOutputTokens: 30 })
    t.peer().sent = []
    t.command({ type: 'tool_result', callId: 'c1', name: 'open.app', result: 'done' })
    expect(t.peer().sent).toMatchObject([{ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: 'c1', output: 'done' } }, { type: 'response.create' }])
  })

  it('ignores the half-written arguments of a cancelled reply', async () => {
    const t = setup()
    await t.client.start()
    await ask(t)
    t.peer().event({ type: 'response.output_item.done', item: { type: 'function_call', status: 'incomplete', call_id: 'c1', name: 'open_app', arguments: '{"na' } })
    expect(t.of('tool_call')).toHaveLength(0)
  })

  it('cancel stops the reply and forgets what was queued', async () => {
    const t = setup()
    await t.client.start()
    await ask(t)
    t.command({ type: 'say', text: 'خلصت' })
    t.peer().sent = []
    t.command({ type: 'cancel' })
    expect(t.peer().types()).toEqual(['response.cancel', 'output_audio_buffer.clear'])
    t.peer().event({ type: 'response.done', response: { id: 'r1', status: 'cancelled' } })
    expect(t.peer().types()).not.toContain('response.create')
  })

  it('asks for text only, and never speaks, when replies are silent', async () => {
    const t = setup(false)
    await t.client.start()
    expect(t.peer().sent[0]).toMatchObject({ session: { output_modalities: ['text'] } })
    t.command({ type: 'say', text: 'خلصت' })
    expect(t.peer().types()).not.toContain('response.create')
  })

  it('closes the utterance even if the transcript never comes', async () => {
    const t = setup()
    await t.client.start()
    await t.hear(960, 0.1)
    await t.hear(900, 0)
    expect(t.of('final')).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(6000)
    expect(t.of('final')).toMatchObject([{ text: '' }])
  })

  it('reconnects after a drop and tells the new session what was said', async () => {
    const t = setup()
    await t.client.start()
    await ask(t)
    t.peer().channel.onclose!()
    expect(t.of('disconnected')).toMatchObject([{ willRetry: true }])
    await vi.advanceTimersByTimeAsync(700)
    expect(t.peers).toHaveLength(2)
    expect(t.peers[0]!.closed).toBe(true)
    expect(t.of('connected')).toHaveLength(2)
    expect(JSON.stringify(t.peer().sent)).toContain('User: افتح بلندر')
  })

  it('gives up after repeated failures with one fatal error', async () => {
    const t = setup()
    await t.client.start()
    t.fetched.mockImplementation(async () => new Response('', { status: 500 }))
    t.peer().channel.onclose!()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(t.of('disconnected').at(-1)!.willRetry).toBe(false)
    expect(t.of('error').filter((e) => e.fatal)).toHaveLength(1)
    // The first connection, then one per step of the backoff.
    expect(t.credentials).toHaveBeenCalledTimes(9)
  })

  it('waits for the network instead of counting failures', async () => {
    const t = setup()
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal('addEventListener', (type: string, fn: () => void) => { listeners[type] = fn })
    vi.stubGlobal('removeEventListener', () => undefined)
    await t.client.start()
    vi.stubGlobal('navigator', { onLine: false })
    t.peer().channel.onclose!()
    await vi.advanceTimersByTimeAsync(300_000)
    expect(t.credentials).toHaveBeenCalledTimes(1)
    vi.stubGlobal('navigator', { onLine: true })
    listeners['online']!()
    await vi.advanceTimersByTimeAsync(10)
    expect(t.of('connected')).toHaveLength(2)
  })

  it('fails the start in plain Arabic, and releases the microphone', async () => {
    const t = setup()
    t.credentials.mockRejectedValueOnce(new Error("Error invoking remote method 'nexora:realtime.credentials': BudgetError: هذا الموديل مدفوع."))
    await expect(t.client.start()).rejects.toThrow(/^هذا الموديل مدفوع\.$/)
    expect(t.micOpen()).toBe(false)
  })

  it('stop closes everything and nothing reconnects', async () => {
    const t = setup()
    await t.client.start()
    await t.client.stop()
    await vi.advanceTimersByTimeAsync(60_000)
    expect([t.micOpen(), t.peer().closed, t.peers.length]).toEqual([false, true, 1])
  })
})

describe('Gemini Live', () => {
  class Socket {
    readyState = 1
    binaryType = ''
    onopen: (() => void) | null = null
    onmessage: ((e: { data: unknown }) => void) | null = null
    onclose: ((e: { code: number; reason: string }) => void) | null = null
    sent: Json[] = []
    closed = false
    constructor(readonly url: string) {
      queueMicrotask(() => {
        this.onopen?.()
        this.message({ setupComplete: {} })
      })
    }
    send(s: string) { this.sent.push(JSON.parse(s) as Json) }
    close() { this.closed = true; this.readyState = 3 }
    // The real server sends JSON in binary frames.
    message(m: Json) { this.onmessage?.({ data: new TextEncoder().encode(JSON.stringify(m)).buffer }) }
    others() { return this.sent.filter((m) => !m['realtimeInput'] && !m['setup']) }
  }

  function setup(speakReplies = true) {
    const sockets: Socket[] = []
    const chunks: PcmChunk[] = []
    let flushes = 0
    let player: PlayerOptions | undefined
    let playing = ''
    const r = rig('gemini-live', openGemini({
      socket: (url) => { const s = new Socket(url); sockets.push(s); return s as unknown as WebSocket },
      player: (o) => {
        player = o
        return {
          push(c) { chunks.push(c); if (c.pcm.length && !playing) { playing = c.id; o.onStart(c.id) } },
          flush() { flushes++; if (playing) { const id = playing; playing = ''; o.onEnd(id, true) } },
          level: () => 0, close: () => undefined
        }
      }
    }), speakReplies)
    const socket = () => sockets.at(-1)!
    const server = async (m: Json): Promise<void> => { socket().message(m); await vi.advanceTimersByTimeAsync(1) }
    const done = () => { const id = playing; playing = ''; player!.onEnd(id, false) }
    return { ...r, sockets, socket, server, chunks, flushes: () => flushes, done }
  }
  const audio = { modelTurn: { parts: [{ inlineData: { data: toPcm16Base64(new Float32Array(240).fill(0.1)), mimeType: 'audio/pcm;rate=24000' } }] } }
  it('sends silence instead of a playing video, and the whole sentence once somebody talks over it', async () => {
    const t = setup()
    await t.client.start()
    const levels = () => t.socket().sent.flatMap((m) => (m['realtimeInput']?.audio ? [Buffer.from(m['realtimeInput'].audio.data, 'base64').readInt16LE(0) / 32768] : []))
    const over = async (ms: number, level: number) => { for (let at = 0; at < ms; at += WINDOW_MS) { t.pcSound(0.3); await t.hear(WINDOW_MS, level) } }
    await over(3000, 0.02)
    expect(levels()).toHaveLength(94)
    expect(Math.max(...levels())).toBe(0)
    expect(t.of('speech_start')).toHaveLength(0)
    await over(640, 0.2)
    expect(t.of('speech_start')).toHaveLength(1)
    expect(levels().filter((l) => l > 0.1)).toHaveLength(20)
    await over(1500, 0.02)
    expect(t.of('speech_end')).toHaveLength(1)
    expect(levels().at(-1)).toBe(0)
    t.pcSound(0)
    await t.hear(2000, 0.001)
    expect(levels().at(-1)).toBeGreaterThan(0)
  })
  async function ask(t: ReturnType<typeof setup>): Promise<void> {
    await t.hear(320, 0)
    await t.hear(960, 0.1)
    await t.server({ serverContent: { inputTranscription: { text: 'افتح ' } } })
    await t.server({ serverContent: { inputTranscription: { text: 'بلندر' } } })
    await t.hear(900, 0)
  }

  it('uses the endpoint for short-lived tokens and streams 16 kHz audio', async () => {
    const t = setup()
    await t.client.start()
    expect(t.socket().url).toMatch(/BidiGenerateContentConstrained\?access_token=ephemeral$/)
    await t.hear(64, 0)
    expect(t.socket().sent[0]).toEqual({ setup: { model: 'models/the-model', sessionResumption: {} } })
    expect(t.socket().sent[1]).toMatchObject({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000' } } })
  })

  it('builds partials from pieces and closes the question when the answer starts', async () => {
    const t = setup()
    await t.client.start()
    await ask(t)
    await t.server({ serverContent: { ...audio, outputTranscription: { text: 'حاضر' } } })
    expect(t.of('partial').map((e) => e.text)).toEqual(['افتح', 'افتح بلندر'])
    expect(t.of('final')).toMatchObject([{ text: 'افتح بلندر' }])
    expect(t.of('playback_start')).toHaveLength(1)
    expect(t.of('assistant_text')).toMatchObject([{ text: 'حاضر', done: false }])
    // A straggler belongs to the closed question.
    await t.server({ serverContent: { inputTranscription: { text: '.' } } })
    expect(t.of('speech_start')).toHaveLength(1)
  })

  it('flushes at once on barge-in and drops the rest of that reply', async () => {
    const t = setup()
    await t.client.start()
    await ask(t)
    await t.server({ serverContent: audio })
    await t.hear(320, 0.1)
    expect(t.of('playback_end')).toMatchObject([{ interrupted: true }])
    const count = t.chunks.length
    await t.server({ serverContent: audio })
    expect(t.chunks).toHaveLength(count)
    await t.server({ serverContent: { interrupted: true } })
    await t.server({ serverContent: audio })
    expect(t.chunks.length).toBeGreaterThan(count)
  })

  it('answers a tool call under the name Google knows, unless Google cancelled it', async () => {
    const t = setup()
    await t.client.start()
    await ask(t)
    await t.server({ toolCall: { functionCalls: [{ id: 'a', name: 'open_app', args: { name: 'blender' } }, { id: 'b', name: 'open_app', args: {} }] } })
    expect(t.of('tool_call')).toMatchObject([{ callId: 'a', name: 'open.app' }, { callId: 'b', name: 'open.app' }])
    await t.server({ toolCallCancellation: { ids: ['b'] } })
    t.command({ type: 'tool_result', callId: 'a', name: 'open.app', result: 'done' })
    t.command({ type: 'tool_result', callId: 'b', name: 'open.app', result: 'done' })
    expect(t.socket().others()).toEqual([{ toolResponse: { functionResponses: [{ id: 'a', name: 'open_app', response: { result: 'done' }, scheduling: 'WHEN_IDLE' }] } }])
  })

  it('cancel silences the reply and interrupts the generation', async () => {
    const t = setup()
    await t.client.start()
    await ask(t)
    await t.server({ serverContent: audio })
    t.command({ type: 'cancel' })
    expect(t.of('playback_end')).toMatchObject([{ interrupted: true }])
    expect(t.socket().others()).toMatchObject([{ clientContent: { turnComplete: false } }])
  })

  it('never plays audio when replies are silent, but still shows the text', async () => {
    const t = setup(false)
    await t.client.start()
    await ask(t)
    await t.server({ serverContent: { ...audio, outputTranscription: { text: 'حاضر' } } })
    expect([t.chunks.length, t.of('assistant_text').length]).toEqual([0, 1])
  })

  it('moves to a new connection on goAway without showing an interruption', async () => {
    const t = setup()
    await t.client.start()
    await ask(t)
    await t.server({ sessionResumptionUpdate: { newHandle: 'h1', resumable: true } })
    await t.server({ serverContent: audio })
    await t.server({ goAway: { timeLeft: '50s' } })
    // Not in the middle of a reply.
    expect(t.sockets).toHaveLength(1)
    t.done()
    await t.server({ serverContent: { turnComplete: true } })
    await vi.advanceTimersByTimeAsync(10)
    expect(t.sockets).toHaveLength(2)
    expect(t.socket().sent[0]).toMatchObject({ setup: { sessionResumption: { handle: 'h1' } } })
    expect(t.of('disconnected')).toHaveLength(0)
  })

  it('reconnects after a drop, and does not reuse a handle that was refused', async () => {
    const t = setup()
    await t.client.start()
    await t.server({ sessionResumptionUpdate: { newHandle: 'h1', resumable: true } })
    t.socket().onclose!({ code: 1011, reason: 'internal' })
    expect(t.of('disconnected')).toMatchObject([{ willRetry: true }])
    await vi.advanceTimersByTimeAsync(700)
    expect(t.socket().sent[0]).toMatchObject({ setup: { sessionResumption: { handle: 'h1' } } })
    t.socket().onclose!({ code: 1007, reason: 'bad handle' })
    await vi.advanceTimersByTimeAsync(1500)
    expect(t.sockets).toHaveLength(3)
    expect(t.socket().sent[0]).toMatchObject({ setup: { sessionResumption: {} } })
  })

  it('counts every kind of token once', () => {
    expect(geminiUsage('m', {
      promptTokenCount: 100, responseTokenCount: 60, thoughtsTokenCount: 7,
      promptTokensDetails: [{ modality: 'TEXT', tokenCount: 70 }, { modality: 'AUDIO', tokenCount: 30 }], responseTokensDetails: [{ modality: 'AUDIO', tokenCount: 50 }]
    })).toEqual({ provider: 'gemini-live', model: 'm', inputTokens: 70, audioInputTokens: 30, imageTokens: 0, audioOutputTokens: 50, outputTokens: 17 })
  })
})

it('strips the IPC wrapper from errors', () => {
  expect(plainError(new Error("Error invoking remote method 'x:y': Error: مرحبا"))).toBe('مرحبا')
})
