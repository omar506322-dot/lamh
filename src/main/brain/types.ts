import type { BrainProvider, BrainProviderId, Bus, ChatMessage, HostClient, MemoryItem, MemoryKind, Settings, ToolRegistry, ToolResult, UsageRecord } from '@shared/contracts'

/** Satisfied by createMemory() in main/memory. */
export interface BrainMemory {
  search(query: string, opts?: { scope?: string; limit?: number }): MemoryItem[]
  add(input: { text: string; kind: MemoryKind; scope?: string }): { ok: true } | { ok: false; message: string }
}

/** Satisfied by createCostTracker() in main/telemetry. */
export interface BrainCost {
  record(usage: UsageRecord): number | null
  /** Throws, with an Arabic message, when free-only mode or the budget forbids a request to this model. */
  assertAllowed(provider: string, model: string): void
}

export interface BrainTurn {
  text: string
  /** What the app knows right now: front window, recent tasks, the conversation so far. */
  context: string
  /** The app's own notes about the programs and field of this request. Trusted, unlike `context`. */
  background?: string
  signal: AbortSignal
  /** What the user should hear, in order. */
  onText(delta: string): void
  /** The orchestrator: policy, approval, epoch and execution all happen behind this call. */
  runTool(name: string, args: unknown): Promise<ToolResult>
}

export interface VoiceCredentials {
  token: string
  model: string
  expiresAt: number
  /** The session configuration the token is bound to: OpenAI `session`, or Gemini's `setup` message. */
  session: unknown
  /** Function names as the voice model says them → registry names (providers do not accept dots). */
  toolNames: Record<string, string>
}

export interface LocalStatus {
  /** resting: unloaded on purpose to leave the memory to others. crowded: not loaded because there was no room. */
  state: 'stopped' | 'starting' | 'ready' | 'resting' | 'crowded' | 'missing' | 'failed'
  model?: string
  vision: boolean
  /** small: shorter memory, no pictures, fewer layers on the card. */
  size?: 'full' | 'small'
  pid?: number
  error?: string
}

export interface Brain {
  /** Resolves when the answer is complete or the turn was cancelled. Rejects with an Arabic message when it failed. */
  run(turn: BrainTurn): Promise<void>
  /** Adds an instruction to the running turn; it is taken into account at once. */
  steer(text: string): void
  /** Loads the local model ahead of the first question, when it is the one that will answer. Happens by itself when a voice session starts. */
  warm(): Promise<void>
  /** A short-lived token for a cloud voice session. The saved key never leaves the main process. */
  voiceCredentials(provider: 'openai-realtime' | 'gemini-live'): Promise<VoiceCredentials>
  status(): LocalStatus
  dispose(): Promise<void>
}

export interface BrainDeps {
  getKey(provider: BrainProviderId): string | null
  getSettings(): Settings
  registry: ToolRegistry
  memory: BrainMemory
  cost: BrainCost
  bus: Bus
  /** Where the runtime installer puts the engine and the model (group "brain"). */
  runtimeDir?: string
  /** Tells whether a game has the screen, so the model keeps out of its way. */
  host?: HostClient
  /** Replaces the network providers in tests. */
  providers?: Partial<Record<BrainProviderId, BrainProvider>>
}

export type StreamRequest = Parameters<BrainProvider['stream']>[0]

/** Opaque provider data needed to continue a conversation (reasoning, signatures); only valid for the model that made it. */
interface ProviderState { provider: BrainProviderId; model: string; value: unknown }
export function stateFor<T>(message: ChatMessage, provider: BrainProviderId, model: string): T | null {
  const state = message.role === 'assistant' ? (message.providerState as ProviderState | undefined) : undefined
  return state?.provider === provider && state.model === model ? (state.value as T) : null
}
