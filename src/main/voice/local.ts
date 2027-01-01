/** Main-process side of the local voice: starts the speech process, restarts it when it dies, forwards events. */
import { fork } from 'node:child_process'
import type { Settings, VoiceEvent } from '@shared/contracts'
import { createExact } from './exact'
import type { PlaybackEvent, PlayChunk } from './pipeline'
import type { EngineConfig, FromEngine, ToEngine } from './protocol'
import { DEFAULT_VOICE, VOICES } from './tts'
import { expectedWords } from './vocabulary'

export interface LocalVoiceOptions {
  runtimeDir: string
  getSettings(): Settings
  /** Names worth recognising: installed apps, project names, contacts… Most important first. */
  getVocabulary(): string[]
  emit(e: VoiceEvent): void
  play(chunk: PlayChunk): void
  flush(): void
  /** The saved Gemini key. Used only when settings.voice.hearing is 'gemini', and only in the main process. */
  getGeminiKey?(): string | undefined
  /** Throws when a model may not be used, for example because it would cost money (cost.assertAllowed). */
  assertFree?(provider: string, model: string): void
  /** Whether the language model is on the graphics card now, so that hearing knows how much room is really left. */
  brainLoaded?(): boolean
  /** For the log: why Gemini is not asked for a while. */
  note?(message: string): void
  /** Path of the built speech process. Electron builds resolve it; plain Node callers pass their own. */
  enginePath?: string
}

export interface LocalVoice {
  /** Resolves when the models are loaded and speech is understood. Rejects with an Arabic message. */
  start(): Promise<void>
  stop(): Promise<void>
  pushMic(frame: Float32Array): void
  /** Queues speech; resolves when it was heard to the end or cut off. */
  say(input: string | AsyncIterable<string>): Promise<{ interrupted: boolean }>
  stopSpeaking(): void
  onPlayback(e: PlaybackEvent): void
  /** Closes an open sentence now, e.g. when the microphone is muted. */
  stopListening(): void
  /** How loud the other programs of this PC are now, 0..1 (host notification event.pcSound). */
  pcSound(level: number): void
  /**
   * How much the last words may belong to something this PC plays, for whoever decides what they mean: 0 when only the
   * user could be heard, otherwise how loud it played while they were said.
   */
  background(): number
}

/** A sentence ends about this long before its words are known, and a video that stopped then still belongs to it. */
const LATELY_MS = 2500

interface Proc { send(m: ToEngine): void; kill(): void; readonly pid: number | undefined }

async function launch(path: string, onMessage: (m: FromEngine) => void, onExit: (code: number | null) => void): Promise<Proc> {
  if (process.versions.electron) {
    const { utilityProcess } = await import('electron')
    const p = utilityProcess.fork(path, [], { serviceName: 'NEXORA Speech' })
    p.on('message', (m) => onMessage(m as FromEngine))
    p.once('exit', (code) => onExit(code))
    return { send: (m) => p.postMessage(m), kill: () => void p.kill(), get pid() { return p.pid } }
  }
  const p = fork(path, [], { serialization: 'advanced' })
  p.on('message', (m) => onMessage(m as FromEngine))
  p.once('exit', (code) => onExit(code))
  return { send: (m) => void (p.connected && p.send(m)), kill: () => void p.kill(), get pid() { return p.pid } }
}

export function engineConfig(s: Settings, vocabulary: string[], exact = false): EngineConfig {
  const voice = s.voice.voiceId['local'] ?? DEFAULT_VOICE
  return {
    language: s.uiLanguage,
    vocabulary: expectedWords(vocabulary.slice(0, 80), s.uiLanguage),
    exact,
    voice: VOICES.includes(voice) ? voice : DEFAULT_VOICE,
    speed: s.voice.speed,
    speakReplies: s.voice.speakReplies,
    sensitivity: s.voice.sensitivity
  }
}

