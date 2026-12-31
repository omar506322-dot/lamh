/**
 * How far the live text runs behind the voice, on this PC: node tests/live/voice-run.mjs partials [from] [to]
 * Synthetic speakers are streamed at the speed of a microphone into the real speech process. When each word ended is
 * read from Whisper's own alignment of the whole recording. Nothing is recorded or played.
 */
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { settingsSchema, type VoiceEvent } from '../../src/shared/contracts'
import { KNOWN_APPS } from '../../src/main/host/apps'
import { createLocalVoice } from '../../src/main/voice/local'
import { encodeWav, findCuda } from '../../src/main/voice/stt'
import { normalize, wordErrorRate, words } from '../../src/main/voice/text'
import { loadSherpa, SherpaTts } from '../../src/main/voice/tts'
import { Resampler } from '../../src/renderer/audio/resample'

const runtimeDir = resolve('runtime')
const out = resolve('test-results/voice/corpus')
mkdirSync(out, { recursive: true })
const SENTENCES: [string, string][] = [
  ['supertonic:5', 'افتح بلندر وسوي لي طاولة خشبية'],
  ['supertonic:1', 'خلي الأرجل سوداء والسطح من الرخام'],
  ['supertonic:7', 'وقف وقف لا تحفظ الملف'],
  ['supertonic:3', 'افتح المتصفح وابحث عن أخبار الطقس اليوم'],
  ['supertonic:6', 'غير الإضاءة إلى وقت الغروب ثم ابدأ الرندر بجودة عالية'],
  ['supertonic:4', 'احفظ المشروع على سطح المكتب'],
  ['supertonic:9', 'كم الساعة الآن'],
  ['supertonic:2', 'صغر النافذة وافتح مجلد التنزيلات'],
  ['supertonic:0', 'افتح الملف من فضلك'],
  ['supertonic:8', 'خلاص اتركها واشرح لي وش سويت'],
  ['supertonic:0', 'سكر كروم وافتح بوربوينت'],
  ['supertonic:5', 'خلي الطاولة أطول شوي وغير لونها للأزرق'],
  ['supertonic:2', 'افتح أنريل واعمل مشروع جديد'],
  ['supertonic:7', 'بدي كرسي جنب الطاولة'],
  ['supertonic:3', 'كبر النافذة وانزل لتحت'],
  ['supertonic:9', 'ابحث عن صور قطط على الإنترنت'],
  ['supertonic:1', 'اكتب رسالة لأحمد بس لا تبعتها'],
  ['supertonic:6', 'ارجع خطوة لورا'],
  ['supertonic:4', 'شو المكتوب على الشاشة'],
  ['supertonic:8', 'اعمل شجرة كبيرة وحط حواليها صخور']
]
interface Clip { text: string; pcm: Float32Array; /** From Whisper's alignment, in ms from the start of the clip. */ spoken: { word: string; end: number }[] }

const [from, to] = [Number(process.argv[2] ?? 0), Number(process.argv[3] ?? SENTENCES.length)]
const wait = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms))
const at = (x: number[], q: number): number => Math.round([...x].sort((a, b) => a - b)[Math.min(x.length - 1, Math.floor(x.length * q))] ?? NaN)

