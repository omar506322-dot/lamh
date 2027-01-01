/** From half-heard words to blocks: the sentence, the engine and the building together, while the user is still talking. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LiveIntent, ToolContext, ToolResult } from '@shared/contracts'
import { catalog } from '@shared/tool-catalog'
import { createBus } from '../../src/main/bus'
import { findMaterial } from '../../src/main/minecraft/blocks'
import { draw, paletteOf, type Plan } from '../../src/main/minecraft/designs'
import { createStore } from '../../src/main/memory/store'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { isMinecraft } from '../../src/main/nlu/minecraft'
import { createOrchestrator } from '../../src/main/orchestrator'
import { createPolicyEngine } from '../../src/main/policy'
import { createMinecraftTools } from '../../src/main/tools/minecraft'
import { createRegistry } from '../../src/main/tools/registry'
import { StandInWorld, standInHost, type StandInOptions } from '../live/minecraft-standin'

const GAME = 'javaw — Minecraft* Forge 26.3'
const engineIn = (activeApp: string | null) => { let clock = 0; const e = createLiveIntentEngine({ now: () => (clock += 300), hasTool: (n) => n in catalog }); e.setContext({ activeApp }); return e }
/** Every word is a new partial, as the recogniser sends them. */
function speak(e: ReturnType<typeof engineIn>, id: string, text: string): LiveIntent[][] {
  const words = text.split(' ')
  return [...words.map((_, i) => e.onPartial(id, words.slice(0, i + 1).join(' '))), e.onFinal(id, text)]
}
const tools = (intents: LiveIntent[]): string[] => intents.flatMap((i) => (i.kind === 'action' ? [i.tool] : []))

describe('starting while the user speaks', () => {
  it('a build begins before the sentence is over, and the rest corrects it', () => {
    const engine = engineIn(GAME)
    expect(tools(engine.onPartial('u', 'ابني لي بيت'))).toEqual([])
    // "بيت" may still go on with "بمكان فاضي"; the same words a moment later are enough.
    expect(tools(engine.onPartial('u', 'ابني لي بيت'))).toEqual(['minecraft.build'])
    const later = speak(engine, 'u', 'ابني لي بيت كبير من خشب').slice(3).flat()
    expect(tools(later)).toEqual([])
    expect(later.filter((i) => i.kind === 'amend').map((i) => i.kind === 'amend' && i.patch)).toEqual([{ size: 'large' }, { walls: 'oak' }])
  })
  it('without the game in front it begins with the name of the game', () => {
    const steps = speak(engineIn('chrome — YouTube'), 'u', 'ابني لي بيت خشب بماينكرافت وخلي السقف أحمر')
    expect(tools(steps.slice(0, 4).flat())).toEqual([])
    expect(tools(steps.flat())).toEqual(['minecraft.build', 'minecraft.change'])
  })
  it('what depends on the end of the sentence waits for it', () => {
    for (const text of ['كبّره شوي', 'اعمل عالم جديد كرييتف سوبر فلات', 'زيد طابق']) {
      const steps = speak(engineIn(GAME), 'u', text)
      expect(tools(steps.slice(0, -1).flat()), text).toEqual([])
      expect(tools(steps.at(-1)!), text).toHaveLength(1)
    }
  })
  it('knows the game by its program', () => {
    expect(['javaw — Minecraft 1.20.1', 'Minecraft.Windows — Minecraft', 'javaw — TLauncher 2.9391', 'Minecraft Launcher — Minecraft Launcher', 'Lunar Client — Lunar Client'].every(isMinecraft)).toBe(true)
    expect(['chrome — Minecraft', 'notepad — minecraft.txt', 'javaw — IntelliJ IDEA', 'RobloxPlayerBeta — Roblox'].some(isMinecraft)).toBe(false)
  })
})

const folders: string[] = []
const disposers: (() => void)[] = []
afterEach(() => { for (const d of disposers.splice(0)) d(); for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true }) })

