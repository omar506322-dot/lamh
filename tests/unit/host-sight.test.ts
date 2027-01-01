import { describe, expect, it } from 'vitest'
import { combine, findByLabel, flat, needsPixels, parseAmount, sameValue, type SeenBox, type SeenLine, type SeenNode, wordingFor } from '../../src/main/host/sight'
import pictures from './host-sight.pictures.json'

const root = (width: number, height: number, children: SeenNode[] = []): SeenNode => ({ elementId: 'w', role: 'window', name: 'w', enabled: true, bounds: { x: 0, y: 0, width, height }, actions: [], children })
/** What the host reported for real pictures: dialogs like PolyBoard's "New Cabinet", and Minecraft menus. */
const look = (name: keyof typeof pictures, children: SeenNode[] = []) => {
  const { width, height, lines, boxes } = pictures[name] as { width: number; height: number; lines: SeenLine[]; boxes: SeenBox[] }
  let n = 0
  return flat(combine(root(width, height, children), lines, boxes, () => `t${++n}`)).slice(1)
}
const field = (nodes: SeenNode[], label: string) => findByLabel(label, nodes, 'setValue').best

describe('a picture becomes elements', () => {
  it.each([['dialogEnglish', ['Name', 'Height', 'Width', 'Depth', 'Back thickness'], 'Without back', 'Cancel'], ['dialogArabic', ['الاسم', 'الارتفاع', 'العرض', 'العمق', 'سماكة الظهر'], 'بدون ظهر', 'إلغاء']] as const)('%s: every label leads to its field', (picture, labels, tick, button) => {
    const nodes = look(picture)
    expect(labels.map((l) => [field(nodes, l)?.role, field(nodes, l)?.value])).toEqual(['Cabinet1', '720.0', '600.0', '560.0', '8.0'].map((v) => ['edit', v]))
    expect(findByLabel(tick, nodes, 'toggle').best?.role).toBe('checkbox')
    expect(findByLabel(button, nodes, 'invoke').best?.role).toBe('button')
  })
  it('menus of a game: the button is meant, not the title with the same words', () => {
    const nodes = look('createWorldArabic')
    expect(findByLabel('إنشاء عالم جديد', nodes, 'invoke').best?.role).toBe('button')
    const list = look('worldList')
    expect(['Play Selected World', 'Create New World', 'Edit', 'Delete', 'Re-Create', 'Back'].map((l) => findByLabel(l, list, 'invoke').best?.role)).toEqual(Array(6).fill('button'))
    expect(findByLabel('Hardcore Mode, Version: 1.21.11', list, 'invoke').best).not.toBeNull()
  })
  it('fields the program knows get their names and stay the elements of the program', () => {
    const tree = [66, 98, 130, 162, 194].map((y, i): SeenNode => ({ elementId: `e${i}`, role: 'edit', name: '', value: 'x', enabled: true, bounds: { x: 148, y: y - 10, width: 90, height: 20 }, actions: ['setValue'] }))
    const nodes = look('dialogEnglish', tree)
    expect(field(nodes, 'Height')?.elementId).toBe('e1')
    expect(field(nodes, 'Width')?.elementId).toBe('e2')
    expect(nodes.filter((n) => n.role === 'edit')).toHaveLength(5)
  })
  it('a list that draws its rows itself: PolyBoard 7 keeps the sizes of a cabinet in one', () => {
    const list: SeenNode = { elementId: 'p', role: 'list', name: 'PropertyList', enabled: true, bounds: { x: 12, y: 188, width: 300, height: 502 }, actions: [] }
    const buttons = Array.from({ length: 9 }, (_, i): SeenNode => ({ elementId: `b${i}`, role: 'button', name: `View ${i}`, enabled: true, bounds: { x: 340 + 22 * i, y: 50, width: 20, height: 20 }, actions: ['invoke'] }))
    expect(needsPixels(root(927, 739, buttons))).toBe(false)
    expect(needsPixels(root(927, 739, [...buttons, list]))).toBe(true)
    const nodes = look('propertyList', [...buttons, list])
    expect(['Height', 'Width', 'Depth', 'الارتفاع'].map((l) => field(nodes, l)).map((n) => [n?.role, n?.value, n?.unit])).toEqual([['edit', '275.00 cm', 'cm'], ['edit', '90.00 cm', 'cm'], ['edit', '60.00 cm', 'cm'], ['edit', '275.00 cm', 'cm']])
    expect(field(nodes, 'Height')!.bounds.x).toBeGreaterThan(100)
    expect(field(nodes, 'Back Positioning')?.value).toBe('Inner')
    expect(nodes.filter((n) => n.name === 'Present')).toHaveLength(1)
    expect(nodes.find((n) => n.name === 'Reference Dimensions')?.role).toBe('text')
    expect(wordingFor('275', field(nodes, 'Height')!)).toBe('275')
    expect(wordingFor('2750 mm', field(nodes, 'Height')!)).toBe('275')
    // After Tab the next row is open for typing, and the program shows that one field.
    const open: SeenNode = { elementId: 'open', role: 'edit', name: '', value: '90.00 cm', enabled: true, bounds: { x: 109, y: 241, width: 202, height: 13 }, actions: ['setValue'] }
    const typing = look('propertyList', [...buttons, { ...list, children: [open] }])
    expect(['Height', 'Width', 'Depth'].map((l) => field(typing, l)?.value)).toEqual(['275.00 cm', '90.00 cm', '60.00 cm'])
  })
  it('a unit beside a field is its unit, not its name', () => {
    const line = (text: string, x: number, y: number, width: number): SeenLine => ({ text, bounds: { x, y, width, height: 14 } })
    const nodes = flat(combine(root(400, 200), [line('Height', 10, 23, 40), line('mm', 206, 23, 20), line('Width (cm):', 10, 63, 60)], [{ bounds: { x: 100, y: 20, width: 100, height: 20 }, shade: 255 }, { bounds: { x: 100, y: 60, width: 100, height: 20 }, shade: 255 }], (r, n) => r + n))
    expect(field(nodes, 'Height')).toMatchObject({ role: 'edit', unit: 'mm' })
    expect(nodes.find((n) => n.name.startsWith('Width'))).toMatchObject({ role: 'edit', unit: 'cm' })
  })
  it('asks when a word fits several elements equally, and forgives one letter in seven', () => {
    const b = (name: string): SeenNode => ({ elementId: name, role: 'button', name, enabled: true, bounds: { x: 0, y: 0, width: 9, height: 9 }, actions: ['invoke'] })
    expect(findByLabel('Save', [b('Save project'), b('Save copy')], 'invoke').rivals).toHaveLength(1)
    expect(findByLabel('Save', [b('Save'), b('Save copy')], 'invoke').rivals).toHaveLength(0)
    expect(findByLabel('Minecraft Realms', [b('Mineoraft Realms')], 'invoke').best).not.toBeNull()
    expect(findByLabel('Edit', [b('Exit')], 'invoke').best).toBeNull()
  })
  it('the picture is read only when the program tells too little', () => {
    const named = (n: number, name = 'x') => Array.from({ length: n }, (_, i): SeenNode => ({ elementId: `e${i}`, role: 'button', name: name && name + i, enabled: true, bounds: { x: 0, y: 0, width: 9, height: 9 }, actions: ['invoke'] }))
    expect(needsPixels(root(9, 9))).toBe(true)
    expect(needsPixels(root(9, 9, named(8)))).toBe(false)
    expect(needsPixels(root(9, 9, [...named(8), ...named(1, '')]))).toBe(true)
    expect(needsPixels(root(9, 9, [{ ...named(1)[0]!, role: 'titlebar', children: named(8) }]))).toBe(true)
  })
})

