/** Short orders to the window in front: the buttons of a dialog, and the parts of a cabinet in PolyBoard. */
import type { ToolArgs } from '@shared/tool-catalog'
import { fieldOf } from '../brain/field'
import * as L from './lexicon'
import { Lexicon, type Lemma } from './lexicon'
import { parseNumber, type Token } from './normalize'

export type Answer = ToolArgs<'ui.answer'>['answer']
interface DeskCommand { tool: 'ui.answer' | 'input.hotkey' | 'polyboard.new' | 'polyboard.add' | 'polyboard.remove'; args: Record<string, unknown>; lemma: Lemma }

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
const INSIDE = /^(?:و|ف|ب|من|في|لي|لنا|الي|علي|ال|هاي|هذه|هاد|جوا|جوات|جواتها|جواته|جواه|جواها|داخل|داخلها|داخله|بداخلها|بداخله|بقلبها|بقلبه|قلبها|فيها|فيه|بالداخل|منها|الداخل|الواجهه|بالواجهه|قدام|لقدام|الامام|امام|كمان|بعدين|بعدها|وكمان|وبعدين|وبعدها|بالخزانه|الخزانه|للخزانه|بالكابينت|الكابينت|للكابينت|لها|له|يكون|يكونو|تكون|inside|in|it|with|the|me)$/
/** "حط" puts something in, "احذف" takes it out; "احذفه" means what was put in last. */
const REMOVE = /^(?:و|ف)?(?:احذف|احذفي|احذفلي|تحذف|حذف|امسح|امسحي|امسحلي|تمسح|شيل|شيلي|شيللي|تشيل|ازل|ازيل|فك|delete|remove)(ه|ها|هم|هن)?$/
type Part = ToolArgs<'polyboard.add'>['part']
const PARTS = new Lexicon<[part: Part, count?: number]>([
  [['shelves'], 'رفوف|ارفف|أرفف|رفوفة|shelves'], [['shelves', 1], 'رف|shelf'], [['shelves', 2], 'رفين'],
  [['uprights'], 'قواطع|فواصل|أعمدة|عواميد|uprights'], [['uprights', 1], 'قاطع|فاصل|عامود|عمود|قاطع عمودي|فاصل عمودي|upright'], [['uprights', 2], 'قاطعين|فاصلين|عمودين'],
  // "باب" alone leaves open how many leaves it has; a carpenter goes by the width.
  [['door'], 'باب|door'], [['door', 1], 'درفة|ضلفة'], [['door', 2], 'بابين|درفتين|ضلفتين|أبواب|درف|ضلف|doors'],
  [['drawers'], 'أدراج|ادراج|جوارير|دروج|جرارات|جرارت|drawers'], [['drawers', 1], 'درج|جارور|جرار|drawer'], [['drawers', 2], 'درجين|جارورين|جرارين']
])

