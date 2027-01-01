import { words } from '../../src/main/voice/text'

/** Word error rate: edit distance over reference length. */
export function wordErrorRate(reference: string, hypothesis: string): number {
  const r = words(reference)
  const h = words(hypothesis)
  if (!r.length) return h.length ? 1 : 0
  let row = h.map((_, i) => i + 1)
  row.unshift(0)
  for (let i = 1; i <= r.length; i++) {
    const next = [i]
    for (let j = 1; j <= h.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (r[i - 1] === h[j - 1] ? 0 : 1))
    }
    row = next
  }
  return row[h.length]! / r.length
}
