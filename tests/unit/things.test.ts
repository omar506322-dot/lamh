import { describe, expect, it } from 'vitest'
import { buildThing, THING_NAMES, THINGS_BUILT } from '@shared/blender/things'
import { catalog } from '@shared/tool-catalog'
import { createLiveIntentEngine } from '../../src/main/nlu/engine'
import { correctRun, undoCall } from '../../src/main/orchestrator/amend'
import { searchUrl } from '../../src/main/host/web'

const heard = (text: string, activeApp: string | null = 'blender — Blender 5.3', lastObject: string | null = null): unknown[] => {
  const engine = createLiveIntentEngine({ now: () => 0, hasTool: () => true })
  engine.setContext({ activeApp, lastObject })
  return engine.onFinal('u', text).map((i) => (i.kind === 'action' ? [i.tool, i.args] : i.kind === 'amend' ? [i.target, i.patch] : i.kind))
}
const make = (args: object): unknown[] => ['blender.make', args]

describe('the library of real things', () => {
  it.each(THING_NAMES)('%s is a valid design of many parts that stands together', (name) => {
    const parts = buildThing(name, {})
    expect(() => catalog['blender.compose'].input.parse({ name, parts })).not.toThrow()
    expect(new Set(parts.map((p) => p.name)).size).toBe(parts.length)
    expect(parts.some((p) => p.role === 'main')).toBe(true)
    expect(JSON.stringify(parts)).not.toMatch(/null|NaN/)
  })
  it('takes the colour of the user for the thing itself', () => {
    for (const name of THING_NAMES) expect(buildThing(name, { color: '#123456' }).some((p) => p.color === '#123456'), name).toBe(true)
  })
  it('no word names two things', () => {
    const seen = new Map<string, string>()
    for (const [name, { words }] of Object.entries(THINGS_BUILT)) for (const w of words.split('|')) { expect(seen.get(w) ?? name, w).toBe(name); seen.set(w, name) }
  })
})

describe('what was named is what is built', () => {
  it.each([
    ['سوي كاسة شاي', [make({ thing: 'tea_glass' })]], ['ابني لي صاروخ', [make({ thing: 'rocket' })]], ['سوي لي سيارة حمراء', [make({ thing: 'car', color: '#c1121f' })]],
    ['سوي وردة حمراء', [make({ thing: 'rose' })]], ['ابني بيت من خيالك', [make({ thing: 'house', imagined: true })]], ['سوي نخلة ارتفاعها 3 متر', [make({ thing: 'palm', height_cm: 300 })]],
    ['ابني لي كاسة شاي وصاروخ أحمر', [make({ thing: 'tea_glass' }), make({ thing: 'rocket', color: '#c1121f' })]], ['ابني فيراري زرقاء', [make({ thing: 'car', name: 'فيراري', color: '#1d4ed8' })]],
    ['اعمل كرة قدم', [make({ thing: 'football' })]], ['اعمل كرة', [['blender.add_object', { kind: 'sphere' }]]], ['سوي لمبة', [['blender.create_furniture', { kind: 'lamp' }]]], ['سوي شجرة', [['blender.find_model', { query: 'tree' }]]]
  ])('%s', (text, want) => expect(heard(text)).toEqual(want))
  it('opens Blender in the same breath, and needs no program named for what has one meaning', () => {
    expect(heard('افتح بلندر وسوي كاسة شاي', null)).toEqual([['blender.open', {}], make({ thing: 'tea_glass' })])
    expect(heard('ابني لي صاروخ', null)).toEqual([make({ thing: 'rocket' })])
    expect(heard('ابني بيت', null)).toEqual(['delegate'])
  })
  it('each program keeps its own building', () => {
    expect(heard('ابني صاروخ', 'javaw — Minecraft* 26.4')).toEqual([['minecraft.build', { kind: 'rocket' }]])
    expect(heard('ابني قلعة', 'UnrealEditor — x - Unreal Editor')).toEqual([['unreal.build', { design: 'castle' }]])
  })
  it('is changed by its name afterwards', () => {
    expect(heard('خلي الصاروخ أزرق', undefined, 'rocket')).toEqual([['all', { color: '#1d4ed8' }]])
    expect(heard('كبر الكاسة', undefined, 'tea_glass')).toEqual([['all', { scale: 1.25 }]])
    // Another thing of the scene is meant by its name, not the one that was made last.
    expect(heard('خلي الكاسة خضراء', undefined, 'rocket')).toEqual([['glass', { color: '#2e8b3d' }]])
  })
  it('is taken out at once, by its name, without touching a file', () => {
    expect(heard('احذف الصاروخ', undefined, 'rocket')).toEqual([['blender.remove', { target: 'rocket' }]])
    expect(heard('احذف الكاسة', undefined, 'tea_glass')).toEqual([['blender.remove', { target: 'tea glass' }]])
    expect(heard('احذفه', undefined, 'rocket')).toEqual([['blender.remove', { target: 'last' }]])
    for (const text of ['احذف كل شي', 'احذف الملف', 'احذف الأرجل']) expect(heard(text, undefined, 'rocket')).toEqual(['delegate'])
    expect(undoCall('blender.remove')).toEqual({ tool: 'blender.undo', args: {} })
  })
  it('understands standard Arabic and English word order', () => {
    expect(heard('ابنِ لي صاروخاً أحمر')).toEqual([make({ thing: 'rocket', color: '#c1121f' })])
    expect(heard('make a red car')).toEqual([make({ thing: 'car', color: '#c1121f' })])
    expect(heard('ابن عمي بده صاروخ')).toEqual(['delegate'])
  })
  it('a corrected word takes the wrong one back; a colour only paints', () => {
    expect(undoCall('blender.make')).toEqual({ tool: 'blender.undo', args: {} })
    expect(correctRun('blender.make', { thing: 'glass' }, { thing: 'tea_glass' })).toEqual([{ tool: 'blender.undo', args: {} }, { tool: 'blender.make', args: { thing: 'tea_glass' } }])
    expect(correctRun('blender.make', { thing: 'car' }, { color: '#c1121f' })).toEqual([{ tool: 'blender.set_look', args: { target: 'last', color: '#c1121f' } }])
  })
  it('waits for the words to stand still before it opens pictures', () => {
    const engine = createLiveIntentEngine({ now: () => 0, hasTool: () => true })
    engine.setContext({ activeApp: 'blender — Blender 5.3' })
    expect(engine.onPartial('u', 'سوي كاسة')).toEqual([])
    expect(engine.onPartial('u', 'سوي كاسة شاي')).toEqual([])
    expect(engine.onFinal('u', 'سوي كاسة شاي')).toHaveLength(1)
  })
  it('the pictures are those of Google', () => expect(searchUrl('كاسة شاي', 'images')).toBe(`https://www.google.com/search?udm=2&q=${encodeURIComponent('كاسة شاي')}`))
})
