import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CohereStt, FirstWorking, type TranscribeCpp } from '../../src/main/voice/cohere'
import type { Stt } from '../../src/main/voice/stt'
import { expectedWords } from '../../src/main/voice/vocabulary'

/** A stand-in for the native library whose engines take as long as they are told. */
function library(o: { cpuMs?: number; gpuMs?: number; freeMb?: number; gpuFails?: () => boolean } = {}) {
  const runs: { on: string; samples: number }[] = []
  const free = { mb: o.freeMb ?? 7000 }
  const open = { cpu: 0, vulkan: 0 } as Record<string, number>
  const most = { ...open }
  const loaded: string[] = []
  const lib: TranscribeCpp = {
    getAvailableBackendsAsync: async () => [{ kind: 'vulkan', deviceType: 'gpu', memoryFree: free.mb * 1e6 }, { kind: 'cpu', deviceType: 'cpu', memoryFree: 0 }],
    TranscribeModel: {
      load: async (_path, { backend }) => {
        loaded.push(backend)
        return {
          get device() { return { kind: backend, deviceType: '', memoryFree: free.mb * 1e6 } },
          dispose: () => { loaded.splice(loaded.indexOf(backend), 1) },
          createSession: () => ({
            dispose: () => undefined,
            async run(pcm) {
              runs.push({ on: backend, samples: pcm.length })
              most[backend] = Math.max(most[backend]!, ++open[backend]!)
              await new Promise((ok) => setTimeout(ok, backend === 'cpu' ? (o.cpuMs ?? 40) : (o.gpuMs ?? 5)))
              open[backend]!--
              if (backend !== 'cpu' && o.gpuFails?.()) throw new Error('device lost')
              return { text: ` ${backend}` }
            }
          })
        }
      }
    }
  }
  return { lib: async () => lib, runs, most, loaded, free }
}
const speech = (n: number) => new Float32Array(n).fill(0.1)
const ask = (signal = new AbortController().signal) => ({ language: 'ar', prompt: '', signal })

describe('Cohere recogniser', () => {
  afterEach(() => vi.useRealTimers())
  beforeEach(() => vi.useFakeTimers())
  const hear = async (stt: CohereStt, samples = 1000) => {
    const answer = stt.transcribe(speech(samples), ask())
    answer.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(300)
    return (await answer).segments[0]?.text
  }

  it('runs one request at a time, and one that was cancelled while waiting never starts', async () => {
    const l = library()
    const stt = new CohereStt('nowhere', { library: l.lib, graphics: false })
    const gone = new AbortController()
    const all = Promise.allSettled([stt.transcribe(speech(1), ask()), stt.transcribe(speech(2), ask(gone.signal)), stt.transcribe(speech(3), ask())])
    gone.abort()
    await vi.advanceTimersByTimeAsync(500)
    expect((await all).map((r) => r.status)).toEqual(['fulfilled', 'rejected', 'fulfilled'])
    expect(l.runs.map((r) => r.samples)).toEqual([16_000, 1, 3])
    expect(l.most['cpu']).toBe(1)
    expect(l.loaded).toEqual(['cpu'])
  })
  it('answers from the processor until the graphics card was faster three times', async () => {
    const l = library()
    const backends: string[] = []
    const stt = new CohereStt('nowhere', { library: l.lib, onReady: (b) => backends.push(b) })
    const heard: (string | undefined)[] = []
    for (let i = 0; i < 5; i++) heard.push(await hear(stt))
    expect(heard).toEqual(['cpu', 'cpu', 'cpu', 'cpu', 'vulkan'].map((x, i) => (i === 3 ? expect.any(String) : x)))
    expect(backends).toEqual(['cpu', 'gpu'])
  })
  it.each([['is slower', { gpuMs: 100 }], ['is full', { freeMb: 900 }]])('stays on the processor when the card %s', async (_name, o) => {
    const l = library(o)
    const stt = new CohereStt('nowhere', { library: l.lib })
    for (let i = 0; i < 9; i++) expect(await hear(stt)).toBe('cpu')
    expect(stt.backend).toBe('cpu')
    expect(l.loaded).toEqual(['cpu'])
  })
  it('loses no answer when the card fails, and does not go back to it', async () => {
    let broken = false
    const l = library({ gpuFails: () => broken })
    const stt = new CohereStt('nowhere', { library: l.lib })
    for (let i = 0; i < 6; i++) await hear(stt)
    expect(stt.backend).toBe('gpu')
    broken = true
    expect(await hear(stt)).toBe('cpu')
    await vi.advanceTimersByTimeAsync(180_000)
    expect(l.loaded).toEqual(['cpu'])
  })
  it('gives the card back to a game and returns when there is room again', async () => {
    const l = library()
    const stt = new CohereStt('nowhere', { library: l.lib })
    for (let i = 0; i < 6; i++) await hear(stt)
    l.free.mb = 100
    await vi.advanceTimersByTimeAsync(60_000)
    expect(stt.backend).toBe('cpu')
    expect(l.loaded).toEqual(['cpu'])
    l.free.mb = 7000
    await vi.advanceTimersByTimeAsync(60_000)
    for (let i = 0; i < 6; i++) await hear(stt)
    expect(stt.backend).toBe('gpu')
    stt.stop()
    await vi.advanceTimersByTimeAsync(100)
    expect(l.loaded).toEqual([])
  })
  it('hears nothing in perfect silence, for which the model would invent a sentence', async () => {
    const l = library()
    await expect(new CohereStt('nowhere', { library: l.lib }).transcribe(new Float32Array(48_000), ask())).resolves.toEqual({ segments: [], ms: 0 })
    expect(l.runs).toEqual([])
  })
})

describe('FirstWorking', () => {
  it('moves on to the next recogniser when one does not start, and says so when none does', async () => {
    const make = (works: boolean): Stt => {
      let on = false
      return { get backend() { return on ? 'cpu' as const : null }, ready: async () => { if (!works) throw new Error('no'); on = true }, transcribe: async () => ({ segments: [], ms: works ? 1 : 2 }), stop: vi.fn() }
    }
    const gaveUp = vi.fn()
    const broken = make(false)
    const stt = new FirstWorking([broken, make(true)], gaveUp)
    await expect(stt.transcribe(new Float32Array(1), { language: 'ar', prompt: '', signal: new AbortController().signal })).resolves.toMatchObject({ ms: 1 })
    expect(gaveUp).toHaveBeenCalledTimes(1)
    expect(broken.stop).toHaveBeenCalled()
    await expect(new FirstWorking([make(false)], gaveUp).ready()).rejects.toThrow('no')
    expect(() => new FirstWorking([], gaveUp)).toThrow('not installed')
  })
})

it('expects program names as they are written and as they are said', () => {
  const w = expectedWords(['لمح', 'PolyBoard 7', 'TLauncher'], 'ar')
  expect(w.slice(0, 5)).toEqual(['لمح', 'PolyBoard 7', 'بولي بورد', 'TLauncher', 'تي لانشر'])
  expect(w).toContain('كابينت')
  expect(expectedWords(['Chrome'], 'en')).toEqual(['Chrome'])
})
