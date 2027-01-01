/**
 * Compares what Whisper is told before a request, on the recordings made by voice-partials.ts:
 * node tests/live/run.mjs voice-accuracy [variant]...
 * Whole commands give the word error rate; their first 0.6 s shows whether a prompt puts words in the speaker's mouth.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { KNOWN_APPS } from '../../src/main/host/apps'
import { buildPrompt, WhisperServer } from '../../src/main/voice/stt'
import { judge, words } from '../../src/main/voice/text'
import { wordErrorRate } from './word-errors'
import { SENTENCES } from './voice-sentences'

const names = ['لمح', ...KNOWN_APPS.map((a) => a.name)]
const list = names.slice(0, 40).join('، ')
const PROMPTS: Record<string, string> = {
  app: buildPrompt(names, 'ar'),
  none: '',
  formal: `أوامر لمساعد الكمبيوتر: ${list}.`,
  spoken: `خلي الشباك أكبر، سوي لي مجلد، بدي أفتح ${list}.`,
  spokenLast: `${list}. خليها أكبر شوي، وسوي لي مجلد جديد، وشو في كمان؟`
}
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PROMPTS)
const clips = SENTENCES.map(([, text], i) => {
  const wav = readFileSync(join(resolve('test-results/voice/corpus'), `${i}.wav`))
  return { text, pcm: Float32Array.from({ length: (wav.length - 44) / 2 }, (_, k) => wav.readInt16LE(44 + k * 2) / 32768) }
})
const whisper = new WhisperServer(resolve('runtime'), { backend: (b, reason) => console.log(b, reason ?? ''), pids: () => undefined })
const t = performance.now()
await whisper.ready()
console.log('loaded in', Math.round(performance.now() - t), 'ms')
if (whisper.backend !== 'cuda') {
  whisper.stop()
  throw new Error('not on the graphics card, so the times would say nothing')
}
const hear = async (pcm: Float32Array, prompt: string): Promise<{ text: string; ms: number }> => {
  const r = await whisper.transcribe(pcm, { language: 'ar', prompt, signal: new AbortController().signal })
  const v = judge(r.segments, { voicedMs: (pcm.length / 16000) * 1000, rms: 0.08 })
  return { text: v.ok ? v.text : '', ms: r.ms }
}
await hear(clips[0]!.pcm, '')
const rows = []
for (const name of wanted) {
  const wer: number[] = []
  const ms: number[] = []
  let invented = 0
  for (const { text, pcm } of clips) {
    const whole = await hear(pcm, PROMPTS[name]!)
    wer.push(wordErrorRate(text, whole.text))
    ms.push(whole.ms)
    if (wer.at(-1)) console.log(name, '|', text, '|', whole.text)
    const start = await hear(Float32Array.from([...new Float32Array(7680), ...pcm.subarray(0, 9600)]), PROMPTS[name]!)
    if (words(start.text).length > 3) {
      invented++
      console.log(name, '| first 0.6 s |', start.text)
    }
  }
  rows.push({ name, wer: +(wer.reduce((a, b) => a + b, 0) / wer.length).toFixed(3), perfect: `${wer.filter((w) => !w).length}/${wer.length}`, invented, medianMs: Math.round(ms.sort((a, b) => a - b)[ms.length >> 1]!) })
}
whisper.stop()
console.table(rows)
process.exit(0)
