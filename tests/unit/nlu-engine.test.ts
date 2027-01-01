import type { LiveIntent } from '@shared/contracts'
import { catalog } from '@shared/tool-catalog'
import { describe, expect, it } from 'vitest'
import corpus from '../corpus/arabic-commands.json'
import { createLiveIntentEngine, normalize, parseNumber, tokenize, type NluContext } from '../../src/main/nlu'

const TABLE: Partial<NluContext> = { activeApp: 'Blender', lastObject: 'table' }
function setup(ctx: Partial<NluContext> = {}) {
  const clock = { t: 10_000 }
  const engine = createLiveIntentEngine({ now: () => clock.t, hasTool: (n) => n in catalog })
  engine.setContext(ctx)
  const partial = (text: string, dt = 300) => { clock.t += dt; return engine.onPartial('u', text) }
  const final = (text: string, dt = 300) => { clock.t += dt; return engine.onFinal('u', text) }
  return { clock, engine, partial, final }
}
const brief = (list: LiveIntent[]) => list.map((k) =>
  k.kind === 'action' ? `${k.tool} ${JSON.stringify(k.args)}` : k.kind === 'amend' ? `amend ${k.target} ${JSON.stringify(k.patch)}` : k.kind === 'interrupt' ? `!${k.interrupt}` : k.kind === 'approval' ? `approval ${k.approved}` : `delegate ${k.text}`)

describe('normaliser', () => {
  it('unifies letter forms, digits and marks', () => {
    expect(normalize('إِضَاءَةٌ أُغْنِيَة ـــ ى')).toBe('اضاه اغنيه ي')
    expect(normalize('٤٥ ۴۵')).toBe('45 45')
    expect(normalize('گوگل چم پروجكت')).toBe('قوقل كم بروجكت')
  })
  it('keeps a map to the original text', () => {
    const text = 'اِفْتَحْ «ملفّ أحمد» الآن'
    for (const t of tokenize(text)) expect(text.slice(t.start, t.end)).toBe(t.raw)
    expect(tokenize(text).map((t) => [t.n, t.quoted])).toEqual([['افتح', false], ['ملف', true], ['احمد', true], ['الان', false]])
  })
  it('splits scripts and keeps file names whole', () => {
    expect(tokenize('افتح بـBlender ملف تقرير.pdf').map((t) => t.n)).toEqual(['افتح', 'ب', 'blender', 'ملف', 'تقرير.pdf'])
  })
  it('reads numbers', () => {
    const n = (s: string) => parseNumber(tokenize(s), 0)?.value
    expect([n('خمسة وأربعين'), n('٢٫٥'), n('مية وعشرين'), n('تلاتين'), n('كروم')]).toEqual([45, 2.5, 120, 30, undefined])
  })
})

