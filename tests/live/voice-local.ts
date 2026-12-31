/**
 * Measures the local voice on this PC with synthetic speakers: node tests/live/voice-run.mjs local [tts|stt|barge|all]
 * Nothing is recorded or played; the "microphone" and the "speaker" are arrays.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { settingsSchema, type VoiceEvent } from '../../src/shared/contracts'
import { createLocalVoice } from '../../src/main/voice/local'
import type { PlayChunk } from '../../src/main/voice/pipeline'
import { toSpeakable } from '../../src/main/voice/speakable'
import { encodeWav, WhisperServer } from '../../src/main/voice/stt'
import { judge, wordErrorRate } from '../../src/main/voice/text'
import { loadSherpa, SherpaTts, type Speech } from '../../src/main/voice/tts'
import { Resampler } from '../../src/renderer/audio/resample'

const root = resolve('.')
const runtimeDir = join(root, 'runtime')
const out = join(root, 'test-results/voice')
mkdirSync(out, { recursive: true })
const wait = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms))
const median = (x: number[]): number => [...x].sort((a, b) => a - b)[x.length >> 1] ?? NaN
const p95 = (x: number[]): number => [...x].sort((a, b) => a - b)[Math.min(x.length - 1, Math.floor(x.length * 0.95))] ?? NaN
const to16k = (s: Speech): Float32Array => {
  const r = new Resampler(s.sampleRate, 16000)
  const a = r.push(s.pcm)
  const b = r.push(new Float32Array(2000))
  const x = new Float32Array(a.length + b.length)
  x.set(a)
  x.set(b, a.length)
  return x
}
const level = (x: Float32Array): number => Math.sqrt(x.reduce((e, s) => e + s * s, 0) / x.length)

/** Repeatable noise: the same seed gives the same recording. */
function noise(n: number, rms: number, seed: number): Float32Array {
  const x = new Float32Array(n)
  let state = seed
  let low = 0
  for (let i = 0; i < n; i++) {
    state = (state * 1664525 + 1013904223) >>> 0
    low += 0.12 * ((state / 2 ** 31 - 1) - low)
    x[i] = low
  }
  const g = rms / level(x)
  return x.map((s) => s * g)
}

const COMMANDS: [string, string][] = [
  ['supertonic:5', 'افتح بلندر وسوي لي طاولة خشبية'],
  ['supertonic:1', 'خلي الأرجل سوداء والسطح من الرخام'],
  ['supertonic:7', 'وقف وقف لا تحفظ الملف'],
  ['supertonic:3', 'افتح المتصفح وابحث عن أخبار الطقس اليوم'],
  ['supertonic:6', 'غير الإضاءة إلى وقت الغروب ثم ابدأ الرندر بجودة عالية'],
  ['supertonic:4', 'احفظ المشروع على سطح المكتب'],
  ['supertonic:9', 'كم الساعة الآن'],
  ['supertonic:2', 'صغر النافذة وافتح مجلد التنزيلات'],
  ['kareem', 'افتح الملف من فضلك'],
  ['supertonic:8', 'خلاص اتركها واشرح لي وش سويت']
]
const REPLIES = [
  'تم فتح بلندر.',
  'حاضر، سأنشئ لك طاولة خشبية بأرجل معدنية سوداء.',
  'لم أجد الملف على سطح المكتب، هل تريد أن أبحث عنه؟',
  'انتهيت من الرندر، والصورة محفوظة في مجلد المشروع.',
  'الساعة الآن 3:30، وعندك 12 ملفاً مفتوحاً.',
  'هذا الإجراء يحذف الملف، هل توافق؟',
  'فتحت Chrome وبحثت عن أخبار الطقس.',
  'غيّرت الإضاءة إلى وقت الغروب.'
]

const report: Record<string, unknown> = {}
const ramOf = (names: string): number =>
  Number(execFileSync('powershell', ['-NoProfile', '-Command', `[int]((Get-Process -Id ${names} -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum/1MB)`], { encoding: 'utf8', windowsHide: true }))
