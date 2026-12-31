/** Pure text rules shared by the local pipeline and the cloud clients. No I/O, no runtime dependencies. */

const DIACRITICS = /[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed\u0640]/g

/** Folds spelling variants so two transcripts of the same words compare equal. */
export function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .replace(DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/ة/g, 'ه')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export const words = (text: string): string[] => normalize(text).split(' ').filter(Boolean)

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

// ───────────────────────────── Whisper hallucinations ─────────────────────────────

/** Credits and outros learnt from subtitles. Nobody says these to an assistant, so they are dropped outright. */
const CREDITS = [
  /اشتركو?ا? (في|ب) ?(ال)?قنا/,
  /لا تنسوا? (الاشتراك|الايك)/,
  /ترجمه (نانسي|و ?تدقيق|قناه)/,
  /نانسي قنقر/,
  /^(تمت )?(ال)?ترجمه$/,
  /شكرا (لكم )?(علي |ل)?(ال|ل)?مشاهد/,
  /subtitles? by|subtitled by|captions? by|amara org|translated by/,
  /thanks? (you )?for watching|please subscribe|like and subscribe|see you in the next video/
]

/** Real sentences that Whisper also invents from silence: believed only when the audio supports them. */
const FILLER = new Set(['شكرا', 'شكرا لكم', 'شكرا لك', 'السلام عليكم', 'thank you', 'thanks', 'you', 'bye', 'okay', 'ok', 'so', 'the end', 'نعم', 'ا', 'اه', 'الي اللقاء', 'مع السلامه', 'موسيقي', 'music'])

export interface SttSegment {
  text: string
  noSpeechProb: number
  avgLogprob: number
  /** 0..1; how sure Whisper is of the segment's last word. */
  lastWordProb?: number
}
export interface SttQuality {
  /** Milliseconds the voice detector counted as speech. */
  voicedMs: number
  /** RMS of the voiced part, 0..1. */
  rms: number
}
export type Verdict = { ok: true; text: string } | { ok: false; reason: 'empty' | 'credits' | 'silence' | 'loop' }

/**
 * With a shortened audio context Whisper may finish the sentence and start it again. A whole text that is one
 * phrase repeated is cut back to a single phrase, but only when it is too fast to have been spoken.
 */
export function collapseLoop(text: string, voicedMs: number): { text: string; looped: boolean } {
  const raw = text.split(/\s+/).filter(Boolean)
  const w = raw.map((x) => normalize(x))
  if (w.length < 6 || w.length / Math.max(voicedMs / 1000, 0.3) < 5) return { text, looped: false }
  for (let p = 1; p <= w.length / 2; p++) {
    let same = 0
    for (let i = p; i < w.length; i++) if (w[i] === w[i - p]) same++
    if (same / (w.length - p) >= 0.9) return { text: raw.slice(0, p).join(' '), looped: true }
  }
  return { text, looped: false }
}

