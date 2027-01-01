/** The encyclopedia: every entry can be read, drawn, built and asked for by name. */
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { catalog } from '@shared/tool-catalog'
import { forVersion, idOf, toBedrock, turned } from '../../src/main/minecraft/blocks'
import { changed, drawWish, wishFrom, type BuildArgs, type ChangeArgs } from '../../src/main/minecraft/builder'
import { boundsOf, unsupported } from '../../src/main/minecraft/canvas'
import { compile, compileChange } from '../../src/main/minecraft/compile'
import { book, catalogAnswer, offered, readBook, resetBook, searchKinds, takeBook } from '../../src/main/minecraft/encyclopedia'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { normalize } from '../../src/main/nlu/normalize'
import { bedrockFault, javaFault } from '../live/minecraft-standin'

const TEXT = readFileSync('encyclopedia/minecraft.txt', 'utf8')
const GAME = 'javaw — Minecraft* Forge 26.3'
const hear = (text: string, app: string | null = GAME) => {
  let clock = 0
  const e = createLiveIntentEngine({ now: () => (clock += 300), hasTool: (n) => n in catalog })
  e.setContext({ activeApp: app })
  return e.onFinal('u', text).map((i) => (i.kind === 'action' ? { tool: i.tool, ...i.args } : { kind: i.kind }))
}
const wish = (a: object) => wishFrom(catalog['minecraft.build'].input.parse(a) as BuildArgs)
const all = [...book().entries.values()]
afterEach(resetBook)

describe('the book', () => {
  it('has at least 500 kinds and many styles, without a fault', () => {
    expect(book().errors).toEqual([])
    expect(all.length).toBeGreaterThanOrEqual(500)
    expect(offered().length).toBeGreaterThanOrEqual(500)
    expect(book().styles.size).toBeGreaterThanOrEqual(50)
  })
  it('no name means two things', () => {
    for (const list of [all, [...book().styles.values()]]) {
      const by = new Map<string, Set<string>>()
      for (const e of list) for (const n of e.names.map(normalize)) by.set(n, (by.get(n) ?? new Set()).add(e.id))
      expect([...by].filter(([, ids]) => ids.size > 1).map(([n, ids]) => `${n}: ${[...ids].join(' ')}`)).toEqual([])
    }
  })

  const PARTS = 10
  it.each(Array.from({ length: PARTS }, (_, i) => i))('every entry is real blocks that stand on the ground and are soon placed (part %i)', { timeout: 60_000 }, (part) => {
    const checked = new Map<string, string | null>()
    const fault = (s: string): string | null => {
      if (!checked.has(s)) checked.set(s, [0, 1, 2, 3].flatMap((t) => [javaFault(turned(forVersion(s, [1, 20, 1]), t), '1.20.1'), javaFault(turned(s, t), '26.4'), bedrockFault(toBedrock(turned(s, t)))]).find(Boolean) ?? null)
      return checked.get(s)!
    }
    for (const e of all.filter((_, i) => i % PARTS === part)) {
      const { cells, errors } = drawWish(wish({ kind: e.id }))
      expect(errors, e.id).toEqual([])
      expect(cells.size, e.id).toBeGreaterThan(10)
      expect(unsupported(cells).slice(0, 3), e.id).toEqual([])
      expect([...new Set(cells.values())].map(fault).filter(Boolean), e.id).toEqual([])
      expect(compile(cells).length, e.id).toBeLessThan(1500)
      const b = boundsOf(cells.keys())!
      expect(b.y1, e.id).toBeGreaterThanOrEqual(0)
      expect(b.y2, e.id).toBeLessThan(200)
    }
  })
  it('the largest still can be built at the largest size', { timeout: 60_000 }, () => {
    for (const id of ['city_block', 'square_castle', 'cathedral', 'grand_mosque', 'jumbo_jet', 'skyscraper', 'village']) {
      const { cells, errors } = drawWish(wish({ kind: id, size: 'huge' }))
      expect(errors, id).toEqual([])
      expect(compile(cells).length, id).toBeLessThan(3000)
    }
  })
  it('different kinds are different buildings', { timeout: 60_000 }, () => {
    const seen = new Map<string, string>()
    for (const e of offered()) {
      const print = [...drawWish(wish({ kind: e.id })).cells].map(([k, s]) => `${k}${s}`).sort().join()
      expect(seen.get(print), e.id).toBeUndefined()
      seen.set(print, e.id)
    }
  })
})