const vram = (): number => {
  try {
    return Number(execFileSync('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], { encoding: 'utf8', windowsHide: true }))
  } catch {
    return NaN
  }
}

async function compareVoices(tts: SherpaTts): Promise<void> {
  const whisper = new WhisperServer(runtimeDir, { backend: (b, r) => console.log('whisper backend:', b, r ?? ''), pids: () => undefined })
  await whisper.ready()
  const rows = []
  for (const voice of ['supertonic:0', 'supertonic:5', 'kareem']) {
    await tts.warm(voice)
    const ms: number[] = []
    const rtf: number[] = []
    const wer: number[] = []
    for (const [i, text] of REPLIES.entries()) {
      const spoken = toSpeakable(text)
      const t = performance.now()
      const audio = await tts.synth(spoken, { voice, speed: 1 })
      const took = performance.now() - t
      ms.push(took)
      rtf.push(took / 1000 / (audio.pcm.length / audio.sampleRate))
      const pcm = to16k(audio)
      writeFileSync(join(out, `tts-${voice.replace(':', '-')}-${i}.wav`), encodeWav(pcm))
      const r = await whisper.transcribe(pcm, { language: 'ar', prompt: '', signal: new AbortController().signal })
      const heard = r.segments.map((s) => s.text).join(' ')
      wer.push(wordErrorRate(spoken, heard))
      console.log(voice, `${took.toFixed(0)} ms`, `WER ${(wer.at(-1)! * 100).toFixed(0)}%`, '|', spoken, '|', heard.trim())
    }
    rows.push({ voice, medianMs: Math.round(median(ms)), maxMs: Math.round(Math.max(...ms)), rtf: +median(rtf).toFixed(2), wer: +(wer.reduce((a, b) => a + b) / wer.length).toFixed(3) })
  }
  whisper.stop()
  console.table(rows)
  report['voices'] = rows
}

async function conversation(tts: SherpaTts, which: string): Promise<void> {
  const settings = settingsSchema.parse({ voice: { voiceId: { local: 'supertonic:0' }, speakReplies: true } })
  const events: VoiceEvent[] = []
  const chunks: PlayChunk[] = []
  let flushedAt = 0
  let whisperReason = ''
  const vramBefore = vram()
  const local = createLocalVoice({
    runtimeDir,
    getSettings: () => settings,
    getVocabulary: () => ['بلندر', 'Blender', 'رندر', 'كروم', 'Chrome', 'أنريل', 'سطح المكتب', 'التنزيلات'],
    emit: (e) => {
      events.push(e)
      if (process.argv.includes('-vv')) console.log(Math.round(performance.now()), JSON.stringify(e).slice(0, 160))
      if (e.type === 'disconnected') console.log('disconnected:', e.reason)
      if (e.type === 'error') {
        console.log('event error:', e.message)
        whisperReason ||= e.message
      }
    },
    play: (c) => chunks.push(c),
    flush: () => { flushedAt = performance.now() }
  })
  const t0 = performance.now()
  await local.start()
  report['startMs'] = Math.round(performance.now() - t0)
  report['backendNote'] = whisperReason || 'cuda'
  console.log('started in', report['startMs'], 'ms')

  /** Sends audio at the speed a microphone would, in 32 ms frames. */
  async function stream(pcm: Float32Array): Promise<void> {
    const start = performance.now()
    for (let i = 0; i * 512 < pcm.length; i++) {
      const ahead = start + (i + 1) * 32 - performance.now()
      if (ahead > 1) await wait(ahead)
      const frame = new Float32Array(512)
      frame.set(pcm.subarray(i * 512, (i + 1) * 512))
      local.pushMic(frame)
    }
  }
  const until = async (done: () => boolean, ms: number): Promise<boolean> => {
    for (const end = performance.now() + ms; performance.now() < end; await wait(10)) if (done()) return true
    return false
  }

  if (which !== 'barge') {
    for (const [label, snr] of [['clean', Infinity], ['noise 10 dB', 10]] as const) {
      const rows = []
      for (const [i, [voice, text]] of COMMANDS.entries()) {
        const speech = to16k(await tts.synth(text, { voice, speed: 1 }))
        const total = new Float32Array(9600 + speech.length + 6400)
        const g = 0.08 / level(speech)
        total.set(speech.map((s) => s * g), 9600)
        const bed = snr === Infinity ? noise(total.length, 0.0005, i + 1) : noise(total.length, 0.08 / 10 ** (snr / 20), i + 1)
        const mic = total.map((s, k) => s + bed[k]!)
        events.length = 0
        const begin = Date.now()
        const onset = begin + 600
        const speechEnd = onset + (speech.length / 16000) * 1000
        const streaming = stream(mic)
        await streaming
        // The room does not go silent when the sentence ends.
        for (let k = 0; k < 60 && !events.some((e) => e.type === 'final'); k++) await stream(snr === Infinity ? noise(16000, 0.0005, 99 + k) : noise(16000, 0.08 / 10 ** (snr / 20), 99 + k))
        const at = (type: VoiceEvent['type']): number => events.find((e) => e.type === type)?.at ?? NaN
        const finals = events.filter((e) => e.type === 'final')
        const heard = finals.map((e) => e.text).join(' ')
        rows.push({ start: at('speech_start') - onset, partial: at('partial') - onset, partials: events.filter((e) => e.type === 'partial').length, final: at('final') - speechEnd, turns: finals.length, wer: +wordErrorRate(text, heard).toFixed(2), heard })
        console.log(label, JSON.stringify(rows.at(-1)))
      }
      report[`recognition ${label}`] = {
        speechStartMs: Math.round(median(rows.map((r) => r.start))),
        firstPartialMs: Math.round(median(rows.map((r) => r.partial).filter(Number.isFinite))),
        withPartials: rows.filter((r) => r.partials > 0).length,
        finalMsMedian: Math.round(median(rows.map((r) => r.final))),
        finalMsP95: Math.round(p95(rows.map((r) => r.final))),
        wer: +(rows.reduce((a, r) => a + r.wer, 0) / rows.length).toFixed(3),
        splitTurns: rows.filter((r) => r.turns > 1).length
      }
      console.log(label, report[`recognition ${label}`])
    }
    report['memory'] = { vramBeforeMb: vramBefore, vramNowMb: vram() }
  }

  // ── Barge-in ──
  const reply = 'حاضر، سأبدأ الآن بإنشاء المشهد الكامل خطوة بخطوة. أولاً أضيف الطاولة ثم الكراسي حولها. بعد ذلك أضبط الإضاءة والكاميرا وأبدأ الرندر بجودة عالية.'
  const stopWord = to16k(await tts.synth('وقف وقف', { voice: 'supertonic:5', speed: 1 }))
  const firstSample = stopWord.findIndex((s) => Math.abs(s) > 0.02)
  const measured: number[] = []
  const replyStart: number[] = []
  let falseStops = 0
  for (let round = 0; round < 6; round++) {
    chunks.length = 0
    events.length = 0
    flushedAt = 0
    const asked = performance.now()
    void local.say(reply)
    if (!(await until(() => chunks.length > 0, 15000))) throw new Error('no speech was produced')
    replyStart.push(performance.now() - asked)
    local.onPlayback({ type: 'start', id: chunks[0]!.id })
    // What Chromium's echo canceller leaves behind, taken as our own voice 30 dB down.
    const own = to16k(chunks[0]!)
    const gain = (0.08 / level(own)) * 0.0316
    const room = noise(own.length, 0.0005, round + 7)
    await stream(own.map((s, k) => s * gain + room[k]!))
    if (flushedAt) falseStops++
    flushedAt = 0
    const g = 0.08 / level(stopWord)
    const start = performance.now()
    const speaking = stream(stopWord.map((s) => s * g))
    await speaking
    await until(() => flushedAt > 0, 1500)
    if (flushedAt) measured.push(flushedAt - start - (firstSample / 16000) * 1000)
    await stream(new Float32Array(16000))
    await until(() => events.some((e) => e.type === 'final'), 40000)
    const ended = events.find((e) => e.type === 'playback_end')
    if (process.argv[3] === '-v') console.log(events.filter((e) => e.type !== 'assistant_text').map((e) => `${e.type}@${Math.round(e.at - performance.timeOrigin - asked)}`).join(' '), 'chunks', chunks.length, 'false', falseStops)
    console.log('barge-in', round + 1, measured.at(-1)?.toFixed(0), 'ms', ended && ended.type === 'playback_end' ? `interrupted=${ended.interrupted}` : 'no playback_end', events.flatMap((e) => (e.type === 'final' ? [e.text] : [])))
  }
  report['bargeIn'] = { rounds: 6, detected: measured.length, medianMs: Math.round(median(measured)), maxMs: Math.round(Math.max(...measured)), stoppedByOwnEcho: falseStops, replyStartMedianMs: Math.round(median(replyStart)) }
  console.log(report['bargeIn'])

  const pids = execFileSync('powershell', ['-NoProfile', '-Command', `$e=(Get-CimInstance Win32_Process -Filter "ParentProcessId=${process.pid} AND Name='node.exe'").ProcessId; $w=(Get-CimInstance Win32_Process -Filter "Name='whisper-server.exe'" | ? { $_.ParentProcessId -eq $e }).ProcessId; "$e $w"`], { encoding: 'utf8', windowsHide: true }).trim().split(/\s+/)
  report['ramMb'] = { speechProcess: ramOf(pids[0]!), whisperServer: pids[1] ? ramOf(pids[1]) : null }
  await local.stop()
  await wait(500)
  report['whisperStopped'] = pids[1] ? !isAlive(Number(pids[1])) : null
}
const isAlive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

/** Sounds that are not speech must not come back as sentences. */
async function hallucinations(): Promise<void> {
  const whisper = new WhisperServer(runtimeDir, { backend: () => undefined, pids: () => undefined })
  const rows = []
  for (const [name, pcm] of [['silence', new Float32Array(32000)], ['noise', noise(32000, 0.02, 5)], ['hum', new Float32Array(32000).map((_, i) => 0.03 * Math.sin((2 * Math.PI * 100 * i) / 16000))]] as const) {
    const r = await whisper.transcribe(pcm, { language: 'ar', prompt: '', signal: new AbortController().signal })
    const raw = r.segments.map((s) => s.text).join(' ').trim()
    const v = judge(r.segments, { voicedMs: 200, rms: level(pcm) })
    rows.push({ name, raw: raw.slice(0, 60), noSpeech: r.segments[0]?.noSpeechProb, logprob: r.segments[0]?.avgLogprob, verdict: v.ok ? `KEPT: ${v.text.slice(0, 40)}` : v.reason })
  }
  whisper.stop()
  console.table(rows)
  report['hallucinations'] = rows
}

const mode = process.argv[2] ?? 'all'
const tts = new SherpaTts(runtimeDir, loadSherpa())
if (mode === 'tts' || mode === 'all') await compareVoices(tts)
if (mode === 'noise' || mode === 'all') await hallucinations()
if (mode === 'stt' || mode === 'barge' || mode === 'all') await conversation(tts, mode)
writeFileSync(join(out, `report-${mode}.json`), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
process.exit(0)
