import type { VoiceEvent } from '@shared/contracts'
import type { PipelineConfig, PlaybackEvent, PlayChunk } from './pipeline'
import type { SttBackend } from './stt'

export interface EngineConfig extends PipelineConfig {
  /** 0..1; higher hears quieter speech. */
  sensitivity: number
  /** The language model already has its place on the graphics card. */
  brainLoaded?: boolean
}

/** Main process → speech process. */
export type ToEngine =
  | { t: 'init'; runtimeDir: string; config: EngineConfig; /** How many speech processes have died since listening was switched on. */ crashes: number }
  | { t: 'config'; config: EngineConfig }
  | { t: 'mic'; frame: Float32Array }
  | { t: 'stopListening' }
  | { t: 'say'; id: number; delta?: string; end?: boolean }
  | { t: 'stopSpeaking' }
  | { t: 'playback'; e: PlaybackEvent }
  /** How loud the other programs of this PC are, 0..1. */
  | { t: 'pcSound'; level: number }
  | { t: 'exact'; id: number; text: string | null }
  | { t: 'shutdown' }

/** Speech process → main process. */
export type FromEngine =
  | { t: 'ready'; backend: SttBackend }
  | { t: 'failed'; message: string }
  | { t: 'event'; e: VoiceEvent }
  | { t: 'play'; chunk: PlayChunk }
  | { t: 'flush' }
  /** Asks for the exact words of a finished sentence. The main process has the key; this one never sees it. */
  | { t: 'exact'; id: number; pcm: Float32Array }
  | { t: 'said'; id: number; interrupted: boolean }
  | { t: 'backend'; backend: SttBackend; reason?: string }
  /** Lets the parent stop every whisper-server if this process dies without cleaning up. */
  | { t: 'whisper'; pids: number[] }
