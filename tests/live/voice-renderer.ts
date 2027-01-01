/**
 * The page side of voice-renderer.mjs: the real microphone, player, WebRTC and WebSocket code inside Electron.
 * The microphone is Chromium's fake device playing a file; both services are scripted peers on this PC.
 */
import { type NexoraApi, settingsSchema, type VoiceEvent } from '@shared/contracts'
import { type Command, createCloudVoice, type Credentials } from '../../src/renderer/audio/cloud'
import { openGemini } from '../../src/renderer/audio/geminiLive'
import { type MicOptions, openMic } from '../../src/renderer/audio/mic'
import { browserSpeaker, openOpenAI } from '../../src/renderer/audio/openaiRealtime'
import { toPcm16Base64 } from '../../src/renderer/audio/pcm'
import { createPlayer, rmsOfAnalyser } from '../../src/renderer/audio/player'

type Json = Record<string, any>
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, s) => a + s * s, 0) / x.length)
const until = async (what: string, test: () => boolean, ms = 8000): Promise<void> => {
  for (const end = performance.now() + ms; !test(); await sleep(5)) if (performance.now() > end) throw new Error(`waited too long for ${what}`)
}
const tone = (seconds: number, rate = 24_000) => Float32Array.from({ length: seconds * rate }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 440 * i) / rate))
const micOptions: Omit<MicOptions, 'onWindow'> = { deviceId: 'default', echoCancellation: false, ignorePcSound: false, noiseSuppression: false, onProblem: (m) => { throw new Error(m) } }

function app(provider: 'openai-realtime' | 'gemini-live') {
  const events: VoiceEvent[] = []
  let command: ((c: Command) => void) | undefined
  const credentials = async (): Promise<Credentials> => ({ token: 'test', model: 'test-model', expiresAt: Date.now() + 60_000, session: { model: 'models/test-model' } })
  const api = { on: () => () => undefined, realtime: { credentials, report: (e: VoiceEvent) => events.push(e), onCommand: (fn: (c: Command) => void) => { command = fn; return () => undefined } } } as unknown as NexoraApi
  return { api, events, settings: settingsSchema.parse({ voice: { provider, speakReplies: true, echoCancellation: false, ignorePcSound: false, noiseSuppression: false } }), command: (c: Command) => command?.(c), find: (type: VoiceEvent['type']) => events.find((e) => e.type === type) }
}

async function microphone(): Promise<object> {
  const windows: Float32Array[] = []
  const asked = performance.now()
  const mic = await openMic({ ...micOptions, onWindow: (w) => windows.push(w) })
  await until('the first window', () => windows.length > 0)
  const openMs = Math.round(performance.now() - asked)
  const from = windows.length
  const began = performance.now()
  await sleep(4000)
  const perSecond = (windows.length - from) / ((performance.now() - began) / 1000)
  mic.close()
  const atClose = windows.length
  await sleep(300)
  return { openMs, perSecond: +perSecond.toFixed(1), expected: 31.25, windowSamples: windows[0]!.length, loudest: +Math.max(...windows.map(rms)).toFixed(3), windowsAfterClose: windows.length - atClose }
}

/** Muting, and pulling the plug: the list of devices is scripted, the microphone and the code that reacts are real. */
async function unplug(): Promise<object> {
  const devices = navigator.mediaDevices
  const tracks: MediaStreamTrack[] = []
  const problems: string[] = []
  let windows = 0
  let present = true
  const open = devices.getUserMedia.bind(devices)
  const list = devices.enumerateDevices.bind(devices)
  devices.getUserMedia = async (c) => {
    const stream = await open(c)
    tracks.push(...stream.getAudioTracks())
    return stream
  }
  devices.enumerateDevices = async () => (present ? list() : [])
  try {
    const mic = await openMic({ ...micOptions, onWindow: () => windows++, onProblem: (m) => problems.push(m) })
    await until('the first window', () => windows > 0)
    present = false
    devices.dispatchEvent(new Event('devicechange'))
    await until('the report', () => problems.length > 0)
    const releasedOnUnplug = tracks[0]!.readyState === 'ended'
    await sleep(100)
    const atUnplug = windows
    await sleep(300)
    const windowsWhileGone = windows - atUnplug
    const back = performance.now()
    present = true
    devices.dispatchEvent(new Event('devicechange'))
    await until('the microphone to come back', () => windows > atUnplug)
    const backMs = Math.round(performance.now() - back)
    mic.close()
    if (tracks.length !== 2 || !releasedOnUnplug || windowsWhileGone || tracks.some((t) => t.readyState !== 'ended')) throw new Error('a track stayed open')
    return { problems, releasedOnUnplug, windowsWhileGone, backMs, tracksOpened: tracks.length, tracksAfterClose: tracks.map((t) => t.readyState).join(' ') }
  } finally {
    devices.getUserMedia = open
    devices.enumerateDevices = list
  }
}