describe('numbers', () => {
  it.each([['275', 275], ['٢٧٥', 275], ['27٫5', 27.5], ['720,0', 720], ['1,250', 1250], ['1.250,5', 1250.5], ['1,250.5', 1250.5], ['-3', -3], ['90 سم', 90], ['275mm', 275]])('%s', (text, value) => expect(parseAmount(text)?.value).toBe(value))
  it.each(['غرفة 2', 'Cabinet1', '', '3 doors'])('"%s" is not an amount', (text) => expect(parseAmount(text)).toBeNull())
  it.each([
    ['٢٧٥', {}, '275'],
    ['275 سم', { unit: 'mm' }, '2750'],
    ['275', { unit: 'mm' }, '275'],
    ['275 سم', {}, '275'],
    ['10 inches', { unit: 'cm' }, '25.4'],
    ['7.5', { value: '720,0' }, '7,5'],
    ['خزانة المطبخ', { unit: 'mm' }, 'خزانة المطبخ']
  ])('%s into %j types %s', (value, into, typed) => expect(wordingFor(value, into)).toBe(typed))
  it('compares what was typed with what is shown', () => {
    expect(sameValue('275', '275.0')).toBe(true)
    expect(sameValue('275', '275,00 mm')).toBe(true)
    expect(sameValue('275', '720.0')).toBe(false)
    expect(sameValue('Kitchen', 'kitchen')).toBe(true)
  })
})
