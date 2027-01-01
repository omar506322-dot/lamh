/**
 * OpenAI Realtime over WebRTC. Turns are committed by this client: gpt-live-transcribe, the only model that
 * transcribes while the person is talking, is documented for sessions without server-side turn detection.
 */
import type { UsageRecord } from '@shared/contracts'
import type { Command, Link, LinkHost, OpenLink } from './cloud'
import { followOutput, rmsOfAnalyser } from './player'

const CALLS = 'https://api.openai.com/v1/realtime/calls'
const TRANSCRIBER = 'gpt-live-transcribe'
/**
 * The server hears the microphone this much later than the turn detector here, so clearing its buffer when somebody
 * starts to talk removes the silence before the turn and never the first syllable.
 */
const DELAY_S = 0.3
const CONNECT_MS = 15_000
/** The track never pauses, so minutes of silence would pile up in the server's buffer. */
const DISCARD_MS = 20_000

export interface Speaker { mute(on: boolean): void; level(): number; close(): void }
export interface OpenAIDeps {
  peer(): RTCPeerConnection
  fetch: typeof fetch
  speaker(stream: MediaStream, deviceId: string): Speaker
}

/** Remote WebRTC audio has to run through a media element; the analyser only listens. */
export function browserSpeaker(stream: MediaStream, deviceId: string): Speaker {
  const element = new Audio()
  element.srcObject = stream
  element.autoplay = true
  const unfollow = followOutput(element, deviceId)
  const ctx = new AudioContext()
  const analyser = new AnalyserNode(ctx, { fftSize: 512 })
  new MediaStreamAudioSourceNode(ctx, { mediaStream: stream }).connect(analyser)
  return {
    mute(on) { element.muted = on },
    level: () => (element.muted ? 0 : rmsOfAnalyser(analyser)),
    close() {
      unfollow()
      element.srcObject = null
      void ctx.close()
    }
  }
}

interface Usage {
  output_tokens?: number
  input_token_details?: { text_tokens?: number; audio_tokens?: number; image_tokens?: number; cached_tokens?: number }
  output_token_details?: { text_tokens?: number; audio_tokens?: number }
}
/** Only the fields used here; see the server-events reference. */
interface ServerEvent {
  type: string
  item_id?: string
  response_id?: string
  delta?: string
  transcript?: string
  usage?: { type?: string; seconds?: number; input_token_details?: { text_tokens?: number; audio_tokens?: number }; output_tokens?: number } | null
  item?: { type?: string; status?: string; call_id?: string; name?: string; arguments?: string }
  response?: { id?: string; status?: string; status_details?: { error?: { code?: string; message?: string } } | null; usage?: Usage | null }
  error?: { code?: string | null; message?: string; event_id?: string | null }
}

const count = (n: number | undefined, key: keyof UsageRecord): Partial<UsageRecord> => (n ? { [key]: n } : {})

