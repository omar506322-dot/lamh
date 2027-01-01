/** The microphone: opens it, follows device changes, and delivers 32 ms windows of 16 kHz mono audio. */
import captureUrl from './capture.worklet?worker&url'

export interface MicOptions {
  /** 'default' follows whatever Windows uses. */
  deviceId: string
  echoCancellation: boolean
  /** Also takes out what the other programs of this PC play. */
  ignorePcSound: boolean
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

type Echo = Pick<MicOptions, 'echoCancellation' | 'ignorePcSound'>

/**
 * What to remove from the microphone, best first. Plain `true` knows only the sound of this app; 'all' compares with
 * everything the PC plays. Windows 10 does not offer it, and it may fail when the outputs change.
 */
export const echoModes = (o: Echo): (boolean | 'all')[] => (o.echoCancellation && o.ignorePcSound ? ['all', true] : [o.echoCancellation])

/** Asks for the microphone with the best echo removal that this PC can do. */
export async function firstEcho<T>(modes: readonly (boolean | 'all')[], ask: (mode: boolean | { exact: 'all' }) => Promise<T>): Promise<{ got: T; mode: boolean | 'all' }> {
  for (const mode of modes.slice(0, -1)) {
    try {
      return { got: await ask(mode === 'all' ? { exact: 'all' } : mode), mode }
    } catch (e) {
      // No permission and no microphone stay the same with any mode.
      if (e instanceof DOMException && ['NotAllowedError', 'NotFoundError'].includes(e.name)) throw e
    }
  }
  const mode = modes.at(-1) ?? false
  return { got: await ask(mode === 'all' ? { exact: 'all' } : mode), mode }
}
/** A microphone that ends this soon after opening was broken by the comparison with the PC's sound. */
const BROKEN_MS = 10_000

export function micError(e: unknown): string {
  const name = e instanceof DOMException ? e.name : ''
  if (name === 'NotAllowedError') return 'لا أملك إذن استخدام الميكروفون. فعّله من إعدادات Windows ثم الخصوصية ثم الميكروفون.'
  if (name === 'NotFoundError') return 'لم أجد ميكروفوناً موصولاً بالجهاز.'
  if (name === 'NotReadableError') return 'الميكروفون مشغول ببرنامج آخر أو لا يستجيب.'
  return `لم أستطع تشغيل الميكروفون: ${e instanceof Error ? e.message : String(e)}`
}

export async function openMic(o: MicOptions): Promise<Mic> {
  const ctx = new AudioContext({ latencyHint: 'interactive' })
  let closed = false
  let stream: MediaStream | null = null
  let source: MediaStreamAudioSourceNode | null = null
  let key = ''
  let modes = echoModes(o)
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
    const { got: next, mode } = await firstEcho(modes, (echoCancellation) => navigator.mediaDevices.getUserMedia({
      audio: {
        ...(id === 'default' ? {} : { deviceId: { exact: id } }),
        echoCancellation, noiseSuppression: o.noiseSuppression, autoGainControl: true, channelCount: 1
      }
    }))
    if (closed) return next.getTracks().forEach((t) => t.stop())
    release()
    stream = next
    key = deviceKey(devices, id)
    const openedAt = performance.now()
    next.getAudioTracks()[0]!.addEventListener('ended', () => {
      if (mode === 'all' && performance.now() - openedAt < BROKEN_MS) modes = modes.slice(1)
      check()
    })
    source = new MediaStreamAudioSourceNode(ctx, { mediaStream: next })
    source.connect(input)
  }
  /** Reopens when the device in use is gone, the chosen one is back, or Windows has another default. */
  const refresh = async (): Promise<void> => {
    if (closed) return
    const devices = await navigator.mediaDevices.enumerateDevices()
    const id = pickDevice(devices, o.deviceId)
    if (id === null) {
      if (key) o.onProblem('انفصل الميكروفون. أعد توصيله وسأكمل تلقائياً.')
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
