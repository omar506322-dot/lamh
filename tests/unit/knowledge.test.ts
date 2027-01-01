import { describe, expect, it } from 'vitest'
import { findPrograms, knowledgeFor } from '../../src/main/knowledge'
import { PROGRAMS } from '../../src/main/knowledge/library'

const ids = (text: string, app: string | null = null) => findPrograms(text, app).map((p) => p.id)

describe('knowledge', () => {
  it('finds every program by each of its names', () => {
    for (const p of PROGRAMS) for (const name of p.names.split('|')) expect(ids(`افتح ${name} هلأ`), name).toContain(p.id)
  })
  it('understands names with Arabic prefixes', () => {
    expect(ids('عدّل الصورة بالفوتوشوب')).toEqual(['Photoshop'])
    expect(ids('اعمل جدول رواتب باكسل')).toEqual(['Excel'])
  })
  it('knows PolyBoard and Unreal as the user says them', () => {
    expect(ids('اعمل خزانة على polybord')).toEqual(['PolyBoard'])
    expect(ids('ضيف رفوف بالبولي بورد')).toEqual(['PolyBoard'])
    expect(ids('ضيف رف', 'Polyboard_ — Kitchen - PolyBoard')).toEqual(['PolyBoard'])
    expect(ids('خلي الإضاءة غروب بالأنريل')).toEqual(['Unreal Engine'])
    expect(ids('حسّن القص', 'OptiCoupe — OptiCut')).toEqual(['OptiCut'])
  })
  it('recognises the program in front', () => {
    expect(ids('كبّر الخط', 'Photoshop — logo.psd @ 100%')).toEqual(['Photoshop'])
    expect(ids('اعمل فاتورة', 'chrome — Invoices - Odoo - Google Chrome')).toEqual(['Odoo'])
  })
  it('adds the principles of a field without a program', () => {
    expect(knowledgeFor('سجّل قيد يومية', null)).toContain('debit must equal')
    expect(knowledgeFor('صمم لي شعار', null)).toContain('focal point')
  })
  it('knows a program from how its name was written down', () => {
    for (const text of ['افتح Bully Board وسوي كابينت', 'ضيف رف ببليبارد', 'شغل polly bored']) expect(ids(text)).toEqual(['PolyBoard'])
    for (const text of ['ضيف رف بالنص', 'اعمل باب للخزانة', 'شو رأيك بالموضوع هاد', 'بدي أكتب رسالة لأبوي']) expect(ids(text)).toEqual([])
  })
  it('stays out of unrelated requests', () => {
    expect(knowledgeFor('شو الطقس اليوم؟', 'explorer — Downloads')).toBe('')
    expect(ids('رصيدي صفر والمبلغ ناقص')).toEqual([])
  })
  it('is short enough for a small local model', () => {
    for (const p of PROGRAMS) expect(knowledgeFor(p.names.split('|')[0]!, null).length).toBeLessThan(3800)
  })
})

it('ordinary words are no program', () => {
  for (const text of ['بدي الخزانة يكون فيها أربع رفوف وبعدين باب من قدام', 'كان في عندي ملف']) expect(findPrograms(text, null).map((p) => p.id), text).toEqual([])
})
