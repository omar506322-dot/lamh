/**
 * What both cloud voices share: microphone, turn taking on this PC, reconnecting, and the bridge to the main process.
 * Turns are detected here and not on the server, so an interruption silences the reply without a network round trip.
 */
import type { NexoraApi, Settings, VoiceEvent, VoiceProviderId } from '@shared/contracts'
import { rmsOf, Segmenter } from '../../main/voice/segmenter'
import { looksUnfinished } from '../../main/voice/text'
import { EnergyDetector } from './detector'
import { Hearing } from './hearing'
import type { Mic, MicOptions } from './mic'
import { meter } from './pcm'

export interface VoiceClient {
  start(): Promise<void>
  stop(): Promise<void>
  /** The microphone only; replies go on. */
  setMuted(on: boolean): Promise<void>
  onLevel(fn: (level: { mic: number; out: number }) => void): void
  dispose(): void
}

export type CloudProvider = Exclude<VoiceProviderId, 'local'>
export type Command = Parameters<Parameters<NexoraApi['realtime']['onCommand']>[0]>[0]
/** `toolNames` maps the function names a provider accepts back to the names of the registry. */
export type Credentials = Awaited<ReturnType<NexoraApi['realtime']['credentials']>> & { toolNames?: Record<string, string> }

/** What a connection may ask of its owner. */
export interface LinkHost {
  readonly hearing: Hearing
  readonly mic: Mic
  settings(): Settings
  emit(e: VoiceEvent): void
  /** The assistant became audible, or silent again. Reports it and tells the turn detector to expect an echo. */
  audible(on: boolean, interrupted?: boolean): void
  toolCall(callId: string, wireName: string, args: unknown): void
  /** The connection is gone. `seamless`: the server asked for a new one and the conversation continues in it. */
  lost(reason: string, seamless?: boolean): void
  /** The last exchanges as text, for a provider that cannot resume a session. */
  history(): string
}

/** One live connection. */
export interface Link {
  audio?(window: Float32Array): void
  speechStart(bargeIn: boolean): void
  speechEnd(): void
  command(c: Command): void
  settingsChanged?(): void
  level(): number
  close(): void
}
/** Resolves when the provider is ready to listen. */
export type OpenLink = (host: LinkHost, credentials: Credentials, signal: AbortSignal) => Promise<Link>

export interface CloudOptions {
  provider: CloudProvider
  api: NexoraApi
  settings: Settings
  open: OpenLink
  openMic(o: MicOptions): Promise<Mic>
}

const RETRY_MS = [500, 1000, 2000, 4000, 8000, 15_000, 15_000, 15_000]
/** A connection that lived this long was a good one: the next failure starts counting from zero. */
const STABLE_MS = 10_000
const LEVEL_MS = 50

/** Electron wraps errors from the main process in English boilerplate; the sentence for the user is at the end. */
export const plainError = (e: unknown): string =>
  (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']*': /, '').replace(/^\w*Error: /, '')

const online = (): boolean => globalThis.navigator?.onLine !== false

