/**
 * "حط الارتفاع 275 والعرض 90 وكبس أوكي" says everything there is to know: which fields, which values, which button. No
 * model has to think about it, so it is done in the time the mouse needs. One word that is not understood, and the whole
 * sentence goes to the model instead.
 */
import { findByLabel, isUnit, parseAmount, type SeenNode } from '../host/sight'
import { parseNumber, tokenize } from '../nlu/normalize'
import { fieldOf } from './field'

export interface Move { action: 'setValue' | 'invoke'; label: string; value?: string }
/** "زيد الارتفاع 10": the field has to be read first. */
export interface Change { label: string; by: number }

const LABELS = { width: 'Width', height: 'Height', depth: 'Depth', thickness: 'Thickness', length: 'Length' } as const
/** Says nothing about what is wanted. Words that make a change relative ("زيد", "كبر") or negative are not here on purpose. */
const FILLER = /^(?:و|ف|ثم|(?:و)?بعدين|(?:و)?بعدها|بس|يعني|طيب|يلا|لي|لو|سمحت|من|فضلك|الان|هلا|هلق|هسا|بدي|بدياك|دياك|اريد|اريدك|ان|انك|تكون|يكون|يصير|تصير|يساوي|الي|علي|ل|هو|هي|=|:|،|,|\.)$/
const SET = /^(?:و|ف)?(?:حط|حطلي|حطي|تحط|ضع|تضع|خلي|خليلي|تخلي|خل|اجعل|تجعل|اضبط|تضبط|ظبط|غير|تغير|عدل|تعدل|اكتب|تكتب|سوي|set|make|put)$/
const PRESS = /^(?:و|ف)?(?:كبس|اكبس|تكبس|اضغط|تضغط|انقر|تنقر|دوس|press|click|hit)$/
const ON = /^(?:علي|ع|on)$/
const BUTTON = /^(?:زر|كبسه|الزر|the|button)$/
const KNOWN: [RegExp, string][] = [[/^(?:اوكي|اوكيه|اوك|موافق|ok|okay)$/, 'OK'], [/^(?:الغاء?|كنسل|cancel)$/, 'Cancel'], [/^(?:تطبيق|apply)$/, 'Apply'], [/^(?:التالي|next)$/, 'Next']]
/** "سوي كابينت جديد ارتفاعه 275": in PolyBoard that is the button New, and its dialog has the sizes. */
const MAKE = /^(?:و|ف)?(?:سوي|سويلي|اعمل|اعملي|اعمللي|تعمل|تسوي|انشي|انشئ|ابدا|ضيف|اضف|create|new)$/
const CABINET = /^(?:ال)?(?:كابينت|كابينه|كبينه|كابنت|خزانه|كبت|دولاب|cabinet)$/
const NEW = /^(?:نيو|جديد|جديده|واحد|واحده|new)$/
const WITH = /^(?:فيه|فيها|مع|ب)$/
/** They have tools of their own, where a height is no field. */
const ELSEWHERE = /blender|unreal|minecraft|ماينكرافت|بلندر/i

/** The moves in spoken order, or null when the sentence needs more than reading. */
export function readForm(text: string, front: string | null): Move[] | null {
  if (!front || ELSEWHERE.test(front) || ELSEWHERE.test(text)) return null
  const t = tokenize(text)
  const moves: Move[] = []
  const maker = /polyboard/i.test(front) && !/new cabinet/i.test(front)
  if (maker && t.some((w) => CABINET.test(w.n)) && !t.some((w) => MAKE.test(w.n) || NEW.test(w.n))) return null
  for (let i = 0; i < t.length;) {
    const word = t[i]!.n
    const field = fieldOf(word)
    if (field) {
      i++
      while (i < t.length && FILLER.test(t[i]!.n)) i++
      const number = parseNumber(t, i)
      if (!number || moves.some((m) => m.label === LABELS[field])) return null
      i += number.len
      const unit = t[i] && !fieldOf(t[i]!.n) && isUnit(t[i]!.raw) ? t[i++]!.raw : ''
      moves.push({ action: 'setValue', label: LABELS[field], value: unit ? `${number.value} ${unit}` : String(number.value) })
      continue
    }
    if (maker && !moves.length && CABINET.test(word)) {
      moves.push({ action: 'invoke', label: 'New' })
      i++
      while (i < t.length && (NEW.test(t[i]!.n) || WITH.test(t[i]!.n))) i++
      continue
    }
    if (maker && !moves.length && MAKE.test(word)) { i++; continue }
    if (PRESS.test(word)) {
      i++
      while (i < t.length && (ON.test(t[i]!.n) || BUTTON.test(t[i]!.n))) i++
      const known = t[i] && KNOWN.find(([said]) => said.test(t[i]!.n))
      if (known) { moves.push({ action: 'invoke', label: known[1] }); i++; continue }
      // "اضغط على Material": the rest of the sentence is what the button is called.
      const rest = t.slice(i).filter((w) => !w.punct)
      if (!rest.length || rest.length > 3) return null
      moves.push({ action: 'invoke', label: text.slice(rest[0]!.start, rest.at(-1)!.end) + (/^[\p{L}\p{M}]+/u.exec(text.slice(rest.at(-1)!.end))?.[0] ?? '') })
      return moves
    }
    if (!SET.test(word) && !FILLER.test(word)) return null
    i++
  }
  return moves.length ? moves : null
}

const MORE = /^(?:زيد|زد|زود|ارفع|كبر|علي|increase|raise)$/
const LESS = /^(?:نقص|انقص|قلل|نزل|صغر|قصر|خفض|decrease|reduce|lower)$/

/** "زيد الارتفاع 10" and nothing else in the sentence; percentages and "شوي" are the model's. */
export function readChange(text: string, front: string | null): Change | null {
  if (!front || ELSEWHERE.test(front) || ELSEWHERE.test(text)) return null
  const t = tokenize(text).filter((w) => !w.punct)
  const sign = MORE.test(t[0]?.n ?? '') ? 1 : LESS.test(t[0]?.n ?? '') ? -1 : 0
  const field = t[1] && fieldOf(t[1].n)
  if (!sign || !field) return null
  const at = t[2] && /^ب$/.test(t[2].n) ? 3 : 2
  const number = parseNumber(t, at)
  return number && at + number.len === t.length ? { label: LABELS[field], by: sign * number.value } : null
}

/** The new value, worked out from the window as ui.read shows it; null when the field or its number is not there. */
export function changed({ label, by }: Change, elements: unknown): Move | null {
  const fields = [...String(elements).matchAll(/"([^"\n]+)"[^"\n]*? = "([^"\n]*)"/g)].map(([, name, value], i) => ({ elementId: String(i), name: name!, value: value!, role: 'edit', enabled: true, actions: ['setValue'], bounds: { x: 0, y: 0, width: 1, height: 1 } }) as unknown as SeenNode)
  const { best, rivals } = findByLabel(label, fields, 'setValue')
  const now = best && !rivals.length ? parseAmount(best.value ?? '') : null
  return now && now.value + by > 0 ? { action: 'setValue', label, value: String(Number((now.value + by).toFixed(4))) } : null
}

/** The window had no such field or button, so somebody has to look at it. */
export const needsEyes = (error: string | undefined): boolean => /no element|ambiguous|disabled|no longer|stale|not a field|in front/i.test(error ?? '')
