/** What the user said to LAMH 0.3.0 and what it did not do, word for word. Each line is heard growing, as the recogniser sends it. */
import { describe, expect, it } from 'vitest'
import { catalog } from '@shared/tool-catalog'
import type { LiveIntent } from '@shared/contracts'
import { addressee } from '../../src/main/nlu/address'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { readSaving } from '../../src/main/conversation'
import { tokenize } from '../../src/main/nlu/normalize'
import { meansDesktop, unasked } from '../../src/main/brain/sense'

const GAME = 'javaw — Minecraft* Forge 26.3 - Singleplayer'
const POLY = 'Polyboard_ — PolyBoard 7.09a – Pro-PP Version'
const FORM = 'Polyboard_ — New Cabinet'
const BLENDER = 'blender — (Unsaved) - Blender 5.3.1'
const CHROME = 'chrome — YouTube'

/** Each action with the number of words that had been said when it started. */
function hear(app: string, text: string): { all: LiveIntent[]; done: string[]; at: number[]; words: number } {
  let clock = 0
  const engine = createLiveIntentEngine({ now: () => (clock += 130), hasTool: (n) => n in catalog })
  engine.setContext({ activeApp: app })
  const words = text.split(' ')
  const steps = [...words.map((_, i) => engine.onPartial('u', words.slice(0, i + 1).join(' '))), engine.onFinal('u', text)]
  const found = steps.flatMap((intents, i) => intents.flatMap((k) => (k.kind === 'action' ? [{ i: i + 1, text: `${k.tool} ${JSON.stringify(k.args)}` }] : [])))
  return { all: steps.flat(), done: found.map((f) => f.text), at: found.map((f) => f.i), words: words.length }
}

