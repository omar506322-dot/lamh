/** Text folding shared by the Windows, file and browser tools, and the wrapper around everything read from a screen. */

const LETTERS: Record<string, string> = { أ: 'ا', إ: 'ا', آ: 'ا', ٱ: 'ا', ى: 'ي', ئ: 'ي', ؤ: 'و', ة: 'ه', ـ: '' }

/** Case, diacritics, invisible marks and the Arabic spelling variants people mix freely all compare equal. */
export function fold(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u064b-\u065f\u0670\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff&]/g, '')
    .replace(/[أإآٱىئؤةـ]/g, (c) => LETTERS[c]!)
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/** Letters that differ, up to `most`. */
export function distance(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]!
}

export const words = (text: string): string[] => fold(text).split(/[^\p{L}\p{N}'’]+/u).filter(Boolean)

export const quote = (text: string, max = 60): string => `«${text.length > max ? `${text.slice(0, max)}…` : text}»`

/**
 * Whatever comes from a window, a file or a web page reaches the model inside this envelope. The closing tag cannot be
 * forged from inside.
 */
export function untrusted(source: string, content: string): string {
  const attribute = source.replace(/["<>\r\n]/g, ' ').slice(0, 200)
  return `<untrusted source="${attribute}">\n${content.replace(/<(\/?)untrusted/gi, '‹$1untrusted')}\n</untrusted>`
}
