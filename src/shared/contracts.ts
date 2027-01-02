/**
 * Shared contracts of LAMH. Every engine depends on this file and on nothing else's internals.
 * Keep it free of runtime imports other than zod.
 */
import { z } from 'zod'

// ───────────────────────────── Assistant state ─────────────────────────────

/** Each state is only ever set by a real event (see StateMachine in main/state.ts). */
export type AssistantState =
  | 'idle'
  | 'listening'
  | 'analyzing'
  | 'thinking'
  | 'executing'
  | 'speaking'
  | 'awaiting_approval'
  | 'stopped'
  | 'error'

export type Lang = 'ar' | 'en'

// ───────────────────────────── Voice ─────────────────────────────

export type VoiceProviderId = 'local' | 'openai-realtime' | 'gemini-live'

/** All voice providers, local or cloud, are normalised to this stream. `at` is performance-independent epoch ms. */
export type VoiceEvent =
  | { type: 'connected'; provider: VoiceProviderId; at: number }
  | { type: 'disconnected'; reason: string; willRetry: boolean; at: number }
  | { type: 'speech_start'; utteranceId: string; at: number }
  | { type: 'speech_end'; utteranceId: string; at: number }
  /** `text` is the whole utterance so far (not a delta). Partials may be revised. */
  | { type: 'partial'; utteranceId: string; text: string; at: number }
  | { type: 'final'; utteranceId: string; text: string; language?: string; at: number; sttMs?: number }
  | { type: 'assistant_text'; text: string; done: boolean; at: number }
  | { type: 'playback_start'; at: number }
  | { type: 'playback_end'; interrupted: boolean; at: number }
  /** A speech-to-speech model asking for a tool; it goes through the same policy as everything else. */
  | { type: 'tool_call'; callId: string; name: string; args: unknown; at: number }
  | { type: 'usage'; record: UsageRecord; at: number }
  | { type: 'error'; message: string; fatal: boolean; at: number }

// ───────────────────────────── Tools ─────────────────────────────

/**
 * Risk drives the policy engine:
 *  read      – observes only; always allowed.
 *  reversible– can be undone (open an app, change a colour); may start early, from a partial sentence.
 *  effect    – changes user data in a recoverable way (save a file, type text); needs a complete sentence.
 *  sensitive – needs explicit approval every time (delete, send, buy, install, admin, share, run code).
 */
export type Risk = 'read' | 'reversible' | 'effect' | 'sensitive'

export type SensitiveCategory =
  | 'delete_files'
  | 'purchase'
  | 'send_message'
  | 'publish'
  | 'financial'
  | 'install_software'
  | 'admin'
  | 'share_private'
  | 'run_code'

export interface ToolContext {
  taskId: string
  stepId: string
  /** Generation number. Any action carrying an epoch older than the host's current epoch is refused. */
  epoch: number
  signal: AbortSignal
  log(message: string, data?: unknown): void
}

export interface ToolResult {
  ok: boolean
  /** true only when the outcome was observed afterwards (window appeared, file exists, object queried…). */
  verified: boolean
  /** Short Arabic sentence stating the observed outcome, used for speech and the action log. */
  summary: string
  data?: unknown
  error?: string
  /** Image to show a vision model, as a data URL. */
  image?: string
}

export interface ToolSpec<A = any> {
  name: string // e.g. "app.open", "blender.create_table"
  title: { ar: string; en: string }
  description: string // for the language model, in English
  input: z.ZodType<A>
  risk: Risk
  category?: SensitiveCategory
  /** Needs exclusive ownership of the mouse and keyboard. */
  usesInput?: boolean
  /** Tools that share a resource run one at a time, e.g. "blender". */
  resource?: string
  /** Lets a tool raise the risk for particular arguments (e.g. overwrite an existing file). May never lower it. */
  assess?(args: A): { risk: Risk; category?: SensitiveCategory; reason?: string } | null
  /** Title of one step, when the arguments say more than the tool's name. */
  describe?(args: A): string
  run(args: A, ctx: ToolContext): Promise<ToolResult>
}

