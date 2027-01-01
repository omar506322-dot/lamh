import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CohereStt, FirstWorking, type TranscribeCpp } from '../../src/main/voice/cohere'
import type { Stt } from '../../src/main/voice/stt'
import { expectedWords } from '../../src/main/voice/vocabulary'

/** A stand-in for the native library whose engines take as long as they are told. */
function library(o: { cpuMs?: number; gpuMs?: number; freeMb?: number; gpuFails?: () => boolean; largeMs?: number; noLarge?: boolean } = {}) {
  const runs: { on: string; samples: number }[] = []
  const free = { mb: o.freeMb ?? 7000 }
  const open = { cpu: 0, vulkan: 0, large: 0 } as Record<string, number>
  const most = { ...open }
  const loaded: string[] = []
  const lib: TranscribeCpp = {
    getAvailableBackendsAsync: async () => [{ kind: 'vulkan', deviceType: 'gpu', memoryFree: free.mb * 1e6 }, { kind: 'cpu', deviceType: 'cpu', memoryFree: 0 }],
    TranscribeModel: {
      load: async (path, { backend }) => {
        if (path.includes('Q5_K_M')) { if (o.noLarge) throw new Error('too big'); backend = 'large' }
        loaded.push(backend)
        return {
          get device() { return { kind: backend, deviceType: '', memoryFree: free.mb * 1e6 } },
          dispose: () => { loaded.splice(loaded.indexOf(backend), 1) },
          createSession: () => ({
            dispose: () => undefined,
            async run(pcm) {
              runs.push({ on: backend, samples: pcm.length })
              most[backend] = Math.max(most[backend]!, ++open[backend]!)
              await new Promise((ok) => setTimeout(ok, backend === 'cpu' ? (o.cpuMs ?? 40) : backend === 'large' ? (o.largeMs ?? 8) : (o.gpuMs ?? 5)))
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
  it('takes the large model where it leaves room for the language model, and the small one otherwise', async () => {
    const listen = async (o: Parameters<typeof library>[0], reserved = 4800) => {
      const l = library(o)
      const stt = new CohereStt('nowhere', { library: l.lib, hasLarge: () => true, reserved: () => reserved })
      for (let i = 0; i < 6; i++) await hear(stt)
      return { l, stt, answer: () => hear(stt) }
    }
    expect(await (await listen({ freeMb: 7200 })).answer()).toBe('large')
    expect(await (await listen({ freeMb: 6000 })).answer()).toBe('vulkan')
    // The language model is already there, so the same room is enough.
    expect(await (await listen({ freeMb: 6000 }, 1200)).answer()).toBe('large')
    expect(await (await listen({ freeMb: 1200 }, 1200)).answer()).toBe('cpu')
  })
  it('changes from the small to the large model once it is there, and never misses a sentence meanwhile', async () => {
    let there = false
    const l = library()
    const stt = new CohereStt('nowhere', { library: l.lib, hasLarge: () => there })
    for (let i = 0; i < 6; i++) await hear(stt)
    expect(await hear(stt)).toBe('vulkan')
    there = true
    await vi.advanceTimersByTimeAsync(60_000)
    for (let i = 0; i < 3; i++) expect(await hear(stt)).toBe('large')
    expect(l.loaded).toEqual(['cpu', 'large'])
    l.free.mb = 300
    await vi.advanceTimersByTimeAsync(60_000)
    expect(await hear(stt)).toBe('cpu')
    l.free.mb = 2500
    await vi.advanceTimersByTimeAsync(60_000)
    for (let i = 0; i < 6; i++) await hear(stt)
    expect(await hear(stt)).toBe('vulkan')
  })
  it('stays with the small model when the large one does not start or is too slow', async () => {
    for (const o of [{ noLarge: true }, { largeMs: 900, cpuMs: 100 }]) {
      const l = library(o)
      const stt = new CohereStt('nowhere', { library: l.lib, hasLarge: () => true })
      for (let i = 0; i < 9; i++) { const a = stt.transcribe(speech(1000), ask()); await vi.advanceTimersByTimeAsync(1500); await a }
      await vi.advanceTimersByTimeAsync(120_000)
      for (let i = 0; i < 6; i++) await hear(stt)
      expect(await hear(stt)).toBe('vulkan')
    }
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