describe('spoken and built', () => {
  it('"build me a house ... of wood ... with a red roof" said in pieces ends as one house', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lamh-mc-'))
    folders.push(dir)
    const world = new StandInWorld('26.4')
    const engine = engineIn(GAME)
    const bus = createBus(() => undefined)
    const jobs: Promise<ToolResult>[] = []
    const later = ['ابني بيت كبير', 'ابني بيت كبير من', 'ابني بيت كبير من حجر']
    const game = standInHost({ dir, world, onSent: (_c, n) => {
      if (n >= 30 && n % 15 === 0 && later.length) hear(engine.onPartial('u1', later.shift()!))
      if (n === 90) hear(engine.onFinal('u1', 'ابني بيت كبير من حجر'))
      if (n === 110) hear(engine.onFinal('u2', 'وخلي السقف أحمر'))
    } })
    const { tools: specs, dispose } = createMinecraftTools({ host: game.host, bus, pace: { opening: 0, poll: 0, answer: 60, show: 0 }, places: { appData: join(dir, 'none'), home: join(dir, 'none'), launchOptions: async () => ({ gameDir: dir, version: '26.4' }) } })
    disposers.push(dispose)
    const ctx: ToolContext = { taskId: 't', stepId: 's', epoch: 1, signal: new AbortController().signal, log: () => undefined }
    // The orchestrator starts the first action; what it still queues behind it is asked for when that one is done.
    const queue: LiveIntent[] = []
    const hear = (intents: LiveIntent[]): void => { for (const i of intents) { bus.emit('intent', i); if (i.kind === 'action') { if (jobs.length) queue.push(i); else jobs.push(start(i)) } } }
    const start = (i: LiveIntent): Promise<ToolResult> => { if (i.kind !== 'action') throw new Error('no action'); const spec = specs.find((s) => s.name === i.tool)!; return spec.run(spec.input.parse(i.args), ctx) }
    hear(engine.onPartial('u1', 'ابني بيت'))
    hear(engine.onPartial('u1', 'ابني بيت'))
    expect(await jobs[0]).toMatchObject({ ok: true, verified: true })
    for (const i of queue) expect(await start(i)).toMatchObject({ ok: true, verified: true })
    const plan: Plan = { design: 'cottage', scale: 1.5, tall: 1, materials: { wall: 'stone', roof: 'red' } }
    const want = [...draw(plan, paletteOf(plan, findMaterial)).cells.values()].map((s) => s.replace(/\[.*/, '')).sort()
    expect([...world.blocks.values()].filter((v) => v !== 'air').map((s) => s.replace(/\[.*/, '')).sort()).toEqual(want)
  })
})

describe('through the real orchestrator', () => {
  const house = (materials: Plan['materials'], scale = 1): string[] => { const plan: Plan = { design: 'cottage', scale, tall: 1, materials }; return [...draw(plan, paletteOf(plan, findMaterial)).cells.values()].map((v) => v.replace(/\[.*/, '')).sort() }
  function whole(o: Partial<StandInOptions> = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'lamh-mc-'))
    folders.push(dir)
    const world = o.world ?? new StandInWorld('26.4')
    const game = standInHost({ dir, world, ...o })
    game.state.epoch = 0
    const bus = createBus(() => undefined)
    const store = createStore({ path: ':memory:' })
    const registry = createRegistry()
    const { tools: specs, dispose } = createMinecraftTools({ host: game.host, bus, pace: { opening: 0, poll: 0, answer: 60, show: 0 }, places: { appData: join(dir, 'none'), home: join(dir, 'none'), launchOptions: async () => ({ gameDir: dir, version: '26.4' }) } })
    for (const spec of specs) registry.register(spec)
    const orchestrator = createOrchestrator({ registry, policy: createPolicyEngine({ store: store.audit, now: Date.now }), host: game.host, bus, store, now: Date.now })
    disposers.push(dispose)
    const engine = engineIn(GAME)
    const hear = (intents: LiveIntent[]): void => { for (const i of intents) { bus.emit('intent', i); orchestrator.handleIntent(i) } }
    const results = (): string[] => orchestrator.tasks().flatMap((t) => t.steps.map((s) => `${s.tool} ${s.status}`))
    return { world, game, engine, hear, results, orchestrator, standing: () => [...world.blocks.values()].filter((v) => v !== 'air').map((v) => v.replace(/\[.*/, '')).sort() }
  }
  it('a house, changed twice while it grows, then taken away', async () => {
    const r = whole()
    r.game.on.sent = (_c, n) => {
      if (n === 25) r.hear(r.engine.onPartial('u1', 'ابني بيت من حجر'))
      if (n === 50) r.hear(r.engine.onFinal('u1', 'ابني بيت من حجر'))
      if (n === 60) r.hear(r.engine.onFinal('u2', 'وخلي السقف أحمر'))
    }
    r.hear(r.engine.onPartial('u1', 'ابني بيت'))
    r.hear(r.engine.onPartial('u1', 'ابني بيت'))
    await expect.poll(() => r.standing(), { timeout: 4000 }).toEqual(house({ wall: 'stone', roof: 'red' }))
    await expect.poll(() => r.results().some((s) => /running|pending/.test(s))).toBe(false)
    expect(r.results().filter((s) => /failed/.test(s))).toEqual([])
    r.hear(r.engine.onFinal('u3', 'كبّره'))
    await expect.poll(() => r.standing(), { timeout: 4000 }).toEqual(house({ wall: 'stone', roof: 'red' }, 1.4))
    r.hear(r.engine.onFinal('u4', 'شيل البيت'))
    await expect.poll(() => r.standing(), { timeout: 4000 }).toEqual([])
  }, 15_000)
  it('"وقف" stops it within a command, "كمّل البناء" finishes it', async () => {
    const r = whole()
    let atStop = 0
    r.game.on.sent = (_c, n) => { if (n === 40) { atStop = r.world.commands.length + 1; r.hear(r.engine.onPartial('u2', 'وقف')); r.hear(r.engine.onFinal('u2', 'وقف البناء')) } }
    r.hear(r.engine.onFinal('u1', 'ابني بيت خشب'))
    await expect.poll(() => atStop, { timeout: 4000 }).toBeGreaterThan(0)
    await new Promise((done) => setTimeout(done, 100))
    expect(r.world.commands.length).toBeLessThanOrEqual(atStop + 1)
    expect(r.standing()).not.toEqual(house({ wall: 'oak' }))
    r.hear(r.engine.onFinal('u3', 'كمّل البناء'))
    await expect.poll(() => r.standing(), { timeout: 4000 }).toEqual(house({ wall: 'oak' }))
  }, 15_000)
})
