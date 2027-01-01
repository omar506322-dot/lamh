/** The numbers of a request belong to fields. A small model writes the width into the height, or types into nothing. */
import { parseNumber, tokenize } from '../nlu/normalize'

const FIELDS = { width: /^(?:ال|بال|وال|لل|و|ب)?عرض(?:ها|ه|و)?$|^width$/, height: /^(?:ال|بال|وال|لل|و|ب)?(?:ارتفاع|علو)(?:ها|ه|و)?$|^height$/, depth: /^(?:ال|بال|وال|لل|و|ب)?عمق(?:ها|ه|و)?$|^depth$/, thickness: /^(?:ال|بال|وال|لل|و|ب)?(?:سماكه|سمك|سماكت)(?:ها|ه|و)?$|^thickness$/, length: /^(?:ال|بال|وال|لل|و|ب)?طول(?:ها|ه|و)?$|^length$/ }
export type Field = keyof typeof FIELDS
const NAMES = Object.keys(FIELDS) as Field[]
export const fieldOf = (word: string): Field | undefined => NAMES.find((f) => FIELDS[f].test(word))

/** "الارتفاع 275 والعرض 90" → height 275, width 90. Only a number close behind the name belongs to it. */
export function sizesIn(request: string): Partial<Record<Field, number>> {
  const tokens = tokenize(request)
  const sizes: Partial<Record<Field, number>> = {}
  tokens.forEach((t, i) => {
    const field = fieldOf(t.n)
    if (!field) return
    for (let k = i + 1; k < Math.min(tokens.length, i + 4) && !fieldOf(tokens[k]!.n); k++) {
      const n = parseNumber(tokens, k)
      if (n) { sizes[field] = n.value; return }
    }
  })
  return sizes
}

/** The same length in millimetres, centimetres or metres. */
const same = (a: number, b: number): boolean => [0.001, 0.01, 0.1, 1, 10, 100, 1000].some((f) => Math.abs(a * f - b) < 1e-6 * Math.max(1, b))

/** Said of a size that has to be worked out: "زيد", "نص", "نفس", "ضعف", percentages. */
const RELATIVE = /^(?:و|ف)?(?:زيد|زد|زود|ارفع|كبر|كبري|نقص|انقص|قلل|نزل|صغر|قصر|خفض|ضعف|ضاعف|نفس|نفسه|مثل|زي|نص|نصف|ربع|ثلث|اكبر|اصغر|اكثر|اقل|اطول|اقصر|اعرض|بالميه|المئه|%|double|half|same|more|less)$/

/**
 * "حط الارتفاع عيني وأربعين" was misheard, and a small model makes 44 of it. When numbers were said for a field and the
 * one about to be typed is none of them, nothing is typed and the user is asked.
 */
export function unheard(tool: string, args: Record<string, unknown>, request: string): string | null {
  if (tool !== 'ui.act' || args['action'] !== 'setValue') return null
  const typed = /^(\d+(?:[.,]\d+)?)(?:\s*\S{1,10})?$/.exec(String(args['value'] ?? '').trim())?.[1]
  const into = tokenize(String(args['label'] ?? '')).map((t) => fieldOf(t.n)).find(Boolean)
  if (!typed || !into) return null
  const tokens = tokenize(request)
  if (!tokens.some((t) => fieldOf(t.n) === into) || tokens.some((t) => RELATIVE.test(t.n))) return null
  // "عيني وأربعين": what is left of a number still tells that one was said.
  const loose = tokens.map((t) => ({ ...t, n: t.n.replace(/^و(?=.)/, '') }))
  const said = [tokens, loose].flatMap((list) => list.flatMap((_, i) => parseNumber(list, i)?.value ?? []))
  return !said.length || said.some((n) => same(Number(typed.replace(',', '.')), n)) ? null : `The user did not say ${typed}. The number for the ${into} was not heard clearly, so nothing was typed. Do not guess and do not press OK: ask the user in one short sentence which ${into} is wanted.`
}

/** Why this call would put a number where the user did not want it, for the model to read; null when nothing is wrong. */
export function wrongField(tool: string, args: Record<string, unknown>, request: string): string | null {
  const typed = String(args['value'] ?? args['text'] ?? '').trim()
  if (!/^\d+(?:[.,]\d+)?$/.test(typed)) return null
  const value = Number(typed.replace(',', '.'))
  const sizes = sizesIn(request)
  const wanted = NAMES.filter((f) => sizes[f] !== undefined && same(value, sizes[f]!))
  if (!wanted.length) return null
  if (tool === 'input.type') return `${typed} is the ${wanted.join(' and ')}. Nothing was typed, because it is not known which field has the cursor. Use ui_act with setValue on the field labelled ${wanted[0]}; read the window with ui_read if you do not have its id.`
  if (tool !== 'ui.act' || args['action'] !== 'setValue') return null
  const into = tokenize(String(args['label'] ?? '')).map((t) => fieldOf(t.n)).find(Boolean)
  return into && !wanted.includes(into) ? `The user said ${wanted[0]} ${sizes[wanted[0]!]}, but this field is the ${into}. Nothing was changed. Set the field labelled ${wanted[0]} instead.` : null
}
