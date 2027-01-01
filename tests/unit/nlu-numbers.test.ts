import { describe, expect, it } from 'vitest'
import { integerToArabic } from '../../src/main/voice/speakable'
import { parseNumber, tokenize } from '../../src/main/nlu/normalize'
import { sizesIn } from '../../src/main/brain/field'

const read = (text: string) => { const t = tokenize(text); const n = parseNumber(t, 0); return n && n.len === t.length ? n.value : null }

describe('numbers as they are said', () => {
  it.each([
    ['ميتين وخمسة وسبعين', 275], ['مئتين وخمسة وسبعين', 275], ['مئتين و خمسة و سبعين', 275], ['مية وعشرين', 120], ['مئة وعشرين', 120], ['ميتين', 200],
    ['سبعمية وعشرين', 720], ['سبعمائة وعشرين', 720], ['خمسمئة وستين', 560], ['تلتمية وخمسين', 350], ['ثلاث مية', 300], ['ربعمية', 400], ['ثمنمية', 800],
    ['ألفين وأربعمئة', 2400], ['ألف ومئتين', 1200], ['ألف وسبعمية وخمسة وأربعين', 1745], ['ثلاثة آلاف وخمسمئة', 3500], ['3 ألف', 3000], ['عشرين ألف', 20000],
    ['خمسطعش', 15], ['خمسة عشر', 15], ['ثلطعش', 13], ['سطعش', 16], ['واحد وعشرين', 21], ['تسعين', 90], ['تسعون', 90], ['لتسعين', 90], ['الستين', 60], ['بمية', 100],
    ['تسعين فاصلة خمسة', 90.5], ['متر', null], ['اثنين ونص', 2.5], ['ميتين ونص', 200.5], ['نص', 0.5], ['275', 275], ['لست', null], ['ستة', 6], ['ثلاثة وخمسة', null]
  ] as [string, number | null][])('%s', (text, value) => expect(read(text)).toBe(value))

  it('everything LAMH says itself can be read back', () => {
    for (const n of [1, 7, 10, 11, 12, 18, 21, 60, 99, 100, 101, 111, 200, 241, 275, 300, 345, 720, 900, 1000, 1200, 2000, 2400, 2750, 3500, 9999]) expect([n, read(integerToArabic(n))]).toEqual([n, n])
  })
  it('the sizes of a spoken request reach their fields', () => {
    expect(sizesIn('حط الارتفاع مئتين وخمسة وسبعين والعرض تسعين.')).toEqual({ height: 275, width: 90 })
    expect(sizesIn('حط الارتفاع مئتين وواحد وأربعين والعرض ثلاثة وثمانين.')).toEqual({ height: 241, width: 83 })
    expect(sizesIn('الارتفاع سبعمائة وعشرين والعرض خمسمائة وستين')).toEqual({ height: 720, width: 560 })
  })
})
