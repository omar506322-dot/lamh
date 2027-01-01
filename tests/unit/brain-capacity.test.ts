import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { HostClient, HostNotification, WindowInfo } from '@shared/contracts'
import { isGame, planFor, watchGame, type Room } from '../../src/main/brain/capacity'
import { BrainError } from '../../src/main/brain/http'
import { createLocalModel, findLocal, serverArgs } from '../../src/main/brain/llama-server'
import type { LocalStatus } from '../../src/main/brain/types'

const dir = mkdtempSync(join(tmpdir(), 'lamh-brain-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const room = (r: Partial<Room>): Room => ({ freeRamMb: 9_000, freeVramMb: 7_000, game: false, blender: false, ...r })
const plan = (r: Partial<Room>) => planFor(room(r), 2_900, 350)

describe('the model takes only what the PC can spare', () => {
  it('a free PC gets the whole model, ahead of time, and Blender and Whisper keep their share', () => {
    expect(plan({})).toMatchObject({ size: 'full', context: 12_288, eyes: true, ahead: true, keepVramMb: 1_536 })
    expect(plan({ blender: true })).toMatchObject({ size: 'full', keepVramMb: 512 })
  })
  it('adds the helper only where it pushes nothing off the card', () => {
    const helped = (r: Partial<Room>) => planFor(room(r), 2_900, 350, 420)
    expect(helped({ freeVramMb: 7_600 })).toMatchObject({ size: 'full', draft: true, keepVramMb: 1_024 })
    // With the large hearing model already there.
    expect(helped({ freeVramMb: 5_900 })).toMatchObject({ draft: true })
    expect(helped({ freeVramMb: 5_600 })).toMatchObject({ size: 'full', draft: false, keepVramMb: 1_536 })
    expect(helped({ freeVramMb: 6_500, game: true })).toMatchObject({ draft: false, keepVramMb: 2_560 })
    expect(plan({ freeVramMb: 7_600 })).toMatchObject({ draft: false })
  })
  it('a crowded card gets the small setup', () => {
    expect(plan({ freeVramMb: 3_700 })).toMatchObject({ size: 'small', eyes: false, context: 8_192, ahead: false })
  })
  it('a game keeps more memory and is never disturbed ahead of time', () => {
    expect(plan({ game: true })).toMatchObject({ keepVramMb: 2_560, threads: 3, ahead: false })
  })
  it('full memory means no model at all', () => {
    expect(plan({ freeRamMb: 1_500 })).toBeNull()
    expect(plan({ freeRamMb: 4_000, freeVramMb: 500 })).toBeNull()
    expect(plan({ freeRamMb: 2_800, freeVramMb: 7_000, game: true })).not.toBeNull()
  })
  it('works on the processor when the card is unknown and there is memory', () => {
    expect(plan({ freeVramMb: null })).toMatchObject({ size: 'small' })
    expect(plan({ freeVramMb: null, freeRamMb: 4_000 })).toBeNull()
  })
})

const win = (processName: string, over: Partial<WindowInfo> = {}): WindowInfo => ({ windowId: 'w', title: '', processName, pid: 7, bounds: { x: 0, y: 0, width: 800, height: 600 }, active: true, minimized: false, ...over })
const screen = { x: 0, y: 0, width: 1920, height: 1080 }
describe('a game in front', () => {
  it('is known by its name or by filling the screen', () => {
    expect(isGame(win('Minecraft.Windows'), [])).toBe(true)
    expect(isGame(win('javaw', { title: 'Minecraft 1.21' }), [])).toBe(true)
    expect(isGame(win('javaw', { title: 'Accounts' }), [])).toBe(false)
    expect(isGame(win('vlc', { bounds: screen }), [screen])).toBe(true)
    expect(isGame(win('explorer', { bounds: screen }), [screen])).toBe(false)
    expect(isGame(win('chrome', { bounds: { ...screen, height: 1032 } }), [screen])).toBe(false)
  })
  it('is followed as windows change', async () => {
    let tell: (n: HostNotification) => void = () => {}
    const host = { connected: true, call: async () => ({ monitors: [screen] }), onNotification: (fn: typeof tell) => { tell = fn; return () => {} } } as unknown as HostClient
    const game = watchGame(host)
    tell({ method: 'event.windowChanged', params: { window: win('vlc', { bounds: screen }) } } as HostNotification)
    await Promise.resolve().then(() => undefined)
    expect(game.playing()).toBe(true)
    tell({ method: 'event.windowChanged', params: { window: win('notepad') } } as HostNotification)
    expect(game.playing()).toBe(false)
  })
})

function files(base: string, model: string) {
  mkdirSync(join(base, 'engine'), { recursive: true })
  mkdirSync(join(base, 'models'), { recursive: true })
  writeFileSync(join(base, 'engine', 'llama-server.exe'), '')
  writeFileSync(join(base, 'models', `${model}.gguf`), 'x')
  writeFileSync(join(base, 'models', `${model}.mmproj.gguf`), 'x')
}
describe('where the model is found', () => {
  const runtime = join(dir, 'runtime')
  const other = join(dir, 'other')
  files(join(runtime, 'brain'), 'own')
  files(other, 'theirs')
  writeFileSync(join(other, 'engine', 'current.json'), JSON.stringify({ exe: join(other, 'engine', 'llama-server.exe') }))
  it("LAMH's own comes first, then the other app's", () => {
    expect(findLocal(undefined, runtime, other)).toEqual({ exe: join(runtime, 'brain', 'engine', 'llama-server.exe'), model: join(runtime, 'brain', 'models', 'own.gguf'), mmproj: join(runtime, 'brain', 'models', 'own.mmproj.gguf') })
    expect(findLocal(undefined, undefined, other)?.model).toContain('theirs')
    expect(findLocal(undefined, join(dir, 'none'), join(dir, 'none'))).toBeNull()
  })
  it('a path that is gone or a folder leads to the model that is there', () => {
    const own = join(runtime, 'brain', 'models', 'own.gguf')
    expect(findLocal(join(runtime, 'brain', 'models'), runtime, other)?.model).toBe(own)
    expect(findLocal(join(dir, 'deleted.gguf'), runtime, other)?.model).toBe(own)
    expect(findLocal(join(other, 'models', 'theirs.gguf'), runtime, other)?.model).toBe(join(other, 'models', 'theirs.gguf'))
  })
  it('an engine that is only half there is not used', () => {
    mkdirSync(join(runtime, '.installed'))
    writeFileSync(join(runtime, '.installed', 'llama-cuda'), '')
    expect(findLocal(undefined, runtime, join(dir, 'none'))).toBeNull()
    writeFileSync(join(runtime, '.installed', 'llama-cudart'), '')
    expect(findLocal(undefined, runtime, join(dir, 'none'))).not.toBeNull()
  })
  it('the small setup starts without the picture half', () => {
    const args = serverArgs(findLocal(undefined, undefined, other)!, 1234, plan({ freeVramMb: 3_700 })!)
    expect(args).not.toContain('--mmproj')
    expect(args[args.indexOf('-c') + 1]).toBe('8192')
  })
  it('without memory it is not started, and says why', async () => {
    const seen: LocalStatus[] = []
    const model = createLocalModel({ getModelPath: () => undefined, runtimeDir: runtime, room: async () => room({ freeRamMb: 700, freeVramMb: 0 }), playing: () => false, onStatus: (s) => seen.push(s) })
    const error = await model.connect(new AbortController().signal).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(BrainError)
    expect(error).toMatchObject({ code: 'no_room', message: expect.stringContaining('الأوامر المباشرة تعمل') })
    expect(seen.map((s) => s.state)).toEqual(['crowded'])
    expect(await model.ahead(new AbortController().signal)).toBe(false)
    await model.dispose()
  })
  it('closing the app is not reported as a failure', async () => {
    const seen: LocalStatus[] = []
    const model = createLocalModel({ getModelPath: () => undefined, runtimeDir: runtime, room: () => new Promise((r) => setTimeout(() => r(room({})), 20)), playing: () => false, onStatus: (s) => seen.push(s) })
    const waiting = model.connect(new AbortController().signal).catch(() => 'stopped')
    await model.dispose()
    expect(await waiting).toBe('stopped')
    expect(seen).toEqual([])
  })
})
