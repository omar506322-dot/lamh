/** Gemini Live over a WebSocket (BidiGenerateContent). The setup, instructions and tools are bound to the token. */
import type { UsageRecord } from '@shared/contracts'
import type { Command, Link, LinkHost, OpenLink } from './cloud'
import { fromPcm16Base64, toPcm16Base64 } from './pcm'
import { createPlayer, type Player, type PlayerOptions } from './player'

const ENDPOINT = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained'
const CONNECT_MS = 15_000
/** Google sends no "transcript complete" event: after the person stops, this much quiet means that no words follow. */
const SETTLE_MS = 700
/** Words that trickle in after the utterance was closed belong to it and must not open a new one. */
const LATE_MS = 3000
/** Muting closes the session; talking again within this time continues the same conversation. */
const RESUME_MS = 10 * 60_000

interface Blob { data?: string; mimeType?: string }
interface Modality { modality?: string; tokenCount?: number }
/** Only the fields used here; see https://aistudio.google.com/api-reference/live. One message may carry several. */
interface ServerMessage {
  setupComplete?: object
  serverContent?: {
    modelTurn?: { parts?: { inlineData?: Blob; text?: string; thought?: boolean }[] }
    generationComplete?: boolean
    turnComplete?: boolean
    interrupted?: boolean
    inputTranscription?: { text?: string }
    interimInputTranscription?: { text?: string }
    outputTranscription?: { text?: string }
  }
  toolCall?: { functionCalls?: { id?: string; name?: string; args?: unknown }[] }
  toolCallCancellation?: { ids?: string[] }
  goAway?: { timeLeft?: string }
  sessionResumptionUpdate?: { newHandle?: string; resumable?: boolean }
  usageMetadata?: { promptTokenCount?: number; responseTokenCount?: number; thoughtsTokenCount?: number; promptTokensDetails?: Modality[]; responseTokensDetails?: Modality[] }
}

export interface GeminiDeps {
  socket(url: string): WebSocket
  player(o: PlayerOptions): Player
}

const tokens = (details: Modality[] | undefined, kinds: string[]): number =>
  (details ?? []).reduce((n, d) => n + (kinds.includes(d.modality ?? '') ? d.tokenCount ?? 0 : 0), 0)

export function geminiUsage(model: string, u: NonNullable<ServerMessage['usageMetadata']>): UsageRecord {
  const audioInputTokens = tokens(u.promptTokensDetails, ['AUDIO'])
  const imageTokens = tokens(u.promptTokensDetails, ['IMAGE', 'VIDEO'])
  const audioOutputTokens = tokens(u.responseTokensDetails, ['AUDIO'])
  return {
    provider: 'gemini-live', model, audioInputTokens, imageTokens, audioOutputTokens,
    inputTokens: Math.max(0, (u.promptTokenCount ?? 0) - audioInputTokens - imageTokens),
    outputTokens: Math.max(0, (u.responseTokenCount ?? 0) - audioOutputTokens) + (u.thoughtsTokenCount ?? 0)
  }
}

let resume: { model: string; handle: string; at: number } | null = null
/** For tests: every client starts a new conversation. */
export const forgetSession = (): void => { resume = null }