export function createCloudVoice({ provider, api, settings: initial, open, openMic }: CloudOptions): VoiceClient {
  let settings = initial
  let mic: Mic | null = null
  let link: Link | null = null
  let stopped = true
  let playing = false
  let attempt = 0
  let life = new AbortController()
  let micRms = 0
  let retry: ReturnType<typeof setTimeout> | undefined
  let stable: ReturnType<typeof setTimeout> | undefined
  let meterTimer: ReturnType<typeof setInterval> | undefined
  let onLevel: ((level: { mic: number; out: number }) => void) | null = null
  let off: (() => void)[] = []
  let waiting: Command[] = []
  let calls = new Set<string>()
  const talk: string[] = []
  const detector = new EnergyDetector(settings.voice.sensitivity)
  const segmenter = new Segmenter({ hangoverMs: 700, maxTurnMs: 60_000 })

  const emit = (e: VoiceEvent): void => {
    if (e.type === 'partial') segmenter.openEnded = looksUnfinished(e.text)
    const line = e.type === 'final' && e.text ? `User: ${e.text}` : e.type === 'assistant_text' && e.done && e.text ? `Assistant: ${e.text}` : ''
    if (line) {
      talk.push(line)
      if (talk.length > 12) talk.shift()
    }
    api.realtime.report(e)
  }
  const hearing = new Hearing(provider, emit)

  let muted = false
  /** The last window was sent as silence. */
  let gated = false
  function onWindow(heard: Float32Array): void {
    // Silence instead of nothing: a sentence that was cut by the mute button ends normally, and the service sees no gap.
    const window = muted ? new Float32Array(heard.length) : heard
    const level = rmsOf(window)
    micRms = level
    const speech = detector.push(level)
    if (!link) return
    const wasActive = segmenter.active
    const events = segmenter.push(window, speech)
    // While a video plays, the service gets silence until somebody talks over it, and then also how that began.
    if (gated && !wasActive && segmenter.active) for (const w of segmenter.recorded) link.audio?.(w)
    else link.audio?.(wasActive || segmenter.active || !segmenter.pcPlaying ? window : new Float32Array(window.length))
    gated = !segmenter.active && segmenter.pcPlaying
    for (const e of events) {
      if (e.type === 'start') {
        hearing.begin()
        link.speechStart(e.bargeIn)
      } else if (e.type === 'end') {
        hearing.end()
        link.speechEnd()
      }
    }
  }

  const host = (mine: AbortSignal, names: Record<string, string>): LinkHost => ({
    hearing,
    mic: mic!,
    settings: () => settings,
    emit: (e) => { if (!mine.aborted) emit(e) },
    audible(on, interrupted = false) {
      if (on === playing) return
      playing = on
      segmenter.setPlaying(on)
      emit(on ? { type: 'playback_start', at: Date.now() } : { type: 'playback_end', interrupted, at: Date.now() })
    },
    toolCall(callId, wireName, args) {
      if (mine.aborted) return
      calls.add(callId)
      emit({ type: 'tool_call', callId, name: names[wireName] ?? wireName, args, at: Date.now() })
    },
    // Until it is open, a connection fails by rejecting.
    lost: (reason, seamless) => { if (!mine.aborted && link) lost(reason, seamless) },
    history: () => talk.join('\n')
  })

  /** Ends the current connection without touching the microphone. */
  function drop(): void {
    life.abort()
    clearTimeout(stable)
    const old = link
    link = null
    old?.close()
    hearing.finish()
    if (segmenter.active) segmenter.finish('stopped')
    if (playing) {
      playing = false
      segmenter.setPlaying(false)
      emit({ type: 'playback_end', interrupted: true, at: Date.now() })
    }
    // A new connection does not know the calls of the old one.
    calls = new Set()
  }

  async function connect(): Promise<void> {
    life.abort()
    life = new AbortController()
    const { signal } = life
    const credentials: Credentials = await api.realtime.credentials(provider)
    if (signal.aborted) return
    const next = await open(host(signal, credentials.toolNames ?? {}), credentials, signal)
    if (signal.aborted) return next.close()
    link = next
    stable = setTimeout(() => { attempt = 0 }, STABLE_MS)
    emit({ type: 'connected', provider, at: Date.now() })
    for (const c of waiting.splice(0)) command(c)
  }

  function lost(reason: string, seamless = false): void {
    drop()
    if (stopped) return
    if (seamless) return again(0, reason)
    const offline = !online()
    const giveUp = !offline && attempt >= RETRY_MS.length
    emit({ type: 'disconnected', reason: offline ? 'انقطع الإنترنت. سأعود تلقائياً حين يعود الاتصال.' : reason, willRetry: !giveUp, at: Date.now() })
    if (giveUp) {
      emit({ type: 'error', message: `لم أستطع إعادة الاتصال بخدمة الصوت: ${reason}`, fatal: true, at: Date.now() })
      return
    }
    // Waiting for the network is not a failure of the service.
    if (offline) return
    const delay = RETRY_MS[attempt++]!
    again(delay * (0.8 + Math.random() * 0.4), reason)
  }
  function again(delay: number, reason: string): void {
    clearTimeout(retry)
    retry = setTimeout(() => {
      if (stopped || link) return
      const attempted = connect()
      const { signal } = life
      attempted.catch((e: unknown) => { if (!signal.aborted) lost(plainError(e) || reason) })
    }, delay)
  }

  function command(c: Command): void {
    if (c.type === 'cancel') waiting = []
    if (!link) {
      if (c.type !== 'cancel' && waiting.length < 20) waiting.push(c)
      return
    }
    if (c.type === 'tool_result' && !calls.delete(c.callId)) link.command({ type: 'context', text: `Result of ${c.name}, requested before the connection was renewed: ${c.result}` })
    else link.command(c)
  }

  async function stop(): Promise<void> {
    if (stopped) return
    drop()
    stopped = true
    clearTimeout(retry)
    clearInterval(meterTimer)
    for (const f of off) f()
    off = []
    waiting = []
    mic?.close()
    mic = null
  }

  return {
    async start() {
      if (!stopped) return
      stopped = false
      attempt = 0
      if (!online()) {
        stopped = true
        throw new Error('لا يوجد اتصال بالإنترنت، والصوت السحابي يحتاج إليه. الصوت المحلي يعمل من دونه.')
      }
      try {
        mic = await openMic({
          deviceId: settings.voice.inputDeviceId, echoCancellation: settings.voice.echoCancellation, ignorePcSound: settings.voice.ignorePcSound, noiseSuppression: settings.voice.noiseSuppression,
          onWindow, onProblem: (message) => emit({ type: 'error', message, fatal: false, at: Date.now() })
        })
        if (stopped) return mic.close()
        await connect()
      } catch (e) {
        await stop()
        throw new Error(plainError(e))
      }
      if (stopped) return
      const back = (): void => { if (!link) again(0, '') }
      globalThis.addEventListener?.('online', back)
      off = [
        api.realtime.onCommand(command),
        api.on('settings', (s) => {
          settings = s
          detector.sensitivity = s.voice.sensitivity
          link?.settingsChanged?.()
        }),
        // The level of the other programs, measured by the host. Nothing of their sound itself comes here.
        api.on('pcSound', ({ level }) => {
          segmenter.setPcSound(settings.voice.ignorePcSound ? level : 0)
          mic?.pcSound(level)
        }),
        () => globalThis.removeEventListener?.('online', back)
      ]
      meterTimer = setInterval(() => onLevel?.({ mic: meter(micRms), out: meter(link?.level() ?? 0) }), LEVEL_MS)
    },
    stop,
    async setMuted(on) { muted = on },
    onLevel(fn) { onLevel = fn },
    dispose() {
      onLevel = null
      void stop()
    }
  }
}
