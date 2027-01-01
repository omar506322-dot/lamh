/** Short orders to the window in front: the buttons of a dialog, and the parts of a cabinet in PolyBoard. */
import type { ToolArgs } from '@shared/tool-catalog'
import { fieldOf } from '../brain/field'
import * as L from './lexicon'
import { Lexicon, type Lemma } from './lexicon'
import { parseNumber, type Token } from './normalize'

export type Answer = ToolArgs<'ui.answer'>['answer']
export interface DeskCommand { tool: 'ui.answer' | 'input.hotkey' | 'polyboard.new' | 'polyboard.add'; args: Record<string, unknown>; lemma: Lemma }

const BUTTONS = new Lexicon<Answer>([
  ['ok', 'أوكي|اوكيه|أوك|اوكى|موافق|حسنا|ok|okay'], ['cancel', 'إلغاء|الغاء الأمر|كنسل|كانسل|cancel'], ['yes', 'نعم|يس|yes'], ['no', 'لا|نو|no'],
  ['apply', 'تطبيق|أبلاي|ابلاي|apply'], ['next', 'التالي|نكست|next'], ['dont_save', 'لا تحفظ|عدم الحفظ|بدون حفظ|دونت سيف|dont save|don\'t save'], ['save', 'حفظ|سيف|save'], ['close', 'إغلاق|كلوز|close']
], false)
const PRESS = /^(?:و|ف)?(?:كبس|كبسه|اكبس|اكبسي|اكبسلي|كبسلي|تكبس|اضغط|اضغطي|اضغطلي|تضغط|انقر|تنقر|دوس|دوسي|تدوس|press|click|hit)$/
/** "سوي أوكي" presses the button too; of the others only what cannot be meant otherwise. */
const MAKE = /^(?:و|ف)?(?:سوي|سويلي|ساوي|اعمل|اعملي|اعمللي|قول|قوله|قله|حط|عطيه|اعطيه|say|do)$/
const SMALL = /^(?:علي|ع|زر|الزر|كبسه|كبسة|on|the|button|بس|هلا|هلق|هسا|الان|لي|له|طيب|يلا)$/

/** A button that is to be pressed, from the verb to the end of the clause. `bare`: also the lone word "أوكي". */
export function answering(t: readonly Token[], from: number, end: number, bare: boolean): DeskCommand[] | null {
  let i = from
  const word = t[i]
  if (!word || word.quoted) return null
  const pressing = PRESS.test(word.n)
  const making = !pressing && MAKE.test(word.n)
  if (pressing || making) i++
  else if (!bare) return null
  while (i < end && (t[i]!.punct || (i > from && SMALL.test(t[i]!.n)))) i++
  const button = BUTTONS.match(t, i, end)
  if (!button) return null
  if (making && !['ok', 'cancel', 'apply', 'next'].includes(button.value)) return null
  if (!pressing && !making && button.value !== 'ok') return null
  i += button.len
  while (i < end && (t[i]!.punct || SMALL.test(t[i]!.n) || L.TAIL.match(t, i, end) || BUTTONS.match(t, i, end)?.value === button.value)) i++
  return i >= end ? [{ tool: 'ui.answer', args: { answer: button.value, ...(!pressing && !making && { ifAsked: true }) }, lemma: 'press' }] : null
}

/** "انت بس سوي أوكي": what stands in front of the order to press is only talk. */
export function endsInAnswer(t: readonly Token[], from: number, end: number): { at: number; commands: DeskCommand[] } | null {
  for (let i = end - 2; i > from && i >= end - 6; i--) {
    if (t[i - 1]!.n === 'لا' || t[i - 1]!.n === 'ما') return null
    const commands = PRESS.test(t[i]!.n) || MAKE.test(t[i]!.n) ? answering(t, i, end, false) : null
    if (commands) return { at: i, commands }
  }
  return null
}

const LOUDNESS: readonly [RegExp, string][] = [
  [/^(?:كبر|كبري|كبرلي|علي|علّي|ارفع|ارفعي|رفع|زيد|زيدلي|قوي|increase|raise)$/, 'volumeup'], [/^(?:وطي|نزل|نزلي|اخفض|خفض|خفف|قلل|صغر|نقص|lower|decrease|reduce)$/, 'volumedown'], [/^(?:اكتم|سكت|اقطع|mute)$/, 'mute']
]
/** "كبّر الصوت", "وطي الصوت شوي". */
export function volume(t: readonly Token[], from: number, end: number): DeskCommand[] | null {
  const words = t.slice(from, end).filter((k) => !k.punct)
  const key = words[0] && !words[0].quoted && LOUDNESS.find(([verb]) => verb.test(words[0]!.n))?.[1]
  if (!key || !words[1] || !/^(?:ال)?(?:صوت|volume|sound|the)$/.test(words[1].n)) return null
  const little = words.slice(2).some((k) => /^(?:شوي|شويه|قليلا|little)$/.test(k.n))
  if (!words.slice(2).every((k) => /^(?:شوي|شويه|قليلا|كثير|كتير|كمان|اكثر|اكتر|بعد|volume|sound|little|a|more)$/.test(k.n))) return null
  return [{ tool: 'input.hotkey', args: { keys: [key], ...(key !== 'mute' && { times: little ? 3 : 6 }) }, lemma: 'press' }]
}