export interface ToolRegistry {
  register(tool: ToolSpec): void
  get(name: string): ToolSpec | undefined
  list(): ToolSpec[]
}

// ───────────────────────────── Live intents ─────────────────────────────

export type InterruptKind = 'stop' | 'pause' | 'cancel' | 'undo' | 'takeover' | 'replan' | 'resume'

/** What the Live Intent Detection Engine emits while the user is still talking. */
export type LiveIntent =
  | { kind: 'interrupt'; interrupt: InterruptKind; confidence: number; utteranceId: string; text: string }
  | {
      kind: 'action'
      /** Stable for the same action across revisions of one utterance, so it is never started twice. */
      key: string
      tool: string
      args: Record<string, unknown>
      confidence: number
      /** true when no required slot is missing. */
      complete: boolean
      /** true when the wording can no longer change the meaning (next clause began, or utterance is final). */
      stable: boolean
      utteranceId: string
      text: string
    }
  | {
      kind: 'amend'
      key: string
      /** What is changed: "top", "legs", "all", "lighting"… */
      target: string
      patch: Record<string, unknown>
      confidence: number
      stable: boolean
      utteranceId: string
      text: string
    }
  | { kind: 'approval'; approved: boolean; confidence: number; utteranceId: string; text: string }
  /** Needs the brain: free conversation, or a request the deterministic grammar does not cover. */
  | { kind: 'delegate'; key: string; text: string; utteranceId: string }

// ───────────────────────────── Tasks ─────────────────────────────

export type StepStatus = 'pending' | 'awaiting_approval' | 'running' | 'done' | 'failed' | 'cancelled' | 'skipped'
export type TaskStatus = 'active' | 'paused' | 'done' | 'failed' | 'cancelled'

export interface TaskStep {
  id: string
  tool: string
  args: Record<string, unknown>
  title: string
  status: StepStatus
  dependsOn: string[]
  result?: ToolResult
  startedAt?: number
  endedAt?: number
}

export interface Task {
  id: string
  title: string
  status: TaskStatus
  origin: 'voice' | 'text'
  steps: TaskStep[]
  createdAt: number
  updatedAt: number
}

export interface ApprovalRequest {
  id: string
  taskId: string
  stepId: string
  tool: string
  category?: SensitiveCategory
  /** A spoken "موافق" is enough. */
  byVoice: boolean
  /** Exactly what will happen, in Arabic, with real names and paths. */
  summary: string
  details: Record<string, unknown>
  createdAt: number
  expiresAt: number
}

export interface ActionLogEntry {
  id: number
  at: number
  taskId?: string
  stepId?: string
  kind: 'action' | 'approval' | 'interrupt' | 'policy' | 'session' | 'error'
  tool?: string
  message: string
  ok?: boolean
  durationMs?: number
  /** Audit entries form a hash chain; editing history breaks it. */
  hash?: string
}

// ───────────────────────────── Brain ─────────────────────────────

export type BrainLevel = 'fast' | 'medium' | 'strong' | 'pro'
export type BrainProviderId = 'openai' | 'gemini' | 'anthropic' | 'openrouter' | 'local'

export type ChatPart = { type: 'text'; text: string } | { type: 'image'; dataUrl: string }
export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: ChatPart[] }
  | { role: 'assistant'; content: string; toolCalls?: { id: string; name: string; args: unknown }[]; providerState?: unknown }
  | { role: 'tool'; callId: string; name: string; result: string; image?: string }

export interface BrainDelta {
  text?: string
  toolCall?: { id: string; name: string; args: unknown }
  usage?: UsageRecord
  done?: boolean
  providerState?: unknown
}

export interface BrainProvider {
  id: BrainProviderId
  vision: boolean
  stream(req: {
    model: string
    messages: ChatMessage[]
    tools: { name: string; description: string; parameters: object }[]
    signal: AbortSignal
    effort?: 'low' | 'medium' | 'high'
  }): AsyncIterable<BrainDelta>
}

// ───────────────────────────── Cost & telemetry ─────────────────────────────

export interface UsageRecord {
  provider: string
  model: string
  inputTokens?: number
  cachedTokens?: number
  outputTokens?: number
  audioInputTokens?: number
  audioOutputTokens?: number
  imageTokens?: number
  audioSeconds?: number
}