export function judge(segments: SttSegment[], q: SttQuality): Verdict {
  const kept = segments.filter((s) => {
    const n = normalize(s.text)
    if (!n || /^\s*[[(♪*]/.test(s.text)) return false
    return !(s.noSpeechProb > 0.6 && s.avgLogprob < -0.7)
  })
  const text = kept.map((s) => s.text.trim()).join(' ').replace(/\ufffd/g, '').replace(/\s+/g, ' ').trim()
  const n = normalize(text)
  if (!n) return { ok: false, reason: 'empty' }
  if (CREDITS.some((re) => re.test(n))) return { ok: false, reason: 'credits' }
  const confidence = Math.min(...kept.map((s) => s.avgLogprob))
  if (FILLER.has(n) && (q.voicedMs < 250 || q.rms < 0.004 || confidence < -0.8)) return { ok: false, reason: 'silence' }
  const c = collapseLoop(text, q.voicedMs)
  // A single word on a loop carries no meaning; a repeated phrase was at least heard once.
  if (c.looped && (words(c.text).length < 2 || confidence < -1)) return { ok: false, reason: 'loop' }
  if (words(c.text).length / Math.max(q.voicedMs / 1000, 0.3) > 9) return { ok: false, reason: 'loop' }
  return { ok: true, text: c.text }
}

// ───────────────────────────── Turn taking ─────────────────────────────

const OPEN_ENDINGS = new Set(
  'و ثم او في من الي علي عن مع لون عشان علشان لان لانه اللي الي يعني بس لو اذا كان ان انه اه ام امم اممم ايه طيب هذا هذي ذي the a and to of with then um uh in on for'.split(' ')
)

/** Commands and wishes that ask "what?" when nothing follows: "افتح…". Words such as "كبر" or "وقف" can stand alone. */
const OPEN_VERBS = new Set(
  'افتح افتحلي شغل شغلي احذف اعمل اعملي سوي سويلي ضيف اضف حط حطلي خلي خليها خليه ابحث دور اكتب اكتبلي غير انقل انسخ ارسل ابعت بدي ابغي ابي اريد عايز ممكن لازم open make add create put write search'.split(' ')
)

/** True when the words so far cannot end a sentence, e.g. "افتح بلندر و…", so the pause is hesitation. */
export function looksUnfinished(text: string): boolean {
  const last = words(text).at(-1)
  return last !== undefined && (OPEN_ENDINGS.has(last) || OPEN_VERBS.has(last))
}

const STOP_WORDS = new Set('وقف اوقف توقف قف استني انتظر لحظه خلاص بس الغي الغ كنسل لا اسكت stop wait cancel no pause'.split(' '))

/** An interruption must never be mistaken for echo, whatever the assistant was saying. */
export const isInterruption = (text: string): boolean => words(text).some((w) => STOP_WORDS.has(w))

/** Share of the heard words that the assistant itself said, in the same order (0..1). */
export function echoSimilarity(heard: string, spoken: string): number {
  const h = words(heard)
  const s = words(spoken)
  if (!h.length || !s.length) return 0
  let row = new Array<number>(s.length + 1).fill(0)
  for (const a of h) {
    const next = [0]
    for (let j = 1; j <= s.length; j++) next[j] = a === s[j - 1] ? row[j - 1]! + 1 : Math.max(row[j]!, next[j - 1]!)
    row = next
  }
  return row[s.length]! / h.length
}

// ───────────────────────────── Sentences ─────────────────────────────

/**
 * Cuts a stream of text into speakable pieces. The first piece may end at a comma so the voice starts early;
 * later pieces are whole sentences, which sound more natural.
 */
export class SentenceStream {
  private buffer = ''
  private first = true

  push(delta: string): string[] {
    this.buffer += delta
    const out: string[] = []
    for (let cut = this.cut(); cut > 0; cut = this.cut()) {
      const piece = this.buffer.slice(0, cut).trim()
      this.buffer = this.buffer.slice(cut)
      if (/[\p{L}\p{N}]/u.test(piece)) {
        out.push(piece)
        this.first = false
      }
    }
    return out
  }

  flush(): string[] {
    const rest = this.buffer.trim()
    this.buffer = ''
    this.first = true
    return /[\p{L}\p{N}]/u.test(rest) ? [rest] : []
  }

  private cut(): number {
    const b = this.buffer
    for (let i = 0; i < b.length; i++) {
      const c = b[i]!
      if (c === '\n' || c === '؟' || c === '!' || c === '؛') return i + 1
      // "5.3" and "file.txt" are not sentence ends; wait for the next character before deciding.
      if ((c === '.' || c === '?' || c === '…') && i + 1 < b.length && /\s/.test(b[i + 1]!)) return i + 1
      if (this.first && (c === '،' || c === ',' || c === ':') && i >= 12 && i + 1 < b.length && /\s/.test(b[i + 1]!)) return i + 1
      if (i >= 180 && /\s/.test(c)) return i + 1
    }
    return 0
  }
}
