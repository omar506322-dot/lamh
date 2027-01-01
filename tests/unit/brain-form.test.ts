import { describe, expect, it } from 'vitest'
import { changed, readChange, readForm } from '../../src/main/brain/form'
import { findByLabel, type SeenNode } from '../../src/main/host/sight'

const POLY = 'PolyBoard 7.09a'
const set = (label: string, value: string) => ({ action: 'setValue', label, value })
const press = (label: string) => ({ action: 'invoke', label })

describe('a form filled without a model', () => {
  it.each([
    ['حط الارتفاع 275 وحط العرض 90', [set('Height', '275'), set('Width', '90')]],
    ['دياك تحط الارتفاع 275 والعرض 90', [set('Height', '275'), set('Width', '90')]],
    ['خلي العرض 120 والعمق 58 وكبس أوكي', [set('Width', '120'), set('Depth', '58'), press('OK')]],
    ['اجعل الارتفاع ٢٧٥ سم', [set('Height', '275 سم')]],
    ['اضغط على موافق', [press('OK')]],
    ['اضغط على زر New Cabinet', [press('New Cabinet')]],
    ['اكبس إلغاء', [press('Cancel')]],
    ['اضغط على إنشاء', [press('إنشاء')]],
    ['سوي كابينت جديد', [press('New')]],
    ['أنشئ خزانة جديدة ارتفاعها 241 وعرضها 83', [press('New'), set('Height', '241'), set('Width', '83')]]
  ])('%s', (text, moves) => expect(readForm(text, POLY)).toEqual(moves))

  it.each(['زيد الارتفاع 10', 'لا تحط العرض 90', 'قديش العرض هلأ؟', 'حط الارتفاع', 'روح اعمل كابينت جديد وحط الارتفاع 275', 'حط الارتفاع 275 والعرض نفسه', 'حط العرض 90 لا 95', 'غير المادة', 'الارتفاع 275 والارتفاع 280', 'احذف الخزانة', 'سوي خزانة مطبخ كبيرة'])('%s is left to the model', (text) => expect(readForm(text, POLY)).toBeNull())
  it('programs with tools of their own are left alone', () => {
    expect(readForm('خلي الارتفاع 2', 'Blender 5.3')).toBeNull()
    expect(readForm('خلي الارتفاع 2', null)).toBeNull()
    expect(readForm('سوي كابينت جديد', 'Excel')).toBeNull()
    expect(readForm('سوي كابينت جديد', 'PolyBoard_ — New Cabinet')).toBeNull()
  })
})

it('a field is found under its name in another language, and as the model read it', () => {
  const node = (elementId: string, name: string): SeenNode => ({ elementId, name, role: 'edit', enabled: true, bounds: { x: 0, y: 0, width: 9, height: 9 }, actions: ['setValue'], children: [] }) as unknown as SeenNode
  const english = [node('h', 'Height'), node('w', 'Width')]
  const arabic = [node('h', 'الارتفاع'), node('w', 'العرض')]
  const found = (label: string, nodes: SeenNode[]) => findByLabel(label, nodes, 'setValue').best?.elementId
  for (const label of ['Height', 'الارتفاع', 'ارتفاع', 'Edit "Height"', 'الحقل «Height»']) expect([label, found(label, english), found(label, arabic)]).toEqual([label, 'h', 'h'])
  expect(found('Weight limit', arabic)).toBeUndefined()
})

describe('a size that is changed by an amount', () => {
  const seen = 'e14 Edit "Height" = "720.0"\ne15 Edit "Width" = "600,5"'
  it.each([['زيد الارتفاع 10', 'Height', '730'], ['نقص العرض 100', 'Width', '500.5']])('%s', (text, label, value) => {
    expect(changed(readChange(text, POLY)!, seen)).toEqual(set(label, value))
  })
  it('is left to the model when there is nothing to count with', () => {
    expect(readChange('زيد الارتفاع شوي', POLY)).toBeNull()
    expect(readChange('زيد الارتفاع 10 بالمية', POLY)).toBeNull()
    expect(changed({ label: 'Depth', by: 5 }, seen)).toBeNull()
    expect(changed({ label: 'Height', by: -900 }, seen)).toBeNull()
  })
})