export function createLocalVoice(o: LocalVoiceOptions): LocalVoice {
  let proc: Proc | null = null
  let running = false
  let whisperPids: number[] = []
  let sent = ''
  let frames = 0
  let counter = 0
  let crashes: number[] = []
  let died = 0
  let boot: { ok(): void; fail(e: Error): void } | null = null
  let onExited = (): void => undefined
  let exited: Promise<void> = Promise.resolve()
  const said = new Map<number, (r: { interrupted: boolean }) => void>()
  const exact = createExact({ getKey: () => o.getGeminiKey?.(), ...(o.assertFree && { assertFree: o.assertFree }), ...(o.note && { note: o.note }) })
  const config = (): EngineConfig => {
    const s = o.getSettings()
    return { ...engineConfig(s, o.getVocabulary(), s.voice.hearing === 'gemini' && exact.ready()), brainLoaded: o.brainLoaded?.() ?? false }
  }
  /** What the other programs played lately, and since when somebody has been talking. */
  let played: { at: number; level: number }[] = []
  let talkingSince: number | null = null

  const syncConfig = (): void => {
    const c = config()
    const s = JSON.stringify(c)
    if (s === sent) return
    sent = s
    proc?.send({ t: 'config', config: c })
  }

  const onMessage = (m: FromEngine): void => {
    if (m.t === 'event') {
      if (m.e.type === 'speech_start') talkingSince = Date.now()
      o.emit(m.e)
      if (m.e.type === 'final') talkingSince = null
    } else if (m.t === 'exact') {
      const s = o.getSettings()
      // Asked again here: the user may have switched it off a moment ago.
      const answer = s.voice.hearing === 'gemini' ? exact.transcribe(m.pcm, { language: s.uiLanguage, vocabulary: expectedWords(o.getVocabulary(), s.uiLanguage) }) : Promise.resolve(null)
      void answer.then((text) => proc?.send({ t: 'exact', id: m.id, text }))
    }
    else if (m.t === 'play') o.play(m.chunk)
    else if (m.t === 'flush') o.flush()
    else if (m.t === 'whisper') whisperPids = m.pids
    else if (m.t === 'said') {
      said.get(m.id)?.({ interrupted: m.interrupted })
      said.delete(m.id)
    } else if (m.t === 'backend') {
      if (m.backend === 'cpu' && m.reason) {
        o.emit({ type: 'error', message: `بطاقة الرسوم غير متاحة الآن، لذلك أفهمك بالمعالج وردّي أبطأ. سأعود إليها تلقائياً حين تتفرغ. (${m.reason})`, fatal: false, at: Date.now() })
      }
    } else if (m.t === 'ready') {
      o.emit({ type: 'connected', provider: 'local', at: Date.now() })
      boot?.ok()
      boot = null
    } else {
      const message = /not installed/.test(m.message) ? 'مكونات الصوت المحلي غير مثبتة بعد. ثبّتها من الإعدادات.' : `تعذّر تشغيل الصوت المحلي: ${m.message}`
      o.emit({ type: 'error', message, fatal: true, at: Date.now() })
      running = false
      proc?.kill()
      boot?.fail(new Error(message))
      boot = null
    }
  }

  const cleanUp = (): void => {
    proc = null
    for (const pid of whisperPids) {
      try { process.kill(pid) } catch { /* it already exited with its parent */ }
    }
    whisperPids = []
    for (const done of said.values()) done({ interrupted: true })
    said.clear()
  }

  const onExit = (code: number | null): void => {
    cleanUp()
    onExited()
    if (!running) return
    died++
    o.flush()
    const now = Date.now()
    crashes = [...crashes.filter((t) => now - t < 60_000), now]
    const willRetry = crashes.length <= 3
    o.emit({ type: 'disconnected', reason: `توقفت عملية الصوت (${code ?? '?'})`, willRetry, at: now })
    if (willRetry) {
      setTimeout(() => { if (running && !proc) void open() }, 300 * crashes.length)
      return
    }
    running = false
    const message = 'الصوت المحلي يتوقف باستمرار. أعد تشغيل التطبيق أو اختر مزوداً آخر من الإعدادات.'
    o.emit({ type: 'error', message, fatal: true, at: now })
    boot?.fail(new Error(message))
    boot = null
  }

  const open = async (): Promise<void> => {
    const path = o.enginePath ?? (await import('./engine?modulePath')).default
    const p = await launch(path, onMessage, onExit)
    if (!running) return p.kill()
    proc = p
    exited = new Promise((ok) => { onExited = ok })
    const c = config()
    sent = JSON.stringify(c)
    p.send({ t: 'init', runtimeDir: o.runtimeDir, config: c, crashes: died })
  }

  let started: Promise<void> | null = null
  return {
    start() {
      if (running && started) return started
      running = true
      crashes = []
      died = 0
      started = new Promise<void>((ok, fail) => { boot = { ok, fail } })
      open().catch((e: unknown) => {
        running = false
        boot?.fail(e instanceof Error ? e : new Error(String(e)))
        boot = null
      })
      return started
    },
    async stop() {
      if (!running) return
      running = false
      boot?.fail(new Error('stopped'))
      boot = null
      const p = proc
      if (p) {
        p.send({ t: 'shutdown' })
        await Promise.race([exited, new Promise((ok) => setTimeout(ok, 1500))])
      }
      // Still there: it hangs inside a native call.
      if (proc) {
        cleanUp()
        p?.kill()
      }
      o.flush()
      o.emit({ type: 'disconnected', reason: 'أُوقف الصوت', willRetry: false, at: Date.now() })
    },
    pushMic(frame) {
      if (!proc) return
      // Settings and vocabulary may change at any time; looking once a second is cheap and never late for long.
      if (frames++ % 30 === 0) syncConfig()
      proc.send({ t: 'mic', frame })
    },
    async say(input) {
      if (!proc) return { interrupted: true }
      syncConfig()
      const id = ++counter
      const result = new Promise<{ interrupted: boolean }>((ok) => said.set(id, ok))
      if (typeof input === 'string') proc.send({ t: 'say', id, delta: input, end: true })
      else {
        try {
          for await (const delta of input) {
            if (!said.has(id)) break
            proc?.send({ t: 'say', id, delta })
          }
        } finally {
          proc?.send({ t: 'say', id, end: true })
        }
      }
      return result
    },
    stopSpeaking() { proc?.send({ t: 'stopSpeaking' }) },
    stopListening() { proc?.send({ t: 'stopListening' }) },
    onPlayback(e) { proc?.send({ t: 'playback', e }) },
    pcSound(level) {
      if (!Number.isFinite(level) || !o.getSettings().voice.ignorePcSound) level = 0
      const at = Date.now()
      played = [...played.filter((p) => at - p.at < 30_000), ...(level > 0 ? [{ at, level }] : [])]
      proc?.send({ t: 'pcSound', level })
    },
    background() {
      if (!o.getSettings().voice.ignorePcSound) return 0
      const from = Math.min(Date.now(), talkingSince ?? Infinity) - LATELY_MS
      return played.reduce((most, p) => (p.at >= from ? Math.max(most, p.level) : most), 0)
    }
  }
}
