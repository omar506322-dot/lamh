import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EnergyDetector } from '../../src/renderer/audio/detector'
import { LeakGauge } from '../../src/renderer/audio/leak'
import { deviceKey, openMic, pickDevice } from '../../src/renderer/audio/mic'
import { fromPcm16Base64, meter, toPcm16Base64 } from '../../src/renderer/audio/pcm'
import { createPlayer } from '../../src/renderer/audio/player'
import { Resampler } from '../../src/renderer/audio/resample'

vi.mock('../../src/renderer/audio/capture.worklet?worker&url', () => ({ default: 'capture.js' }))

describe('samples', () => {
  it('survives PCM16 and clips instead of wrapping', () => {
    const back = [...fromPcm16Base64(toPcm16Base64(new Float32Array([0, 0.5, -0.5, 2, -2])))]
    expect(back.map((x) => Math.round(x * 100) / 100)).toEqual([0, 0.5, -0.5, 1, -1])
  })
  it('maps loudness to 0..1', () => {
    expect([meter(0), meter(0.001), meter(1)]).toEqual([0, 0, 1])
    expect(meter(0.05)).toBeCloseTo(0.68, 1)
  })
  it.each([48_000, 44_100])('resamples %i Hz in small blocks: keeps speech, removes what would alias', (rate) => {
    const run = (hz: number): number => {
      const r = new Resampler(rate, 16_000)
      const out: number[] = []
      for (let at = 0; at < rate; at += 128) out.push(...r.push(Float32Array.from({ length: 128 }, (_, i) => Math.sin((2 * Math.PI * hz * (at + i)) / rate))))
      expect(Math.abs(out.length - 16_000)).toBeLessThan(100)
      const body = out.slice(500, -500)
      return Math.sqrt(body.reduce((a, x) => a + x * x, 0) / body.length)
    }
    expect(run(1000)).toBeCloseTo(Math.SQRT1_2, 1)
    expect(run(12_000)).toBeLessThan(0.03)
  })
})

describe('EnergyDetector', () => {
  const settle = (d: EnergyDetector, level: number, n = 300): boolean => { let last = false; for (let i = 0; i < n; i++) last = d.push(level); return last }
  it('gets used to a fan and still hears a person over it', () => {
    const d = new EnergyDetector(0.5)
    expect(settle(d, 0.01)).toBe(false)
    expect(d.push(0.08)).toBe(true)
    expect(settle(d, 0.01, 5)).toBe(false)
  })
  it('hears quieter speech when it is more sensitive', () => {
    const hears = (s: number): boolean => { const d = new EnergyDetector(s); settle(d, 0.0005); return d.push(0.005) }
    expect([hears(0), hears(1)]).toEqual([false, true])
  })
})

describe('microphone choice', () => {
  const mic = (deviceId: string, groupId: string) => ({ kind: 'audioinput' as const, deviceId, groupId })
  it('falls back to the default while the chosen one is unplugged', () => {
    expect(pickDevice([mic('default', 'a'), mic('usb', 'b')], 'usb')).toBe('usb')
    expect(pickDevice([mic('default', 'a')], 'usb')).toBe('default')
    expect(pickDevice([{ kind: 'audiooutput', deviceId: 'default', groupId: 'a' }], 'default')).toBeNull()
  })
  it('notices that Windows switched the default device', () => {
    expect(deviceKey([mic('default', 'a')], 'default')).not.toBe(deviceKey([mic('default', 'b')], 'default'))
  })
})

