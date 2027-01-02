/** What failed for the user in 0.5.2, in their own words: the yes that was not taken, the wheat that was lost, "remove everything". */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { LiveIntent, ToolResult } from '@shared/contracts'
import { unasked } from '../../src/main/brain/sense'
import { createBus } from '../../src/main/bus'
import { changed, drawWish, wishFrom } from '../../src/main/minecraft/builder'
import { unsupported } from '../../src/main/minecraft/canvas'
import { TOPICS, topicNamed } from '../../src/main/minecraft/topics'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { createMinecraftTools } from '../../src/main/tools/minecraft'
import { StandInWorld, standInHost } from '../live/minecraft-standin'

const engine = (asked?: string) => { const e = createLiveIntentEngine({ now: () => 0, hasTool: () => true }); e.setContext({ activeApp: 'javaw — Minecraft 1.20.1', ...(asked && { awaitingApproval: true, asked }) }); return e }
const calls = (list: LiveIntent[]): unknown[] => list.map((i) => (i.kind === 'action' ? [i.tool.replace('minecraft.', ''), i.args] : i.kind))
const say = (text: string): unknown[] => calls(engine().onFinal('u', text))

describe('a spoken yes', () => {
  const answer = (text: string, asked = 'minecraft.undo'): boolean | null => { const a = engine(asked).onFinal('u', text).find((i) => i.kind === 'approval'); return a?.kind === 'approval' ? a.approved : null }
  it.each(['موافق', 'يلا احذف وأنا أوافق', 'كم يلا احذف وأنا أوافق', 'احذف وانا موافق', 'اوكي احذف', 'نعم أوافق على الحذف', 'تمام', 'طيب يلا', 'احذف', 'okay', 'قلت لك موافق'])('"%s" is one', (text) => expect(answer(text)).toBe(true))
  it.each(['لا', 'لا تحذف', 'مش موافق'])('"%s" is a no', (text) => expect(answer(text)).toBe(false))
  it.each(['هل أوافق؟', 'أوافق بس خلي السقف أحمر', 'الصوت لا يكفي', 'ليش الصوت ما بكفي'])('"%s" is no answer, and stops nothing', (text) => {
    expect(answer(text)).toBeNull()
    expect(engine('minecraft.undo').onFinal('u', text).some((i) => i.kind === 'interrupt')).toBe(false)
  })
  it('"remove" agrees only to removing', () => expect(answer('احذف', 'minecraft.command')).toBeNull())
  it('a half-heard "موافق" presses nothing in another window', () => expect(engine('minecraft.undo').onPartial('u', 'موافق')).toEqual([]))
})

describe('a building about something', () => {
  const wheat = ['build', { kind: 'restaurant', about: 'wheat' }]
  it.each(['ابني مطعم قمح', 'ابني لي مطعم قمح', 'ابنِ لي مطعماً للقمح', 'ابني مطعم القمح يا زلمة هون', 'build a wheat restaurant'])('"%s"', (text) => expect(say(text)).toEqual([wheat]))
  it('the word is heard after the building began', () => {
    const e = engine()
    const heard = ['ابني', 'ابني مطعم', 'ابني مطعم', 'ابني مطعم قمح', 'ابني مطعم قمح'].flatMap((p) => e.onPartial('u', p))
    const all = [...heard, ...e.onFinal('u', 'ابني مطعم قمح')]
    expect(all.filter((i) => i.kind === 'action')).toHaveLength(1)
    expect(JSON.stringify(all)).toContain('"about":"wheat"')
  })
  it('shops, other topics, and what is an entry of its own', () => {
    expect(say('سوي محل بيع قمح')).toEqual([['build', { kind: 'shop', about: 'wheat' }]])
    expect(say('ابني بيت للقطط')).toEqual([['build', { design: 'cottage', about: 'cats' }]])
    expect(say('ابني حقل قمح')).toEqual([['build', { kind: 'wheat_field' }]])
    expect(say('ابني مطعم سمك')).toEqual([['build', { kind: 'seafood_restaurant' }]])
    expect(say('ابني مطعم قمح كبير بستايل ياباني')).toEqual([['build', { kind: 'restaurant', about: 'wheat', size: 'large', style: 'japanese' }]])
  })
  it('what stands becomes it', () => {
    for (const text of ['أريد أن يكون محل قمح', 'خليه محل قمح', 'حول المطعم إلى محل قمح']) expect(say(text), text).toEqual([['change', { kind: 'shop', about: 'wheat' }]])
    const before = wishFrom({ kind: 'restaurant', size: 'large', walls: 'red' })
    const after = changed(before, { kind: 'shop', about: 'wheat' })
    expect(after.plan).toMatchObject({ kind: 'shop', about: 'wheat', scale: before.plan!.scale, materials: {} })
    expect(changed(after, { roof: 'red' }).plan).toMatchObject({ kind: 'shop', about: 'wheat', materials: { roof: 'red' } })
  })
  it('wheat is seen: hay and a field of it', () => {
    const count = (about?: string, kind = 'restaurant'): number => [...drawWish(wishFrom({ kind, ...(about && { about }) })).cells.values()].filter((s) => /^(?:wheat|hay_block)/.test(s)).length
    expect(count()).toBe(0)
    expect(count('wheat')).toBeGreaterThan(60)
    expect(count('قمح', 'shop')).toBeGreaterThan(30)
  })
  it('every topic stands on its own, and every word finds it', () => {
    for (const t of TOPICS) {
      for (const w of t.words.split('|')) expect(topicNamed(w)?.id, w).toBe(t.id)
      for (const base of [{ kind: 'shop' }, { design: 'cottage' as const }]) {
        const { cells, errors } = drawWish(wishFrom({ ...base, about: t.id }))
        expect([errors, unsupported(cells)], t.id).toEqual([[], []])
      }
    }
  })
})