it.each([
  [CHROME, 'افتح بولي بورد لا سكره', ['app.open {"name":"PolyBoard"}', 'app.close {"name":"PolyBoard"}']],
  [CHROME, 'افتح بولي بورد وسكره', ['app.open {"name":"PolyBoard"}', 'app.close {"name":"PolyBoard"}']],
  [CHROME, 'سكرتي لانشر افتح بوليبورد', ['app.close {"name":"TLauncher"}', 'app.open {"name":"PolyBoard"}']],
  [CHROME, 'سكر كله', ['app.close {"name":"all"}']],
  [CHROME, 'افتح الريل انجن', ['unreal.open {}']],
  [CHROME, 'كبّر الصوت', ['input.hotkey {"keys":["volumeup"],"times":6}']],
  [CHROME, 'وطي الصوت شوي', ['input.hotkey {"keys":["volumedown"],"times":3}']],
  [POLY, 'سوي نيو كابينت', ['polyboard.new {}']],
  [POLY, 'افتح new cabinet', ['polyboard.new {}']],
  [POLY, 'افتح الخزانة', ['polyboard.new {}']],
  [CHROME, 'افتح بولي بورد وسوي كابينت جديد', ['app.open {"name":"PolyBoard"}', 'polyboard.new {}']],
  [FORM, 'سوي أوكي', ['ui.answer {"answer":"ok"}']],
  [FORM, 'انت بس سوي اوكي', ['ui.answer {"answer":"ok"}']],
  [FORM, 'خلاص القياسات محطوطة منيح انت بس سوي اوكي', ['ui.answer {"answer":"ok"}']],
  [FORM, 'أوكي', ['ui.answer {"answer":"ok","ifAsked":true}']],
  [POLY, 'حط جواتها الرفوف', ['polyboard.add {"part":"shelves"}']],
  [POLY, 'حط لي جواتها من داخلها ثلاث رفوف', ['polyboard.add {"part":"shelves","count":3}']],
  [POLY, 'ضيف رفين', ['polyboard.add {"part":"shelves","count":2}']],
  [POLY, 'ركب لها بابين', ['polyboard.add {"part":"door","count":2}']],
  [POLY, 'بدي الخزانة يكون فيها أربع رفوف وبعدين باب من قدام', ['polyboard.add {"part":"shelves","count":4,"total":true}', 'polyboard.add {"part":"door"}']],
  [POLY, 'حط ثلاث رفوف وبابين', ['polyboard.add {"part":"shelves","count":3}', 'polyboard.add {"part":"door","count":2}']],
  [POLY, 'سوي كابينت فيه ثلاث رفوف وباب', ['polyboard.new {}', 'polyboard.add {"part":"shelves","count":3}', 'polyboard.add {"part":"door"}']],
  [POLY, 'حط لي باخر فتحة تحت جرار', ['polyboard.add {"part":"drawers","count":1,"row":"bottom"}']],
  [POLY, 'حط جرار بآخر فتحة', ['polyboard.add {"part":"drawers","count":1,"row":"bottom"}']],
  [POLY, 'حط جرارين بالفتحة السفلية', ['polyboard.add {"part":"drawers","count":2,"row":"bottom"}']],
  [POLY, 'حط بأول فتحة جرار', ['polyboard.add {"part":"drawers","count":1,"row":"top"}']],
  [POLY, 'ضيف درج بالفتحة اللي بالنص', ['polyboard.add {"part":"drawers","count":1,"row":"middle"}']],
  [POLY, 'حط ثلاث جوارير بثاني فتحة من تحت', ['polyboard.add {"part":"drawers","count":3,"row":"bottom","nth":2}']],
  [POLY, 'حط باب على اليمين', ['polyboard.add {"part":"door","side":"right"}']],
  [POLY, 'حط قاطع بكل فتحة', ['polyboard.add {"part":"uprights","count":1,"row":"every"}']],
  [POLY, 'حط رف بالنص', ['polyboard.add {"part":"shelves","count":1}']],
  [POLY, 'بدي يكون فيها تلات أرفف', ['polyboard.add {"part":"shelves","count":3,"total":true}']],
  [POLY, 'بدي يكون فيها ااا تلات أرفف محطوطين بداية من تحت', ['polyboard.add {"part":"shelves","count":3,"total":true}']],
  [POLY, 'حط جرار تحت وفوق باب', ['polyboard.add {"part":"drawers","count":1,"row":"bottom"}', 'polyboard.add {"part":"door","row":"top"}']],
  [POLY, 'احذف الجرار', ['polyboard.remove {"part":"drawers"}']],
  [POLY, 'احذف الأدراج', ['polyboard.remove {"part":"drawers","all":true}']],
  [POLY, 'شيل كل الرفوف', ['polyboard.remove {"part":"shelves","all":true}']],
  [POLY, 'شيل الرف اللي تحت', ['polyboard.remove {"part":"shelves","row":"bottom"}']],
  [POLY, 'خلاص احذفه', ['polyboard.remove {}']],
  [POLY, 'احذف الباب', ['polyboard.remove {"part":"door"}']],
  [POLY, 'حط بالخزانة رفوف أربعة', ['polyboard.add {"part":"shelves","count":4}']],
  [POLY, 'لا تحفظ', ['ui.answer {"answer":"dont_save"}']],
  [GAME, 'طير لمكان فاضي', ['minecraft.go {"to":"open"}']],
  [GAME, 'روح لمكان مفتوح', ['minecraft.go {"to":"open"}']],
  [GAME, 'طير', ['minecraft.go {"to":"up"}']],
  [GAME, 'انزل على الأرض', ['minecraft.go {"to":"surface"}']],
  [GAME, 'امشي لقدام عشرين خطوة', ['minecraft.go {"to":"forward","blocks":20}']],
  [GAME, 'ابني لي بمكان مفتوح', ['minecraft.go {"to":"open"}', 'minecraft.build {"design":"house"}']],
  [GAME, 'ابني لي بيت بمكان فاضي', ['minecraft.go {"to":"open"}', 'minecraft.build {"design":"cottage"}']],
  [GAME, 'سوي single player', ['minecraft.world {"action":"open"}']],
  ['java — TLauncher 2.9391', 'ادخل عالم', ['minecraft.world {"action":"open"}']],
  [BLENDER, 'سوي لي مجسم إنسان واقعي', ['blender.create_human {}']],
  [BLENDER, 'اعمل رجل واقعي', ['blender.create_human {"gender":"male"}']],
  [CHROME, 'اعمل لي رجلاً واقعياً', ['blender.create_human {"gender":"male"}']],
  [CHROME, 'أغلق بلندا', ['app.close {"name":"Blender"}']],
  [CHROME, 'سكروا اللندر', ['app.close {"name":"Blender"}']],
  [CHROME, 'أغلط بلندر', ['app.close {"name":"Blender"}']],
  [CHROME, 'سوي لي امرأة واقعية', ['blender.create_human {"gender":"female"}']]
])('%s «%s»', (app, text, wanted) => {
  const { all, done } = hear(app, text)
  expect(done).toEqual(wanted)
  expect(all.filter((k) => k.kind === 'delegate' || (k.kind === 'amend' && k.target === 'retract'))).toEqual([])
})