type Row = NonNullable<ToolArgs<'polyboard.add'>['row']>
type Side = NonNullable<ToolArgs<'polyboard.add'>['side']>
interface Spot { row?: Row; nth?: number; side?: Side; /** An opening was named, so "بالنص" is that opening and not the middle of one. */ opening?: boolean }
/** "بالفتحة", "وتحت", "للخانة": the letters in front of a place word. */
const before = (words: string) => new RegExp(`^(?:و|ف)?(?:بال|عال|لل|ال|ب|ل|ع)?(?:${words})$`)
const OPENING = before('فتحه|فتحات|خانه|خانات|فراغ|فراغات|عين|عيون|قسم|اقسام|طبقه|طبقات|مكان|opening|space|compartment')
const ROWS: readonly [Row, RegExp][] = [
  ['bottom', before('تحت|اسفل|سفلي|سفليه|سفلا|تحتاني|تحتانيه|قاع|ارضيه|bottom|lowest')], ['top', before('فوق|اعلي|علوي|علويه|عليا|فوقاني|فوقانيه|top|upper')],
  ['middle', before('نص|نصف|وسط|وسطي|وسطاني|وسطانيه|منتصف|middle')]
]
const SIDES: readonly [Side, RegExp][] = [['left', before('يسار|شمال|يسري|ايسر|left')], ['right', before('يمين|يمني|ايمن|right')]]
const ORDER: readonly RegExp[] = ['اول|اولي|first', 'ثاني|ثانيه|تاني|تانيه|second', 'ثالث|ثالثه|تالت|تالته|third', 'رابع|رابعه', 'خامس|خامسه', 'سادس|سادسه'].map(before)
const LAST = before('اخر|اخير|اخيره|last')
const EVERY = before('كل|جميع|كافه|every|all|each')
const ALL_OF_THEM = /^(?:كلهم|كلها|كله|كلو|كلياتهم|جميعهم|جميعا|all)$/
/** "محطوطين بداية من تحت": how shelves stand anyway. */
const EVENLY = /^(?:محطوط|محطوطه|محطوطين|موزع|موزعه|موزعين|مرتب|مرتبه|مرتبين|متساوي|متساويه|متساويين|بالتساوي|بدايه|ابتداء|بدءا|تبدا|يبدا|يبداو|evenly)$/
const SOUNDS = /^(?:ا+|اه|ام+|يعني|طيب|بس|خلاص|اللي|يلي|الذي|التي|موجود|موجوده|حق|تبع|تاع)$/
const UNITS: readonly [number, RegExp][] = [[1, /^(?:سم|سنتي|سنتيمتر|سانتي|cm|centimeters?)$/], [0.1, /^(?:مم|ملم|ملي|مليمتر|مليميتر|mm)$/], [100, /^(?:م|متر|امتار|m|meters?)$/]]
const CABINET_SIZES = { height: 'height_cm', length: 'height_cm', width: 'width_cm', depth: 'depth_cm' } as const

