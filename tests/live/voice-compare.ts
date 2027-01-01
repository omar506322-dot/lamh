/**
 * Compares the recognisers on real recordings: word error rate after Arabic normalisation, time, and memory.
 * node tests/live/run.mjs voice-compare <whisper|whisper-plain|cohere|cohere-cpu> <refs.json> [runtimeDir] [count]
 * refs.json: [{ "file": "<16 kHz mono wav, relative to it>", "text": "…" }]. The recordings are not part of the repository.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { CohereStt } from '../../src/main/voice/cohere'
import { buildPrompt, freeVideoMemory, type Stt, WhisperServer } from '../../src/main/voice/stt'
import { judge, words } from '../../src/main/voice/text'
import { wordErrorRate } from './word-errors'

const [engine = 'cohere', refs = '', runtimeDir = 'runtime', count = '9999', ...extra] = process.argv.slice(2)
const list = (JSON.parse(readFileSync(refs, 'utf8')) as { file: string; text: string }[]).slice(0, Number(count))
const read = (f: string): Float32Array => {
  const b = readFileSync(f)
  let p = 12
  while (b.toString('ascii', p, p + 4) !== 'data') p += 8 + b.readUInt32LE(p + 4)
  return Float32Array.from({ length: (b.length - p - 8) >> 1 }, (_, i) => b.readInt16LE(p + 8 + i * 2) / 32768)
}
const vram = await freeVideoMemory()
const threads = Number(extra[0] ?? 6)
const stt: Stt = engine.startsWith('whisper') ? new WhisperServer(resolve(runtimeDir), { backend: (b, why) => console.log('backend', b, why ?? ''), pids: () => undefined }) : new CohereStt(resolve(runtimeDir), { graphics: engine === 'cohere', threads, onReady: (b) => console.log('listens on', b) })
const prompt = engine === 'whisper' ? buildPrompt(['لمح', 'PolyBoard', 'Blender', 'Chrome', 'Minecraft', 'TLauncher'], 'ar') : ''
try {
  const t0 = performance.now()
  await stt.ready()
  console.log(`loaded in ${Math.round(performance.now() - t0)} ms, ${stt.backend}`)
  let errors = 0
  let total = 0
  const ms: number[] = []
  const rows: { ref: string; hyp: string; ms: number; p?: number; lp?: number }[] = []
  for (const r of list) {
    const pcm = read(join(dirname(refs), r.file))
    const { segments, ms: took } = await stt.transcribe(pcm, { language: 'ar', prompt, signal: new AbortController().signal })
    const v = judge(segments, { voicedMs: pcm.length / 16, rms: 0.1 })
    const hyp = v.ok ? v.text : ''
    const n = words(r.text).length
    errors += wordErrorRate(r.text, hyp) * n
    total += n
    ms.push(took)
    rows.push({ ref: r.text, hyp, ms: Math.round(took), p: segments.at(-1)?.lastWordProb, lp: segments[0]?.avgLogprob })
  }
  ms.sort((a, b) => a - b)
  const at = (q: number): number => Math.round(ms[Math.min(ms.length - 1, Math.floor(ms.length * q))]!)
  console.log(`${engine}: ${list.length} clips, ${total} words, WER ${(100 * errors / total).toFixed(1)} %, ms median ${at(0.5)} p90 ${at(0.9)} max ${at(1)}, rss ${Math.round(process.memoryUsage().rss / 1e6)} MB, video memory ${vram} -> ${await freeVideoMemory()} MB`)
  writeFileSync(join(dirname(refs), `out-${engine}-${list.length}.json`), JSON.stringify(rows, null, 1))
} finally {
  stt.stop()
}
setTimeout(() => process.exit(0), 300)