it.each([
  ['سوي خزانة ارتفاع 200 عرض 100 عمق 40', { height_cm: 200, width_cm: 100, depth_cm: 40 }, []],
  ['سوي خزانة ارتفاع 200 عرض 100 عمق 40 عمق 40', { height_cm: 200, width_cm: 100, depth_cm: 40 }, []],
  ['سوي لي خزانة جديدة ارتفاعها مئتين خمسة وسبعين وعرضها تسعين', { height_cm: 275, width_cm: 90 }, []],
  ['سوي خزانة ارتفاع 2000 عرض 900 عمق 400 ملم', { height_cm: 200, width_cm: 90, depth_cm: 40 }, []],
  ['سوي خزانة ارتفاع 200 عرض 100 عمق 40 وحط فيها ثلاث رفوف وبآخر فتحة جرار', { height_cm: 200, width_cm: 100, depth_cm: 40 }, ['shelves', 'drawers']]
])('a cabinet with its sizes: «%s»', (text, sizes, parts) => {
  const { all } = hear(POLY, text)
  const args: Record<string, unknown> = {}
  for (const k of all) {
    if (k.kind === 'action' && k.tool === 'polyboard.new') Object.assign(args, k.args)
    if (k.kind === 'amend' && k.target === 'args' && k.key.includes('polyboard.new')) Object.assign(args, k.patch)
  }
  expect(args).toEqual(sizes)
  expect(all.flatMap((k) => (k.kind === 'action' && k.tool === 'polyboard.add' ? [k.args.part] : []))).toEqual(parts)
  expect(all.filter((k) => k.kind === 'delegate' || (k.kind === 'amend' && k.target === 'retract'))).toEqual([])
})

it('a depth belongs to the drawer, a height to the shelf', () => {
  const args = (text: string) => hear(POLY, text).all.reduce<Record<string, unknown>>((a, k) => (k.kind === 'action' ? { ...a, ...k.args } : k.kind === 'amend' ? { ...a, ...k.patch } : a), {})
  expect(args('حط جرار عمقه 35')).toEqual({ part: 'drawers', count: 1, depth_cm: 35 })
  expect(args('حط رف على ارتفاع 50 سم')).toEqual({ part: 'shelves', count: 1, from_bottom_cm: 50 })
})

it('opening, flying and cabinets start before the sentence is over', () => {
  expect(hear(CHROME, 'افتح بولي بورد لا سكره').at[0]).toBe(3)
  for (const [app, text] of [[GAME, 'طير لمكان فاضي'], [POLY, 'سوي نيو كابينت']] as const) {
    const { at, words } = hear(app, text)
    expect(at[0], text).toBeLessThanOrEqual(words)
  }
})

it.each(['سكر بولي بورد', 'حط جواتها الرفوف'])('«%s» does not wait for the end when the words stay the same for a moment', (text) => {
  let clock = 0
  const engine = createLiveIntentEngine({ now: () => clock, hasTool: (n) => n in catalog })
  engine.setContext({ activeApp: POLY })
  const closes = (): number => { const got = engine.onPartial('u', text); return got.filter((k) => k.kind === 'action').length }
  expect(closes()).toBe(0)
  clock += 260
  expect(closes()).toBe(1)
})

describe('what must not be taken for an order', () => {
  it.each([[POLY, 'شايف الخزانة؟'], [POLY, 'الباب مفتوح'], [POLY, 'لا تحط رفوف'], [POLY, 'لا تحذف الجرار'], [POLY, 'احذف'], [CHROME, 'احذف الجرار'], [GAME, 'لا تطير'], [GAME, 'كنت طاير لمكان فاضي'], [FORM, 'لا تسوي أوكي'], [CHROME, 'حط جواتها الرفوف'], [CHROME, 'طير لمكان فاضي'], [CHROME, 'لا تسكره'], [CHROME, 'ممتاز'], [CHROME, 'لا لا مش هيك']])('%s «%s»', (app, text) => {
    expect(hear(app, text).done).toEqual([])
  })
  it('praise starts nothing, also right after something was done', () => {
    for (const text of ['ممتاز', 'نعم', 'تمام شكراً', 'أوكي']) expect(addressee(text, { followUp: true }).addressed, text).toBe(false)
    expect(addressee('نعم', { asked: true }).addressed).toBe(true)
  })
})