async function player(): Promise<object> {
  const context = new AudioContext({ latencyHint: 'interactive' })
  const log: { id: string; what: string; at: number }[] = []
  const p = createPlayer({ deviceId: 'default', context, onStart: (id) => log.push({ id, what: 'start', at: performance.now() }), onEnd: (id, cut) => log.push({ id, what: cut ? 'cut' : 'end', at: performance.now() }) })
  await context.resume()
  const pushed = performance.now()
  for (let i = 0; i < 5; i++) p.push({ pcm: tone(0.2), sampleRate: 24_000, id: 'a', last: i === 4 })
  let quiet = 0
  let samples = 0
  await until('the start', () => log.length > 0)
  while (!log.some((e) => e.what === 'end')) {
    samples++
    // Away from both ends, any silent block is a gap between two chunks.
    const t = performance.now() - log[0]!.at
    if (t > 50 && t < 850 && p.level() < 0.05) quiet++
    await sleep(5)
  }
  const [start, end] = log
  p.push({ pcm: tone(3), sampleRate: 24_000, id: 'b', last: true })
  await until('the second start', () => log.length > 2)
  await sleep(300)
  const cutAt = performance.now()
  p.flush()
  await until('silence', () => p.level() < 0.001)
  const silentMs = performance.now() - cutAt
  p.close()
  return { startMs: Math.round(start!.at - pushed), playedMs: Math.round(end!.at - start!.at), expectedMs: 1000, gaps: `${quiet}/${samples}`, flushToSilenceMs: +silentMs.toFixed(1), last: log.at(-1)!.what }
}

async function openai(): Promise<object> {
  const a = app('openai-realtime')
  const received: Json[] = []
  const server = new RTCPeerConnection()
  const ctx = new AudioContext()
  const heard = new AnalyserNode(ctx, { fftSize: 512 })
  let channel: RTCDataChannel | undefined
  let loudest = 0
  const out = new MediaStreamAudioDestinationNode(ctx)
  const voice = new GainNode(ctx, { gain: 0 })
  const osc = new OscillatorNode(ctx, { frequency: 440 })
  osc.connect(voice).connect(out)
  osc.start()
  server.ontrack = (e) => {
    const sink = new Audio()
    sink.muted = true
    sink.srcObject = e.streams[0] ?? new MediaStream([e.track])
    void sink.play()
    new MediaStreamAudioSourceNode(ctx, { mediaStream: sink.srcObject as MediaStream }).connect(heard)
  }
  const say = (e: Json) => channel!.send(JSON.stringify(e))
  server.ondatachannel = (e) => {
    channel = e.channel
    channel.onmessage = (m) => {
      const event = JSON.parse(m.data as string) as Json
      received.push(event)
      if (event['type'] === 'input_audio_buffer.commit') {
        say({ type: 'input_audio_buffer.committed', item_id: 'i1' })
        say({ type: 'conversation.item.input_audio_transcription.completed', item_id: 'i1', transcript: 'وقف وقف' })
      } else if (event['type'] === 'response.create') {
        voice.gain.value = 0.3
        say({ type: 'response.created', response: { id: 'r1' } })
        say({ type: 'output_audio_buffer.started', response_id: 'r1' })
      }
    }
  }
  const answer = async (_: unknown, init?: RequestInit): Promise<Response> => {
    await server.setRemoteDescription({ type: 'offer', sdp: init!.body as string })
    server.addTrack(out.stream.getAudioTracks()[0]!, out.stream)
    await server.setLocalDescription(await server.createAnswer())
    await until('ICE', () => server.iceGatheringState === 'complete')
    return new Response(server.localDescription!.sdp, { status: 201 })
  }
  // Same code as in the app, except for the address the offer goes to.
  const client = createCloudVoice({ provider: 'openai-realtime', api: a.api, settings: a.settings, openMic, open: openOpenAI({ peer: () => new RTCPeerConnection(), fetch: answer as typeof fetch, speaker: browserSpeaker }) })
  let level = { mic: 0, out: 0 }
  let loudestOut = 0
  client.onLevel((l) => { level = l; loudestOut = Math.max(loudestOut, l.out) })
  const asked = performance.now()
  await client.start()
  const connectMs = Math.round(performance.now() - asked)
  const watch = setInterval(() => { loudest = Math.max(loudest, rmsOfAnalyser(heard)) }, 20)
  // The file repeats: its first phrase is the question, the next one talks over the reply.
  await until('playback', () => !!a.find('playback_start'), 15_000)
  await until('an audible reply', () => loudestOut > 0.3)
  await until('barge-in', () => !!a.find('playback_end'), 15_000)
  await until('silence', () => level.out === 0)
  clearInterval(watch)
  const order = a.events.map((e) => e.type)
  await client.stop()
  server.close()
  void ctx.close()
  return { connectMs, serverHeardMic: +loudest.toFixed(3), replyLevel: +loudestOut.toFixed(2), interrupted: (a.find('playback_end') as Json)['interrupted'], events: order.join(' '), sent: received.map((e) => e['type']).join(' ') }
}

async function gemini(port: number): Promise<object> {
  const a = app('gemini-live')
  const client = createCloudVoice({ provider: 'gemini-live', api: a.api, settings: a.settings, openMic, open: openGemini({ socket: () => new WebSocket(`ws://127.0.0.1:${port}`), player: createPlayer }) })
  const asked = performance.now()
  await client.start()
  const connectMs = Math.round(performance.now() - asked)
  await until('playback', () => !!a.find('playback_start'), 15_000)
  await until('barge-in', () => !!a.find('playback_end'), 15_000)
  const order = a.events.map((e) => e.type).filter((t, i, all) => t !== all[i - 1])
  await client.stop()
  return { connectMs, interrupted: (a.find('playback_end') as Json)['interrupted'], final: (a.find('final') as Json | undefined)?.['text'], events: order.join(' ') }
}

export const replyAudio = toPcm16Base64(tone(0.5))
Object.assign(window, { checks: { microphone, unplug, player, openai, gemini, replyAudio } })