describe('live partials', () => {
  it('starts each part on the first partial that holds it, once, and refines it as the sentence goes on', () => {
    const { partial, final } = setup()
    expect(partial('افتح')).toEqual([])
    expect(brief(partial('افتح بلندر'))).toEqual(['blender.open {}'])
    expect(partial('افتح بلندر واعمل')).toEqual([])
    expect(brief(partial('افتح بلندر واعمل لي طاولة'))).toEqual(['blender.create_table {}'])
    const wood = partial('افتح بلندر واعمل لي طاولة خشب')
    expect(wood).toMatchObject([{ kind: 'amend', target: 'args', key: 'u:blender.create_table#1~1', patch: { top: { material: 'wood' }, legs: { material: 'wood' } } }])
    expect(brief(final('افتح بلندر واعمل لي طاولة خشب وخلي الأرجل سوداء'))).toEqual(['amend legs {"color":"#0f0f10"}'])
    expect(final('افتح بلندر')).toEqual([])
  })
  it('knows the programs of the workshop by name', () => {
    expect(brief(setup().partial('افتح بولي بورد'))).toEqual(['app.open {"name":"PolyBoard"}'])
    expect(brief(setup().partial('شغل لي الأوتوكاد'))).toEqual(['app.open {"name":"AutoCAD"}'])
  })
  it.each([['افتح Bully Board', 'PolyBoard'], ['افتح بليبارد', 'PolyBoard'], ['شغل برنامج polly bored', 'PolyBoard'], ['افتح باور بونت', 'PowerPoint'], ['افتح تي لنشر', 'TLauncher'], ['افتح Tea Launcher', 'TLauncher'], ['افتح ديسكورت', 'Discord']])('%s opens %s', (text, name) => {
    expect(brief(setup().final(text))).toEqual([`app.open {"name":"${name}"}`])
  })
  it('leaves shelves and tables to the design program in front unless Blender is named', () => {
    const poly = { activeApp: 'PolyBoard_ — PolyBoard 7.09a', lastObject: 'table' }
    for (const text of ['ضيف رف', 'اعمل طاولة', 'كبرها شوي', 'افتح بولي بورد وضيف رف']) expect(brief(setup(poly).final(text)).join(), text).not.toMatch(/blender/)
    expect(brief(setup(poly).final('اعمل طاولة ببلندر')).join()).toMatch(/blender\.create_table/)
    expect(brief(setup().final('افتح بولي بورد وضيف رف')).join()).not.toMatch(/blender/)
    expect(brief(setup({ activeApp: 'chrome — PolyBoard tutorial' }).final('اعمل طاولة')).join()).toMatch(/blender\.create_table/)
  })
  it('answers to its name in front or behind', () => {
    expect(brief(setup().final('لمح افتح كروم'))).toEqual(['app.open {"name":"Chrome"}'])
    expect(brief(setup().final('كمل يا لمح'))).toEqual(['!resume'])
    expect(brief(setup().final('كمّل من مكانك'))).toEqual(['!resume'])
  })
  it('hears a misheard verb in front of a program, and nothing else there', () => {
    expect(brief(setup().final('ساكل ساكل بلندر'))).toEqual(['app.close {"name":"Blender"}'])
    expect(brief(setup().final('سكر بلندار'))).toEqual(['app.close {"name":"Blender"}'])
    for (const text of ['شكل بلندر حلو', 'حبيت بلندر', 'نزلت بلندر مبارح']) expect(brief(setup().final(text))).toEqual([`delegate ${text}`])
  })
  it('an unknown name becomes no other program', () => {
    for (const text of ['افتح بلوك', 'سكر الكنبة', 'افتح الحساب', 'افتح بورد', 'نفتح قائش', 'افتح قائش', 'افتح الباب', 'سكر الشباك']) expect(brief(setup().final(text))).toEqual([`delegate ${text}`])
    // Latin letters: the search among installed programs decides, once the name is complete.
    expect(setup().partial('افتح Zorbit')).toEqual([])
    expect(brief(setup().final('افتح Zorbit'))).toEqual(['app.open {"name":"Zorbit"}'])
  })
  it('knows the installed programs by sound too', () => {
    const engine = createLiveIntentEngine({ now: () => 0, hasTool: (n) => n in catalog, programs: () => ['Bambu Studio', 'Audacity'] })
    expect(brief(engine.onFinal('u', 'افتح اوداستي'))).toEqual(['app.open {"name":"Audacity"}'])
  })
  it('understands the spellings Whisper really produced on this PC', () => {
    const table = { ...TABLE }
    expect(brief(setup(table).final('دعها باللون البني الغامق.'))).toEqual(brief(setup(table).final('خليها باللون البني الغامق')))
    expect(brief(setup(table).final('لا، دعي الأرجل سوداء.'))).toEqual(brief(setup(table).final('لا، خلي الأرجل سوداء')))
    expect(brief(setup(table).partial('وف،'))).toEqual(['!stop'])
    expect(brief(setup(table).final('واف، بدي أشوف.'))).toEqual(['!stop'])
    expect(brief(setup(table).final('ارجع حطوة لورة.'))).toEqual(['!undo'])
    expect(brief(setup().final('افتح بلندر وعمل طاولة خشب'))).toEqual(brief(setup().final('افتح بلندر واعمل طاولة خشب')))
  })
  it('does not start a search or a note before its text is over', () => {
    const { partial, final } = setup()
    for (const text of ['ابحث عن', 'ابحث عن أفضل', 'ابحث عن أفضل مطعم', 'ابحث عن أفضل مطعم', 'ابحث عن أفضل مطعم', 'ابحث عن أفضل مطعم']) expect(partial(text)).toEqual([])
    expect(final('ابحث عن أفضل مطعم بعمان')).toMatchObject([{ kind: 'action', tool: 'browser.search' }])
  })
  it('never starts effect or sensitive actions from a partial, nor anything after them', () => {
    const { partial, final } = setup()
    const text = 'احذف الملف a.txt من سطح المكتب وافتح كروم'
    for (let k = 0; k < 4; k++) expect(partial(text)).toEqual([])
    expect(brief(final(text))).toEqual(['file.trash {"path":"desktop/a.txt"}', 'app.open {"name":"Chrome"}'])
  })
  it('turns a started action into the corrected one', () => {
    const { partial, final } = setup()
    expect(brief(partial('افتح كروم'))).toEqual(['app.open {"name":"Chrome"}'])
    expect(partial('افتح كروم لا')).toEqual([])
    expect(partial('افتح كروم لا افتح')).toEqual([])
    expect(brief(final('افتح كروم لا افتح ايدج'))).toEqual(['amend args {"name":"Edge"}'])
  })
  it('amends what a later revision contradicts, with the same base key', () => {
    const { partial, final } = setup()
    const [first] = partial('افتح وورد واعمل')
    expect(brief([first!])).toEqual(['app.open {"name":"Word"}'])
    const revised = final('افتح بوربوينت')
    expect(brief(revised)).toEqual(['amend args {"name":"PowerPoint"}'])
    expect((revised[0] as { key: string }).key).toBe(`${(first as { key: string }).key}~1`)
  })
  it('retracts an action that turns out to be forbidden', () => {
    const { partial, final } = setup()
    expect(partial('افتح كروم وافتح')).toHaveLength(1)
    expect(brief(final('لا تفتح كروم'))).toEqual(['amend retract {}', 'delegate لا تفتح كروم'])
  })
  it('hands the brain only what was not executed', () => {
    const { partial, final } = setup()
    partial('افتح كروم'); partial('افتح كروم'); partial('افتح كروم')
    expect(brief(final('افتح كروم على موقع الجامعة'))).toEqual(['delegate (بدأ تنفيذه: فتح برنامج Chrome) افتح كروم على موقع الجامعة'])
  })
})