/** "سوي كابينت جديد", "حط باخر فتحة تحت جرار", "احذف الجرار". Every word has to be understood, as everywhere in the grammar. `going`: the clause before put something in. */
export function cabinetry(t: readonly Token[], from: number, end: number, want: boolean, going: boolean): DeskCommand[] | null {
  let i = from
  let verb: string | null = null
  let removes: string | null = null
  let count: number | undefined
  let cabinet: 'one' | 'the' | null = null
  let fresh = false
  let every = false
  let everything = false
  let order: number | 'last' | undefined
  let evenly = false
  let state = false
  /** A place said before its part: "تحت جرار". */
  let waiting: Spot = {}
  const sizes: Record<string, number> = {}
  const units: number[] = []
  const parts: { part: Part; count?: number; spot: Spot; depth?: number; height?: number }[] = []
  const counted = (n: number): void => { const last = parts.at(-1); if (last && last.count === undefined && !PARTS.match(t, i + 1, end)) last.count = n; else count = n }
  /** "وفوق باب" opens the place of the next part; otherwise a place belongs to the part before it. */
  const spot = (tok: Token): Spot => {
    const last = parts.at(-1)
    return last && !Object.keys(waiting).length && !/^و/.test(tok.n) && !(t[i - 1] && t[i - 1]!.n === 'و') ? last.spot : waiting
  }
  const place = (tok: Token, set: (s: Spot) => void): void => set(spot(tok))
  for (; i < end; i++) {
    const tok = t[i]!
    if (tok.quoted) return null
    if (tok.punct) continue
    const gone = REMOVE.exec(tok.n)
    if (gone && !verb && !parts.length) { removes = gone[1] ?? removes ?? ''; continue }
    if (!verb && !removes && PUT.test(tok.n) && !(OPENING.test(tok.n) && order)) { verb = tok.n; if (tok.n === 'new') fresh = true; if (/خلي/.test(tok.n)) state = true; continue }
    // "وبابين": the joining letter is no part of the name.
    const bare = PARTS.match(t, i, end) ? t : /^و.{2,}/.test(tok.n) ? [...t.slice(0, i), { ...tok, n: tok.n.slice(1) }, ...t.slice(i + 1)] : t
    const found = PARTS.match(bare, i, end)
    if (found) {
      const n = count ?? found.value[1]
      const twice = parts.find((p) => p.part === found.value[0])
      if (every) { everything = true; every = false }
      if (order === 'last') order = undefined
      if (twice) {
        // "باب بدرفتين", or the same said twice; two different numbers are two orders.
        if (twice.count !== undefined && n !== undefined && n !== twice.count && twice.part !== 'door') return null
        if (n !== undefined) twice.count = Math.max(n, twice.count ?? 0)
        if (Object.keys(waiting).length) { if (Object.keys(twice.spot).length) return null; twice.spot = waiting; waiting = {} }
      } else { parts.push({ part: found.value[0], ...(n !== undefined && { count: n }), spot: waiting }); waiting = {} }
      count = undefined
      i += found.len - 1
      continue
    }
    const field = fieldOf(tok.n)
    if (field) {
      let k = i + 1
      while (k < end && /^(?:=|:|هو|يكون|تكون|حوالي|علي)$/.test(t[k]!.n)) k++
      const number = parseNumber(t, k, end)
      if (!number || number.value <= 0) return null
      k += number.len
      const unit = k < end ? UNITS.find(([, re]) => re.test(t[k]!.n)) : undefined
      const cm = number.value * (unit?.[0] ?? 1)
      const last = parts.at(-1)
      if (last) {
        if (field === 'depth' && last.part === 'drawers') last.depth = cm > 120 ? cm / 10 : cm
        else if (field === 'height' && last.part === 'shelves') last.height = cm > 400 ? cm / 10 : cm
        else return null
      } else if (cabinet && field in CABINET_SIZES) { sizes[CABINET_SIZES[field as keyof typeof CABINET_SIZES]] = cm; if (!unit) units.push(cm) }
      else return null
      i = k - (unit ? 0 : 1)
      continue
    }
    const nth = ORDER.findIndex((re) => re.test(tok.n)) + 1
    const near = (k: number) => k >= from && k < end && OPENING.test(t[k]!.n)
    if (nth && (near(i + 1) || near(i - 1))) { place(tok, (s) => { s.nth = nth; s.opening = true }); order = nth; continue }
    if (LAST.test(tok.n)) { if (near(i + 1) || near(i - 1)) place(tok, (s) => { s.nth = -1; s.opening = true }); else if (!removes) return null; order = 'last'; continue }
    if (EVERY.test(tok.n)) { every = true; continue }
    if (ALL_OF_THEM.test(tok.n)) { everything = true; continue }
    if (OPENING.test(tok.n) && (verb || removes || parts.length || order || every)) { place(tok, (s) => { s.opening = true; if (every) s.row = 'every' }); every = false; continue }
    const row = ROWS.find(([, re]) => re.test(tok.n))?.[0]
    if (row) { if (!evenly) place(tok, (s) => { s.row = row }); continue }
    const side = SIDES.find(([, re]) => re.test(tok.n))?.[0]
    if (side) { place(tok, (s) => { s.side = side }); continue }
    if (EVENLY.test(tok.n)) { evenly = true; continue }
    const number = parseNumber(t, i, end)
    if (number && Number.isInteger(number.value) && number.value > 0 && number.value <= 20) { i += number.len - 1; counted(number.value); continue }
    // "ثلاث الثلاث رفوف": a number said twice, the second time with its article.
    const again = /^ال/.test(tok.n) ? parseNumber([{ ...tok, n: tok.n.slice(2) }], 0) : null
    if (again) { count ??= again.value; continue }
    if (CABINET.test(tok.n)) {
      if (every) { place(tok, (s) => { s.row = 'whole' }); every = false }
      else if (!/^[لب](?:ال)?[كخد]/.test(tok.n)) cabinet = /^ال/.test(tok.n) ? 'the' : 'one'
      continue
    }
    if (FRESH.test(tok.n)) { fresh = true; continue }
    const model = L.MODEL_WORD.match(t, i, end)
    if (model) { i += model.len - 1; continue }
    if (/^(?:و|ف)?(?:ي|ت)كونو?ا?$/.test(tok.n)) { state = true; continue }
    if (SOUNDS.test(tok.n) || INSIDE.test(tok.n) || PUT.test(tok.n) || L.TAIL.match(t, i, end) || L.PREPOSITIONS.match(t, i, end)) continue
    return null
  }
  if (every) return null
  if (Object.keys(waiting).length) {
    const last = parts.at(-1)
    if (last && Object.keys(last.spot).length) return null
    if (last) last.spot = waiting
    else if (!removes) return null
  }
  const spotted = ({ row, nth, side, opening }: Spot, part?: Part) => {
    // "آخر فتحة" is the lowest, unless "فوق" follows; "رف بالنص" stands in the middle of its opening anyway.
    const at = nth === -1 ? { row: row ?? 'bottom' } : row === 'middle' && !opening && part !== 'drawers' && !removes ? {} : row && { row }
    return { ...at, ...(nth !== undefined && nth > 0 && !(nth === 1 && row) && { ...(!row && { row: 'top' as const }), ...(nth > 1 && { nth }) }), ...(side && { side }) }
  }
  if (removes !== null) {
    if (cabinet && !parts.length) return null
    const [one, second] = parts
    if (second) return parts.map(({ part, spot }) => ({ tool: 'polyboard.remove', args: { part, ...(everything && { all: true }), ...spotted(spot) }, lemma: 'delete' }))
    // "احذف" alone, before the rest is said, is no order yet.
    if (!one && !removes && order !== 'last') return null
    const many = one && (everything || (one.count === undefined && one.part !== 'door'))
    return [{ tool: 'polyboard.remove', args: { ...(one && { part: one.part }), ...(many ? { all: true } : one?.count !== undefined && one.count > 1 && { count: one.count }), ...spotted(one?.spot ?? waiting, one?.part) }, lemma: 'delete' }]
  }
  if (count !== undefined || (!verb && !want && !fresh && !(going && parts.length))) return null
  // "افتح الخزانة" has no other meaning: there is none yet, or another one is wanted. "بدي الخزانة ..." goes on about the one that is there.
  const makes = cabinet === 'one' || (cabinet === 'the' && (fresh || /افتح|فتح|open/.test(verb ?? '')))
  if (Object.keys(sizes).length && !makes) return null
  // Somebody who says 2000 means millimetres, and then the 600 of the depth are millimetres too.
  const scale = units.some((n) => n >= 500) ? 0.1 : 1
  const cut = Object.fromEntries(Object.entries(sizes).map(([name, cm]) => [name, Number((units.includes(cm) ? cm * scale : cm).toFixed(2))]))
  const added: DeskCommand[] = parts.map(({ part, count: n, spot: at, depth, height }) => ({
    tool: 'polyboard.add', lemma: 'make',
    args: { part, ...(n !== undefined && { count: n }), ...spotted(at, part), ...(depth !== undefined && { depth_cm: depth }), ...(height !== undefined && { from_bottom_cm: height }), ...(state && n !== undefined && !makes && { total: true }) }
  }))
  const all: DeskCommand[] = makes ? [{ tool: 'polyboard.new', args: cut, lemma: 'make' }, ...added] : added
  return all.length ? all : null
}

/** "سوي كابينت | ارتفاعه 275": the sizes go into the dialog that has just been opened. */
export const isSize = (t: Token): boolean => !t.quoted && !!fieldOf(t.n)