export interface CostSummary {
  /** USD. `unpriced` counts calls whose model is not in the price table: shown, never silently treated as free. */
  today: number
  month: number
  session: number
  unpriced: number
  budgetMonthly: number | null
  byModel: { provider: string; model: string; calls: number; usd: number | null }[]
}

export type MetricName =
  | 'voice.first_partial_ms'
  | 'voice.stt_ms'
  | 'voice.barge_in_ms'
  | 'voice.reply_start_ms'
  | 'intent.ms'
  | 'action.start_ms'
  | 'action.duration_ms'
  | 'brain.first_token_ms'
  | 'action.ok'
  | 'action.fail'

export interface SystemSample {
  at: number
  appMemoryMb: number
  systemMemoryUsedMb: number
  systemMemoryTotalMb: number
  cpuPercent: number
  gpuPercent: number | null
  gpuMemoryMb: number | null
}

// ───────────────────────────── Memory ─────────────────────────────

export type MemoryKind = 'preference' | 'fact' | 'project'
export interface MemoryItem {
  id: number
  kind: MemoryKind
  /** For project memories, the project's folder or file. */
  scope?: string
  text: string
  createdAt: number
  updatedAt: number
}

// ───────────────────────────── Native host (C#, JSON-RPC over stdio) ─────────────────────────────

export interface Rect { x: number; y: number; width: number; height: number }
export interface WindowInfo {
  windowId: string
  title: string
  processName: string
  pid: number
  bounds: Rect
  active: boolean
  minimized: boolean
  /** A dialog waits for the user on top of its program; a popup is an open menu or list. */
  kind?: 'window' | 'dialog' | 'popup'
  owner?: string
  /** A dialog of the same program is open, so this window takes no input. */
  blocked?: boolean
}
export interface WindowPart { id: number; class: string; text: string; bounds: Rect; enabled: boolean; /** Number of the control it lies in. */ parent: number; /** What a drop-down list offers, and which entry is chosen (-1: none). */ items?: string[]; selected?: number }

export interface UiNode {
  elementId: string
  role: string
  name: string
  value?: string
  enabled: boolean
  bounds: Rect
  actions: ('invoke' | 'toggle' | 'setValue' | 'select' | 'expand' | 'scroll')[]
  children?: UiNode[]
}
export interface AppInfo { appId: string; name: string; path?: string; version?: string }

