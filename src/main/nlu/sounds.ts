/**
 * Names compared by how they sound, across Arabic and Latin script. Recognisers write "PolyBoard" as "Bully Board",
 * "بليبارد" or "polly bored": the consonants survive in order, vowels and the exact member of a sound family do not.
 */
import { normalize } from './normalize'

export interface NameCandidate { name: string; aliases?: readonly string[] }
export interface NameMatch {
  name: string
  /** Position in the list of candidates. */
  index: number
  /** 0..1, how alike the two sound. */
  score: number
  /** Distance to the best candidate with another name. */
  margin: number
  /** Close enough, and far enough from every other candidate, to act on without asking. */
  sure: boolean
}

/** The shorter a name, the more ordinary words resemble it ("كنبة" and Canva), so it must fit better. */
const SURE = { score: 0.8, short: 0.9, margin: 0.12 }
const MAYBE = { score: 0.62, margin: 0.04 }

/**
 * One letter per sound. Consonants are capitals: P b/p, F f/v, T, D, S s/z/th, X sh/ch, J, K k/g/q, L, R, M, N, H, G gh/kh.
 * Vowels are small: a, i, u.
 */
const ARABIC: Record<string, string> = {
  ب: 'P', ف: 'F', ت: 'T', ط: 'T', د: 'D', ض: 'D', س: 'S', ص: 'S', ز: 'S', ذ: 'S', ظ: 'S', ث: 'S', ش: 'X', ج: 'J', ق: 'K', ك: 'K', غ: 'G', خ: 'G',
  ل: 'L', ر: 'R', م: 'M', ن: 'N', ه: 'H', ح: 'H', ع: 'a', ا: 'a', و: 'u', ي: 'i'
}
const LATIN: [RegExp, string][] = [
  [/^(?:tch|sch|sh|ch)/, 'X'], [/^ph/, 'F'], [/^th/, 'S'], [/^(?:ck|qu|kh|gh)/, 'K'], [/^wh/, 'u'], [/^dge/, 'J'], [/^c(?=[eiy])/, 'S'], [/^g(?=[eiy])/, 'J'], [/^x/, 'KS'],
  [/^[bp]/, 'P'], [/^[fv]/, 'F'], [/^t/, 'T'], [/^d/, 'D'], [/^[sz]/, 'S'], [/^j/, 'J'], [/^[ckqg]/, 'K'], [/^l/, 'L'], [/^r/, 'R'], [/^m/, 'M'], [/^n/, 'N'], [/^h/, 'H'],
  [/^a/, 'a'], [/^[eiy]/, 'i'], [/^[ouw]/, 'u']
]
/** Digits are said as words, and "3ds" or "365" must not vanish. */
const DIGIT = /^\d+/

