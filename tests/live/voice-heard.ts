/** Which sentences of a recording the speech detector and the segmenter open a turn for: node tests/live/run.mjs voice-heard <wav> ... (a .json with the marks beside each) */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Resampler } from '../../src/renderer/audio/resample'
import { Segmenter, rmsOf } from '../../src/main/voice/segmenter'
import { createDetector } from '../../src/main/voice/engine'
import { loadSherpa } from '../../src/main/voice/tts'

const sherpa = loadSherpa()
for (const file of process.argv.slice(2)) {
  const b = readFileSync(file)
  const rate = b.readUInt32LE(24)
  const pcm = Float32Array.from(new Int16Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length - (b.length % 2))), (s) => s / 32768)
  const x = new Resampler(rate, 16000).push(pcm)
  const marks = existsSync(file.replace(/wav$/, 'json')) ? JSON.parse(readFileSync(file.replace(/wav$/, 'json'), 'utf8')) as { text: string; start: number; end: number }[] : []
  for (const sensitivity of [0.5, 0.8]) {
    const detect = createDetector(sherpa, join(resolve('runtime'), 'models/silero_vad.onnx'), sensitivity)
    const seg = new Segmenter()
    const turns: string[] = []
    const hits = marks.map(() => 0)
    for (let i = 0; i + 512 <= x.length; i += 512) {
      const w = x.slice(i, i + 512)
      const t = i / 16000
      const speech = detect(w)
      if (speech) marks.forEach((m, k) => { if (t >= m.start && t <= m.end) hits[k]! += 0.032 })
      for (const e of seg.push(w, speech)) if (e.type !== 'pause') turns.push(`${e.type === 'start' ? '[' : ']'}${t.toFixed(2)}`)
    }
    console.log(file, 'sensitivity', sensitivity, turns.join(' '))
    marks.forEach((m, k) => console.log(`   ${m.start.toFixed(2)}-${m.end.toFixed(2)} speech in ${Math.round((hits[k]! / (m.end - m.start)) * 100)} %  rms ${rmsOf(x.slice(m.start * 16000, m.end * 16000)).toFixed(4)}  ${m.text}`))
  }
}
process.exit(0)
