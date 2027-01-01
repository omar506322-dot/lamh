/**
 * Ears and brain on the graphics card at the same time, as in the app: which hearing model is chosen, how fast both answer, what is left.
 *   node tests/live/blender-run.mjs tests/live/together.ts [corpus.json] [brain first]
 * About a minute. Nothing is recorded or played. Refuses to start while a game runs or memory is short.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { settingsSchema } from '@shared/contracts'
import { catalog, implement, type ToolName } from '@shared/tool-catalog'
import { createBrain } from '../../src/main/brain'
import { freeRamMb, freeVramMb } from '../../src/main/brain/capacity'
import { createBus } from '../../src/main/bus'
import { createRegistry } from '../../src/main/tools/registry'
import { BRAIN_MB, CohereStt, SPARE_MB } from '../../src/main/voice/cohere'

const game = execFileSync('powershell.exe', ['-NoProfile', '-Command', '(Get-Process javaw, Minecraft.Windows, UnrealEditor, RobloxPlayerBeta -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0).ProcessName'], { encoding: 'utf8' }).trim()
if (game || freeRamMb() < 4_500) { console.log(`NOT RUN: ${game || `only ${freeRamMb()} MB of memory is free`}`); process.exit(3) }
const [corpus = 'test-results/ears/corpus/h16.json', order] = process.argv.slice(2)
const clips = (JSON.parse(readFileSync(corpus, 'utf8')) as { file: string; text: string }[]).slice(0, 24)
const pcm = (file: string): Float32Array => { const b = readFileSync(resolve(dirname(corpus), file)); const at = b.indexOf('data') + 8; return Float32Array.from({ length: (b.length - at) >> 1 }, (_, i) => b.readInt16LE(at + i * 2) / 32768) }
const median = (x: number[]): number => [...x].sort((a, b) => a - b)[x.length >> 1] ?? NaN
const memory = async (): Promise<string> => `RAM free ${freeRamMb()} MB, video memory free ${await freeVramMb()} MB`
const runtimeDir = resolve('runtime')
const bus = createBus()
const registry = createRegistry()
for (const name of Object.keys(catalog) as ToolName[]) registry.register(implement(name, { run: async () => ({ ok: true, verified: true, summary: 'تم.' }) }))
let first = 0
bus.on('metric', (m) => { if (m.name === 'brain.first_token_ms') first = m.value })
const settings = settingsSchema.parse({})
const brain = createBrain({
  getKey: () => null, getSettings: () => settings, registry, bus, runtimeDir,
  memory: { search: () => [], add: () => ({ ok: true }) }, cost: { assertAllowed: () => {}, record: () => 0 }
} as unknown as Parameters<typeof createBrain>[0])
const stt = new CohereStt(runtimeDir, { reserved: () => (['ready', 'starting'].includes(brain.status().state) ? SPARE_MB : BRAIN_MB) })
const on = (): string => { const g = (stt as unknown as { gpu: { large: boolean } | null }).gpu; return stt.backend === 'gpu' ? (g?.large ? 'large, card' : 'small, card') : 'small, processor' }
const hear = async (n: number, from = 0): Promise<number[]> => {
  const took: number[] = []
  for (const c of clips.slice(from, from + n)) { const t = performance.now(); await stt.transcribe(pcm(c.file), { language: 'ar', prompt: '', signal: new AbortController().signal }); took.push(performance.now() - t) }
  return took
}
const loadBrain = async (): Promise<void> => { const t = performance.now(); await brain.warm(); console.log(`brain ready in ${Math.round(performance.now() - t)} ms, size ${brain.status().size}; ${await memory()}`) }
const ask = async (text: string): Promise<number> => {
  const t = performance.now()
  const used: string[] = []
  await brain.run({ text, signal: AbortSignal.timeout(60_000), onText: () => undefined, context: '', runTool: async (tool, args) => { used.push(`${tool}${JSON.stringify(args)}`); return { ok: true, verified: true, summary: 'تم.' } } })
  const ms = performance.now() - t
  console.log(`   «${text}» ${Math.round(ms)} ms, first token ${Math.round(first)} ms → ${used.join(' ').slice(0, 130)}`)
  return ms
}
console.log('before', await memory())
if (order) await loadBrain()
await stt.ready()
await hear(3)
for (let i = 0; i < 60 && stt.backend !== 'gpu'; i++) { await hear(1, i % 20); await new Promise((r) => setTimeout(r, 250)) }
console.log(`hearing: ${on()}; ${await memory()}`)
if (!order) await loadBrain()
const alone = await hear(clips.length)
console.log(`hearing (${on()}) median ${Math.round(median(alone))} ms, slowest ${Math.round(Math.max(...alone))} ms; ${await memory()}`)
const WISHES = ['خلي العرض 83 والارتفاع 241', 'افتح المفكرة واكتب فيها قائمة مشتريات: خشب وبراغي', 'اصنع طاولة خشب في بلندر وبجانبها كرسي أحمر', 'ما اسم البرنامج الذي أمامي؟']
console.log('brain alone', Math.round(median(await WISHES.reduce<Promise<number[]>>(async (all, w) => [...(await all), await ask(w)], Promise.resolve([])))), 'ms median')
let busy = true
const during: number[] = []
const listening = (async () => { while (busy) during.push(...(await hear(1, during.length % clips.length))) })()
await ask(WISHES[1]!)
await ask(WISHES[2]!)
busy = false
await listening
console.log(`hearing while the brain writes: median ${Math.round(median(during))} ms, slowest ${Math.round(Math.max(...during))} ms; ${await memory()}`)
stt.stop()
await brain.dispose()
process.exit(0)