it('the question about saving is answered the way people answer it', () => {
  const answer = (s: string) => readSaving(tokenize(s))
  expect(['احفظ', 'نعم', 'آه احفظه', 'save'].map(answer)).toEqual(['save', 'save', 'save', 'save'])
  expect(['لا تحفظ', 'لا', 'لا لا تحفظ', 'بدون حفظ'].map(answer)).toEqual(['dont_save', 'dont_save', 'dont_save', 'dont_save'])
  expect(['إلغاء', 'شو رأيك بالخزانة', 'افتح كروم'].map(answer)).toEqual(['cancel', null, null])
})

describe('said to 0.4.1 on 1 January', () => {
  const only = (app: string, text: string): string[] => hear(app, text).all.map((k) => (k.kind === 'action' ? `${k.tool} ${JSON.stringify(k.args)}` : k.kind === 'interrupt' ? k.interrupt : k.kind))
  it.each(['ليش وقفت كمل', 'لماذا توقفت؟ أكمل', 'اوكي كمل', 'ما خلصت كمل', 'لا توقف كمل', 'ليش وقف كامل؟', 'ليش وقفت كمل؟'])('"%s" goes on with the work', (line) => {
    for (const app of [GAME, CHROME]) expect(only(app, line).at(-1)).toBe('resume')
  })
  it.each([
    [GAME, 'ليش وقفت؟ كمل البناء', ['minecraft.build {"resume":true}']],
    [GAME, 'لا سكر سكر ماينكرافت هاي', ['app.close {"name":"Minecraft"}']],
    [GAME, 'العالم اللي بتسويه خريج لي creative flat world', ['minecraft.world {"action":"create","mode":"creative","type":"flat"}']],
    [GAME, 'سوي علم مسطح', ['minecraft.world {"action":"create","type":"flat"}']],
    [GAME, 'سوي عالم جديد سرفايفل بدون وحوش', ['minecraft.world {"action":"create","mode":"survival","monsters":false}']],
    [GAME, 'ابني لي بيت نفس بيوت القرويين', ['minecraft.build {"design":"cottage"}']],
    [CHROME, 'كمان شوي بنزل', ['input.scroll {"amount":2}']],
    [CHROME, 'انزل كمان شوي', ['input.scroll {"amount":2}']],
    [CHROME, 'ابحث عن كوب شاي أصممه', ['browser.search {"query":"كوب شاي"}']]
  ])('%s: "%s"', (app, line, want) => expect(only(app, line)).toEqual(want))
  it('"ابحث عنه" searches for what was spoken of, not for the word', () => expect(only(CHROME, 'ابحث عنه')).toEqual(['delegate']))
  it('"وبدون وحوش ويكون سرفايفل" changes the open world', () => {
    expect(hear(GAME, 'وبدون وحوش ويكون سرفايفل').done.map((d) => /"command":"([^"]+)"/.exec(d)?.[1])).toEqual(['difficulty peaceful', 'gamemode survival'])
  })
})

it('keeps the hands of the model off what nobody asked for', () => {
  expect(unasked('input.hotkey', { keys: ['ctrl', 'shift', 'esc'] }, 'ابني لي بيت')).toMatch(/belongs to Windows/)
  expect(unasked('input.hotkey', { keys: ['ctrl', 'shift', 'esc'] }, 'افتح مدير المهام')).toBeNull()
  expect(unasked('input.hotkey', { keys: ['alt', 'f4'] }, 'كبر الصورة')).toMatch(/belongs to Windows/)
  expect(unasked('input.hotkey', { keys: ['alt', 'f4'] }, 'سكر هذه')).toBeNull()
  expect(unasked('input.hotkey', { keys: ['ctrl', 'a'] }, 'حدد الكل')).toBeNull()
  expect(unasked('blender.create_furniture', { kind: 'lamp' }, 'صمم لي كوب شاي')).toMatch(/find_model/)
  expect(unasked('blender.create_furniture', { kind: 'lamp' }, 'اعمل لمبة ذهبية')).toBeNull()
  expect(meansDesktop('افتح المجلد اللي على سطح المكتب')).toBe(true)
  expect(meansDesktop('سكر ماينكرافت')).toBe(false)
})