describe('interrupts', () => {
  it.each(['توقف', 'وقف', 'استنى', 'اصبر', 'لحظة', 'ألغِ', 'كنسل', 'لا تكمل', 'اترك التحكم', 'أعطني التحكم', 'غيّر الخطة', 'هونت', 'stop'])('%s is recognised from the first partial, once', (text) => {
    const { partial, final } = setup(TABLE)
    expect(partial(text).map((k) => k.kind)).toEqual(['interrupt'])
    expect(partial(text)).toEqual([])
    expect(final(text)).toEqual([])
  })
  it.each(['كمل', 'يلا كمل', 'تابع العمل', 'كمل من وين ما وقفت', 'خذ التحكم'])('%s resumes, but only once the sentence is over', (text) => {
    const { partial, final } = setup()
    expect(partial(text)).toEqual([])
    expect(partial(text)).toEqual([])
    expect(brief(final(text))).toEqual(['!resume'])
  })
  it.each(['كمل الفيديو من الأول', 'تابع الأخبار اليوم', 'أكمل الجدول اللي بلشت فيه', 'كمل وافتح كروم', 'استمر الحفل لحد الصبح', 'واصل اللاعب طريقه للمرمى', 'افتح كروم وكمل'])('%s is no resume', (text) => {
    const { partial, final } = setup()
    const words = text.split(' ')
    const heard = [...words.map((_, i) => partial(words.slice(0, i + 1).join(' '))).flat(), ...final(text)]
    expect(brief(heard)).not.toContain('!resume')
  })
  it.each(['خلاص', 'بس', 'ارجع'])('%s needs a second look', (text) => {
    const { partial, final } = setup()
    expect(partial(text)).toEqual([])
    expect(partial(text)).toHaveLength(1)
    expect(final(text)).toEqual([])
  })
  it('stops in the middle of a sentence and forgets what was not started', () => {
    const { partial, final } = setup()
    partial('افتح بلندر واعمل طاولة')
    expect(brief(partial('افتح بلندر واعمل طاولة لا لا وقف'))).toEqual(['!stop'])
    expect(final('افتح بلندر واعمل طاولة لا لا وقف')).toEqual([])
  })
  it('runs what is asked after the stop', () => {
    const { partial, final } = setup()
    expect(brief(partial('وقف'))).toEqual(['!stop'])
    expect(brief(final('وقف، افتح كروم'))).toEqual(['app.open {"name":"Chrome"}'])
  })
  it('gives the work back when "وقف" was "وقف الموسيقى"', () => {
    const { partial, final } = setup()
    expect(brief(partial('وقف'))).toEqual(['!stop'])
    expect(brief(final('وقف الموسيقى'))).toEqual(['!resume', 'delegate وقف الموسيقى'])
  })
  it('does not resume when the stop word merely vanished from the final text', () => {
    const { partial, final } = setup()
    partial('وقف')
    expect(brief(final('شكرا لك'))).toEqual(['delegate شكرا لك'])
  })
  it('"لا، خلي" is an amendment, not a stop', () => {
    const { partial, final } = setup(TABLE)
    expect(partial('لا')).toEqual([])
    expect(brief(final('لا، خلي الأرجل سوداء'))).toEqual(['amend legs {"color":"#0f0f10"}'])
  })
})

