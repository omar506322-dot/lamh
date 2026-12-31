/** Arabic normalisation and tokenisation. Every token keeps its span in the original text, so slots can be cut verbatim. */

const CHAR: Record<string, string> = {
  أ: 'ا', إ: 'ا', آ: 'ا', ٱ: 'ا', ى: 'ي', ئ: 'ي', ؤ: 'و', ة: 'ه', ء: '', ـ: '',
  // Persian / Gulf / Egyptian letters used when dialect is written phonetically.
  گ: 'ق', ک: 'ك', چ: 'ك', پ: 'ب', ڤ: 'ف', ڨ: 'ق', ژ: 'ج', ی: 'ي', ې: 'ي', ھ: 'ه', ہ: 'ه', ە: 'ه', ۀ: 'ه', ۃ: 'ه',
  '،': ',', '؛': ';', '؟': '?', '٫': '.', '٬': '', '…': '.', '“': '"', '”': '"', '«': '"', '»': '"', '„': '"', '’': "'", '‘': "'"
}
// Harakat, superscript alef, Quranic marks, bidi controls, zero-width characters.
const DROP = /[\u064b-\u065f\u0670\u0610-\u061a\u06d6-\u06ed\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/

/** `map[i]` is the index in the original string of character i of the normalised text. */
export function normalizeWithMap(input: string): { text: string; map: number[] } {
  let text = ''
  const map: number[] = []
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (DROP.test(ch)) continue
    const code = ch.charCodeAt(0)
    let out: string
    if (code >= 0x0660 && code <= 0x0669) out = String(code - 0x0660)
    else if (code >= 0x06f0 && code <= 0x06f9) out = String(code - 0x06f0)
    else out = Object.hasOwn(CHAR, ch) ? CHAR[ch]! : ch.toLowerCase()
    for (const c of out) {
      text += c
      map.push(i)
    }
  }
  return { text, map }
}

export const normalize = (input: string): string => normalizeWithMap(input).text.replace(/\s+/g, ' ').trim()

export interface Token {
  /** Normalised form. */
  n: string
  /** Exactly as written. */
  raw: string
  start: number
  end: number
  punct: boolean
  /** Inside quotation marks: may fill a slot, never acts as a command word. */
  quoted: boolean
}

const TOKEN = new RegExp(
  [
    String.raw`[a-z]:\\[^\s,;"?]+`,
    String.raw`https?:\/\/[^\s,;"]+`,
    String.raw`[\u0621-\u064aa-z0-9_-]+(?:\.[a-z][a-z0-9_-]*)+(?:\/[^\s,;"?]*)?`,
    String.raw`\d+(?:\.\d+)?`,
    String.raw`[a-z]+(?:'[a-z]+)?[a-z0-9_+#-]*`,
    String.raw`[\u0621-\u064a]+`,
    String.raw`[,;.?!":\n%]`
  ].join('|'),
  'g'
)

export function tokenize(input: string): Token[] {
  const { text, map } = normalizeWithMap(input)
  const tokens: Token[] = []
  let quoted = false
  for (const m of text.matchAll(TOKEN)) {
    const start = map[m.index]!
    const end = map[m.index + m[0].length - 1]! + 1
    const punct = /^[,;.?!":\n]$/.test(m[0])
    if (m[0] === '"') {
      quoted = !quoted
      continue
    }
    // "وقففففف" is "وقف"; doubled letters are kept because they can be real.
    const n = punct ? m[0] : m[0].replace(/([\u0621-\u064a])\1{2,}/g, '$1').replace("'", '')
    tokens.push({ n, raw: input.slice(start, end), start, end, punct, quoted })
  }
  return tokens
}

export interface Forms { stem: string; conj: boolean; prep: string; def: boolean }

/** Every way of reading a word as clitics + stem, least stripped first: و/ف (and), ب/ل/ع/ك (prepositions), ال, هال, عال. */
export function nounForms(n: string): Forms[] {
  const out: Forms[] = [{ stem: n, conj: false, prep: '', def: false }]
  if (!/^[\u0621-\u064a]/.test(n)) return out
  const add = (stem: string, conj: boolean, prep: string, def: boolean) => {
    if (stem.length >= 2) out.push({ stem, conj, prep, def })
  }
  const strip = (w: string, conj: boolean) => {
    if (w.startsWith('ال')) add(w.slice(2), conj, '', true)
    if (w.startsWith('هال')) add(w.slice(3), conj, '', true)
    if (w.startsWith('لل')) add(w.slice(2), conj, 'ل', true)
    if (/^[بعك]ال/.test(w)) add(w.slice(3), conj, w[0]!, true)
    if (/^[بلعك]/.test(w)) add(w.slice(1), conj, w[0]!, false)
  }
  strip(n, false)
  if (/^[وف]/.test(n)) {
    add(n.slice(1), true, '', false)
    strip(n.slice(1), true)
  }
  // Attached possessive last: "أرجلها", "لونه".
  for (const f of [...out]) {
    const m = /^(.{2,}?)(ها|هم|ه)$/.exec(f.stem)
    if (m) out.push({ ...f, stem: m[1]! })
  }
  return out
}

const UNITS: Record<string, number> = {}
const put = (value: number, words: string) => { for (const w of words.split(' ')) UNITS[normalize(w)] = value }
put(0, 'صفر'); put(1, 'واحد واحدة وحدة one'); put(2, 'اثنين اتنين ثنين تنين two'); put(3, 'ثلاثة تلاتة ثلاث تلات three')
put(4, 'أربعة أربع four'); put(5, 'خمسة خمس five'); put(6, 'ستة ست six'); put(7, 'سبعة سبع seven'); put(8, 'ثمانية تمانية ثمان تمن eight')
put(9, 'تسعة تسع nine'); put(10, 'عشرة عشر ten'); put(12, 'اثناعشر اطنعش twelve'); put(15, 'خمسطعش خمستاشر fifteen'); put(20, 'عشرين twenty'); put(30, 'ثلاثين تلاتين thirty')
put(40, 'أربعين forty'); put(45, 'خمسةوأربعين'); put(50, 'خمسين fifty'); put(60, 'ستين sixty'); put(70, 'سبعين seventy'); put(80, 'ثمانين تمانين eighty')
put(90, 'تسعين ninety'); put(100, 'مية مئة ميه hundred'); put(1000, 'ألف thousand'); put(0.5, 'نص نصف half'); put(0.25, 'ربع quarter')

/** Reads "45", "خمسة وأربعين", "متر ونص"-style numbers starting at token i. */
export function parseNumber(tokens: readonly Token[], i: number, end = tokens.length): { value: number; len: number } | null {
  const first = tokens[i]
  if (!first || i >= end) return null
  const read = (n: string): number | undefined => (/^\d+(\.\d+)?$/.test(n) ? Number(n) : Object.hasOwn(UNITS, n) ? UNITS[n] : undefined)
  const value = read(first.n)
  if (value === undefined) return null
  const next = i + 1 < end ? tokens[i + 1] : undefined
  if (next?.n.startsWith('و')) {
    const add = read(next.n.slice(1))
    if (add !== undefined && (add < 1 || (add > value && add >= 20 && value < 10))) return { value: value + add, len: 2 }
    if (add !== undefined && value >= 100 && add < value) return { value: value + add, len: 2 }
  }
  return { value, len: 1 }
}
