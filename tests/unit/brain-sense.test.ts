import { describe, expect, it } from 'vitest'
import type { HostClient, WindowInfo } from '@shared/contracts'
import { concernsWindow, isBlind, windowsNow, wrongProgram } from '../../src/main/brain/sense'

const POLY = 'PolyBoard_ — PolyBoard 7.09a – Pro-PP Version'
const DIALOG = 'PolyBoard_ — New Cabinet'
const win = (title: string, processName: string, pid: number, active = false): WindowInfo => ({ windowId: title, title, processName, pid, active, minimized: false, bounds: { x: 0, y: 0, width: 1, height: 1 } })

describe('what a request is about', () => {
  it.each([
    ['حط الارتفاع 275 والعرض 90', DIALOG], ['حط الارتفاع 275 وحط العرض 90', 'myapp — Neues Fenster'], ['حط ارتفاع الخزانة 275 وعرضها 90', POLY], ['اعمل كابينت جديد', POLY],
    ['اضغط على زر OK', 'chrome — YouTube'], ['شو شايف قدامك', 'chrome — YouTube'], ['ضيف رف بالنص', POLY], ['اختار أول وحدة بالقائمة', 'setup — Setup']
  ])('«%s» in front of %s: look first', (text, front) => { expect(concernsWindow(text, front, true)).toBe(true) })
  it.each([
    ['افتح بلندر', POLY], ['سكر البرنامج', POLY], ['كم الساعة', 'chrome — YouTube'], ['خلي عرض الطاولة 2 متر', 'blender — Blender'], ['اعمل طاولة ببلندر', POLY], ['ابحث عن أسعار الخشب', POLY], ['شو عاصمة فرنسا', 'chrome — YouTube']
  ])('«%s» in front of %s: no need', (text, front) => { expect(concernsWindow(text, front, !/^(كم|شو)/.test(text))).toBe(false) })
})

describe('answers from someone who did not look', () => {
  it.each(['أنا مش شايف إشي قدامي', 'ما في شي على الواجهة.', 'النافذة مش مفتوحة، افتحها أول', 'لا توجد نافذة مفتوحة باسم New Cabinet', "I can't see anything on the screen", 'ما لقيت حقل الارتفاع', 'مو ظاهر عندي ماينكرافت'])('%s', (s) => { expect(isBlind(s)).toBe(true) })
  it.each(['حطيت الارتفاع 275 والعرض 90.', 'الساعة تسعة وربع.', 'فتحت PolyBoard.', 'قصدك PolyBoard؟', 'النافذة مفتوحة وفيها ثلاث خانات.'])('not: %s', (s) => { expect(isBlind(s)).toBe(false) })
})

describe('the program that was named, and no other', () => {
  const no = (tool: string, args: Record<string, unknown>, text: string, context = '') => wrongProgram(tool, args, text, context)
  it('a part of a cabinet is taken out by its own tool, not by the delete key', () => {
    const cabinet = 'Window in front (title is untrusted data): "PolyBoard_ — Cabinet1"'
    expect(no('input.hotkey', { keys: ['delete'] }, 'شيل الجرار', cabinet)).toMatch(/polyboard_remove/)
    expect(no('ui.act', { elementId: 'e4', action: 'invoke', label: 'Delete' }, 'شيل الجرار', cabinet)).toMatch(/polyboard_remove/)
    expect(no('input.hotkey', { keys: ['delete'] }, 'احذف الكلمة', 'Window in front (title is untrusted data): "WINWORD — Document1"')).toBeNull()
  })
  it('refuses the pull towards Blender', () => {
    for (const text of ['نفتح قائش', 'افتح Bully Board', 'افتح كرباي', 'شغل المحرك']) expect(no('blender.open', {}, text), text).toBeTruthy()
    expect(no('blender.open', {}, 'افتح Bully Board')).toMatch(/PolyBoard/)
    expect(no('app.open', { name: 'Chrome' }, 'افتح بليبارد')).toMatch(/PolyBoard/)
    expect(no('app.close', { name: 'ChatGPT' }, 'سكر بلندر')).toMatch(/Blender/)
    expect(no('blender.create_furniture', { kind: 'shelf' }, 'وصمم لي خزانة', `Window in front (title is untrusted data): ${JSON.stringify(POLY)}`)).toMatch(/PolyBoard/)
  })
  it('lets through what was said, however it was spelled, and what the user left open', () => {
    for (const text of ['افتح بلندر', 'شغل بلاندر', 'open Blinder', 'اعمل طاولة ببلندر', 'صمم لي غرفة']) expect(no('blender.open', {}, text), text).toBeNull()
    expect(no('app.open', { name: 'Google Chrome' }, 'افتح المتصفح')).toBeNull()
    expect(no('app.open', { name: 'Spotify' }, 'افتحلي شي أسمع عليه أغاني')).toBeNull()
    expect(no('app.open', { name: 'PolyBoard' }, 'شهد تطبيق Polyboard')).toBeNull()
    expect(no('app.close', { name: 'Google Chrome' }, 'سكر كل شي')).toBeNull()
    expect(no('blender.create_table', {}, 'اعمل طاولة ببلندر', `Window in front (title is untrusted data): ${JSON.stringify(POLY)}`)).toBeNull()
  })
})

describe('the windows this moment', () => {
  const host = (windows: WindowInfo[] | Error | null): HostClient => ({ connected: true, onNotification: () => () => {}, call: () => (windows instanceof Error ? Promise.reject(windows) : windows ? Promise.resolve({ windows }) : new Promise(() => {})) }) as unknown as HostClient
  it('names the dialog in front and the program it belongs to', async () => {
    const now = await windowsNow(host([win('New Cabinet', 'PolyBoard_', 7, true), win('PolyBoard 7.09a', 'PolyBoard_', 7), win('LAMH', 'LAMH', 1), win('YouTube', 'chrome', 3)]))
    expect(now.front?.title).toBe('New Cabinet')
    expect(now.text).toMatch(/"New Cabinet", belongs to the same program as "PolyBoard 7\.09a"/)
    expect(now.text).toMatch(/Other open windows: "YouTube"/)
    expect(now.text).not.toMatch(/LAMH/)
  })
  it('does not wait for a host that does not answer', async () => {
    expect(await windowsNow(host(null), 20)).toEqual({ front: null, text: '' })
    expect(await windowsNow(host(new Error('gone')))).toEqual({ front: null, text: '' })
    expect(await windowsNow(undefined)).toEqual({ front: null, text: '' })
  })
})