/** Everything that happens on the data channel. Knows nothing about WebRTC. */
export function openaiSession(host: LinkHost, model: string, send: (event: object) => void, voice: { mute(on: boolean): void }) {
  let active = ''
  let audible = false
  let reply = ''
  /** Calls the model still waits for. */
  const pending = new Set<string>()
  /** 'user' answers what was just said, even while a slow tool is still running; 'tools' waits for every result. */
  let owed: 'user' | 'tools' | null = null
  let requests = 0
  let item = ''
  let words = ''
  const closed = new Set<string>()
  const says: string[] = []
  const at = (): number => Date.now()

  /** One response at a time: the next one starts when the last is done and nobody is talking. */
  const respond = (): void => {
    if (active || host.hearing.talking) return
    const say = says.shift()
    if (say === undefined && (!owed || (owed === 'tools' && pending.size))) return
    // Doubles as the event id, so an error can be matched to the request it refuses.
    active = `request-${++requests}`
    if (say !== undefined) send({ type: 'response.create', event_id: active, response: { instructions: `Say exactly this to the user, in these words and nothing else:\n${say}`, tool_choice: 'none' } })
    else {
      owed = null
      send({ type: 'response.create', event_id: active })
    }
  }
  const silence = (): void => {
    if (active) send({ type: 'response.cancel' })
    if (!audible) return
    // Muted here first: the server needs a round trip to stop its stream.
    voice.mute(true)
    send({ type: 'output_audio_buffer.clear' })
    audible = false
    host.audible(false, true)
  }
  const forget = (id: string): void => {
    closed.add(id)
    if (closed.size > 50) closed.delete(closed.values().next().value!)
  }
  const configure = (): void => {
    send({
      type: 'session.update',
      session: {
        type: 'realtime',
        output_modalities: [host.settings().voice.speakReplies ? 'audio' : 'text'],
        audio: { input: { transcription: { model: TRANSCRIBER, languages: ['ar', 'en'] }, turn_detection: null } }
      }
    })
  }
  const note = (text: string): void => send({ type: 'conversation.item.create', item: { type: 'message', role: 'system', content: [{ type: 'input_text', text }] } })

  return {
    begin(): void {
      configure()
      const before = host.history()
      if (before) note(`The connection was renewed. The conversation so far:\n${before}`)
    },
    configure,
    discardSilence(): void {
      if (!host.hearing.open) send({ type: 'input_audio_buffer.clear' })
    },
    speechStart(): void {
      silence()
      owed = null
      says.length = 0
      if (item) forget(item)
      item = ''
      words = ''
      send({ type: 'input_audio_buffer.clear' })
    },
    speechEnd(): void {
      send({ type: 'input_audio_buffer.commit' })
      owed = 'user'
      respond()
    },
    command(c: Command): void {
      if (c.type === 'cancel') {
        says.length = 0
        owed = null
        silence()
      } else if (c.type === 'context') note(c.text)
      else if (c.type === 'say') {
        if (host.settings().voice.speakReplies) {
          says.push(c.text)
          respond()
        } else note(`The app told the user: ${c.text}`)
      } else {
        send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: c.callId, output: c.result } })
        pending.delete(c.callId)
        owed ??= 'tools'
        respond()
      }
    },
    event(e: ServerEvent): void {
      switch (e.type) {
        case 'conversation.item.input_audio_transcription.delta':
          // Sounds between two turns are transcribed too, and belong to nobody.
          if (!host.hearing.open || !e.item_id || closed.has(e.item_id)) break
          if (e.item_id !== item) words = ''
          item = e.item_id
          words += e.delta ?? ''
          host.hearing.partial(words)
          break
        case 'input_audio_buffer.committed':
          if (host.hearing.open && !host.hearing.talking && e.item_id) item = e.item_id
          break
        case 'conversation.item.input_audio_transcription.completed': {
          const u = e.usage
          if (u) {
            host.emit({
              type: 'usage', at: at(),
              record: { provider: 'openai-realtime', model: TRANSCRIBER, ...count(u.seconds, 'audioSeconds'), ...count(u.input_token_details?.text_tokens, 'inputTokens'), ...count(u.input_token_details?.audio_tokens, 'audioInputTokens'), ...count(u.output_tokens, 'outputTokens') }
            })
          }
          if (e.item_id && e.item_id === item && !host.hearing.talking) {
            host.hearing.finish(e.transcript)
            forget(item)
            item = ''
          }
          break
        }
        case 'conversation.item.input_audio_transcription.failed':
          if (e.item_id === item && !host.hearing.talking) host.hearing.finish()
          break
        case 'response.created':
          active = e.response?.id ?? 'unknown'
          reply = ''
          // Requested just before the user started to talk again.
          if (host.hearing.talking) send({ type: 'response.cancel' })
          break
        case 'response.output_audio_transcript.delta':
        case 'response.output_text.delta':
          if (e.response_id !== active) break
          reply += e.delta ?? ''
          host.emit({ type: 'assistant_text', text: reply, done: false, at: at() })
          break
        case 'output_audio_buffer.started':
          // Audio of a reply that was already cut off here.
          if (host.hearing.talking) break
          voice.mute(false)
          audible = true
          host.audible(true)
          break
        case 'output_audio_buffer.stopped':
        case 'output_audio_buffer.cleared':
          if (!audible) break
          audible = false
          host.audible(false, e.type === 'output_audio_buffer.cleared')
          break
        case 'response.output_item.done':
          // The arguments of a cancelled response are cut off somewhere in the middle.
          if (e.item?.type === 'function_call' && e.item.status === 'completed' && e.item.call_id && e.item.name) {
            let args: unknown
            try {
              args = JSON.parse(e.item.arguments || '{}')
            } catch {
              send({ type: 'conversation.item.create', item: { type: 'function_call_output', call_id: e.item.call_id, output: 'The arguments were not valid JSON.' } })
              owed ??= 'tools'
              break
            }
            pending.add(e.item.call_id)
            host.toolCall(e.item.call_id, e.item.name, args)
          }
          break
        case 'response.done': {
          const { usage: u, status, status_details: details } = e.response ?? {}
          if (u) {
            const input = u.input_token_details
            const output = u.output_token_details
            host.emit({
              type: 'usage', at: at(),
              record: {
                provider: 'openai-realtime', model,
                ...count(input?.text_tokens, 'inputTokens'), ...count(input?.cached_tokens, 'cachedTokens'), ...count(input?.audio_tokens, 'audioInputTokens'), ...count(input?.image_tokens, 'imageTokens'),
                ...count(output ? output.text_tokens : u.output_tokens, 'outputTokens'), ...count(output?.audio_tokens, 'audioOutputTokens')
              }
            })
          }
          if (status === 'failed') {
            const quota = /quota|billing/.test(details?.error?.code ?? '')
            host.emit({ type: 'error', message: quota ? 'لا يوجد رصيد كافٍ في حساب OpenAI.' : `لم يستطع النموذج أن يجيب: ${details?.error?.message ?? 'سبب غير معروف'}`, fatal: false, at: at() })
          }
          active = ''
          host.emit({ type: 'assistant_text', text: reply, done: true, at: at() })
          respond()
          break
        }
        case 'error':
          // Cancelling a reply that has just ended is harmless.
          if (e.error?.code === 'response_cancel_not_active') break
          if (e.error?.event_id === active) active = ''
          if (e.error?.code === 'input_audio_buffer_commit_empty') host.hearing.finish()
          else if (e.error?.code === 'session_expired') host.lost('انتهت مدة الجلسة عند OpenAI.', true)
          else host.emit({ type: 'error', message: `خدمة OpenAI: ${e.error?.message ?? 'خطأ غير معروف'}`, fatal: false, at: at() })
      }
    }
  }
}