const CABINET = /^(?:ل|ب)?(?:ال)?(?:كابينت|كابينه|كبينه|كابنت|كابنيت|كبينت|خزانه|خزنه|كبت|دولاب|cabinet)$/
const FRESH = /^(?:جديد|جديده|نيو|واحد|واحده|ثاني|ثانيه|new|a|an)$/
const PUT = /^(?:و|ف)?(?:سوي|سويلي|ساوي|اعمل|اعملي|اعمللي|انشي|انشئ|ابدا|افتح|افتحلي|فتح|ضيف|ضيفي|ضيفلي|اضف|زيد|زيدلي|حط|حطي|حطلي|حطلنا|حطو|ضع|ضعو|ضعوا|اضع|اضعو|اضعوا|ضعي|وزع|ركب|ركبي|ركبلي|قسم|بدي|ودي|اريد|ابي|ابغي|عايز|عاوز|خلي|add|put|create|make|open|new)$/
const INSIDE = /^(?:و|ف|ب|من|في|لي|لنا|الي|علي|ال|هاي|هذه|هاد|جوا|جوات|جواتها|جواته|جواه|جواها|داخل|داخلها|داخله|بداخلها|بداخله|بقلبها|بقلبه|قلبها|فيها|فيه|بالداخل|منها|الداخل|بالخزانه|الخزانه|للخزانه|بالكابينت|الكابينت|للكابينت|لها|له|يكون|يكونو|تكون|inside|in|it|with|the|me)$/
type Part = ToolArgs<'polyboard.add'>['part']
const PARTS = new Lexicon<[part: Part, count?: number]>([
  [['shelves'], 'رفوف|ارفف|أرفف|رفوفة|shelves'], [['shelves', 1], 'رف|shelf'], [['shelves', 2], 'رفين'],
  [['uprights'], 'قواطع|فواصل|أعمدة|عواميد|uprights'], [['uprights', 1], 'قاطع|فاصل|عامود|عمود|قاطع عمودي|فاصل عمودي|upright'], [['uprights', 2], 'قاطعين|فاصلين|عمودين'],
  [['door', 1], 'باب|درفة|ضلفة|door'], [['door', 2], 'بابين|درفتين|ضلفتين|أبواب|درف|ضلف|doors'],
  [['drawers'], 'أدراج|ادراج|جوارير|دروج|drawers'], [['drawers', 1], 'درج|جارور|drawer'], [['drawers', 2], 'درجين|جارورين']
])

/** "سوي كابينت جديد", "حط جواتها ثلاث رفوف". Every word has to be understood, as everywhere in the grammar. */
export function cabinetry(t: readonly Token[], from: number, end: number, want: boolean): DeskCommand[] | null {
  let i = from
  let order = want
  let count: number | undefined
  let part: [Part, number?] | null = null
  let cabinet = false
  let fresh = false
  for (; i < end; i++) {
    const tok = t[i]!
    if (tok.quoted) return null
    if (tok.punct) continue
    if (!order && PUT.test(tok.n)) { order = true; if (/^(?:new)$/.test(tok.n)) fresh = true; continue }
    const found = PARTS.match(t, i, end)
    if (found) { if (part && part[0] !== found.value[0]) return null; part = found.value; i += found.len - 1; continue }
    const number = parseNumber(t, i, end)
    if (number && Number.isInteger(number.value) && number.value > 0 && number.value <= 20) { count ??= number.value; i += number.len - 1; continue }
    // "ثلاث الثلاث رفوف": a number said twice, the second time with its article.
    if (/^ال/.test(tok.n) && parseNumber([{ ...tok, n: tok.n.slice(2) }], 0)) { count ??= parseNumber([{ ...tok, n: tok.n.slice(2) }], 0)!.value; continue }
    if (CABINET.test(tok.n)) { cabinet = true; continue }
    if (FRESH.test(tok.n)) { fresh = true; continue }
    const model = L.MODEL_WORD.match(t, i, end)
    if (model) { i += model.len - 1; continue }
    if (INSIDE.test(tok.n) || PUT.test(tok.n) || L.TAIL.match(t, i, end) || L.PREPOSITIONS.match(t, i, end)) continue
    return null
  }
  if (!order && !fresh) return null
  const number = count ?? part?.[1]
  if (part) return [{ tool: 'polyboard.add', args: { part: part[0], ...(number !== undefined && { count: number }) }, lemma: 'make' }]
  // "افتح الخزانة" has no other meaning here either: there is no cabinet yet, or another one is wanted.
  return cabinet && count === undefined ? [{ tool: 'polyboard.new', args: {}, lemma: 'make' }] : null
}

/** "سوي كابينت | ارتفاعه 275": the sizes go into the dialog that has just been opened. */
export const isSize = (t: Token): boolean => !t.quoted && !!fieldOf(t.n)