describe('styles', () => {
  it.each(['cottage', 'house', 'castle', 'tower'] as const)('a standing %s can be given every style', { timeout: 60_000 }, (design) => {
    const old = wish({ design })
    const before = drawWish(old).cells
    for (const s of book().styles.values()) {
      const { cells, errors } = drawWish(changed(old, { style: s.id } as ChangeArgs))
      expect(errors, s.id).toEqual([])
      expect(unsupported(cells).slice(0, 2), s.id).toEqual([])
      const fills = compileChange(before, cells)
      expect(fills.length, s.id).toBeGreaterThan(10)
      expect(fills.length, s.id).toBeLessThan(3000)
    }
  })
  it('"another style" is another one each time, and keeps the size and the floors', () => {
    let w = wish({ design: 'cottage', size: 'large', floors: 3, walls: 'stone' })
    const seen = new Set<string>()
    for (let i = 0; i < 8; i++) { w = changed(w, { style: 'another' } as ChangeArgs); seen.add(w.plan!.style!); expect(w.plan!.scale).toBe(1.5); expect(w.plan!.floors).toBe(3) }
    expect(seen.size).toBe(8)
  })
  it('a colour asked for after the style stays', () => {
    const w = changed(changed(wish({ design: 'cottage' }), { style: 'japanese' } as ChangeArgs), { roof: 'red' } as ChangeArgs)
    expect([...drawWish(w).cells.values()].filter((s) => /^red_/.test(idOf(s))).length).toBeGreaterThan(30)
  })
})

describe('asked for by name', () => {
  it.each([
    ['ابني لي سفينة قراصنة ضخمة', { kind: 'pirate_ship', size: 'huge' }], ['ابني تنين', { kind: 'dragon' }], ['ابنِ لي مطعم بيتزا', { kind: 'pizzeria' }], ['build a pirate ship', { kind: 'pirate_ship' }],
    ['ابني قلعة يابانية', { kind: 'japanese_castle' }], ['ابني بيت ياباني', { design: 'cottage', style: 'japanese' }], ['ابني مستشفى حديث', { kind: 'hospital', style: 'modern' }],
    ['ابني ناطحة سحاب عشرين طابق', { kind: 'skyscraper', floors: 20 }], ['ابني بيت كبير من حجر وسقفه أحمر', { design: 'cottage', size: 'large', walls: 'stone', roof: 'red' }], ['ابني قلعة', { design: 'castle' }]
  ] as const)('%s', (text, args) => expect(hear(text)).toEqual([{ tool: 'minecraft.build', ...args }]))

  it.each([
    ['غير ستايل البيت', 'another'], ['غيّر ستايل البيت', 'another'], ['غيّر الستايل', 'another'], ['قلت لك غير ستايل البيت', 'another'], ['بدي ستايل ثاني', 'another'], ['أريد ستايلاً آخر للبيت', 'another'], ['غيّر شكل البيت', 'another'],
    ['غيّر ستايل البيت لياباني', 'japanese'], ['غيّر ستايل البيت إلى ستايل ياباني', 'japanese'], ['خلي البيت ياباني', 'japanese'], ['خلي ستايله مغربي', 'moroccan'], ['بدي ستايل ياباني', 'japanese'], ['غيّر الستايل إلى مودرن', 'modern'], ['change the style of the house to japanese', 'japanese']
  ])('%s', (text, style) => expect(hear(text)).toEqual([{ tool: 'minecraft.change', style }]))

  it('every other name of every entry is understood, or means a ready design', { timeout: 60_000 }, () => {
    const lost: string[] = []
    for (const e of offered()) for (const n of e.names.filter((n) => /[؀-ۿ]/.test(n))) {
      const [got, ...more] = hear(`ابني لي ${n}`) as { kind?: string; design?: string; tool?: string }[]
      if (more.length || got?.tool !== 'minecraft.build' || (got.kind !== e.id && !got.design)) lost.push(`${e.id}: ${n}`)
    }
    expect(lost).toEqual([])
  })
})

describe('"what can you build?"', () => {
  it.each([
    ['إيش تقدر تبني', {}], ['إيش تقدر تبني؟', {}], ['شو بتعرف تبني', {}], ['ماذا تستطيع أن تبني؟', {}], ['ايش الأشياء اللي تقدر تبنيها', {}], ['what can you build', {}], ['كم نوع بناء عندك', {}],
    ['شو القلاع اللي بتعرف تبنيها', { group: 'castles' }], ['شو الستايلات اللي عندك', { styles: true }], ['كم ستايل عندك', { styles: true }]
  ])('%s', (text, args) => expect(hear(text)).toEqual([{ tool: 'minecraft.catalog', ...args }]))
  it('with the game closed too, when building is named; never in front of another program that builds', () => {
    expect(hear('إيش تقدر تبني بماينكرافت؟', 'chrome — YouTube')).toEqual([{ tool: 'minecraft.catalog' }])
    expect(hear('إيش تقدر تبني؟', 'blender — Blender').some((i) => 'tool' in i && i.tool === 'minecraft.catalog')).toBe(false)
  })
  it.each(['ايش هاد', 'شو عندك اليوم', 'كم الساعة', 'شو هي أحسن قلعة', 'كيف بقدر أبني بيت', 'هل بنيت البيت', 'ايش تقدر تسوي'])('not meant: %s', (text) => expect(hear(text).some((i) => 'tool' in i && i.tool === 'minecraft.catalog')).toBe(false))
  it('the answer names kinds, and how many', () => {
    const said = catalogAnswer({})
    expect(said).toMatch(/بيوت/)
    expect(said).toMatch(/قلاع/)
    expect(said).toMatch(/جسور/)
    expect(said).toMatch(/\d{3}/)
    expect(said.length).toBeLessThan(700)
    expect(catalogAnswer({ group: 'castles' })).toMatch(/قلعة/)
    expect(catalogAnswer({ styles: true })).toMatch(/ياباني/)
    expect(searchKinds('سفينة').length).toBeGreaterThan(0)
  })
})

