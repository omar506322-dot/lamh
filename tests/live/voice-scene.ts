/** Writes the spoken test scenario as one 48 kHz recording for Chromium's fake microphone: node tests/live/voice-run.mjs scene */
import { writeFileSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { encodeWav } from '../../src/main/voice/stt'
import { loadSherpa, SherpaTts } from '../../src/main/voice/tts'

const out = resolve('test-results/app')
mkdirSync(out, { recursive: true })
const RATE = 48_000
/** Seconds of silence before each sentence. The voice is synthetic, and one speaker says all of it. */
const SCENE: [number, string][] = process.env.SCENE ? JSON.parse(process.env.SCENE) : [
  [4, 'افتح بلندر واعمل طاولة خشب'],
  [14, 'خليها باللون البني الغامق'],
  [6, 'لا، خلي الأرجل سوداء'],
  [6, 'وقف، بدي أشوف'],
  [6, '']
]
const tts = new SherpaTts(resolve('runtime'), loadSherpa())
const parts: Float32Array[] = []
const marks: { text: string; start: number; end: number }[] = []
let at = 0
for (const [gap, text] of SCENE) {
  parts.push(new Float32Array(gap * RATE))
  at += gap
  if (!text) continue
  const s = await tts.synth(text, { voice: process.argv[2] ?? 'supertonic:5', speed: 1 })
  const n = Math.floor((s.pcm.length * RATE) / s.sampleRate)
  const x = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const p = (i * s.sampleRate) / RATE
    const k = Math.floor(p)
    x[i] = s.pcm[k]! + (p - k) * ((s.pcm[k + 1] ?? 0) - s.pcm[k]!)
  }
  parts.push(x)
  marks.push({ text, start: at, end: at + n / RATE })
  at += n / RATE
}
const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0))
let o = 0
for (const p of parts) { all.set(p, o); o += p.length }
const wav = encodeWav(all) // written for 16 kHz
const head = new DataView(wav.buffer)
head.setUint32(24, RATE, true)
head.setUint32(28, RATE * 2, true)
writeFileSync(join(out, 'scene.wav'), wav)
writeFileSync(join(out, 'scene.json'), JSON.stringify(marks, null, 1))
console.log(marks, `${at.toFixed(1)} s`)
process.exit(0)
