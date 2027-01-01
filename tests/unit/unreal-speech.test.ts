/** What is said in front of Unreal, or about it, and what starts at once without the model. */
import { describe, expect, it } from 'vitest'
import type { LiveIntent } from '@shared/contracts'
import { catalog } from '@shared/tool-catalog'
import { correctRun } from '../../src/main/orchestrator/amend'
import { createLiveIntentEngine } from '../../src/main/nlu'

const LEVEL = 'UnrealEditor — City - Unreal Editor'
function say(activeApp: string, text: string): { word: number; intent: LiveIntent }[] {
  const e = createLiveIntentEngine({ now: () => 0, hasTool: (n) => n in catalog })
  e.setContext({ activeApp })
  const words = text.split(' ')
  return [...words.map((_, i) => e.onPartial('a', words.slice(0, i + 1).join(' '))), e.onFinal('a', text)].flatMap((all, word) => all.map((intent) => ({ word, intent })))
}
const started = (app: string, text: string): unknown[] => say(app, text).flatMap(({ intent: i }) => (i.kind === 'action' ? [[i.tool, i.args]] : []))

describe('speaking to Unreal', () => {
  it('a castle starts with the second word, and the rest changes it', () => {
    const all = say(LEVEL, 'ابن قلعة كبيرة بسقف أزرق')
    expect(all[0]).toMatchObject({ word: 1, intent: { kind: 'action', tool: 'unreal.build', args: { design: 'castle' } } })
    expect(all.filter((a) => a.intent.kind === 'amend').map((a) => (a.intent as { patch: unknown }).patch)).toEqual([{ size: 'large' }, { roof: 'blue' }])
    expect(correctRun('unreal.build', { design: 'castle' }, { roof: 'blue' })).toEqual([{ tool: 'unreal.rebuild', args: { roof: 'blue' } }])
    expect(correctRun('unreal.build', { design: 'cottage' }, { design: 'house' }).map((c) => c.tool)).toEqual(['unreal.undo', 'unreal.build'])
  })
  it('the name of the program is enough anywhere, and another program is not taken', () => {
    expect(started('chrome — x', 'ابني بيت في انريل')).toEqual([['unreal.build', { design: 'cottage' }]])
    expect(started('chrome — x', 'ابني بيت في بلندر')).toEqual([['blender.make', { thing: 'house' }]])
  })
  it('designs in Blender and brings it over in one breath', () => {
    expect(started('chrome — x', 'صمم طاولة في بلندر وانقلها إلى أنريل')).toEqual([['blender.create_table', {}], ['unreal.import', {}]])
    expect(started('blender — x', 'انقله إلى أنريل إنجن')).toEqual([['unreal.import', {}]])
    expect(started(LEVEL, 'استورد المجسم من بلندر إلى أنريل')).toEqual([['unreal.import', {}]])
  })
  it.each(['لا تنقله إلى أنريل', 'انقل الملف إلى سطح المكتب', 'انقل الفاتورة إلى أنريل', 'انقله'])('does not bring anything for «%s»', (text) => {
    expect(started('blender — x', text)).toEqual([])
  })
})
