import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceEvent } from '@shared/contracts'
import { type PlayChunk, VoicePipeline } from '../../src/main/voice/pipeline'
import { type SegmentEvent, Segmenter, WINDOW } from '../../src/main/voice/segmenter'
import type { SttResult } from '../../src/main/voice/stt'

const WINDOW_MS = 32
const loud = (level: number): Float32Array => new Float32Array(WINDOW).fill(level)

describe('Segmenter', () => {
  const feed = (s: Segmenter, n: number, level: number, speech: boolean): SegmentEvent[] => Array.from({ length: n }, () => s.push(loud(level), speech)).flat()

  it('ignores a click and keeps the sound from before the first syllable', () => {
    const s = new Segmenter()
    expect(feed(s, 1, 0.3, true)).toEqual([])
    expect(feed(s, 30, 0, false)).toEqual([])
    expect(feed(s, 2, 0.1, true)).toMatchObject([{ type: 'start', bargeIn: false }])
    // 480 ms of pre-roll plus the two windows that opened the turn.
    expect(s.turnMs).toBeGreaterThanOrEqual(480)
  })
  it('ends after the hangover, and waits longer when the sentence is open', () => {
    const run = (open: boolean): number => {
      const s = new Segmenter()
      feed(s, 10, 0.1, true)
      s.openEnded = open
      for (let i = 1; ; i++) if (feed(s, 1, 0, false).some((e) => e.type === 'end')) return i * WINDOW_MS
    }
    expect(run(false)).toBe(640)
    expect(run(true)).toBe(1408)
  })
  it('announces the first pause once', () => {
    const s = new Segmenter()
    feed(s, 10, 0.1, true)
    expect(feed(s, 12, 0, false).filter((e) => e.type === 'pause')).toHaveLength(1)
  })
  it('takes its own echo for silence and a person for a person', () => {
    const s = new Segmenter()
    s.setPlaying(true)
    expect(feed(s, 200, 0.006, true)).toEqual([])
    expect(feed(s, 5, 0.08, true)).toMatchObject([{ type: 'start', bargeIn: true }])
  })
  it('hears a short word through the closed consonants inside it', () => {
    const s = new Segmenter()
    s.setPlaying(true)
    const events = [3, -1, 2, -1, 3].flatMap((n) => feed(s, Math.abs(n), n > 0 ? 0.08 : 0.001, n > 0))
    expect(events).toMatchObject([{ type: 'start', bargeIn: true }])
  })

  describe('while another program plays', () => {
    const over = (s: Segmenter, n: number, level: number, speech: boolean): SegmentEvent[] =>
      Array.from({ length: n }, () => { s.setPcSound(0.4); return s.push(loud(level), speech) }).flat()

    it.each([0.004, 0.02, 0.06])('does not take a video for the user when it arrives at %f', (level) => {
      expect(over(new Segmenter(), 900, level, true)).toEqual([])
    })
    it.each([0.002, 0.01, 0.03])('hears the user over a video at %f, down to a short word', (level) => {
      const s = new Segmenter()
      over(s, 200, level, true)
      expect(over(s, 7, 0.12, true)).toMatchObject([{ type: 'start' }])
    })
    it.each([0, 3, 6, 12])('hears a sentence although a game makes a short sound %i windows into it', (at) => {
      const s = new Segmenter()
      s.userLevel = 0.06
      // A real voice is not equally loud all the time: its quiet parts are what the floor used to learn.
      const voice = [0.03, 0.05, 0.02, 0.07, 0.06, 0.02, 0.04, 0.08, 0.03, 0.06]
      const events = Array.from({ length: 50 }, (_, i) => { if (i >= at && i < at + 9) s.setPcSound(0.2); return s.push(loud(voice[i % 10]!), true) }).flat()
      expect(events).toMatchObject([{ type: 'start' }])
      expect(s.turnMs).toBeGreaterThan(40 * WINDOW_MS)
    })
    it('hears the first sentence of all over the music of a game', () => {
      const s = new Segmenter()
      over(s, 60, 0.01, false)
      expect([0.03, 0.05, 0.02, 0.07, 0.06, 0.04, 0.05, 0.08, 0.06, 0.06, 0.07, 0.06].flatMap((l) => over(s, 1, l, true))).toMatchObject([{ type: 'start' }])
    })
    it('ends the sentence although the video goes on talking', () => {
      const s = new Segmenter()
      over(s, 200, 0.02, true)
      over(s, 40, 0.12, true)
      const until = Array.from({ length: 60 }, () => over(s, 1, 0.02, true)).findIndex((e) => e.some((x) => x.type === 'end'))
      expect((until + 1) * WINDOW_MS).toBe(640)
    })
    it('asks for more once it has taken the video for the user, and forgets that when it is quiet', () => {
      const s = new Segmenter()
      over(s, 20, 0.001, false)
      expect(over(s, 7, 0.05, true)).toMatchObject([{ type: 'start' }])
      s.finish('stopped')
      s.wasPc(0.05)
      expect(over(s, 100, 0.06, true)).toEqual([])
      feed(s, 40, 0.001, false)
      expect(feed(s, 2, 0.03, true)).toMatchObject([{ type: 'start' }])
    })
  })
})

