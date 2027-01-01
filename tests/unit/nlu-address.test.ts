import { describe, expect, it } from 'vitest'
import lines from '../corpus/addressing.json'
import heldOut from '../corpus/addressing-held-out.json'
import { addressee, type Situation } from '../../src/main/nlu/address'

const wrong = (list: string[], expected: boolean, s: Situation = {}) =>
  list.map((text) => ({ text, ...addressee(text, s) })).filter((r) => r.addressed !== expected).map((r) => `${r.text} → ${r.why}`)

describe('is it said to LAMH', () => {
  it(`takes ${lines.to.length} requests and questions`, () => {
    expect(lines.to.length).toBeGreaterThanOrEqual(60)
    expect(wrong(lines.to, true)).toEqual([])
  })
  it(`leaves ${lines.away.length} lines of videos, songs and other people alone`, () => {
    expect(lines.away.length).toBeGreaterThanOrEqual(60)
    expect(wrong(lines.away, false)).toEqual([])
  })
  it('stays right on lines written after the rules (at first 82 % of requests and 94 % of the rest)', () => {
    const missed = wrong(heldOut.to, true)
    const taken = wrong(heldOut.away, false)
    expect(missed.length / heldOut.to.length, missed.join('\n')).toBeLessThan(0.05)
    expect(taken.length / heldOut.away.length, taken.join('\n')).toBeLessThan(0.05)
  })
  it('wants a name or something concrete while the PC plays sound', () => {
    expect(wrong(lines.loud.to, true, { pcSound: 0.3 })).toEqual([])
    expect(wrong([...lines.loud.away, ...lines.away], false, { pcSound: 0.3 })).toEqual([])
  })
  it('understands short remarks about what was just done, not a video that goes on', () => {
    expect(wrong(lines.followUp.to, true, { followUp: true })).toEqual([])
    expect(wrong(lines.followUp.away, false, { followUp: true })).toEqual([])
  })
  it('takes a short answer to its own question', () => {
    expect(wrong(['PolyBoard', 'الأول', 'خشب جوز', 'ستين سانتي', 'على سطح المكتب', 'أحمر'], true, { asked: true })).toEqual([])
    expect(wrong(['PolyBoard', 'الأول', 'خشب جوز'], false)).toEqual(['PolyBoard → request'])
  })
  it('knows a cabinet door from the door of the room', () => {
    expect(addressee('افتح الباب', { activeApp: 'PolyBoard 7.09a' }).addressed).toBe(true)
    expect(addressee('افتح الباب', { activeApp: 'Google Chrome' }).addressed).toBe(false)
  })
})
