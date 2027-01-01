import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EnergyDetector } from '../../src/renderer/audio/detector'
import { deviceKey, echoModes, firstEcho, pickDevice } from '../../src/renderer/audio/mic'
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
  const on = { echoCancellation: true, ignorePcSound: true }
  it('asks for the sound of every program only when that is wanted', () => {
    expect(echoModes(on)).toEqual(['all', true])
    expect(echoModes({ ...on, ignorePcSound: false })).toEqual([true])
    expect(echoModes({ ...on, echoCancellation: false })).toEqual([false])
  })
  it('falls back where Windows cannot do it, but not when there is no permission', async () => {
    const asked: unknown[] = []
    const ask = (error?: DOMException) => async (mode: unknown) => {
      asked.push(mode)
      if (error && mode !== true) throw error
      return 'mic'
    }
    await expect(firstEcho(echoModes(on), ask())).resolves.toEqual({ got: 'mic', mode: 'all' })
    await expect(firstEcho(echoModes(on), ask(new DOMException('', 'OverconstrainedError')))).resolves.toEqual({ got: 'mic', mode: true })
    expect(asked).toEqual([{ exact: 'all' }, { exact: 'all' }, true])
    await expect(firstEcho(echoModes(on), ask(new DOMException('', 'NotAllowedError')))).rejects.toThrow()
    expect(asked).toHaveLength(4)
  })
})