export const openOpenAI = (deps: OpenAIDeps): OpenLink => async (host, credentials, signal): Promise<Link> => {
  const pc = deps.peer()
  let out: Speaker | null = null
  let gone: ReturnType<typeof setTimeout> | undefined
  let discard: ReturnType<typeof setInterval> | undefined
  const channel = pc.createDataChannel('oai-events')
  const track = host.mic.track(DELAY_S)
  const close = (): void => {
    clearTimeout(gone)
    clearInterval(discard)
    out?.close()
    track.stop()
    channel.close()
    pc.close()
  }
  const session = openaiSession(host, credentials.model, (e) => { if (channel.readyState === 'open') channel.send(JSON.stringify(e)) }, { mute: (on) => out?.mute(on) })
  try {
    pc.ontrack = (e) => {
      out?.close()
      out = deps.speaker(e.streams[0] ?? new MediaStream([e.track]), host.settings().voice.outputDeviceId)
    }
    pc.addTrack(track)
    channel.onmessage = (e) => session.event(JSON.parse(String(e.data)) as ServerEvent)
    const opened = new Promise<void>((ok, fail) => {
      channel.onopen = () => ok()
      channel.onerror = () => fail(new Error('لم أستطع فتح قناة الصوت مع OpenAI.'))
      signal.addEventListener('abort', () => fail(new Error('aborted')), { once: true })
      setTimeout(() => fail(new Error('لم ترد خدمة OpenAI في الوقت المناسب.')), CONNECT_MS)
    })
    // Nobody waits for it yet when the request below fails first.
    opened.catch(() => undefined)
    await pc.setLocalDescription(await pc.createOffer())
    let response: Response
    try {
      response = await deps.fetch(CALLS, { method: 'POST', headers: { Authorization: `Bearer ${credentials.token}`, 'Content-Type': 'application/sdp' }, body: pc.localDescription?.sdp ?? '', signal: AbortSignal.any([signal, AbortSignal.timeout(CONNECT_MS)]) })
    } catch {
      throw new Error('تعذّر الوصول إلى خدمة OpenAI. تأكد من اتصال الإنترنت.')
    }
    if (!response.ok) throw new Error(`خدمة OpenAI رفضت الاتصال (HTTP ${response.status}).`)
    await pc.setRemoteDescription({ type: 'answer', sdp: await response.text() })
    await opened
  } catch (e) {
    close()
    throw e
  }
  channel.onclose = () => host.lost('انقطع الاتصال مع OpenAI.')
  pc.onconnectionstatechange = () => {
    clearTimeout(gone)
    if (pc.connectionState === 'failed') host.lost('انقطع الاتصال مع OpenAI.')
    // WebRTC often recovers from a short gap by itself.
    else if (pc.connectionState === 'disconnected') gone = setTimeout(() => host.lost('انقطع الاتصال مع OpenAI.'), 4000)
  }
  session.begin()
  discard = setInterval(session.discardSilence, DISCARD_MS)
  return {
    speechStart: session.speechStart,
    speechEnd: session.speechEnd,
    command: session.command,
    settingsChanged: session.configure,
    level: () => out?.level() ?? 0,
    close
  }
}

export const browserOpenAI: OpenLink = openOpenAI({ peer: () => new RTCPeerConnection(), fetch: (...a) => fetch(...a), speaker: browserSpeaker })
