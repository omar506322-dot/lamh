import { describe, expect, it } from 'vitest'
import { toPhonemes } from '../../src/main/voice/g2p'
import { toSpeakable } from '../../src/main/voice/speakable'
import { audioContextFor, buildPrompt, deviceFromLog, encodeWav } from '../../src/main/voice/stt'
import { echoSimilarity, isInterruption, judge, looksUnfinished, SentenceStream } from '../../src/main/voice/text'
import { wordErrorRate } from '../live/word-errors'
import { trimSilence } from '../../src/main/voice/tts'

const seg = (text: string, noSpeechProb = 0, avgLogprob = -0.1) => [{ text, noSpeechProb, avgLogprob }]
const clear = { voicedMs: 1500, rms: 0.05 }

describe('Whisper hallucinations', () => {
  it.each(['ترجمة نانسي قنقر', 'اشتركوا في القناة', 'لا تنسوا الاشتراك في القناة', 'شكراً للمشاهدة', 'Thanks for watching!', 'Subtitles by the Amara.org community'])('drops "%s" however loud it was', (text) => {
    expect(judge(seg(text), clear)).toMatchObject({ ok: false, reason: 'credits' })
  })
  it('believes a short filler only when somebody really spoke', () => {
    expect(judge(seg('شكراً'), { voicedMs: 90, rms: 0.05 }).ok).toBe(false)
    expect(judge(seg('موسيقى'), { voicedMs: 200, rms: 0.02 }).ok).toBe(false)
    expect(judge(seg('شكراً'), { voicedMs: 500, rms: 0.05 })).toEqual({ ok: true, text: 'شكراً' })
  })
  it('drops segments Whisper itself calls silence, and sound descriptions', () => {
    expect(judge(seg('افتح الملف', 0.9, -1.2), clear)).toMatchObject({ reason: 'empty' })
    expect(judge(seg('[موسيقى]'), clear)).toMatchObject({ reason: 'empty' })
  })
  it('cuts a loop back to one phrase but keeps a repeated command', () => {
    expect(judge(seg('افتح بلندر الآن افتح بلندر الآن افتح بلندر الآن'), { voicedMs: 1200, rms: 0.05 })).toEqual({ ok: true, text: 'افتح بلندر الآن' })
    expect(judge(seg('وقف وقف'), { voicedMs: 700, rms: 0.05 })).toEqual({ ok: true, text: 'وقف وقف' })
    expect(judge(seg('وراء وراء وراء وراء وراء وراء وراء وراء'), { voicedMs: 900, rms: 0.05 })).toMatchObject({ reason: 'loop' })
  })
})

describe('turn taking', () => {
  it('knows a sentence that cannot be over', () => {
    expect(looksUnfinished('افتح بلندر و')).toBe(true)
    expect(looksUnfinished('حط الطاولة على')).toBe(true)
    expect(looksUnfinished('افتح بلندر')).toBe(false)
  })
  it('tells echo from an answer and never doubts a stop word', () => {
    expect(echoSimilarity('سأبدأ الآن بإنشاء', 'حاضر سأبدأ الآن بإنشاء المشهد')).toBe(1)
    expect(echoSimilarity('افتح كروم', 'حاضر سأبدأ الآن')).toBe(0)
    expect(isInterruption('طيب وقّف')).toBe(true)
  })
  it('measures word errors on folded spelling', () => {
    expect(wordErrorRate('افتح الملف إلى', 'أفتح الملفّ الى')).toBe(0)
    expect(wordErrorRate('افتح الملف', 'افتح الباب')).toBe(0.5)
  })
})

describe('speech text', () => {
  it('splits a stream early, without cutting numbers', () => {
    const s = new SentenceStream()
    expect(s.push('حاضر سأبدأ الآن، ثم أفتح Blender 5.')).toEqual(['حاضر سأبدأ الآن،'])
    expect(s.push('3 وأكمل. ')).toEqual(['ثم أفتح Blender 5.3 وأكمل.'])
    expect(s.push('وبعدها')).toEqual([])
    expect(s.flush()).toEqual(['وبعدها'])
  })
  it('reads numbers, times, units, names and markup like a person', () => {
    expect(toSpeakable('الساعة 3:30')).toBe('الساعة الثالثة والنصف')
    expect(toSpeakable('عندك 12 ملفاً')).toBe('عندك اثنا عشر ملفاً')
    expect(toSpeakable('الحجم 2 GB')).toBe('الحجم اثنان جيجابايت')
    expect(toSpeakable('فتحت **Chrome** 👍')).toBe('فتحت كروم')
    expect(toSpeakable('حفظته في D:\\work\\table.blend')).toBe('حفظته في table')
    expect(toSpeakable('نسبة 50%')).toBe('نسبة خمسون في المئة')
  })
  it('gives Piper phonemes, never letters', () => {
    expect(toPhonemes('تم فتح بلندر.')).toBe('tˈamma fˈatħ blˈindar.')
    expect(toPhonemes('الشمس')).not.toMatch(/[\u0600-\u06ff]/)
  })
})

describe('whisper request', () => {
  it('uses only the audio contexts that proved safe', () => {
    expect([2, 9, 12, 20].map((s) => audioContextFor(s * 16000))).toEqual([512, 512, 768, 0])
  })
  it('keeps the vocabulary prompt short and without repeats', () => {
    expect(buildPrompt(['بلندر', 'Blender', 'blender', ' '], 'ar')).toBe('أوامر لمساعد الكمبيوتر: بلندر، Blender.')
    expect(buildPrompt(Array.from({ length: 500 }, (_, i) => `برنامج${i}`), 'ar').length).toBeLessThanOrEqual(381)
  })
  it('writes a valid 16 kHz mono WAV and clips instead of wrapping', () => {
    const v = new DataView(encodeWav(new Float32Array([0, 1.5, -1.5])).buffer)
    expect([v.getUint32(24, true), v.getUint16(22, true), v.getUint32(40, true)]).toEqual([16000, 1, 6])
    expect([v.getInt16(46, true), v.getInt16(48, true)]).toEqual([32767, -32767])
  })
  it('reads the real device from the log', () => {
    expect(deviceFromLog('whisper_backend_init_gpu: device 0: CPU\nwhisper_backend_init_gpu: no GPU found')).toBe('cpu')
    expect(deviceFromLog('whisper_backend_init_gpu: using CUDA0 backend')).toBe('cuda')
  })
  it('trims the silence a voice puts around a sentence', () => {
    const x = new Float32Array(10_000)
    x.fill(0.1, 4000, 5000)
    expect(trimSilence(x, 10_000).length).toBe(100 + 1000 + 1200)
  })
})