/** Method name → [params, result]. Params of every mutating method include `epoch`. */
export interface HostMethods {
  'host.hello': [Record<string, never>, { version: string; pid: number; elevated: boolean; monitors: (Rect & { scale: number; primary: boolean })[]; ocrLanguages: string[] }]
  /** Raises the current epoch. Everything older is refused from this moment. */
  'host.setEpoch': [{ epoch: number }, { epoch: number }]
  /** Emergency stop: raises the epoch, releases every held key and button, refuses input until host.resume. */
  'host.halt': [{ epoch: number; reason: string }, { halted: true; tookMs: number }]
  'host.resume': [{ epoch: number }, { halted: false }]
  /** Reports how loud the other programs of this PC play. The sound itself is never read. */
  'audio.watch': [{ enabled: boolean }, { enabled: boolean }]
  'apps.search': [{ query: string; limit?: number }, { apps: AppInfo[] }]
  'apps.launch': [{ epoch: number; appId?: string; path?: string; args?: string[]; cwd?: string }, { pid: number | null }]
  'windows.list': [Record<string, never>, { windows: WindowInfo[] }]
  'windows.active': [Record<string, never>, { window: WindowInfo | null }]
  'windows.focus': [{ epoch: number; windowId: string }, { focused: boolean }]
  'windows.close': [{ epoch: number; windowId: string }, { closed: boolean; blockedBy?: string; open?: boolean }]
  'windows.setState': [{ epoch: number; windowId: string; state: 'minimize' | 'maximize' | 'restore' }, { ok: boolean }]
  /** The controls of a classic window, with the numbers its program gave them. */
  'windows.parts': [{ windowId: string }, { parts: WindowPart[] }]
  /** Chooses a menu entry by its number. ok: false when a dialog is in the way. */
  'windows.command': [{ epoch: number; windowId: string; command: number }, { ok: boolean }]
  'windows.waitFor': [{ processName?: string; titleContains?: string; timeoutMs: number }, { window: WindowInfo | null }]
  'ui.tree': [{ windowId: string; maxDepth?: number; maxNodes?: number }, { root: UiNode; truncated: boolean }]
  'ui.find': [{ windowId?: string; name?: string; role?: string; limit?: number }, { elements: UiNode[] }]
  'ui.act': [{ epoch: number; elementId: string; action: 'invoke' | 'toggle' | 'setValue' | 'select' | 'expand' | 'focus'; value?: string }, { ok: boolean; bounds: Rect; how?: 'mouse' | 'pattern'; opened?: boolean }]
  'ui.get': [{ elementId: string }, { element: UiNode | null }]
  'input.move': [{ epoch: number; x: number; y: number }, { ok: true }]
  'input.click': [{ epoch: number; x: number; y: number; button?: 'left' | 'right' | 'middle'; count?: number; modifiers?: string[]; windowId?: string }, { ok: true }]
  'input.drag': [{ epoch: number; from: { x: number; y: number }; to: { x: number; y: number } }, { ok: true }]
  'input.type': [{ epoch: number; text: string; /** In large bursts: only for a program known to keep up. */ fast?: boolean }, { typed: number }]
  'input.hotkey': [{ epoch: number; keys: string[]; /** A short press: only for a program that reads key messages. */ fast?: boolean }, { ok: true }]
  'input.scroll': [{ epoch: number; x?: number; y?: number; dx?: number; dy?: number }, { ok: true }]
  'input.cursor': [Record<string, never>, { x: number; y: number }]
  'screen.capture': [{ windowId?: string; region?: Rect; maxWidth?: number; quality?: number }, { dataUrl: string; width: number; height: number; scale: number; origin: { x: number; y: number }; hash: string }]
  'screen.watch': [{ enabled: boolean; intervalMs?: number }, { enabled: boolean }]
  'screen.ocr': [{ windowId?: string; region?: Rect; languages?: string[]; boxes?: boolean }, { lines: { text: string; bounds: Rect; language: string }[]; boxes?: { bounds: Rect; shade: number }[] }]
  /** Areas of one colour with upright edges in a drawing, such as the openings of a cabinet. */
  'screen.spaces': [{ windowId?: string; region?: Rect }, { spaces: { bounds: Rect; color: string }[] }]
  'metrics.sample': [Record<string, never>, SystemSample]
}

export type HostNotification =
  | { method: 'event.hotkey'; params: { name: 'emergencyStop' | 'toggleListen' } }
  /** Real (non-injected) mouse or keyboard activity while the assistant holds input control. */
  | { method: 'event.userInput'; params: { kind: 'mouse' | 'keyboard' } }
  | { method: 'event.windowChanged'; params: { window: WindowInfo | null } }
  /** 0..1, at most ten times a second while something plays, and one 0 when it stops. */
  | { method: 'event.pcSound'; params: { level: number } }
  | { method: 'event.screenChanged'; params: { changedRatio: number; regions: Rect[] } }

export interface HostClient {
  call<M extends keyof HostMethods>(method: M, params: HostMethods[M][0], opts?: { signal?: AbortSignal; timeoutMs?: number }): Promise<HostMethods[M][1]>
  onNotification(fn: (n: HostNotification) => void): () => void
  readonly connected: boolean
}

export const HOST_ERRORS = { staleEpoch: -32001, halted: -32002, notFound: -32003, elevated: -32004, timeout: -32005 } as const

// ───────────────────────────── Settings ─────────────────────────────

