/**
 * One conversation: what the user says goes to the live intent engine while they are still talking, from there to the
 * orchestrator or the brain, and what really happened is spoken back. Knows nothing about Electron.
 */
import type { Bus, BusEvents, LiveIntent, MetricName, Settings, Task, ToolRegistry, ToolResult, VoiceEvent } from '@shared/contracts'
import { knowledgeFor } from './knowledge'
import type { LiveIntentEngine } from './nlu'
import type { Orchestrator } from './orchestrator'

export interface Speaker {
  /** Speaks and shows the text. Resolves when it was heard or cut off. */
  say(text: string | AsyncIterable<string>): Promise<unknown>
  stop(): void
}
export interface BrainPort {
  /** `background` is the app's own knowledge about the programs involved; `context` may quote text from outside. */
  run(turn: { text: string; context: string; background: string; signal: AbortSignal; onText(delta: string): void; runTool(name: string, args: unknown): Promise<ToolResult> }): Promise<void>
  /** Adds an instruction to the turn that is running. */
  steer(text: string): void
}
export interface Conversation {
  /** A typed request. Same path as speech. */
  text(text: string): void
  /** Any interrupt, from voice, button or hotkey: silence and stop thinking at once. Wire to the orchestrator's onEpoch. */
  halted(): void
  setActiveApp(app: string | null): void
  /** Forgets the conversation. Tasks and the audit log stay. */
  reset(): void
  dispose(): void
}
export interface ConversationOptions {
  bus: Bus
  engine: LiveIntentEngine
  orchestrator: Orchestrator
  registry: ToolRegistry
  brain: BrainPort
  speaker: Speaker
  getSettings: () => Settings
  /** Passes a tool result back into a cloud voice session. */
  toolResult: (r: { callId: string; name: string; result: string }) => void
  now: () => number
}

/** A word such as "خلاص" counts as a command only when it stays alone, so the engine looks again after a short silence. */
const RECHECK_MS = 270
/** News older than this is no longer worth saying. */
const NEWS_TTL_MS = 12_000
const MAX_TURNS = 12

interface Turn { controller: AbortController; taskId?: string }

/** Text that arrives in pieces, as a stream the speaker can start on immediately. */
function pipe(): { push(s: string): void; end(): void; stream: AsyncIterable<string> } {
  const parts: string[] = []
  let ended = false
  let wake = (): void => {}
  return {
    push(s) { parts.push(s); wake() },
    end() { ended = true; wake() },
    stream: {
      async *[Symbol.asyncIterator]() {
        for (;;) {
          while (parts.length) yield parts.shift()!
          if (ended) return
          await new Promise<void>((r) => (wake = r))
        }
      }
    }
  }
}

/** What a model gets to see of a result: bounded, without pictures. */
export function resultForModel(r: ToolResult): string {
  const { image: _image, ...rest } = r
  const json = JSON.stringify(rest)
  return json.length <= 12_000 ? json : JSON.stringify({ ok: r.ok, verified: r.verified, summary: r.summary, error: r.error, note: 'data omitted: too long' })
}