describe('a newer copy', () => {
  const newer = TEXT.replace(/^rev \d+/m, 'rev 999')
  it('is used when it is whole and newer', () => {
    expect(takeBook(newer)).toEqual({ taken: true })
    expect(book().rev).toBe(999)
    expect(hear('ابني تنين')).toEqual([{ tool: 'minecraft.build', kind: 'dragon' }])
  })
  it.each([
    ['the same', TEXT], ['a page that is no book', '<html>404</html>'], ['cut off', newer.slice(0, newer.length / 3)], ['empty', ''],
    ['an unknown material', newer.replace(/^tiny_house (.*)$/m, 'tiny_house $1 wall=/op')], ['an unknown shape', `${newer}\nbad | سيئ | سيء | summon x=1 | @wood\n`]
  ])('is refused: %s', (_, text) => {
    expect(takeBook(text).taken).toBe(false)
    expect(book().rev).not.toBe(999)
  })
  it('reads in no time', () => {
    const t = performance.now()
    readBook(TEXT)
    expect(performance.now() - t).toBeLessThan(400)
  })
})

/** What was really said on 1 January 2027, when the inventory was opened and single blocks were placed. */
describe('building is always done by commands', () => {
  const build = (args: object) => ({ tool: 'minecraft.build', ...args })
  it.each([
    ['ابني لي بيت بالأكواد', [build({ design: 'cottage' })]],
    ['ابني لي بيت بالأوامر مش بلوكة بلوكة', [build({ design: 'cottage' })]],
    ['ابني شارع طويل من النقطة اللي أنا واقف فيها', [build({ kind: 'long_street' })]],
    ['ابنيه من النقطة اللي أنا واقف فيها بالكود', [build({ again: true })]],
    ['شوف من كتر الأشياء اللي بت من كل الأشياء اللي بتقدر تبنيها ابنيها على شكل مدينة.', [build({ kind: 'city' })]],
    ['إبني لي مدينة كاملة وشوارع وكل إشي', [build({ kind: 'city' })]],
    ['ابني لي شعار روبلوكس', [build({ kind: 'pixel_roblox' })]],
    ['ابني لي بيت وجنبه مسبح وحديقة', [build({ design: 'cottage' }), build({ design: 'pool' }), build({ design: 'garden' })]],
    ['ابني لي بيت كبير على شكل قلعة', [build({ design: 'castle', size: 'large' })]],
    ['ابني لي قلعة قدام البحر', [build({ design: 'castle' })]],
    ['ابني شارع طوله 100 بلوك', [build({ kind: 'long_street', blocks: 100 })]],
    ['سوي لي بيت وبعدين طير لفوق', [build({ design: 'cottage' }), { tool: 'minecraft.go', to: 'up' }]],
    ['غير هذاك الستايل ابنيه قدامي', [{ tool: 'minecraft.change', style: 'another' }]],
    ['أعطيني إيش ممكن تبني عليها', [{ tool: 'minecraft.catalog' }]],
    ['صمم', [{ tool: 'minecraft.catalog' }]],
    ['اكتب في الشات مرحبا', [{ tool: 'input.type', text: 'مرحبا' }]],
    ['سوي back to game', [{ tool: 'input.hotkey', keys: ['escape'] }]]
  ])('%s', (text, want) => expect(hear(text)).toEqual(want))
  it.each(['لا تبني بيت', 'كيف أبني بيت', 'قال لي ابني بيت', 'ابني سقف للبيت', 'حط باب للبيت', 'ابني لي حارس للقلعة', 'شو رأيك نعمل قلعة ولا برج؟'])('builds nothing by guessing: %s', (text) =>
    expect(hear(text).some((i) => 'tool' in i && i.tool === 'minecraft.build')).toBe(false))
  it('elsewhere the same words are left alone', () => expect(hear('ابني لي بيت قدام البحر', 'chrome — Google')).toEqual([{ kind: 'delegate' }]))
  it.each([[{ design: 'tower', blocks: 50 }, 1, 50], [{ kind: 'chair', blocks: 24 }, 1, 24], [{ kind: 'long_street', blocks: 100 }, 2, 100]] as const)('measures what was asked: %o', (args, axis, blocks) => {
    const b = boundsOf(drawWish(wish(args)).cells.keys())!
    const has = axis === 1 ? b.y2 + 1 : b.z2 - b.z1 + 1
    expect(Math.abs(has - blocks)).toBeLessThanOrEqual(blocks * 0.1 + 1)
  })
})
