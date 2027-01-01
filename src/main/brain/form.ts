/**
 * "حط الارتفاع 275 والعرض 90 وكبس أوكي" says everything there is to know: which fields, which values, which button. No
 * model has to think about it, so it is done in the time the mouse needs. One word that is not understood, and the whole
 * sentence goes to the model instead.
 */
import { isUnit } from '../host/sight'
import { parseNumber, tokenize } from '../nlu/normalize'
import { fieldOf } from './field'

export interface Move { action: 'setValue' | 'invoke'; label: string; value?: string }

const LABELS = { width: 'Width', height: 'Height', depth: 'Depth', thickness: 'Thickness', length: 'Length' } as const
/** Says nothing about what is wanted. Words that make a change relative ("زيد", "كبر") or negative are not here on purpose. */
const FILLER = /^(?:و|ف|ثم|(?:و)?بعدين|(?:و)?بعدها|بس|يعني|طيب|يلا|لي|لو|سمحت|من|فضلك|الان|هلا|هلق|هسا|بدي|بدياك|دياك|اريد|اريدك|ان|انك|تكون|يكون|يصير|تصير|يساوي|الي|علي|ل|هو|هي|=|:|،|,|\.)$/
const SET = /^(?:و|ف)?(?:حط|حطلي|حطي|تحط|ضع|تضع|خلي|خليلي|تخلي|خل|اجعل|تجعل|اضبط|تضبط|ظبط|غير|تغير|عدل|تعدل|اكتب|تكتب|سوي|set|make|put)$/
const PRESS = /^(?:و|ف)?(?:كبس|اكبس|تكبس|اضغط|تضغط|انقر|تنقر|دوس|press|click|hit)$/
const ON = /^(?:علي|ع|on)$/
const BUTTON = /^(?:زر|كبسه|الزر|the|button)$/
const KNOWN: [RegExp, string][] = [[/^(?:اوكي|اوكيه|اوك|موافق|ok|okay)$/, 'OK'], [/^(?:الغاء|كنسل|cancel)$/, 'Cancel'], [/^(?:تطبيق|apply)$/, 'Apply'], [/^(?:التالي|next)$/, 'Next']]
/** They have tools of their own, where a height is no field. */
const ELSEWHERE = /blender|unreal|minecraft|ماينكرافت|بلندر/i

/** The moves in spoken order, or null when the sentence needs more than reading. */
export function readForm(text: string, front: string | null): Move[] | null {
  if (!front || ELSEWHERE.test(front) || ELSEWHERE.test(text)) return null
  const t = tokenize(text)
  const moves: Move[] = []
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
    if (PRESS.test(word)) {
      i++
      while (i < t.length && (ON.test(t[i]!.n) || BUTTON.test(t[i]!.n))) i++
      const known = t[i] && KNOWN.find(([said]) => said.test(t[i]!.n))
      if (known) { moves.push({ action: 'invoke', label: known[1] }); i++; continue }
      // "اضغط على Material": the rest of the sentence is what the button is called.
      const rest = t.slice(i).filter((w) => !w.punct)
      if (!rest.length || rest.length > 3) return null
      moves.push({ action: 'invoke', label: text.slice(rest[0]!.start, rest.at(-1)!.end) })
      return moves
    }
    if (!SET.test(word) && !FILLER.test(word)) return null
    i++
  }
  return moves.length ? moves : null
}

/** The window had no such field or button, so somebody has to look at it. */
export const needsEyes = (error: string | undefined): boolean => /no element|ambiguous|disabled|no longer|stale|not a field|in front/i.test(error ?? '')