export const settingsSchema = z.object({
  uiLanguage: z.enum(['ar', 'en']).default('ar'),
  voice: z
    .object({
      provider: z.enum(['local', 'openai-realtime', 'gemini-live']).default('local'),
      /**
       * Who writes down what was said, for the local voice. 'local': this PC, nothing leaves it. 'gemini': this PC while the
       * user talks, and Gemini for the exact words of the finished sentence. Only ever chosen by the user, never by a saved key.
       */
      hearing: z.enum(['local', 'gemini']).default('local'),
      /** What the PC itself plays (a video, music, a game) is not listened to. */
      ignorePcSound: z.boolean().default(true),
      inputDeviceId: z.string().default('default'),
      outputDeviceId: z.string().default('default'),
      /** 0..1; higher hears quieter speech. */
      sensitivity: z.number().min(0).max(1).default(0.5),
      noiseSuppression: z.boolean().default(true),
      echoCancellation: z.boolean().default(true),
      /** Voice id inside the chosen provider. */
      voiceId: z.record(z.string(), z.string()).default({ local: 'kareem', 'openai-realtime': 'marin', 'gemini-live': 'Kore' }),
      speed: z.number().min(0.7).max(1.4).default(1),
      openaiModel: z.string().default('gpt-realtime-2.1-mini'),
      geminiModel: z.string().default('gemini-4-live'),
      /** Off: replies are shown in the notch only, and the voice model is never loaded. */
      speakReplies: z.boolean().default(false)
    })
    .prefault({}),
  brain: z
    .object({
      level: z.enum(['fast', 'medium', 'strong', 'pro']).default('medium'),
      levels: z
        .partialRecord(z.enum(['fast', 'medium', 'strong', 'pro']), z.object({ provider: z.enum(['openai', 'gemini', 'anthropic', 'openrouter', 'local']), model: z.string() }))
        .optional(),
      /** Empty means: find it yourself. */
      localModelPath: z.string().transform((s) => s || undefined).optional()
    })
    .prefault({}),
  vision: z.object({ enabled: z.boolean().default(true), shareWithCloud: z.boolean().default(false) }).prefault({}),
  memory: z.object({ enabled: z.boolean().default(true) }).prefault({}),
  /**
   * The product promise, on by default: only engines on this PC and Gemini models with a free tier may be used.
   * Every other cloud request is refused before it is sent, even when a key is saved.
   */
  freeOnly: z.boolean().default(true),
  /** Looks for a new version by itself and fetches it; installing always waits for the user or for the app to be closed. */
  autoUpdate: z.boolean().default(true),
  budgetMonthlyUsd: z.number().positive().nullable().default(5),
  debug: z.boolean().default(false),
  mcpServers: z
    .array(z.object({ id: z.string(), transport: z.enum(['http', 'stdio']), url: z.string().optional(), command: z.string().optional(), args: z.array(z.string()).optional(), enabled: z.boolean() }))
    .default([{ id: 'unreal', transport: 'http', url: 'http://127.0.0.1:8000/mcp', enabled: false }])
})
export type Settings = z.infer<typeof settingsSchema>

// ───────────────────────────── Event bus (main process) ─────────────────────────────

/** The free local engines, fetched in this order and only when needed. */
/** sharp: the large model for hearing, fetched last and only for a graphics card that has the room. */
export type RuntimeGroup = 'hearing' | 'speech' | 'brain' | 'sharp' | 'people'

export interface BusEvents {
  state: { state: AssistantState; detail?: string; at: number }
  voice: VoiceEvent
  intent: LiveIntent
  task: Task
  approval: ApprovalRequest
  approvalResolved: { id: string; approved: boolean; by: 'voice' | 'click' | 'timeout' | 'interrupt' }
  log: ActionLogEntry
  metric: { name: MetricName; value: number; at: number }
  cost: CostSummary
  system: SystemSample
  /** For the overlay: where the assistant is acting right now. */
  pointer: { x: number; y: number; action: 'move' | 'click' | 'type' | 'done' }
  screen: { dataUrl: string; width: number; height: number; at: number }
  /** Audio levels 0..1, measured by the window that owns the microphone and mirrored to the notch. */
  level: { mic: number; out: number }
  settings: Settings
  /** How loud the other programs of this PC play, 0..1. */
  pcSound: { level: number }
  /** starting: the engines are being fetched or loaded; speech is understood once it is false. */
  session: { active: boolean; muted: boolean; starting: boolean }
  /** off: run from the source folder. ready: fetched, checked and waiting to be installed. */
  update: { phase: 'off' | 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'failed'; current: string; version?: string; percent?: number; error?: string }
  runtimeInstall: { id: string; group: RuntimeGroup; received: number; total: number; phase: 'download' | 'extract' | 'done' | 'failed'; error?: string }
  health: { component: 'host' | 'voice' | 'brain' | 'blender' | 'mcp'; ok: boolean; message: string }
}
export interface Bus {
  emit<K extends keyof BusEvents>(name: K, payload: BusEvents[K]): void
  on<K extends keyof BusEvents>(name: K, fn: (payload: BusEvents[K]) => void): () => void
}