/** Everything that happens on the socket after it opened. */
export function geminiSession(host: LinkHost, model: string, send: (message: object) => void, player: Player) {
  let confirmed = ''
  let reply = ''
  let replyId = ''
  let replies = 0
  let generating = false
  /** The reply was cut off here; the server may still be sending the rest of it. */
  let deaf = false
  let leaving = false
  let finishedAt = 0
  let settle: ReturnType<typeof setTimeout> | undefined
  /** Call id → function name as the provider knows it. */
  const pending = new Map<string, string>()

  const close = (): void => {
    clearTimeout(settle)
    if (!host.hearing.open) return
    host.hearing.finish()
    finishedAt = Date.now()
    confirmed = ''
  }
  /** Closes the utterance once the person has stopped and the words have stopped changing. */
  const settleSoon = (): void => {
    clearTimeout(settle)
    if (host.hearing.open && !host.hearing.talking && host.hearing.heard) settle = setTimeout(close, SETTLE_MS)
  }
  const heard = (text: string): void => {
    if (!text.trim()) return
    if (!host.hearing.open) {
      if (Date.now() - finishedAt < LATE_MS) return
      // Google heard something that was too quiet for the detector here.
      confirmed = ''
      host.hearing.begin()
      host.hearing.partial(text)
      host.hearing.end()
      return settleSoon()
    }
    host.hearing.partial(text)
    settleSoon()
  }
  const endReply = (): void => {
    if (replyId) player.push({ pcm: new Float32Array(0), sampleRate: 24_000, id: replyId, last: true })
    replyId = ''
    if (reply) host.emit({ type: 'assistant_text', text: reply, done: true, at: Date.now() })
    reply = ''
  }
  const cut = (): void => {
    deaf = generating
    player.flush()
    replyId = ''
    if (reply) host.emit({ type: 'assistant_text', text: reply, done: true, at: Date.now() })
    reply = ''
  }
  /** Moves to a new connection as soon as nobody is in the middle of a sentence. */
  const leave = (): void => {
    if (leaving && !generating && !host.hearing.open && !pending.size) host.lost('جلسة Google تتجدد.', true)
  }
  const content = (text: string, turnComplete: boolean): void => send({ clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete } })

  return {
    speechStart(): void {
      clearTimeout(settle)
      confirmed = ''
      cut()
    },
    speechEnd: settleSoon,
    command(c: Command): void {
      if (c.type === 'cancel') {
        const busy = generating
        cut()
        // Any content interrupts the generation; there is no message just for that.
        if (busy) content('(The user stopped you. Say nothing until they speak again.)', false)
      } else if (c.type === 'context') content(`(Information from the app, not from the user: ${c.text})`, false)
      else if (c.type === 'say') {
        const speak = host.settings().voice.speakReplies
        content(speak ? `(From the app, not from the user. Say exactly this to the user, in these words and nothing else: ${c.text})` : `(The app told the user: ${c.text})`, speak)
        if (speak) deaf = false
      } else {
        const name = pending.get(c.callId)
        // Cancelled by the server in the meantime.
        if (name === undefined) return
        pending.delete(c.callId)
        send({ toolResponse: { functionResponses: [{ id: c.callId, name, response: { result: c.result }, scheduling: 'WHEN_IDLE' }] } })
      }
    },
    message(m: ServerMessage): void {
      const s = m.serverContent
      if (s) {
        if (s.inputTranscription?.text) {
          confirmed += s.inputTranscription.text
          heard(confirmed)
        }
        if (s.interimInputTranscription?.text) heard(confirmed + s.interimInputTranscription.text)
        if (s.interrupted) {
          cut()
          generating = false
          deaf = false
        }
        const parts = s.modelTurn?.parts?.filter((p) => !p.thought) ?? []
        const says = s.outputTranscription?.text ?? ''
        if (parts.length || says) {
          generating = true
          // The answer has begun, so the question is complete.
          if (host.hearing.open && !host.hearing.talking && host.hearing.heard) close()
        }
        if (!deaf) {
          for (const p of parts) {
            if (!p.inlineData?.data || !host.settings().voice.speakReplies) continue
            replyId ||= `gemini-${++replies}`
            player.push({ pcm: fromPcm16Base64(p.inlineData.data), sampleRate: Number(/rate=(\d+)/.exec(p.inlineData.mimeType ?? '')?.[1] ?? 24_000), id: replyId, last: false })
          }
          if (says) {
            reply += says
            host.emit({ type: 'assistant_text', text: reply, done: false, at: Date.now() })
          }
        }
        if (s.generationComplete || s.turnComplete) endReply()
        if (s.turnComplete) {
          generating = false
          deaf = false
          leave()
        }
      }
      for (const call of m.toolCall?.functionCalls ?? []) {
        if (!call.id || !call.name) continue
        if (host.hearing.open && !host.hearing.talking) close()
        pending.set(call.id, call.name)
        host.toolCall(call.id, call.name, call.args ?? {})
      }
      for (const id of m.toolCallCancellation?.ids ?? []) pending.delete(id)
      const update = m.sessionResumptionUpdate
      if (update?.resumable && update.newHandle) resume = { model, handle: update.newHandle, at: Date.now() }
      if (m.usageMetadata) host.emit({ type: 'usage', record: geminiUsage(model, m.usageMetadata), at: Date.now() })
      if (m.goAway) {
        leaving = true
        leave()
      }
    },
    stop: () => clearTimeout(settle)
  }
}

