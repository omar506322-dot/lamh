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
function normalizeWithMap(input: string): { text: string; map: number[] } {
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

interface Forms { stem: string; conj: boolean; prep: string; def: boolean }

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

// ── Numbers as people say them: "ميتين وخمسة وسبعين", "ألف وسبعمية", "خمسة عشر", "متر ونص" ──

const table = (rows: [number, string][]): Map<string, number> => new Map(rows.flatMap(([value, words]) => words.split(' ').map((w) => [normalize(w), value] as [string, number])))
const ONES = table([
  [1, 'واحد واحدة وحدة one'], [2, 'اثنين اتنين ثنين تنين اثنان اثنتين two'], [3, 'ثلاثة تلاتة ثلاث تلات three'], [4, 'أربعة أربع four'], [5, 'خمسة خمس five'],
  [6, 'ستة ست six'], [7, 'سبعة سبع seven'], [8, 'ثمانية تمانية ثمان تمن ثماني تمان eight'], [9, 'تسعة تسع nine']
])
const TEENS = table([
  [0, 'صفر'], [10, 'عشرة عشر ten'], [11, 'حداعش احداعش احدعش حدعش حداشر eleven'], [12, 'اثناعشر اطنعش اتناعش اثنعش اثناعش تناعش اتناشر twelve'], [13, 'ثلطعش تلتعش ثلاثطعش تلاتعش ثلتعش تلطعش تلتاشر thirteen'],
  [14, 'اربعطعش اربعتعش اربعتاشر fourteen'], [15, 'خمسطعش خمستعش خمستاشر fifteen'], [16, 'سطعش ستعش ستاشر sixteen'], [17, 'سبعطعش سبعتعش سبعتاشر seventeen'],
  [18, 'ثمنطعش تمنتعش ثمانطعش تمانتعش ثمنتعش تمنطعش تمنتاشر eighteen'], [19, 'تسعطعش تسعتعش تسعتاشر nineteen'], [45, 'خمسةوأربعين']
])
const TENS = table([
  [20, 'عشرين عشرون twenty'], [30, 'ثلاثين تلاتين ثلاثون thirty'], [40, 'أربعين أربعون forty'], [50, 'خمسين خمسون fifty'], [60, 'ستين ستون sixty'],
  [70, 'سبعين سبعون seventy'], [80, 'ثمانين تمانين ثمانون eighty'], [90, 'تسعين تسعون ninety']
])
const HUNDRED = ['مية', 'ميه', 'مئة', 'مائة', 'ميت', 'مئه']
const HUNDREDS = table([
  [100, `${HUNDRED.join(' ')} hundred`], [200, 'ميتين مئتين مائتين مئتان مائتان'],
  ...([[3, 'ثلاث تلات ثلث تلت ثلاثة'], [4, 'اربع ربع اربعة'], [5, 'خمس خمسة'], [6, 'ست ستة'], [7, 'سبع سبعة'], [8, 'ثمان تمان ثمن تمن ثماني'], [9, 'تسع تسعة']] as const).map(([n, stems]): [number, string] => [n * 100, stems.split(' ').flatMap((s) => HUNDRED.map((h) => s + h)).join(' ')])
])
const THOUSAND = table([[1000, 'ألف الاف آلاف تالاف thousand'], [2000, 'ألفين ألفان']])
const PARTS = table([[0.5, 'نص نصف half'], [0.25, 'ربع quarter'], [1 / 3, 'ثلث']])

/** Reads "45", "خمسة وأربعين", "ميتين وخمسة وسبعين", "متر ونص"-style numbers starting at token i. */
export function parseNumber(tokens: readonly Token[], i: number, end = tokens.length): { value: number; len: number } | null {
  type Read = { value: number; at: number } | null
  const word = (k: number): string => (k < end ? tokens[k]!.n : '')
  const digits = (n: string): number | undefined => (/^\d+(\.\d+)?$/.test(n) ? Number(n) : undefined)
  /** After an "and", which is written onto the next word or, by some recognisers, on its own. */
  const joined = (k: number, read: (n: string, k: number) => Read): Read => {
    const n = word(k)
    if (n === 'و') return read(word(k + 1), k + 1)
    return /^و./.test(n) ? read(n.slice(1), k) : null
  }
  const tens = (n: string, k: number): Read => (TENS.has(n) ? { value: TENS.get(n)!, at: k + 1 } : null)
  const upTo99 = (n: string, k: number): Read => {
    const one = ONES.get(n) ?? (/^عشره?$/.test(word(k + 1)) ? ({ احد: 1, احدي: 1, اثنا: 2, اثني: 2, اثنتا: 2, اثنتي: 2 } as Record<string, number>)[n] : undefined)
    if (one !== undefined) {
      if (/^عشره?$/.test(word(k + 1))) return { value: 10 + one, at: k + 2 }
      const more = joined(k + 1, tens)
      return more ? { value: one + more.value, at: more.at } : { value: one, at: k + 1 }
    }
    const teen = TEENS.get(n)
    return teen !== undefined ? { value: teen, at: k + 1 } : tens(n, k)
  }
  const upTo999 = (n: string, k: number): Read => {
    let hundreds: Read = HUNDREDS.has(n) ? { value: HUNDREDS.get(n)!, at: k + 1 } : null
    // "ثلاث مية" in two words.
    const one = ONES.get(n)
    if (!hundreds && one !== undefined && one > 2 && HUNDREDS.get(word(k + 1)) === 100) hundreds = { value: one * 100, at: k + 2 }
    if (!hundreds) return upTo99(n, k)
    // "مئتين خمسة وسبعين": the "and" is often swallowed, and what follows is no number of things.
    const plain = upTo99(word(hundreds.at), hundreds.at)
    const more = joined(hundreds.at, upTo99) ?? (plain && plain.value >= 20 ? plain : null)
    return more ? { value: hundreds.value + more.value, at: more.at } : hundreds
  }
  const whole = (n: string, k: number): Read => {
    const written = digits(n)
    let front: Read = written === undefined ? upTo999(n, k) : { value: written, at: k + 1 }
    if (THOUSAND.has(n)) front = { value: THOUSAND.get(n)!, at: k + 1 }
    else if (front && THOUSAND.get(word(front.at)) === 1000) front = { value: front.value * 1000, at: front.at + 1 }
    else {
      // "200 وخمسين": digits and words mixed by a recogniser.
      const more = written !== undefined && written >= 100 ? joined(front!.at, upTo99) : null
      return more && more.value < written! ? { value: written! + more.value, at: more.at } : front
    }
    const more = joined(front.at, upTo999)
    return more ? { value: front.value + more.value, at: more.at } : front
  }
  const first = word(i)
  if (!first) return null
  // "لتسعين", "بمية", "الستين": only for numbers that are no other word once the letter is gone.
  const bare = /^(?:ال|[بل])./.test(first) ? whole(first.replace(/^(?:ال|[بل])/, ''), i) : null
  let found: Read = PARTS.has(first) ? { value: PARTS.get(first)!, at: i + 1 } : whole(first, i) ?? (bare && bare.value >= 10 ? bare : null)
  if (!found) return null
  const part = found.value >= 1 ? joined(found.at, (n, k) => (PARTS.has(n) ? { value: PARTS.get(n)!, at: k + 1 } : null)) : null
  if (part) found = { value: found.value + part.value, at: part.at }
  else if (/^(?:فاصله|point)$/.test(word(found.at))) {
    const decimals = digits(word(found.at + 1)) ?? upTo99(word(found.at + 1), found.at + 1)?.value
    const to = digits(word(found.at + 1)) !== undefined ? found.at + 2 : upTo99(word(found.at + 1), found.at + 1)?.at
    if (decimals !== undefined && to) found = { value: Number(`${found.value}.${decimals}`), at: to }
  }
  return { value: found.value, len: found.at - i }
}
