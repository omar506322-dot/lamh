/** The one entry the interface uses: microphone, speaker and the chosen voice provider behind a single shape. */
import type { NexoraApi, Settings } from '@shared/contracts'
import { rmsOf } from '../../main/voice/segmenter'
import { createCloudVoice, type VoiceClient } from './cloud'
import { browserGemini } from './geminiLive'
import { type Mic, openMic } from './mic'
import { browserOpenAI } from './openaiRealtime'
import { meter } from './pcm'
import { createPlayer, type Player } from './player'

export type { VoiceClient } from './cloud'

const LEVEL_MS = 50

/** Recognition and synthesis run in the main process; this side only owns the devices. */
function createLocalClient(api: NexoraApi, settings: Settings): VoiceClient {
  let mic: Mic | null = null
  let player: Player | null = null
  let off: (() => void)[] = []
  let timer: ReturnType<typeof setInterval> | undefined
  let micRms = 0
  let onLevel: ((level: { mic: number; out: number }) => void) | null = null
  let running = false

  let muted = false
  async function listen(): Promise<void> {
    const opened = await openMic({
      deviceId: settings.voice.inputDeviceId, echoCancellation: settings.voice.echoCancellation, ignorePcSound: settings.voice.ignorePcSound, noiseSuppression: settings.voice.noiseSuppression,
      onWindow(window) {
        micRms = rmsOf(window)
        api.audio.pushMic(window)
      },
      onProblem: (message) => api.realtime.report({ type: 'error', message, fatal: false, at: Date.now() })
    })
    // Stopped or muted while Windows was still opening the device.
    if (!running || muted) return opened.close()
    mic = opened
  }

  async function stop(): Promise<void> {
    running = false
    clearInterval(timer)
    for (const f of off) f()
    off = []
    mic?.close()
    mic = null
    player?.close()
    player = null
  }
  return {
    async start() {
      if (running) return
      running = true
      const out = createPlayer({
        deviceId: settings.voice.outputDeviceId,
        onStart: (id) => api.audio.playback({ type: 'start', id }),
        onEnd: (id, interrupted) => api.audio.playback({ type: 'end', id, interrupted })
      })
      player = out
      off = [api.audio.onPlay(out.push), api.audio.onFlush(out.flush), api.on('pcSound', ({ level }) => mic?.pcSound(level))]
      timer = setInterval(() => onLevel?.({ mic: meter(micRms), out: meter(out.level()) }), LEVEL_MS)
      try {
        await listen()
      } catch (e) {
        await stop()
        throw e
      }
    },
    stop,
    async setMuted(on) {
      if (on === muted) return
      muted = on
      if (!on && running && !mic) return listen()
      mic?.close()
      mic = null
      micRms = 0
    },
    onLevel(fn) { onLevel = fn },
    dispose() {
      onLevel = null
      void stop()
    }
  }
}

export function createVoiceClient({ api, settings }: { api: NexoraApi; settings: Settings }): VoiceClient {
  const { provider } = settings.voice
  if (provider === 'local') return createLocalClient(api, settings)
  return createCloudVoice({ provider, api, settings, openMic, open: provider === 'gemini-live' ? browserGemini : browserOpenAI })
}
