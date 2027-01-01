/** Are sizes heard right? Synthetic speakers, sizes in words: node tests/live/run.mjs voice-numbers [runtimeDir] */
import { resolve } from 'node:path'
import { sizesIn } from '../../src/main/brain/field'
import { CohereStt } from '../../src/main/voice/cohere'
import { judge } from '../../src/main/voice/text'
import { loadSherpa, SherpaTts } from '../../src/main/voice/tts'

const SAID: [string, number, number][] = [
  ['حط الارتفاع ميتين وخمسة وسبعين والعرض تسعين', 275, 90],
  ['حط الارتفاع مئتين وخمسة وسبعين والعرض تسعين', 275, 90],
  ['حط الارتفاع ميتين وواحد وأربعين والعرض ثلاثة وثمانين', 241, 83],
  ['خلي الارتفاع مية وعشرين والعرض ستين', 120, 60],
  ['الارتفاع سبعمية وعشرين والعرض خمسمية وستين', 720, 560],
  ['اجعل الارتفاع ألفين وأربعمئة والعرض ألف ومئتين', 2400, 1200],
  ['حط الارتفاع 241 والعرض 83', 241, 83]
]
const tts = new SherpaTts(resolve('runtime'), loadSherpa())
const stt = new CohereStt(resolve(process.argv[2] ?? 'runtime'), { backend: (b: string) => console.log(b), pids: () => undefined } as never)
await stt.ready()
let right = 0
let all = 0
for (const voice of ['piper', 'supertonic:5', 'supertonic:1', 'supertonic:7']) for (const [text, height, width] of SAID) {
  const s = await tts.synth(text, { voice: voice === 'piper' ? 'kareem' : voice, speed: 1 } as never)
  const n = Math.floor((s.pcm.length * 16000) / s.sampleRate)
  const pcm = new Float32Array(n + 8000)
  for (let i = 0; i < n; i++) { const p = (i * s.sampleRate) / 16000; const k = Math.floor(p); pcm[i + 4000] = s.pcm[k]! + (p - k) * ((s.pcm[k + 1] ?? 0) - s.pcm[k]!) }
  const { segments } = await stt.transcribe(pcm, { language: 'ar', prompt: '', signal: new AbortController().signal })
  const v = judge(segments, { voicedMs: n / 16, rms: 0.1 })
  const sizes = sizesIn(v.ok ? v.text : '')
  const ok = sizes.height === height && sizes.width === width
  all++
  if (ok) right++
  console.log(`${ok ? 'PASS' : 'FAIL'} ${voice} | ${text} | ${v.ok ? v.text : '—'} | ${JSON.stringify(sizes)}`)
}
console.log(`RESULT ${right}/${all}`)
stt.stop()
setTimeout(() => process.exit(0), 300)
