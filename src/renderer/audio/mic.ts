/** The microphone: opens it, follows device changes, and delivers 32 ms windows of 16 kHz mono audio. */
import { rmsOf } from '../../main/voice/segmenter'
import captureUrl from './capture.worklet?worker&url'
import { LeakGauge } from './leak'

export interface MicOptions {
  /** 'default' follows whatever Windows uses. */
  deviceId: string
  echoCancellation: boolean
  /** Also takes out what the other programs of this PC play, where it reaches the microphone at all. */
  ignorePcSound: boolean
  noiseSuppression: boolean
  onWindow(window: Float32Array): void
  /** Arabic, for the user: the microphone vanished, came back… */
  onProblem(message: string): void
}

export interface Mic {
  /** How loud the programs that talk are now, 0..1. */
  pcSound(level: number): void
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

/** A video pauses between its sentences. */
const PC_TAIL_MS = 3000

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
  /** The same microphone without any sound of the PC. It also swallows the user while something plays, so it is the exception. */
  let clean: { stream: MediaStream; source: MediaStreamAudioSourceNode } | null = null
  let opening = false
  let broken = false
  let pcLevel = 0
  let pcAt = -Infinity
  const gauge = new LeakGauge()
  let key = ''
  let busy: Promise<void> = Promise.resolve()
  let timer: ReturnType<typeof setTimeout> | undefined
  // Everything downstream hangs on this node, so swapping the device never touches it.
  const input = new GainNode(ctx)
  const plain = new GainNode(ctx)
  const without = new GainNode(ctx, { gain: 0 })
  plain.connect(input)
  without.connect(input)

  const dropClean = (): void => {
    clean?.source.disconnect()
    for (const t of clean?.stream.getTracks() ?? []) t.stop()
    clean = null
    plain.gain.value = 1
    without.gain.value = 0
  }
  const release = (): void => {
    dropClean()
    gauge.reset()
    source?.disconnect()
    source = null
    for (const t of stream?.getTracks() ?? []) t.stop()
    stream = null
    key = ''
  }
  const ask = (id: string, echoCancellation: boolean | { exact: 'all' }): Promise<MediaStream> => navigator.mediaDevices.getUserMedia({
    audio: {
      ...(id === 'default' ? {} : { deviceId: { exact: id } }),
      echoCancellation: echoCancellation as boolean, noiseSuppression: o.noiseSuppression, autoGainControl: true, channelCount: 1
    }
  })
  /** Opened beside the plain one once it is known that the PC can be heard. Windows 10 does not offer it. */
  const openClean = async (): Promise<void> => {
    const of = stream
    opening = true
    try {
      const got = await ask(key.split('/')[0]!, { exact: 'all' })
      if (closed || stream !== of) return got.getTracks().forEach((t) => t.stop())
      clean = { stream: got, source: new MediaStreamAudioSourceNode(ctx, { mediaStream: got }) }
      clean.source.connect(without)
      got.getAudioTracks()[0]!.addEventListener('ended', () => { if (clean?.stream === got) { broken = true; dropClean() } })
    } catch {
      broken = true
    } finally {
      opening = false
    }
  }
  /** Which of the two is heard: without the PC only while a program talks that reaches the microphone. */
  const choose = (rms: number): void => {
    if (!o.echoCancellation || !o.ignorePcSound) return
    if (!gauge.leaks) return gauge.push(rms, pcLevel)
    if (!clean && !opening && !broken) void openClean()
    const wanted = clean && performance.now() - pcAt < PC_TAIL_MS ? 1 : 0
    if (without.gain.value === wanted) return
    without.gain.value = wanted
    plain.gain.value = 1 - wanted
  }
  const open = async (): Promise<void> => {
    const devices = await navigator.mediaDevices.enumerateDevices()
    const id = pickDevice(devices, o.deviceId)
    if (id === null) throw new DOMException('no microphone', 'NotFoundError')
    const next = await ask(id, o.echoCancellation)
    if (closed) return next.getTracks().forEach((t) => t.stop())
    release()
    stream = next
    key = deviceKey(devices, id)
    next.getAudioTracks()[0]!.addEventListener('ended', check)
    source = new MediaStreamAudioSourceNode(ctx, { mediaStream: next })
    source.connect(plain)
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
    if (stream?.getAudioTracks()[0]?.readyState === 'live' && key === deviceKey(devices, id)) {
      // Perhaps headphones were plugged in or taken off: what reaches the microphone is measured again.
      dropClean()
      gauge.reset()
      broken = false
      return
    }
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
    capture.port.onmessage = (e: MessageEvent<Float32Array>) => {
      if (closed || !stream) return
      choose(rmsOf(e.data))
      o.onWindow(e.data)
    }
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
    pcSound(level) {
      pcLevel = level
      if (level > 0) pcAt = performance.now()
    },
    close
  }
}