const clean: (() => void)[] = []
afterEach(() => { for (const c of clean.splice(0)) c() })
function rig() {
  const dir = mkdtempSync(join(tmpdir(), 'lamh-052-'))
  const world = new StandInWorld('1.20.1')
  const game = standInHost({ dir, world })
  const { tools, dispose } = createMinecraftTools({ host: game.host, bus: createBus(() => undefined), places: { appData: join(dir, 'none'), home: join(dir, 'none'), launchOptions: async () => ({ gameDir: dir, version: world.version }) }, pace: { opening: 0, poll: 0, answer: 60, show: 0, back: 1 } })
  clean.push(() => { dispose(); rmSync(dir, { recursive: true, force: true }) })
  const tool = (name: string) => tools.find((t) => t.name === `minecraft.${name}`)!
  return {
    standing: () => [...world.blocks.values()].filter((v) => v !== 'air').length,
    assess: (name: string, args: object) => tool(name).assess?.(tool(name).input.parse(args)) ?? null,
    title: (name: string, args: object) => tool(name).describe?.(tool(name).input.parse(args)),
    run: (name: string, args: object): Promise<ToolResult> => tool(name).run(tool(name).input.parse(args), { taskId: 't', stepId: 's', epoch: 1, signal: new AbortController().signal, log: () => undefined })
  }
}
describe('removing', () => {
  it.each(['كسر كل إشي بنيته', 'احذف كل شي بنيته', 'اكسر كل شي بنيته انت', 'امسح كل اللي سويته', 'احذفهم كلهم', 'شيل كل المباني', 'احذف كل شيء'])('"%s" means all of it', (text) => expect(say(text)).toEqual([['undo', { all: true }]]))
  it('one of them', () => {
    expect(say('احذف اللي بنيته')).toEqual([['undo', { whole: true }]])
    expect(say('هدم المطعم')).toEqual([['undo', { whole: true, kind: 'restaurant' }]])
  })
  it('everything goes at once, and nothing is asked', async () => {
    const r = rig()
    for (const args of [{ kind: 'restaurant', about: 'wheat' }, { design: 'cottage' }, { kind: 'shop' }]) expect(await r.run('build', args)).toMatchObject({ ok: true })
    expect(r.standing()).toBeGreaterThan(1000)
    expect(r.assess('undo', { all: true })).toBeNull()
    expect(await r.run('undo', { all: true })).toMatchObject({ ok: true, verified: true, data: { removed: 3 } })
    expect(r.standing()).toBe(0)
    expect(await r.run('undo', { all: true })).toMatchObject({ ok: false })
  }, 20_000)
  it('an older one goes by its name, and the others stay', async () => {
    const r = rig()
    await r.run('build', { kind: 'restaurant' })
    const first = r.standing()
    await r.run('build', { kind: 'shop' })
    const shop = r.standing() - first
    expect(await r.run('undo', { whole: true, kind: 'restaurant' })).toMatchObject({ ok: true })
    expect(r.standing()).toBe(shop)
  }, 20_000)
  it('the model cannot remove what nobody asked to remove', () => {
    expect(unasked('minecraft.undo', { whole: true }, 'زيد عمق المسبح ثلاث بلوكات')).toMatch(/Nothing was undone/)
    for (const text of ['احذف كل شي بنيته', 'كسره', 'تراجع', 'رجعه متل ما كان']) expect(unasked('minecraft.undo', {}, text), text).toBeNull()
  })
  it('what the model calls it counts, not the villa it picked', async () => {
    const r = rig()
    await r.run('build', { design: 'house', purpose: 'محل بيع قمح' })
    expect(r.title('build', { kind: 'restaurant', about: 'wheat' })).toBe('أبني مطعم قمح في ماينكرافت')
    const shop = drawWish(wishFrom({ kind: 'shop', about: 'wheat' })).cells.size
    expect(Math.abs(r.standing() - shop)).toBeLessThan(60)
  }, 20_000)
})
