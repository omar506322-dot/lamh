import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findCuda, lastWordProb, WhisperServer } from '../../src/main/voice/stt'

/** What the stand-in for whisper-server finds when it starts, and which copies of it are running. */
const pc = vi.hoisted(() => ({ gpu: true, /** Requests are taken but not answered. */ busy: false, freeMb: 6000, running: [] as { exe: string; die(): void; requests: number }[] }))

vi.mock('node:child_process', () => ({
  execFile: (file: string, _args: string[], _o: object, done: (e: Error | null, r?: object) => void) => (file === 'nvidia-smi' ? done(null, { stdout: `${pc.freeMb}\n` }) : done(new Error('not found'))),
  spawn: (exe: string, args: string[]) => {
    const stderr = new PassThrough()
    const child = Object.assign(new EventEmitter(), { pid: 900_000 + pc.running.length, stderr, kill: () => die() })
    const me = { exe, die: () => die(), requests: 0 }
    const cuda = pc.gpu && /[\\/]whisper(-cuda)?[\\/]/.test(exe)
    const server: Server = createServer((req, res) => {
      req.resume()
      if (req.method !== 'POST') return res.end('ok')
      me.requests++
      if (pc.busy) return
      res.end(JSON.stringify({ segments: [{ text: cuda ? ' كرت' : ' معالج', words: [{ word: cuda ? ' كرت' : ' معالج', probability: 0.8 }] }] }))
    })
    let dead = false
    const die = (): boolean => {
      if (dead) return true
      dead = true
      pc.running = pc.running.filter((r) => r !== me)
      server.closeAllConnections()
      server.close()
      child.emit('exit', 1)
      return true
    }
    stderr.write(cuda ? 'whisper_backend_init_gpu: using CUDA0 backend\n' : 'whisper_backend_init_gpu: no GPU found\n')
    server.listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1')
    pc.running.push(me)
    return child
  }
}))

const CUDA = ['ggml.dll', 'ggml-base.dll', 'ggml-cuda.dll', 'cublas64_12.dll', 'cublasLt64_12.dll', 'cudart64_12.dll']
let dir = ''
const put = (...files: string[]): void => {
  for (const f of files) {
    mkdirSync(dirname(join(dir, f)), { recursive: true })
    writeFileSync(join(dir, f), 'x')
  }
}
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'lamh-stt-'))
  put('whisper/Release/whisper-server.exe', 'whisper/Release/whisper.dll')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('the last word', () => {
  it('is as sure as its weakest piece, whatever comes before or after it', () => {
    expect(lastWordProb([{ word: ' افتح', probability: 0.2 }, { word: ' بل', probability: 0.9 }, { word: 'ندر', probability: 0.5 }, { word: '.', probability: 0.1 }])).toBe(0.5)
  })
  it('counts a letter that is split over two pieces', () => {
    expect(lastWordProb([{ word: ' افتح', probability: 0.9 }, { word: ' \ufffd', probability: 0.4 }, { word: '\ufffd', probability: 0.8 }])).toBe(0.4)
  })
  it('is trusted when Whisper says nothing about it', () => {
    expect(lastWordProb([])).toBe(1)
  })
})

describe('libraries of the graphics card', () => {
  it('uses the program where it is when it is complete', () => {
    put(...CUDA.map((f) => `whisper/Release/${f}`))
    expect(findCuda(dir, dir)).toEqual({ exe: join(dir, 'whisper/Release/whisper-server.exe') })
  })
  it('borrows them from the language model engine and starts away from the incomplete ones', () => {
    put('whisper/Release/ggml-cuda.dll', ...CUDA.map((f) => `brain/engine/${f}`))
    expect(findCuda(dir, dir)).toEqual({ exe: join(dir, '.run/whisper-cuda/whisper-server.exe'), libraries: join(dir, 'brain/engine') })
  })
  it('says so when no copy is complete', () => {
    put('whisper/Release/ggml-cuda.dll', 'brain/engine/ggml-cuda.dll')
    expect(findCuda(dir, dir)).toBeNull()
  })
})

describe('WhisperServer', () => {
  const pcm = new Float32Array(16_000)
  let whisper: WhisperServer
  const setup = () => {
    const backends: string[] = []
    whisper = new WhisperServer(dir, { backend: (b, reason) => backends.push(reason ? `${b}: ${reason}` : b), pids: () => undefined })
    return { whisper, backends, hear: async () => (await whisper.transcribe(pcm, { language: 'ar', prompt: '', signal: new AbortController().signal })).segments[0]!.text.trim() }
  }
  beforeEach(() => {
    Object.assign(pc, { gpu: true, busy: false, freeMb: 6000 })
    put('models/ggml-large-v3-turbo-q5_0.bin', 'whisper-cpu/Release/whisper-server.exe', ...CUDA.map((f) => `whisper/Release/${f}`))
    // The waits before the graphics card is tried again last up to two minutes.
    const real = setTimeout
    vi.stubGlobal('setTimeout', (fn: () => void, ms = 0) => real(fn, ms >= 15_000 && ms < 120_000 ? 150 : ms))
  })
  afterEach(() => {
    whisper.stop()
    expect(pc.running).toHaveLength(0)
    vi.unstubAllGlobals()
  })

  it('answers from the processor while the graphics card is taken, and moves over once it is free', async () => {
    pc.gpu = false
    const t = setup()
    await t.whisper.ready()
    expect(t.backends).toEqual(['cpu: no usable GPU found'])
    await expect(t.hear()).resolves.toBe('معالج')
    pc.gpu = true
    await vi.waitFor(() => expect(t.whisper.backend).toBe('cuda'), 5000)
    expect(t.backends).toEqual(['cpu: no usable GPU found', 'cuda'])
    await expect(t.hear()).resolves.toBe('كرت')
    // The one on the processor has given its memory back.
    await vi.waitFor(() => expect(pc.running).toHaveLength(1))
  })
  it('answers a request that lost its server, from the processor, then returns to the card', async () => {
    const t = setup()
    await t.whisper.ready()
    await vi.waitFor(() => expect(pc.running[0]!.requests).toBe(1))
    const lost = pc.running[0]!
    pc.busy = true
    const answer = t.hear()
    await vi.waitFor(() => expect(lost.requests).toBe(2))
    pc.busy = false
    lost.die()
    await expect(answer).resolves.toBe('معالج')
    await vi.waitFor(() => expect(t.whisper.backend).toBe('cuda'), 5000)
  })
  it('keeps off a card that a game has filled until there is room again', async () => {
    pc.freeMb = 400
    const t = setup()
    await t.whisper.ready()
    expect(t.backends).toEqual(['cpu: video memory is full'])
    await new Promise((ok) => setTimeout(ok, 400))
    expect(t.backends).toHaveLength(1)
    expect(pc.running).toHaveLength(1)
    pc.freeMb = 5000
    await vi.waitFor(() => expect(t.whisper.backend).toBe('cuda'), 5000)
  })
  it('leaves nothing running when it is stopped while it starts', async () => {
    const t = setup()
    const ready = t.whisper.ready()
    t.whisper.stop()
    await expect(ready).rejects.toThrow()
    expect(t.whisper.backend).toBeNull()
  })
})
