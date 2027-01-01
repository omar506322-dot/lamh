/** Kinds and styles from the spoken sentence to the blocks in the world, started while the user still talks. */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LiveIntent, ToolContext, ToolResult } from '@shared/contracts'
import { catalog } from '@shared/tool-catalog'
import { createBus } from '../../src/main/bus'
import { changed, drawWish, wishFrom, type BuildArgs, type ChangeArgs } from '../../src/main/minecraft/builder'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { createMinecraftTools } from '../../src/main/tools/minecraft'
import { StandInWorld, standInHost } from '../live/minecraft-standin'

const undo: (() => void)[] = []
afterEach(() => { for (const f of undo.splice(0).reverse()) f() })

function play(bedrock = false) {
  const dir = mkdtempSync(join(tmpdir(), 'lamh-style-'))
  undo.push(() => rmSync(dir, { recursive: true, force: true }))
  const world = new StandInWorld('26.4', bedrock)
  let clock = 0
  const engine = createLiveIntentEngine({ now: () => (clock += 300), hasTool: (n) => n in catalog })
  engine.setContext({ activeApp: 'javaw — Minecraft 26.4' })
  const bus = createBus(() => undefined)
  let during: ((n: number) => void) | null = null
  const game = standInHost({ dir, world, onSent: (_c, n) => during?.(n) })
  const { tools, dispose } = createMinecraftTools({ host: game.host, bus, pace: { opening: 0, poll: 0, answer: 60, show: 0 }, places: { appData: join(dir, 'none'), home: join(dir, 'none'), launchOptions: async () => ({ gameDir: dir, version: '26.4' }) } } as Parameters<typeof createMinecraftTools>[0])
  undo.push(dispose)
  const ctx: ToolContext = { taskId: 't', stepId: 's', epoch: 1, signal: new AbortController().signal, log: () => undefined }
  const run = (i: LiveIntent): Promise<ToolResult> => { if (i.kind !== 'action') throw new Error(`not understood: ${i.kind}`); const spec = tools.find((t) => t.name === i.tool)!; return spec.run(spec.input.parse(i.args), ctx) }
  let n = 0
  return {
    world,
    /** The sentence grows by a word every few commands while the building already goes on. */
    async say(text: string): Promise<ToolResult[]> {
      const id = `u${++n}`
      const words = text.split(' ')
      const jobs: Promise<ToolResult>[] = []
      const waiting: LiveIntent[] = []
      const hear = (list: LiveIntent[]): void => { for (const i of list) { bus.emit('intent', i); if (i.kind === 'action') { if (jobs.length) waiting.push(i); else jobs.push(run(i)) } else if (i.kind === 'delegate') throw new Error(`left to the model: ${i.text}`) } }
      let at = 0
      let over = false
      const next = (): void => { if (at < words.length) hear(engine.onPartial(id, words.slice(0, ++at).join(' '))); else if (!over) { over = true; hear(engine.onFinal(id, text)) } }
      during = (sent) => { if (sent % 6 === 0) next() }
      while (!jobs.length && !over) next()
      const results = [await jobs[0]!]
      while (!over) next()
      for (const i of waiting) results.push(await run(i))
      during = null
      return results
    }
  }
}
const build = (a: object) => wishFrom(catalog['minecraft.build'].input.parse(a) as BuildArgs)
const names = (list: Iterable<string>): string[] => [...list].filter((v) => v !== 'air').map((s) => s.replace(/[ [].*/, '')).sort()
const blocksOf = (w: ReturnType<typeof build>): string[] => names(drawWish(w).cells.values())

describe('spoken and built', () => {
  it('a roller coaster, and then another one in its place', { timeout: 30_000 }, async () => {
    const t = play()
    const loop = build({ kind: 'loop_coaster' })
    expect(await t.say('ابني لي أفعوانية بحلقة')).toMatchObject([{ ok: true, verified: true }])
    expect(names(t.world.blocks.values())).toEqual(blocksOf(loop))
    expect((await t.say('غير ستايل الأفعوانية إلى الأطفال')).at(-1)).toMatchObject({ ok: true, verified: true })
    expect(names(t.world.blocks.values())).toEqual(blocksOf(build({ kind: 'kids_coaster' })))
  })
  it('the house the user complained about: built, then another style, then a named one', { timeout: 30_000 }, async () => {
    const t = play()
    expect(await t.say('ابني لي بيت')).toMatchObject([{ ok: true, verified: true }])
    const first = build({ design: 'cottage' })
    expect(names(t.world.blocks.values())).toEqual(blocksOf(first))
    const [other] = await t.say('غير ستايل البيت')
    expect(other).toMatchObject({ ok: true, verified: true })
    const second = changed(first, { style: 'another' } as ChangeArgs)
    expect(names(t.world.blocks.values())).toEqual(blocksOf(second))
    expect(await t.say('خلي ستايله مغربي')).toMatchObject([{ ok: true, verified: true }])
    expect(names(t.world.blocks.values())).toEqual(blocksOf(changed(second, { style: 'moroccan' } as ChangeArgs)))
  })
  it.each([
    ['ابني لي بيت كبير بستايل ياباني', { design: 'cottage', size: 'large', style: 'japanese' }],
    ['ابني لي قلعة يابانية', { kind: 'japanese_castle' }],
    ['ابني سفينة قراصنة كبيرة', { kind: 'pirate_ship', size: 'large' }],
    ['ابني لي تنين أحمر', { kind: 'dragon', walls: 'red' }]
  ])('said in pieces: %s', { timeout: 30_000 }, async (text, want) => {
    const t = play()
    for (const r of await t.say(text)) expect(r).toMatchObject({ ok: true, verified: true })
    expect(names(t.world.blocks.values())).toEqual(blocksOf(build(want)))
  })
  it('by commands, with a garden beside it, and once more where the player stands', { timeout: 30_000 }, async () => {
    const t = play()
    for (const r of await t.say('ابني لي بيت وجنبه حديقة بالأكواد')) expect(r).toMatchObject({ ok: true, verified: true })
    const both = [...blocksOf(build({ design: 'cottage' })), ...blocksOf(build({ design: 'garden' }))].sort()
    expect(names(t.world.blocks.values())).toEqual(both)
    expect(await t.say('ابنيه من النقطة اللي أنا واقف فيها')).toMatchObject([{ ok: true, verified: true }])
    expect(names(t.world.blocks.values())).toEqual([...both, ...blocksOf(build({ design: 'garden' }))].sort())
  })
  it('"build it" before anything was built says what is missing', async () => expect(await play().say('ابنيه')).toMatchObject([{ ok: false, summary: expect.stringContaining('ماذا أبني') }]))
  it('the question is answered without touching the world', async () => {
    const t = play()
    const [r] = await t.say('إيش تقدر تبني؟')
    expect(r).toMatchObject({ ok: true, verified: true, summary: expect.stringMatching(/قلاع.*جسور/s) })
    expect(t.world.commands).toEqual([])
  })
})
