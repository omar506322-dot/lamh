/** The roller coasters: a cart gets all the way round every one of them, and each can be asked for and changed by voice. */
import { describe, expect, it } from 'vitest'
import { catalog } from '@shared/tool-catalog'
import { toBedrock, turned } from '../../src/main/minecraft/blocks'
import { changed, drawWish, wishFrom, type BuildArgs, type ChangeArgs } from '../../src/main/minecraft/builder'
import { compile, compileChange } from '../../src/main/minecraft/compile'
import { book, catalogAnswer, coasterThemes } from '../../src/main/minecraft/encyclopedia'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { ride } from '../live/coaster-ride'
import { bedrockFault, javaFault } from '../live/minecraft-standin'

const all = [...book().entries.values()].filter((e) => e.form === 'coaster')
const wish = (a: object) => wishFrom(catalog['minecraft.build'].input.parse(a) as BuildArgs)
const restyled = (kind: string, style: string) => changed(wish({ kind }), { style } as ChangeArgs).plan!
const hear = (text: string) => {
  let clock = 0
  const e = createLiveIntentEngine({ now: () => (clock += 300), hasTool: (n) => n in catalog })
  e.setContext({ activeApp: 'javaw — Minecraft 1.21.4' })
  return e.onFinal('u', text).map((i) => (i.kind === 'action' ? { tool: i.tool, ...i.args } : { kind: i.kind }))
}

describe('roller coasters', () => {
  it('there are twenty besides the plain one', () => expect(all.length).toBe(21))
  it.each(['small', 'medium', 'large', 'huge'])('a cart gets round every one of them, %s', (size) => {
    for (const e of all) {
      const { cells } = drawWish(wish({ kind: e.id, size }))
      const r = ride(cells)
      expect(r.faults, `${e.id} ${size}`).toEqual([])
      expect(r.top, e.id).toBeGreaterThanOrEqual(4)
      expect(compile(cells).length, e.id).toBeLessThan(3000)
    }
  })
  it('heights and a stretched shape keep the track whole', () => {
    for (const e of all) for (const a of [{ blocks: 40 }, { blocks: 90 }]) expect(ride(drawWish(wish({ kind: e.id, ...a })).cells).faults, e.id).toEqual([])
    for (const e of all) for (const taller of [0.6, 1.6]) expect(ride(drawWish(changed(wish({ kind: e.id }), { taller } as ChangeArgs)).cells).faults, `${e.id} ${taller}`).toEqual([])
  })
  it('both games know its rails, whichever way the player looks', () => {
    const rails = new Set(all.flatMap((e) => [...drawWish(wish({ kind: e.id })).cells.values()].filter((s) => s.includes('rail['))))
    expect(rails.size).toBeGreaterThan(10)
    for (const s of rails) for (let t = 0; t < 4; t++) {
      expect(javaFault(turned(s, t), '1.20.1') ?? javaFault(turned(s, t), '26.4') ?? null, s).toBeNull()
      expect(bedrockFault(toBedrock(turned(s, t))) ?? null, s).toBeNull()
    }
    expect(turned('rail[shape=ascending_north]', 1)).toBe('rail[shape=ascending_east]')
    expect(turned('rail[shape=south_east]', 1)).toBe('rail[shape=south_west]')
    expect(turned('rail[shape=north_south]', 1)).toBe('rail[shape=east_west]')
  })
})

describe('a style of a roller coaster is another roller coaster', () => {
  it('each in turn, then from the start', () => {
    const seen: string[] = []
    for (let id = 'roller_coaster'; !seen.includes(id); id = restyled(id, 'another').kind!) seen.push(id)
    expect(seen.length).toBe(all.length)
  })
  it('by its theme, by a style of houses that means the same, and only the colours otherwise', () => {
    expect(restyled('roller_coaster', 'dragon_coaster').kind).toBe('dragon_coaster')
    expect(restyled('roller_coaster', 'halloween').kind).toBe('haunted_coaster')
    expect(restyled('roller_coaster', 'ocean').kind).toBe('water_coaster')
    expect(restyled('wooden_coaster', 'japanese')).toMatchObject({ kind: 'wooden_coaster', style: 'japanese' })
  })
  it('over the one that stands, in few enough commands', () => {
    for (const e of all) { const w = wish({ kind: e.id }); expect(compileChange(drawWish(w).cells, drawWish(changed(w, { style: 'another' } as ChangeArgs)).cells).length, e.id).toBeLessThan(3000) }
  })
  it('a named colour is the colour of the track', () => expect([...drawWish(wish({ kind: 'loop_coaster', walls: 'lime' })).cells.values()].filter((s) => s === 'lime_concrete').length).toBeGreaterThan(100))
})

describe('asked for by voice', () => {
  it('every theme of every one', () => {
    const wrong = coasterThemes().flatMap(([id, themes]) => themes.filter((t) => JSON.stringify(hear(`ابني لي أفعوانية ${t}`)[0]) !== JSON.stringify({ tool: 'minecraft.build', kind: id })).map((t) => `${t}: ${JSON.stringify(hear(`ابني لي أفعوانية ${t}`))}`))
    expect(wrong).toEqual([])
  })
  it.each([
    ['ابنِ لي أفعوانية', { tool: 'minecraft.build', kind: 'roller_coaster' }],
    ['بدي رولر كوستر ستايل الرعب', { tool: 'minecraft.build', kind: 'haunted_coaster' }],
    ['ابني قطار الموت على شكل تنين', { tool: 'minecraft.build', kind: 'dragon_coaster' }],
    ['غيّر ستايل الأفعوانية', { tool: 'minecraft.change', style: 'another' }],
    ['غير ستايل الأفعوانية إلى البركان', { tool: 'minecraft.change', style: 'volcano_coaster' }],
    ['خلي الأفعوانية خشبية', { tool: 'minecraft.change', style: 'wooden_coaster' }],
    ['حوّل الأفعوانية إلى مائية', { tool: 'minecraft.change', style: 'water_coaster' }],
    ['حوّلها إلى أفعوانية جليدية', { tool: 'minecraft.change', style: 'ice_coaster' }],
    ['إيش ستايلات الأفعوانية عندك', { tool: 'minecraft.catalog', group: 'coasters' }],
    ['إيش أنواع الأفعوانيات اللي بتعرف تبنيها', { tool: 'minecraft.catalog', group: 'coasters' }]
  ])('%s', (said, is) => expect(hear(said)).toEqual([is]))
  it('the answer names all twenty', () => {
    const said = catalogAnswer({ group: 'coasters' })
    for (const w of ['20', 'خشبية', 'التنين', 'حلزونية', 'الأطفال']) expect(said).toContain(w)
  })
})