describe('VoicePipeline', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  function setup(o: { stt?: (n: number, samples: number) => { text: string; ms: number; last?: number }; speakReplies?: boolean; exact?: (n: number) => Promise<string | null> } = {}) {
    const events: VoiceEvent[] = []
    const played: PlayChunk[] = []
    const flushes: number[] = []
    const requests: { samples: number; signal: AbortSignal }[] = []
    const voiced: string[] = []
    let open = 0
    let asked = 0
    let most = 0
    const p = new VoicePipeline({
      detect: (w) => w[0]! > 0.02,
      stt: {
        backend: 'cuda', ready: async () => undefined, stop: () => undefined,
        transcribe(pcm, { signal }) {
          requests.push({ samples: pcm.length, signal })
          const { text, ms, last } = o.stt?.(requests.length, pcm.length) ?? { text: 'افتح بلندر', ms: 100 }
          most = Math.max(most, ++open)
          return new Promise<SttResult>((ok, fail) => {
            const t = setTimeout(() => { open--; ok({ segments: [{ text, noSpeechProb: 0, avgLogprob: -0.1, ...(last !== undefined && { lastWordProb: last }) }], ms }) }, ms)
            signal.addEventListener('abort', () => { open--; clearTimeout(t); fail(new Error('aborted')) }, { once: true })
          })
        }
      },
      tts: { warm: async (v) => void voiced.push(v), synth: async (text) => { voiced.push(text); return { pcm: new Float32Array(16000), sampleRate: 16000 } } },
      ...(o.exact && { exact: () => o.exact!(++asked) }),
      emit: (e) => events.push(e), play: (c) => played.push(c), flush: () => flushes.push(Date.now()),
      config: () => ({ language: 'ar', vocabulary: [], voice: 'supertonic:0', speed: 1, speakReplies: o.speakReplies ?? true, exact: !!o.exact })
    })
    const hear = async (ms: number, level: number): Promise<void> => {
      for (let t = 0; t < ms; t += WINDOW_MS) {
        p.pushMic(loud(level))
        await vi.advanceTimersByTimeAsync(WINDOW_MS)
      }
    }
    const of = <T extends VoiceEvent['type']>(type: T) => events.filter((e): e is Extract<VoiceEvent, { type: T }> => e.type === type)
    return { p, events, played, flushes, requests, voiced, hear, of, most: () => most, asked: () => asked }
  }

  it('sends partials while the person talks and exactly one final, one request at a time', async () => {
    const t = setup({ stt: (n) => ({ text: ['افتح', 'افتح بلندر', 'افتح بلندر وسوي طاولة'][Math.min(n, 3) - 1]!, ms: 150 }) })
    await t.hear(320, 0)
    await t.hear(2000, 0.1)
    await t.hear(1000, 0)
    expect(t.of('partial').map((e) => e.text)).toEqual(['افتح', 'افتح بلندر', 'افتح بلندر وسوي طاولة'])
    expect(t.of('final')).toMatchObject([{ text: 'افتح بلندر وسوي طاولة' }])
    expect(t.most()).toBe(1)
    // The transcript made during the first pause is the final one, so nothing is left to compute at the end.
    expect(t.of('final')[0]!.sttMs).toBeLessThan(50)
    expect(t.events[0]!.type).toBe('speech_start')
  })
  it('holds back a word that was cut in the middle until Whisper is sure of it or hears it again', async () => {
    const t = setup({ stt: (n) => ({ ...[{ text: 'افتح بل', last: 0.4 }, { text: 'افتح بلندر', last: 0.6 }, { text: 'افتح بلندر', last: 0.6 }, { text: 'افتح بلندر وسوي', last: 0.95 }][Math.min(n, 4) - 1]!, ms: 150 }) })
    await t.hear(320, 0)
    await t.hear(2000, 0.1)
    expect(t.of('partial').map((e) => e.text)).toEqual(['افتح', 'افتح بلندر', 'افتح بلندر وسوي'])
  })
  it('reports the last word at once when it was followed by a pause', async () => {
    const t = setup({ stt: () => ({ text: 'افتح بلندر', last: 0.4, ms: 150 }) })
    await t.hear(320, 0)
    await t.hear(256, 0.1)
    await t.hear(320, 0)
    expect(t.of('partial').map((e) => e.text)).toEqual(['افتح بلندر'])
    expect(t.of('final')).toHaveLength(0)
  })
  it('never touches the voice model when replies are silent, and still shows the text', async () => {
    const t = setup({ speakReplies: false })
    await expect(t.p.say('حاضر، فتحت بلندر. شو كمان؟')).resolves.toEqual({ interrupted: false })
    expect(t.voiced).toEqual([])
    expect(t.played).toEqual([])
    expect(t.of('assistant_text').at(-1)).toMatchObject({ text: 'حاضر، فتحت بلندر. شو كمان؟', done: true })
  })
  it('stops asking for partials on a slow computer but still delivers the final', async () => {
    const t = setup({ stt: () => ({ text: 'افتح بلندر', ms: 3000 }) })
    await t.hear(4500, 0.1)
    const during = t.requests.length
    await t.hear(4000, 0)
    expect(during).toBe(1)
    expect(t.of('final')).toHaveLength(1)
  })
  it('closes a cough with an empty final', async () => {
    const t = setup()
    await t.hear(320, 0)
    await t.hear(64, 0.1)
    await t.hear(1000, 0)
    expect(t.of('final')).toMatchObject([{ text: '' }])
  })
  it('falls silent when the person talks over it, and says no more of that reply', async () => {
    const t = setup()
    const said = t.p.say('الجملة الأولى هنا. والجملة الثانية بعدها. والثالثة في الآخر.')
    await vi.advanceTimersByTimeAsync(20)
    t.p.onPlayback({ type: 'start', id: t.played[0]!.id })
    const from = Date.now()
    await t.hear(200, 0.1)
    expect(t.flushes[0]! - from).toBeLessThanOrEqual(160)
    expect(t.of('playback_end')).toMatchObject([{ interrupted: true }])
    await expect(said).resolves.toEqual({ interrupted: true })
    const count = t.played.length
    await t.hear(2000, 0)
    expect(t.played).toHaveLength(count)
  })
  it('does not start a reply while the person is still talking', async () => {
    const t = setup()
    await t.hear(400, 0.1)
    void t.p.say('حاضر.')
    await t.hear(400, 0.1)
    expect(t.played).toHaveLength(0)
    await t.hear(900, 0)
    expect(t.played.length).toBeGreaterThan(0)
  })
  it('drops its own words when they come back quietly', async () => {
    const t = setup({ stt: () => ({ text: 'والجملة الثانية بعدها', ms: 50 }) })
    void t.p.say('والجملة الثانية بعدها.')
    await vi.advanceTimersByTimeAsync(20)
    t.p.onPlayback({ type: 'start', id: t.played[0]!.id })
    // Loud enough to open a turn, quieter than any person at a microphone.
    for (let i = 0; i < 12; i++) { t.p.pushMic(loud(0.021).map((x) => x * (i % 2 ? 0.6 : 1)) as Float32Array); await vi.advanceTimersByTimeAsync(WINDOW_MS) }
    await t.hear(1000, 0)
    for (const f of t.of('final')) expect(f.text).toBe('')
  })
  it('takes a quiet voice over a playing video for the video, and a clear one for the user', async () => {
    const t = setup({ stt: () => ({ text: 'افتح بلندر', ms: 100 }) })
    await t.hear(1000, 0.2)
    await t.hear(1000, 0)
    const say = async (level: number): Promise<void> => {
      for (const [ms, l] of [[600, 0.001], [1000, level], [1000, 0.001]] as const) for (let at = 0; at < ms; at += WINDOW_MS) { t.p.setPcSound(0.3); await t.hear(WINDOW_MS, l) }
    }
    await say(0.04)
    await say(0.2)
    expect(t.of('final').map((e) => e.text)).toEqual(['افتح بلندر', '', 'افتح بلندر'])
  })
  it('gives the exact words when they come, and its own when they do not or say far too much', async () => {
    const answers = ['افتح بولي بورد', null, 'هذا نص طويل جدا لم يقله أحد في هذه الجملة القصيرة أبدا']
    const t = setup({ stt: () => ({ text: 'افتح بولي بول', ms: 100 }), exact: async (n) => answers[n - 1]! })
    for (let i = 0; i < 3; i++) { await t.hear(800, 0.1); await t.hear(1000, 0) }
    expect(t.of('final').map((e) => e.text)).toEqual(['افتح بولي بورد', 'افتح بولي بول', 'افتح بولي بول'])
  })
  it('does not ask for noise or for "stop", and closes what still waits before a "stop" is known', async () => {
    const texts = ['', 'وقف', 'احذف الملف', 'وقف']
    let n = 0
    const t = setup({ stt: () => ({ text: texts[n]!, ms: 50 }), exact: () => new Promise((ok) => setTimeout(() => ok('احذف الملف كله'), 2500)) })
    for (; n < 3; n++) { await t.hear(600, 0.1); await t.hear(800, 0) }
    expect(t.asked()).toBe(1)
    expect(t.of('final').map((e) => e.text)).toEqual(['', 'وقف'])
    await t.hear(600, 0.1)
    const [last, stop] = [t.events.findIndex((e) => e.type === 'final' && e.text === 'احذف الملف'), t.events.findLastIndex((e) => e.type === 'partial' && e.text === 'وقف')]
    expect(last).toBeGreaterThan(0)
    expect(stop).toBeGreaterThan(last)
    await t.hear(3000, 0)
    expect(t.of('final')).toHaveLength(4)
  })
  it('does not wait for ever for a player that vanished', async () => {
    const t = setup()
    const said = t.p.say('حاضر.')
    await vi.advanceTimersByTimeAsync(8000)
    await expect(said).resolves.toEqual({ interrupted: true })
  })
})
