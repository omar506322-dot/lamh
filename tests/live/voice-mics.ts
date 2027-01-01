/** What the recogniser of the app makes of the same sentences out of several recordings: node tests/live/run.mjs voice-mics <16 or 48 kHz wav> ... (a .json with the marks beside each) */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Resampler } from '../../src/renderer/audio/resample'
import { CohereStt } from '../../src/main/voice/cohere'
import { judge } from '../../src/main/voice/text'
import { wordErrorRate } from './word-errors'

const stt = new CohereStt(resolve('runtime'), { onReady: () => undefined, graphics: true, reserved: () => 0 })
await stt.ready()
const texts = JSON.parse(readFileSync(process.argv[2]!, 'utf8')) as { text: string }[]
for (const file of process.argv.slice(3)) {
  const b = readFileSync(file)
  const pcm = Float32Array.from(new Int16Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length - (b.length % 2))), (s) => s / 32768)
  const x = new Resampler(b.readUInt32LE(24), 16000).push(pcm)
  const marks = JSON.parse(readFileSync(file.replace(/wav$/, 'json'), 'utf8')) as { start: number; end: number }[]
  const said: string[] = []
  let wrong = 0
  for (const [i, m] of marks.entries()) {
    const r = await stt.transcribe(x.slice(Math.max(0, (m.start - 0.4) * 16000), (m.end + 0.6) * 16000), { language: 'ar', signal: new AbortController().signal } as never)
    const v = judge(r.segments, { voicedMs: 1000, rms: 0.05 })
    const text = v.ok ? v.text : ''
    wrong += wordErrorRate(texts[i]!.text, text)
    said.push(text)
  }
  console.log(file.split(/[\\/]/).at(-1), `errors ${((wrong / marks.length) * 100).toFixed(0)} %`, said.join(' | '))
}
process.exit(0)