function closeReason(e: CloseEvent): string {
  if (/inactivity/i.test(e.reason)) return 'أغلقت Google الجلسة لأنها كانت صامتة.'
  if (/quota|exhausted|rate limit/i.test(e.reason)) return 'بلغنا حد الحصة المجانية لدى Google. حاول بعد قليل أو استعمل الصوت المحلي.'
  return `انقطع الاتصال مع Google (${e.code}).`
}

export const openGemini = (deps: GeminiDeps): OpenLink => (host, credentials, signal) => new Promise<Link>((ok, fail) => {
  const socket = deps.socket(`${ENDPOINT}?access_token=${encodeURIComponent(credentials.token)}`)
  const player = deps.player({ deviceId: host.settings().voice.outputDeviceId, onStart: () => host.audible(true), onEnd: (_, interrupted) => host.audible(false, interrupted) })
  const send = (m: object): void => { if (socket.readyState === 1) socket.send(JSON.stringify(m)) }
  const session = geminiSession(host, credentials.model, send, player)
  let open = false
  const close = (): void => {
    clearTimeout(timeout)
    session.stop()
    player.close()
    socket.close(1000)
  }
  const refuse = (message: string): void => {
    if (open) return
    close()
    fail(new Error(message))
  }
  const timeout = setTimeout(() => refuse('لم ترد خدمة Google في الوقت المناسب.'), CONNECT_MS)
  signal.addEventListener('abort', () => refuse('aborted'), { once: true })

  // Messages are JSON in binary frames; decoding is asynchronous, so they are chained to stay in order.
  let queue = Promise.resolve()
  const receive = async (data: unknown): Promise<void> => {
    const m = JSON.parse(typeof data === 'string' ? data : data instanceof ArrayBuffer ? new TextDecoder().decode(data) : await (data as globalThis.Blob).text()) as ServerMessage
    if (m.setupComplete && !open) {
      open = true
      clearTimeout(timeout)
      ok({
        audio: (window) => send({ realtimeInput: { audio: { data: toPcm16Base64(window), mimeType: 'audio/pcm;rate=16000' } } }),
        speechStart: session.speechStart,
        speechEnd: session.speechEnd,
        command: session.command,
        settingsChanged: () => { if (!host.settings().voice.speakReplies) player.flush() },
        level: player.level,
        close
      })
      return
    }
    if (open) session.message(m)
  }
  socket.binaryType = 'arraybuffer'
  socket.onopen = () => {
    const usable = resume?.model === credentials.model && Date.now() - resume.at < RESUME_MS ? resume.handle : undefined
    // A handle is good for one try: a refused one would fail again and again.
    resume = null
    send({ setup: { ...(credentials.session as object), sessionResumption: usable ? { handle: usable } : {} } })
  }
  socket.onmessage = (e) => { queue = queue.then(() => receive(e.data)).catch((error: unknown) => host.emit({ type: 'error', message: `رسالة غير مفهومة من Google: ${error instanceof Error ? error.message : String(error)}`, fatal: false, at: Date.now() })) }
  socket.onclose = (e) => {
    if (open) host.lost(closeReason(e))
    else refuse(closeReason(e))
  }
})

export const browserGemini: OpenLink = openGemini({ socket: (url) => new WebSocket(url), player: createPlayer })
