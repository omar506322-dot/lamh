/** The microphone: opens it, follows device changes, and delivers 32 ms windows of 16 kHz mono audio. */
import captureUrl from './capture.worklet?worker&url'

export interface MicOptions {
  /** 'default' follows whatever Windows uses. */
  deviceId: string
  echoCancellation: boolean
  noiseSuppression: boolean
  onWindow(window: Float32Array): void
  /** Arabic, for the user: the microphone vanished, came back… */
  onProblem(message: string): void
}

export interface Mic {
  /** The microphone as a track that stays the same when the device changes, late by `delay` seconds. */
  track(delay: number): MediaStreamTrack
  close(): void
}

type Device = Pick<MediaDeviceInfo, 'kind' | 'deviceId' | 'groupId'>

/** The id to open, or null when there is no microphone at all. A chosen device that is gone falls back to the default. */
export function pickDevice(devices: readonly Device[], wanted: string): string | null {
  const inputs = devices.filter((d) => d.kind === 'audioinput')
  if (!inputs.length) return null
  return wanted !== 'default' && inputs.some((d) => d.deviceId === wanted) ? wanted : 'default'
}

/** Identifies the physical device behind an id: 'default' keeps its id when Windows switches to another microphone. */
export const deviceKey = (devices: readonly Device[], id: string): string =>
  `${id}/${devices.find((d) => d.kind === 'audioinput' && d.deviceId === id)?.groupId ?? ''}`

export function micError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : ''
  if (name === 'NotAllowedError') return 'ما عندي إذن أسمع الميكروفون. فعّله من إعدادات Windows ثم الخصوصية ثم الميكروفون.'
  if (name === 'NotFoundError') return 'ما لقيت ميكروفون موصول بالجهاز.'
  if (name === 'NotReadableError') return 'الميكروفون مشغول ببرنامج ثاني أو ما بيستجيب.'
  return `ما قدرت أشغّل الميكروفون: ${e instanceof Error ? e.message : String(e)}`
}

export async function openMic(o: MicOptions): Promise<Mic> {
  const ctx = new AudioContext({ latencyHint: 'interactive' })
  let closed = false
  let stream: MediaStream | null = null
  let source: MediaStreamAudioSourceNode | null = null
  let key = ''
  let busy: Promise<void> = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  // Everything downstream hangs on this node, so swapping the device never touches it.
  const input = new GainNode(ctx)

  const release = (): void => {
    source?.disconnect()
    source = null
    for (const t of stream?.getTracks() ?? []) t.stop()
    stream = null
    key = ''
  }
  const open = async (): Promise<void> => {
    const devices = await navigator.mediaDevices.enumerateDevices()
    const id = pickDevice(devices, o.deviceId)
    if (id === null) throw new DOMException('no microphone', 'NotFoundError')
    const next = await navigator.mediaDevices.getUserMedia({
      audio: {
        ...(id === 'default' ? {} : { deviceId: { exact: id } }),
        echoCancellation: o.echoCancellation, noiseSuppression: o.noiseSuppression, autoGainControl: true, channelCount: 1
      }
    })
    if (closed) return next.getTracks().forEach((t) => t.stop())
    release()
    stream = next
    key = deviceKey(devices, id)
    next.getAudioTracks()[0]!.addEventListener('ended', check)
    source = new MediaStreamAudioSourceNode(ctx, { mediaStream: next })
    source.connect(input)
  }
  /** Reopens when the device in use is gone, the chosen one is back, or Windows has another default. */
  const refresh = async (): Promise<void> => {
    if (closed) return
    const devices = await navigator.mediaDevices.enumerateDevices()
    const id = pickDevice(devices, o.deviceId)
    if (id === null) {
      if (key) o.onProblem('انفصل الميكروفون. وصّله وبكمل لحالي.')
      return release()
    }
    if (stream?.getAudioTracks()[0]?.readyState === 'live' && key === deviceKey(devices, id)) return
    await open()
  }
  // One unplug fires several events, and Windows needs a moment before the new device can be opened.
  const check = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => { busy = busy.then(refresh).catch((e: unknown) => { if (!closed) o.onProblem(micError(e)) }) }, 300)
  }
  const close = (): void => {
    closed = true
    clearTimeout(timer)
    navigator.mediaDevices.removeEventListener('devicechange', check)
    release()
    void ctx.close()
  }

  try {
    await ctx.audioWorklet.addModule(captureUrl)
    const capture = new AudioWorkletNode(ctx, 'nexora-capture', { numberOfInputs: 1, numberOfOutputs: 0 })
    capture.port.onmessage = (e: MessageEvent<Float32Array>) => { if (!closed && stream) o.onWindow(e.data) }
    input.connect(capture)
    await open()
    await ctx.resume()
  } catch (e) {
    close()
    throw new Error(micError(e))
  }
  navigator.mediaDevices.addEventListener('devicechange', check)
  return {
    track(delay) {
      const late = new DelayNode(ctx, { delayTime: delay, maxDelayTime: Math.max(1, delay) })
      const out = new MediaStreamAudioDestinationNode(ctx, { channelCount: 1 })
      input.connect(late).connect(out)
      return out.stream.getAudioTracks()[0]!
    },
    close
  }
}