describe('guards', () => {
  it('ignores the assistant hearing itself, but not a lone stop', () => {
    const s = setup({ assistantSpeaking: true, assistantText: 'تمام، فتحت كروم. قل وقف إذا بدك أوقف، أو افتح بلندر.' })
    expect(s.final('افتح بلندر')).toEqual([])
    expect(s.engine.onPartial('v', 'وقف')).toHaveLength(1)
    s.engine.setContext({ assistantSpeaking: false })
    expect(s.engine.onFinal('w', 'افتح بلندر')).toEqual([])
    s.clock.t += 2000
    expect(s.engine.onFinal('x', 'افتح بلندر')).toHaveLength(1)
  })
  it('counts yes and no only while waiting, only when final, only when clear', () => {
    const s = setup({ awaitingApproval: true })
    expect(s.partial('نعم')).toEqual([])
    expect(brief(s.final('نعم'))).toEqual(['approval true'])
    expect(brief(s.engine.onFinal('b', 'لا، خلي الأرجل سوداء'))).toEqual(['delegate لا، خلي الأرجل سوداء'])
    expect(brief(s.engine.onFinal('c', 'نعم؟'))).toEqual(['delegate نعم؟'])
    expect(brief(s.engine.onFinal('d', 'لا تحذفه'))).toEqual(['approval false'])
    expect(brief(s.engine.onFinal('e', 'وقف'))).toEqual(['!stop'])
    s.engine.setContext({ awaitingApproval: false })
    expect(brief(s.engine.onFinal('f', 'نعم'))).toEqual(['delegate نعم'])
  })
  it('respects missing tools', () => {
    const engine = createLiveIntentEngine({ now: () => 0, hasTool: (n) => n === 'app.open' })
    expect(brief(engine.onFinal('u', 'افتح بلندر'))).toEqual(['app.open {"name":"Blender"}'])
    expect(brief(engine.onFinal('v', 'اعمل طاولة'))).toEqual(['delegate اعمل طاولة'])
  })
})

