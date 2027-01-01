/**
 * Spoken sentences to real things in the real Blender:  python tests/live/hidden.py blender-things
 * Opens its own Blender, writes only to test-results, closes only what it started.
 */
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Bus, ToolContext, ToolResult } from '@shared/contracts'
import { createLiveIntentEngine } from '../../src/main/nlu/engine'
import { correctRun, followUps } from '../../src/main/orchestrator/amend'
import { createBlenderTools } from '../../src/main/tools/blender'

const outputDir = resolve('test-results/blender/things')
rmSync(outputDir, { recursive: true, force: true })
mkdirSync(outputDir, { recursive: true })
const bus: Bus = { emit: () => undefined, on: () => () => {} }
const searched: string[] = []
const blender = createBlenderTools({ bus, bridgePath: resolve('integrations/blender/nexora_bridge.py'), outputDir, launchArgs: ['--no-window-focus'], pictures: async (query) => { searched.push(query); return true } })
const tools = new Map(blender.tools.map((t) => [t.name, t]))
async function run(name: string, args: object = {}): Promise<ToolResult> {
  const tool = tools.get(name)!
  const context: ToolContext = { taskId: 't', stepId: name, epoch: 1, signal: new AbortController().signal, log: () => undefined }
  const t = performance.now()
  const r = await tool.run(tool.input.parse(args), context)
  console.log(`${r.ok && r.verified ? 'OK  ' : 'FAIL'} ${name} ${JSON.stringify(args).slice(0, 110)} ${Math.round(performance.now() - t)} ms: ${r.summary}${r.error ? ` [${r.error}]` : ''}`)
  return r
}
let shots = 0
async function shot(label: string): Promise<void> {
  await new Promise((r) => setTimeout(r, 900))
  const r = await run('blender.inspect')
  if (r.image) writeFileSync(join(outputDir, `${++shots}-${label}.png`), Buffer.from(r.image.split(',')[1]!, 'base64'))
}
const engine = createLiveIntentEngine({ now: () => performance.now(), hasTool: (n) => tools.has(n) })
engine.setContext({ activeApp: 'blender — Blender 5.3' })
let n = 0
async function say(text: string): Promise<ToolResult[]> {
  console.log(`« ${text} »`)
  const out: ToolResult[] = []
  for (const i of engine.onFinal(`u${++n}`, text)) {
    assert.ok(i.kind === 'action' || i.kind === 'amend', `not understood: ${JSON.stringify(i)}`)
    const calls = i.kind === 'action' ? [{ tool: i.tool, args: i.args }] : followUps(i.target, i.patch)
    for (const c of calls) { const r = await run(c.tool, c.args); assert.ok(r.ok && r.verified, JSON.stringify(r).slice(0, 900)); out.push(r) }
  }
  assert.ok(out.length, 'nothing was done')
  return out
}

try {
  await run('blender.open')
  await say('سوي كاسة شاي')
  await shot('tea')
  await say('ابني لي صاروخ')
  await say('خلي الصاروخ أزرق')
  await shot('rocket-blue')
  const undone = await run('blender.undo')
  assert.ok(undone.ok && undone.verified)
  await say('كبر الصاروخ')
  engine.setContext({ lastObject: 'rocket' })
  await say('خلي الكاسة خضراء')
  await shot('tea-green')
  const gone = await say('احذف الكاسة')
  assert.deepEqual((gone[0]!.data as any).left, ['Rocket'])
  const again = await run('blender.remove', { target: 'tea glass' })
  assert.equal(again.ok, false)
  const back = await run('blender.undo')
  assert.ok(back.ok && back.verified)
  const [palm] = await say('سوي نخلة ارتفاعها 3 متر من خيالك')
  assert.ok(Math.abs((palm!.data as any).created.size[2] - 3) < 0.05)
  assert.deepEqual(searched, ['كاسة شاي', 'صاروخ'])
  for (const c of correctRun('blender.make', { thing: 'palm' }, { thing: 'mushroom' })) { const r = await run(c.tool, c.args); assert.ok(r.ok && r.verified, JSON.stringify(r)) }
  await run('blender.new').catch(() => undefined)
  // A design of the model's own, with the curved parts.
  const own = await run('blender.compose', { name: 'Vase', height: 0.4, parts: [
    { kind: 'lathe', name: 'Body', profile: [[0.05, 0], [0.1, 0.1], [0.06, 0.25], [0.08, 0.3]], wall: 0.006, color: '#1d4ed8', material: 'plastic' },
    { kind: 'tube', name: 'Handle', path: [[0.07, 0, 0.24], [0.14, 0, 0.22], [0.1, 0, 0.1]], radius: 0.008, mirror: true, color: '#d4af37', material: 'gold' },
    { kind: 'prism', name: 'Leaf', outline: [[0, 0], [0.02, 0.05], [0, 0.12], [-0.02, 0.05]], height: 0.003, location: [0.03, 0, 0.3], rotation: [60, 0, 0], around: 6, color: '#2f7d32' }
  ] })
  assert.ok(own.ok && own.verified)
  await shot('vase')
  for (const s of ['سوي مسجد', 'ابني فيراري', 'سوي وردة حمراء وشمعة']) await say(s)
  await shot('many')
  const everything = await run('blender.inspect')
  assert.match(JSON.stringify(everything.data), /Tea Glass/)
  console.log('ALL PASSED')
} catch (e) { console.log('FAILED', e); process.exitCode = 1 } finally {
  const pid = blender.status().pid
  await blender.dispose()
  if (pid) process.kill(pid)
}
