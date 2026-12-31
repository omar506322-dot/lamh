import type { Settings } from '@shared/contracts'
import { createVoiceClient } from './audio'
import { api, getState, warn } from './store'

/** This window owns the microphone and the speaker. The client restarts when something it depends on changes. */
export function startVoiceBridge() {
  let client: ReturnType<typeof createVoiceClient> | null = null
  let running = ''
  let queue = Promise.resolve()

  const signature = (s: Settings) => JSON.stringify([s.voice.provider, s.voice.inputDeviceId, s.voice.outputDeviceId, s.voice.noiseSuppression, s.voice.echoCancellation, s.voice.voiceId, s.voice.openaiModel, s.voice.geminiModel, s.voice.provider === 'gemini-live' ? 0 : s.voice.speed])

  async function sync() {
    const { session, settings } = getState()
    const want = session.active ? signature(settings) : ''
    // Muting closes the microphone only: the assistant can still be heard.
    if (want === running) return client?.setMuted(session.muted)
    running = want
    const old = client
    client = null
    if (old) {
      await old.stop()
      old.dispose()
      api.reportLevel({ mic: 0, out: 0 })
    }
    if (!want) return
    const next = createVoiceClient({ api, settings })
    next.onLevel((level) => api.reportLevel(level))
    client = next
    try {
      await next.start()
      if (session.muted) await next.setMuted(true)
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e))
      client = null
      next.dispose()
      running = ''
      await api.session.stop()
    }
  }
  // Serialised: a quick mute/unmute can never leave two microphones open.
  const schedule = () => void (queue = queue.then(sync, sync))
  api.on('session', schedule)
  api.on('settings', schedule)
  schedule()
}