/** The word as a string of sounds: doubled sounds are one, an ending -e in English is silent, the Arabic article says nothing. */
export function soundsOf(text: string): string {
  let out = ''
  const words = normalize(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ')
  for (const [at, word] of words.entries()) {
    let rest = /^[a-z]{4,}e$/.test(word) ? word.slice(0, -1) : word.replace(/^(?:ال|لل)(?=[\u0621-\u064a]{2})/, '')
    // The ending of a feminine Arabic noun is a vowel, and a t in front of another word: "مواقية الصلاة" is heard for "مواقيت الصلاة".
    if (/^[\u0621-\u064a]{3,}ه$/.test(rest)) rest = `${rest.slice(0, -1)}${at < words.length - 1 ? 'ت' : 'ا'}`
    while (rest) {
      const digit = DIGIT.exec(rest)
      if (digit) { out += digit[0]; rest = rest.slice(digit[0].length); continue }
      const arabic = ARABIC[rest[0]!]
      if (arabic) { out += arabic; rest = rest.slice(1); continue }
      const latin = LATIN.find(([pattern]) => pattern.test(rest))
      if (latin) { out += latin[1]; rest = rest.slice(latin[0].exec(rest)![0].length); continue }
      rest = rest.slice(1)
    }
  }
  return out.replace(/([A-Za-z])\1+/g, '$1')
}
const consonants = (sounds: string): string => sounds.replace(/[a-z]/g, '').replace(/([A-Z])\1+/g, '$1')

/** Sounds that recognisers and speakers mix up, with what the mix-up costs; every other pair costs 1. */
const NEAR = new Map<string, number>()
for (const [pairs, cost] of [['PF JK JX KG KH GH', 0.45], ['TD SX TS DS JS MN LR', 0.55], ['TX LN', 0.7], ['iu ai au', 0.4]] as const) {
  for (const pair of pairs.split(' ')) { NEAR.set(pair, cost); NEAR.set(pair[1]! + pair[0]!, cost) }
}
/** An h is often not heard at all, and neither is the r of "board". */
const dropCost = (sound: string): number => (sound === 'H' ? 0.4 : sound === 'R' ? 0.7 : /[a-z]/.test(sound) ? 0.5 : 1)

function distance(a: string, b: string): number {
  let row = [0]
  for (const s of b) row.push(row.at(-1)! + dropCost(s))
  for (const x of a) {
    const next = [row[0]! + dropCost(x)]
    for (let j = 0; j < b.length; j++) {
      const y = b[j]!
      next.push(Math.min(row[j]! + (x === y ? 0 : NEAR.get(x + y) ?? 1), row[j + 1]! + dropCost(x), next[j]! + dropCost(y)))
    }
    row = next
  }
  return row.at(-1)!
}
const weight = (sounds: string): number => { let n = 0; for (const s of sounds) n += dropCost(s); return n }
const alike = (a: string, b: string): number => (a || b ? Math.max(0, 1 - distance(a, b) / Math.max(weight(a), weight(b))) : 0)

interface Heard { plain: string; whole: string; bones: string }
const hear = (text: string): Heard => { const whole = soundsOf(text); return { plain: normalize(text), whole, bones: consonants(whole) } }

function similarity(a: Heard, b: Heard): number {
  if (!a.whole || !b.whole) return 0
  if (a.plain === b.plain) return 1
  const short = Math.min(a.bones.length, b.bones.length)
  const bones = alike(a.bones, b.bones)
  const whole = alike(a.whole, b.whole)
  // With one or two consonants half the dictionary fits, so the vowels must agree as well.
  if (short < 3) return Math.min(bones, whole) * (short < 2 ? 0.8 : 0.9)
  return Math.min(0.98, 0.75 * bones + 0.25 * whole)
}

/** 0..1: how alike two names or words sound. */
export const soundsLike = (a: string, b: string): number => similarity(hear(a), hear(b))

/** "PolyBoard 7.09a – Pro" and "Microsoft Word" are said as "PolyBoard" and "Word". */
const spoken = (name: string): string => name.replace(/\s+[-–—|(].*$/, '').replace(/\s+v?\d+(?:\.\d+)+\w*$/i, '').replace(/^(?:microsoft|adobe|autodesk) (?=\S)/i, '')
const cache = new Map<string, Heard>()
function heardName(name: string): Heard {
  let h = cache.get(name)
  if (!h) {
    if (cache.size > 4000) cache.clear()
    cache.set(name, (h = hear(name)))
  }
  return h
}

/** The candidate that sounds most like what was heard. null: nothing does. */
export function bestName(heard: string, candidates: readonly (string | NameCandidate)[]): NameMatch | null {
  const said = hear(heard)
  if (said.bones.length < 1) return null
  const best = new Map<string, { name: string; index: number; score: number }>()
  candidates.forEach((candidate, index) => {
    const { name, aliases = [] } = typeof candidate === 'string' ? { name: candidate } : candidate
    let score = 0
    for (const alias of new Set([name, spoken(name), ...aliases])) score = Math.max(score, similarity(said, heardName(alias)))
    // The same program listed twice, or in two versions, is no rival of itself.
    const key = normalize(spoken(name))
    if (score > (best.get(key)?.score ?? 0)) best.set(key, { name, index, score })
  })
  const [first, second] = [...best.values()].sort((a, b) => b.score - a.score || a.index - b.index)
  if (!first || first.score < MAYBE.score) return null
  const margin = first.score - (second?.score ?? 0)
  if (margin < MAYBE.margin && first.score < 1) return null
  const enough = said.bones.length > 3 ? SURE.score : SURE.short
  return { ...first, margin, sure: first.score === 1 || (said.bones.length >= 3 && first.score >= enough && margin >= SURE.margin) }
}