describe('Player', () => {
  interface Source { buffer: { duration: number }; onended: (() => void) | null; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; connect(): void }
  let sources: Source[] = []
  beforeEach(() => {
    vi.useFakeTimers()
    sources = []
    vi.stubGlobal('AudioBuffer', class { duration: number; constructor(o: { length: number; sampleRate: number }) { this.duration = o.length / o.sampleRate } copyToChannel() { /* no samples needed */ } })
    vi.stubGlobal('AudioBufferSourceNode', class { onended = null; start = vi.fn(); stop = vi.fn(); buffer; constructor(_: unknown, o: { buffer: { duration: number } }) { this.buffer = o.buffer; sources.push(this as unknown as Source) } connect() { /* silent */ } })
    vi.stubGlobal('GainNode', class { gain = { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }; connect() { /* silent */ } disconnect() { /* silent */ } })
    vi.stubGlobal('AnalyserNode', class { fftSize = 512; connect() { /* silent */ } })
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
  const setup = () => {
    const context = { currentTime: 10, outputLatency: 0.02, destination: {}, resume: async () => undefined, close: async () => undefined }
    const log: string[] = []
    const player = createPlayer({ deviceId: 'default', context: context as unknown as AudioContext, onStart: (id) => log.push(`start ${id}`), onEnd: (id, cut) => log.push(`end ${id} ${cut}`) })
    return { context, log, player, push: (id: string, last: boolean, n = 2400) => player.push({ pcm: new Float32Array(n), sampleRate: 24_000, id, last }) }
  }
  it('joins chunks without a gap and reports the real start and end', () => {
    const { log, push } = setup()
    push('a', false)
    push('a', true)
    expect(sources.map((s) => Number(s.start.mock.calls[0]![0]).toFixed(3))).toEqual(['10.050', '10.150'])
    expect(log).toEqual([])
    vi.advanceTimersByTime(75)
    expect(log).toEqual(['start a'])
    sources[0]!.onended!()
    expect(log).toHaveLength(1)
    sources[1]!.onended!()
    // Still in the device's buffer for another 20 ms.
    expect(log).toHaveLength(1)
    vi.advanceTimersByTime(20)
    expect(log).toEqual(['start a', 'end a false'])
  })
  it('is silent within 10 ms of a flush, reports it, and starts fresh after it', () => {
    const { log, push, player } = setup()
    push('a', false)
    push('b', true)
    player.flush()
    for (const s of sources) expect(s.stop.mock.calls[0]![0]).toBeLessThanOrEqual(10.01)
    expect(log).toEqual(['end a true', 'end b true'])
    vi.advanceTimersByTime(500)
    expect(log).toHaveLength(2)
    push('c', true)
    expect(sources.at(-1)!.start.mock.calls[0]![0]).toBeCloseTo(10.05)
  })
  it('ends a reply that has no audio in its last chunk', () => {
    const { log, push } = setup()
    push('a', false)
    vi.advanceTimersByTime(100)
    sources[0]!.onended!()
    vi.advanceTimersByTime(20)
    push('a', true, 0)
    expect(log).toEqual(['start a', 'end a false'])
  })
})

describe('removing what the PC plays from the microphone', () => {
  /** Loudness of somebody talking, new every 200 ms, with pauses; the same seed says the same. */
  const voice = (seed: number, loud: number) => (i: number): number => {
    const r = Math.abs(Math.sin((Math.floor(i / 6) + 1) * 12.9898 * seed) * 43758.5453) % 1
    return r < 0.25 ? loud * 0.03 : loud * (0.2 + r)
  }
  const MINUTE = 1875
  const video = voice(3, 0.4)
  const heard = (mic: (i: number) => number, pc = video): boolean => {
    const g = new LeakGauge()
    for (let i = 0; i < MINUTE; i++) g.push(mic(i), pc(i))
    return g.leaks
  }
  it('knows speakers from headphones by loudness alone', () => {
    expect(heard((i) => video(i - 5) * 0.06 + 0.0005), 'speakers').toBe(true)
    expect(heard(() => 0.0005), 'headphones, silent room').toBe(false)
    expect(heard((i) => 0.002 * (1 + Math.sin(i * 1.7) * 0.3)), 'headphones, a fan').toBe(false)
  })
  it('never takes a person who talks over a video with headphones for the video', () => {
    for (let seed = 5; seed < 105; seed++) expect(heard(voice(seed, 0.06)), `voice ${seed}`).toBe(false)
  })

  describe('in the microphone itself', () => {
    afterEach(() => { vi.unstubAllGlobals() })
    async function open(more: object = {}) {
      const asked: unknown[] = []
      const gains: { gain: { value: number } }[] = []
      let window: (w: Float32Array) => void = () => undefined
      class Plug { connect<T>(to: T): T { return to } disconnect(): void { /* nothing is connected */ } }
      vi.stubGlobal('AudioContext', class { audioWorklet = { addModule: async () => undefined }; resume = async () => undefined; close = async () => undefined })
      vi.stubGlobal('GainNode', class extends Plug { gain: { value: number }; constructor(_: unknown, o?: { gain: number }) { super(); this.gain = { value: o?.gain ?? 1 }; gains.push(this) } })
      vi.stubGlobal('MediaStreamAudioSourceNode', Plug)
      vi.stubGlobal('AudioWorkletNode', class { port = { set onmessage(f: (e: { data: Float32Array }) => void) { window = (data) => f({ data }) } } })
      vi.stubGlobal('navigator', { mediaDevices: {
        addEventListener: () => undefined, removeEventListener: () => undefined,
        enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'default', groupId: 'g' }],
        getUserMedia: async ({ audio }: { audio: { echoCancellation: unknown } }) => {
          asked.push(audio.echoCancellation)
          const tracks = [{ readyState: 'live', stop: () => undefined, addEventListener: () => undefined }]
          return { getTracks: () => tracks, getAudioTracks: () => tracks }
        }
      } })
      const mic = await openMic({ deviceId: 'default', echoCancellation: true, ignorePcSound: true, noiseSuppression: true, onWindow: () => undefined, onProblem: () => undefined, ...more })
      const play = async (level: (i: number) => number): Promise<void> => {
        for (let i = 0; i < MINUTE; i++) { mic.pcSound(video(i)); window(new Float32Array(512).fill(level(i))) }
        await new Promise((r) => setTimeout(r, 0))
        window(new Float32Array(512))
      }
      const [, plain, without] = gains
      return { asked, play, hears: () => [plain!.gain.value, without!.gain.value] }
    }
    it('stays with the plain microphone while a video plays into headphones', async () => {
      const m = await open()
      await m.play(voice(7, 0.06))
      expect(m.asked).toEqual([true])
      expect(m.hears()).toEqual([1, 0])
    })
    it('takes the one without the PC while the video comes out of speakers', async () => {
      const m = await open()
      await m.play((i) => video(i - 5) * 0.06)
      expect(m.asked).toEqual([true, { exact: 'all' }])
      expect(m.hears()).toEqual([0, 1])
    })
    it('does not do so when the user switched it off', async () => {
      const m = await open({ ignorePcSound: false })
      await m.play((i) => video(i - 5) * 0.06)
      expect(m.asked).toEqual([true])
    })
  })
})