async function clips(): Promise<Clip[]> {
  let tts: SherpaTts | null = null
  const wanted = SENTENCES.slice(from, to).map(([voice, text], k) => ({ voice, text, file: join(out, `${from + k}.wav`) }))
  for (const { voice, text, file } of wanted) {
    if (existsSync(file)) continue
    tts ??= new SherpaTts(runtimeDir, loadSherpa())
    const s = await tts.synth(text, { voice, speed: 1 })
    const r = new Resampler(s.sampleRate, 16000)
    const pcm = Float32Array.from([...r.push(s.pcm), ...r.push(new Float32Array(2000))])
    const g = 0.08 / Math.sqrt(pcm.reduce((e, x) => e + x * x, 0) / pcm.length)
    writeFileSync(file, encodeWav(pcm.map((x) => x * g)))
  }
  const missing = wanted.map((w) => w.file).filter((f) => !existsSync(`${f}.json`))
  if (missing.length) {
    const build = findCuda(runtimeDir)
    if (!build) throw new Error('the alignment needs the graphics build of whisper')
    copyFileSync(join(runtimeDir, 'whisper/Release/whisper-cli.exe'), join(build.exe, '../whisper-cli.exe'))
    execFileSync(join(build.exe, '../whisper-cli.exe'), ['-m', join(runtimeDir, 'models/ggml-large-v3-turbo-q5_0.bin'), '-l', 'ar', '-nfa', '-dtw', 'large.v3.turbo', '-ojf', ...missing], { cwd: build.libraries, env: { ...process.env, Path: `${build.libraries};${process.env['Path'] ?? process.env['PATH']}` }, stdio: 'ignore', windowsHide: true })
  }
  return wanted.map(({ text, file }) => {
    const wav = readFileSync(file)
    const pcm = Float32Array.from({ length: (wav.length - 44) / 2 }, (_, i) => wav.readInt16LE(44 + i * 2) / 32768)
    // Words are built from pieces; the next word's first piece marks the end of this one closely enough (10 ms steps).
    const pieces = (JSON.parse(readFileSync(`${file}.json`, 'utf8').replace(/\ufffd/g, '')) as { transcription: { tokens: { text: string; t_dtw: number }[] }[] }).transcription.flatMap((t) => t.tokens).filter((t) => !/^\[_/.test(t.text))
    const spoken: Clip['spoken'] = []
    for (const p of pieces) {
      const last = spoken.at(-1)
      if (last && !/^\s/.test(p.text)) {
        last.word += p.text
        if (normalize(p.text)) last.end = p.t_dtw * 10
      } else spoken.push({ word: p.text, end: p.t_dtw * 10 })
    }
    return { text, pcm, spoken: spoken.filter((w) => normalize(w.word)) }
  })
}

const corpus = await clips()
const events: VoiceEvent[] = []
let backend = 'cuda'
const settings = settingsSchema.parse({})
const local = createLocalVoice({
  runtimeDir, getSettings: () => settings, getVocabulary: () => ['لمح', ...KNOWN_APPS.map((a) => a.name)],
  emit: (e) => { events.push(e); if (e.type === 'error') { backend = e.message; console.log(e.message) } }, play: () => undefined, flush: () => undefined
})
const t0 = performance.now()
await local.start()
const startMs = Math.round(performance.now() - t0)
let clock = 0
async function stream(pcm: Float32Array): Promise<void> {
  for (let i = 0; i < pcm.length; i += 512) {
    clock += 32
    const ahead = clock - performance.now()
    if (ahead > 1) await wait(ahead)
    const frame = new Float32Array(512)
    frame.set(pcm.subarray(i, i + 512))
    local.pushMic(frame.map((x) => x + (Math.random() - 0.5) * 0.0008))
  }
}
const first: number[] = []
const two: number[] = []
const twoLag: number[] = []
const lag: number[] = []
const gaps: number[] = []
const finals: number[] = []
const wer: number[] = []
let partials = 0
let wrongLast = 0
for (const clip of corpus) {
  clock = performance.now()
  await stream(new Float32Array(9600))
  events.length = 0
  const onset = performance.timeOrigin + clock
  await stream(clip.pcm)
  const voiced = onset + (clip.pcm.length / 16000) * 1000 - 245 // 120 ms of padding from the voice, 125 from the resampler
  for (let k = 0; k < 90 && !events.some((e) => e.type === 'final'); k++) await stream(new Float32Array(512))
  const texts = events.flatMap((e) => (e.type === 'partial' || e.type === 'final' ? [{ at: e.at, words: words(e.text), type: e.type, raw: e.text }] : []))
  const final = texts.filter((t) => t.type === 'final').flatMap((t) => t.words)
  const live = texts.filter((t) => t.type === 'partial')
  const holds = (n: number): number | undefined => texts.find((t) => final.slice(0, n).every((w, i) => t.words[i] === w))?.at
  wer.push(wordErrorRate(clip.text, final.join(' ')))
  if (live[0]) first.push(live[0].at - onset)
  live.forEach((p, i) => {
    partials++
    if (i) gaps.push(p.at - live[i - 1]!.at)
    if (p.words.at(-1) !== final[p.words.length - 1]) { wrongLast++; console.log('   cut or revised:', p.raw) }
  })
  if (final.length > 1) two.push(holds(2)! - onset)
  finals.push(texts.at(-1)!.at - voiced)
  const heard = clip.spoken.map((w) => words(w.word).join(''))
  final.forEach((w, i) => {
    if (heard[i] !== w) return
    const l = holds(i + 1)! - onset - clip.spoken[i]!.end
    lag.push(l)
    if (i === 1) twoLag.push(l)
  })
  console.log(`${Math.round((two.at(-1) ?? NaN))} ms two words | ${live.map((p) => `${Math.round(p.at - onset)}:${p.words.length}`).join(' ')} | final +${Math.round(finals.at(-1)!)} | WER ${wer.at(-1)!.toFixed(2)} | ${final.join(' ')}`)
}
await local.stop()
const report = {
  backend, startMs, sentences: corpus.length, firstPartialMs: [at(first, 0.5), at(first, 0.9)], twoWordsFromOnsetMs: [at(two, 0.5), at(two, 0.9)], twoWordsAfterSecondWordMs: [at(twoLag, 0.5), at(twoLag, 0.9)],
  wordLagMs: [at(lag, 0.5), at(lag, 0.9)], alignedWords: lag.length, betweenPartialsMs: [at(gaps, 0.5), at(gaps, 0.9)], partials, wrongLast, finalAfterVoiceMs: [at(finals, 0.5), at(finals, 0.9)], wer: +(wer.reduce((a, b) => a + b, 0) / wer.length).toFixed(3)
}
writeFileSync(join(out, `report-${from}-${to}.json`), JSON.stringify(report, null, 1))
console.log(JSON.stringify(report))
process.exit(0)