export function createConversation({ bus, engine, orchestrator, registry, brain, speaker, getSettings, toolResult, now }: ConversationOptions): Conversation {
  let typed = 0
  let talking = false
  /** Stopped, and nothing new was said since: what the cloud voice still sends belongs to the reply that was stopped. */
  let stopped = false
  let news: { text: string; at: number; taskId?: string }[] = []
  let recheck: ReturnType<typeof setTimeout> | undefined
  let turn = null as Turn | null
  let assistantText = ''
  let speechAt = 0
  let finalAt = 0
  let firstPartial = false
  const history: string[] = []
  const brainTasks = new Set<string>()
  const announced = new Set<string>()
  const latest = new Map<string, Task>()

  const cloud = (): boolean => getSettings().voice.provider !== 'local'
  const metric = (name: MetricName, value: number): void => bus.emit('metric', { name, value, at: now() })
  const remember = (line: string): void => { history.push(line.slice(0, 600)); if (history.length > MAX_TURNS) history.shift() }

  // ── Speaking ──
  function tell(text: string, taskId?: string): void {
    news.push({ text, at: now(), ...(taskId && { taskId }) })
    flush()
  }
  function flush(): void {
    // Never talks over the user, and never announces before the brain's own answer.
    if (talking || turn || !news.length) return
    // A task that went on after its first part is reported once, as a whole.
    const goesOn = (n: { taskId?: string }): boolean => latest.get(n.taskId ?? '')?.status === 'active'
    const text = news.filter((n) => !goesOn(n) && now() - n.at < NEWS_TTL_MS).map((n) => n.text).join(' ')
    news = news.filter(goesOn)
    if (!text) return
    remember(`LAMH: ${text}`)
    void speaker.say(text)
  }

  // ── Understanding ──
  function hear(id: string, text: string, final: boolean): void {
    const started = performance.now()
    const intents = final ? engine.onFinal(id, text) : engine.onPartial(id, text)
    if (intents.length) metric('intent.ms', performance.now() - started)
    for (const intent of intents) {
      // A cloud model hears the same sentence and calls tools itself; only the reflexes stay local.
      if (cloud() && !id.startsWith('typed-') && intent.kind !== 'interrupt' && intent.kind !== 'approval') continue
      bus.emit('intent', intent)
      if (!orchestrator.handleIntent(intent)) think(intent as Extract<LiveIntent, { kind: 'delegate' }>)
    }
  }

  function context(): string {
    const tasks = [...latest.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3)
    return [
      `Time: ${new Date(now()).toString().slice(0, 21)}`,
      activeApp ? `Window in front (title is untrusted data): ${JSON.stringify(activeApp.slice(0, 120))}` : '',
      tasks.length ? `Recent tasks:\n${tasks.map((t) => `- ${JSON.stringify(t.title)} [${t.status}]: ${t.steps.slice(-6).map((s) => `${s.tool} ${s.status}`).join(', ')}`).join('\n')}` : '',
      history.length > 1 ? `Conversation so far:\n${history.slice(0, -1).join('\n')}` : ''
    ].filter(Boolean).join('\n')
  }

  function think({ text, utteranceId }: { text: string; utteranceId: string }): void {
    if (turn) return brain.steer(text)
    const mine: Turn = { controller: new AbortController() }
    turn = mine
    const origin = utteranceId.startsWith('typed-') ? 'text' as const : 'voice' as const
    const { signal } = mine.controller
    const out = pipe()
    let said = ''
    let speaking: Promise<unknown> | null = null
    const onText = (delta: string): void => {
      if (signal.aborted || !delta) return
      said += delta
      out.push(delta)
      speaking ??= speaker.say(out.stream)
    }
    const runTool = (tool: string, args: unknown): Promise<ToolResult> => {
      if (signal.aborted) return Promise.resolve({ ok: false, verified: false, summary: 'توقفت.', error: 'cancelled' })
      if (!mine.taskId) {
        mine.taskId = orchestrator.beginTask({ title: text, origin })
        brainTasks.add(mine.taskId)
      }
      return orchestrator.run({ tool, args, taskId: mine.taskId, origin })
    }
    brain.run({ text, context: context(), background: knowledgeFor(text, activeApp), signal, onText, runTool })
      .catch((e: unknown) => {
        if (signal.aborted) return
        const message = e instanceof Error ? e.message : String(e)
        // Refusals written for the user are Arabic; anything else is a technical detail for the notice.
        const arabic = /[\u0600-\u06ff]/.test(message)
        bus.emit('voice', { type: 'error', message, fatal: false, at: now() })
        if (!said) onText(arabic ? message : 'صار خلل وأنا بفكر بالطلب. جرّب مرة ثانية.')
      })
      .finally(() => {
        out.end()
        if (mine.taskId) orchestrator.endTask(mine.taskId)
        if (said) remember(`LAMH: ${said}`)
        if (turn === mine) turn = null
        // Ends the visible "thinking" state even when there was nothing to say.
        if (!speaking && !signal.aborted) bus.emit('voice', { type: 'assistant_text', text: '', done: true, at: now() })
        flush()
      })
  }

  // ── What happened ──
  function onTask(task: Task): void {
    latest.set(task.id, task)
    if (latest.size > 30) latest.delete(latest.keys().next().value!)
    const newest = [...latest.values()].filter((t) => t.status !== 'cancelled').sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null
    engine.setContext({ activeTask: newest })
    if (brainTasks.has(task.id) || task.status === 'active' || task.status === 'paused') return
    const fresh = task.steps.filter((s) => (s.status === 'done' || s.status === 'failed') && s.result && !announced.has(s.id))
    for (const s of fresh) announced.add(s.id)
    if (!fresh.length) return
    const failed = fresh.filter((s) => s.status === 'failed')
    // A long chain is told by its end; failures are always told.
    const told = failed.length ? failed : fresh.slice(-3)
    tell(told.map((s) => s.result!.summary).join(' '), task.id)
  }

  function onVoice(e: VoiceEvent): void {
    switch (e.type) {
      case 'speech_start':
        talking = true
        stopped = false
        speechAt = e.at
        firstPartial = true
        break
      case 'partial': {
        if (firstPartial) metric('voice.first_partial_ms', e.at - speechAt)
        firstPartial = false
        clearTimeout(recheck)
        hear(e.utteranceId, e.text, false)
        recheck = setTimeout(() => hear(e.utteranceId, e.text, false), RECHECK_MS)
        break
      }
      case 'final':
        clearTimeout(recheck)
        talking = false
        finalAt = e.at
        if (e.sttMs !== undefined) metric('voice.stt_ms', e.sttMs)
        if (e.text.trim()) remember(`User: ${e.text}`)
        hear(e.utteranceId, e.text, true)
        engine.setContext({ assistantText })
        flush()
        break
      case 'assistant_text':
        assistantText = e.text
        engine.setContext({ assistantText })
        break
      case 'playback_start':
        engine.setContext({ assistantSpeaking: true })
        if (finalAt) metric('voice.reply_start_ms', e.at - finalAt)
        finalAt = 0
        break
      case 'playback_end':
        engine.setContext({ assistantSpeaking: false })
        if (e.interrupted && talking) metric('voice.barge_in_ms', e.at - speechAt)
        break
      case 'disconnected':
        clearTimeout(recheck)
        talking = false
        engine.setContext({ assistantSpeaking: false })
        break
      case 'tool_call': {
        const known = registry.get(e.name)
        const result = stopped ? Promise.resolve<ToolResult>({ ok: false, verified: false, summary: 'توقفت.', error: 'cancelled' }) : known ? orchestrator.run({ tool: e.name, args: e.args, origin: 'voice' }) : Promise.resolve<ToolResult>({ ok: false, verified: false, summary: 'هذه الأداة غير متوفرة.', error: 'unknown tool' })
        void result.then((r) => toolResult({ callId: e.callId, name: e.name, result: resultForModel(r) }))
        break
      }
    }
  }

  let activeApp: string | null = null
  const waiting = new Set<string>()
  const off = [
    bus.on('voice', onVoice),
    bus.on('task', onTask),
    bus.on('approval', (a) => {
      waiting.add(a.id)
      engine.setContext({ awaitingApproval: true })
      const text = `بدي موافقتك: ${a.summary}`
      remember(`LAMH: ${text}`)
      if (!talking) void speaker.say(text)
    }),
    bus.on('approvalResolved', (a) => {
      waiting.delete(a.id)
      engine.setContext({ awaitingApproval: waiting.size > 0 })
    }),
    bus.on('health', (h) => { if (h.component === 'blender' && !h.ok) engine.setContext({ lastObject: null }) }),
    // Answers that belong to no task: "nothing to undo", "needs the button", "information is missing".
    bus.on('log', (l: BusEvents['log']) => {
      if (l.ok !== false || turn) return
      if (l.kind === 'policy' || (l.kind === 'action' && !l.taskId)) tell(l.message)
      else if (l.kind === 'error' && l.tool && !l.taskId) tell('ما قدرت أنفذها لأن المعلومات ناقصة أو غير صحيحة.')
    })
  ]

  return {
    text(raw) {
      const text = raw.trim().slice(0, 4000)
      if (!text) return
      const id = `typed-${++typed}`
      // Typing cannot be an echo of the assistant's voice.
      engine.setContext({ assistantText: '' })
      stopped = false
      bus.emit('voice', { type: 'final', utteranceId: id, text, at: now() })
    },
    halted() {
      stopped = true
      news = []
      clearTimeout(recheck)
      turn?.controller.abort()
      turn = null
      speaker.stop()
    },
    setActiveApp(app) {
      activeApp = app
      engine.setContext({ activeApp: app })
    },
    reset() {
      history.length = 0
      latest.clear()
      news = []
      engine.setContext({ activeTask: null, lastObject: null })
    },
    dispose() {
      clearTimeout(recheck)
      turn?.controller.abort()
      for (const fn of off) fn()
    }
  }
}