describe('streaming the development corpus word by word', () => {
  const dev = corpus.entries.filter((e) => e.split === 'dev')
  const contexts = corpus.contexts as Record<string, Partial<NluContext>>
  it('never starts early what must wait, never repeats a key, and never acts on a negative', () => {
    const times: number[] = []
    const acted: string[] = []
    for (const e of dev) {
      const { engine, clock } = setup(contexts[e.context])
      const words = e.text.split(' ')
      const all: LiveIntent[] = []
      for (let n = 1; n <= words.length; n++) {
        const text = words.slice(0, n).join(' ')
        for (let again = 0; again < 1 + (e.id % 3); again++) {
          clock.t += 300
          const t0 = performance.now()
          const got = engine.onPartial('u', text)
          times.push(performance.now() - t0)
          for (const k of got) if (k.kind === 'action') expect(/^(?:app\.close|ui\.answer)$/.test(k.tool) ? 'read' : catalog[k.tool as keyof typeof catalog].risk, e.text).toMatch(/^(?:read|reversible)$/)
          expect(got.some((k) => k.kind === 'delegate' || k.kind === 'approval')).toBe(false)
          all.push(...got)
        }
      }
      all.push(...engine.onFinal('u', e.text))
      const keys = all.flatMap((k) => ('key' in k ? [k.key] : []))
      expect(new Set(keys).size, e.text).toBe(keys.length)
      expect(all.filter((k) => k.kind === 'delegate').length).toBeLessThanOrEqual(1)
      if (e.negative && all.some((k) => k.kind === 'action')) acted.push(`${e.text} → ${brief(all).join(' | ')}`)
    }
    times.sort((a, b) => a - b)
    console.log(`partials: ${times.length}, p50 ${times[times.length >> 1]!.toFixed(3)} ms, p95 ${times[Math.floor(times.length * 0.95)]!.toFixed(3)} ms, max ${times.at(-1)!.toFixed(3)} ms`)
    expect(times[Math.floor(times.length * 0.95)]).toBeLessThan(5)
    expect(acted).toEqual([])
  })
  it('survives words cut in the middle: no negative acts on any character prefix', () => {
    const acted: string[] = []
    for (const e of dev.filter((k) => k.negative)) {
      const { engine, clock } = setup(contexts[e.context])
      const all: LiveIntent[] = []
      for (let n = 1; n <= e.text.length; n++) { clock.t += 100; all.push(...engine.onPartial('u', e.text.slice(0, n))) }
      all.push(...engine.onFinal('u', e.text))
      if (all.some((k) => k.kind === 'action')) acted.push(`${e.text} → ${brief(all).join(' | ')}`)
      for (const k of all) if (k.kind === 'interrupt' && k.interrupt !== 'resume' && k.interrupt !== 'pause') acted.push(`${e.text} → ${brief(all).join(' | ')}`)
    }
    console.log(acted.join('\n'))
    expect(acted.filter((k) => !/^(وقف|أوقف)/.test(k))).toEqual([])
  })
})

describe('programs and pages by name', () => {
  const programs = () => ['مواقيت الصلاة', 'PolyBoard 7.09a', 'Craft Anything', 'TLauncher']
  const say = (text: string): unknown[] => createLiveIntentEngine({ now: () => 0, hasTool: () => true, programs })
    .onFinal('u', text).map((i) => (i.kind === 'action' ? [i.tool, i.args] : i.kind))
  it.each([
    ['افتح جوجل على يوتيوب', 'browser.open', { url: 'https://www.youtube.com' }],
    ['افتح يوتيوب على جوجل كروم', 'browser.open', { url: 'https://www.youtube.com' }],
    ['افتح كروم على يوتيوب', 'browser.open', { url: 'https://www.youtube.com' }],
    ['شغل أغنية فيروز على يوتيوب', 'browser.search', { query: 'أغنية فيروز', site: 'youtube' }],
    ['افتح لي بوليبورت', 'app.open', { name: 'PolyBoard' }],
    ['افتح لي برنامج مواقية الصلاة.', 'app.open', { name: 'مواقيت الصلاة' }],
    ['افتح كرافت انيثنق', 'app.open', { name: 'Craft Anything' }],
    ['أغلق يوتيوب', 'app.close', { name: 'يوتيوب' }],
    ['سكر المتصفح', 'app.close', { name: 'المتصفح' }]
  ])('%s', (text, tool, args) => expect(say(text)).toEqual([[tool, args]]))
})