// ───────────────────────────── Renderer bridge ─────────────────────────────

/** Exposed as window.nexora by the preload script. No API key ever crosses this bridge towards the renderer. */
export interface NexoraApi {
  on<K extends keyof BusEvents>(name: K, fn: (payload: BusEvents[K]) => void): () => void
  snapshot(): Promise<{ state: AssistantState; tasks: Task[]; log: ActionLogEntry[]; approvals: ApprovalRequest[]; settings: Settings; cost: CostSummary; keys: Record<BrainProviderId, boolean>; runtimeReady: boolean; session: BusEvents['session']; update: BusEvents['update']; updatedTo: string | null }>
  session: { start(): Promise<void>; stop(): Promise<void>; reset(): Promise<void> }
  sendText(text: string): Promise<void>
  setMuted(muted: boolean): Promise<void>
  reportLevel(level: { mic: number; out: number }): void
  /** Fetches whatever is missing and starts listening; progress arrives as runtimeInstall events. */
  installRuntime(): Promise<void>
  updates: { check(): Promise<void>; install(): Promise<void>; notes(): Promise<void> }
  diagnostics(): Promise<{ metrics: { name: MetricName; count: number; p50: number; p95: number; last: number }[]; system: SystemSample | null; auditOk: boolean; versions: Record<string, string>; health: BusEvents['health'][] }>
  /** Settings, tasks and the action log. The app itself is the notch. */
  window: { showSettings(): Promise<void> }
  /** The notch window lets clicks through except where its shape is, which the main process watches; it takes keyboard focus only while typing. */
  notch: { onTouch(fn: (on: boolean) => void): () => void; size(size: { width: number; height: number }): void; focus(on: boolean): void }
  /** The three always-available controls. */
  interrupt(kind: InterruptKind): Promise<void>
  /** 'again': it came together with a click of the assistant and does not count. 'over': the request had ended. */
  approve(id: string, approved: boolean): Promise<'taken' | 'again' | 'over'>
  settings: { update(patch: Partial<Settings>): Promise<Settings> }
  /** Write-only: a key can be set or removed, never read back. */
  keys: { set(provider: BrainProviderId, key: string): Promise<void>; remove(provider: BrainProviderId): Promise<void> }
  memory: { list(): Promise<MemoryItem[]>; update(id: number, text: string): Promise<void>; remove(id: number): Promise<void>; clear(): Promise<void> }
  /** Audio path for the local provider: 16 kHz mono Float32 frames up, PCM chunks down. */
  audio: {
    pushMic(frame: Float32Array): void
    onPlay(fn: (chunk: { pcm: Float32Array; sampleRate: number; id: string; last: boolean }) => void): () => void
    onFlush(fn: () => void): () => void
    playback(e: { type: 'start' | 'end'; id: string; interrupted?: boolean }): void
  }
  /** Short-lived credentials for the cloud voice providers, minted in the main process. */
  realtime: {
    credentials(provider: 'openai-realtime' | 'gemini-live'): Promise<{ token: string; model: string; expiresAt: number; session: unknown }>
    /** The renderer-side cloud client reports normalised events here. */
    report(e: VoiceEvent): void
    /** Tool results and context to pass to the live session. */
    onCommand(fn: (c: { type: 'tool_result'; callId: string; name: string; result: string } | { type: 'say'; text: string } | { type: 'cancel' } | { type: 'context'; text: string }) => void): () => void
  }
}
