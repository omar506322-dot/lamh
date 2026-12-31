/**
 * The whole chain with nothing replaced: Arabic sentence → local model → orchestrator and policy → real Blender.
 *   node tests/live/blender-run.mjs tests/live/brain-blender.ts
 * Opens its own Blender window, writes only to test-results, closes only what it started.
 */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { HostClient } from '@shared/contracts'
import { createBrain } from '../../src/main/brain'
import { createBus } from '../../src/main/bus'
import { createMemory, createStore } from '../../src/main/memory'
import { createOrchestrator } from '../../src/main/orchestrator'
import { createPolicyEngine } from '../../src/main/policy'
import { createCostTracker } from '../../src/main/telemetry'
import { createBlenderTools } from '../../src/main/tools/blender'
import { createRegistry } from '../../src/main/tools/registry'

const out = resolve('test-results/brain/blender')
mkdirSync(out, { recursive: true })
const now = Date.now
const bus = createBus()
const store = createStore({ path: ':memory:' })
const settings = () => store.settings.get()
const registry = createRegistry()
const blender = createBlenderTools({ bus, bridgePath: resolve('integrations/blender/nexora_bridge.py'), outputDir: out, launchArgs: ['--no-window-focus'] })
for (const t of blender.tools) registry.register(t)
// This check never touches windows, mouse or keyboard, so no host is started.
const host: HostClient = { call: async () => { throw new Error('no host in this check') }, onNotification: () => () => {}, connected: false }
const orchestrator = createOrchestrator({ registry, policy: createPolicyEngine({ store: store.audit, now }), host, bus, store, now, onEpoch: (e) => blender.cancelBelow(e) })
const tracker = createCostTracker({ store, settings, now, bus })
const brain = createBrain({ getKey: () => null, getSettings: settings, registry, memory: createMemory({ store, now }), cost: { ...tracker, record: (u) => { console.log(`   (prompt ${u.inputTokens}, reused ${u.cachedTokens}, answer ${u.outputTokens})`); return tracker.record(u) } }, bus })
bus.on('health', (h) => console.log(`  [${h.component}] ${h.ok ? 'ok' : 'DOWN'} ${h.message}`))
const talk: string[] = []
bus.on('metric', (m) => { if (m.name === 'brain.first_token_ms') console.log(`   (first token ${Math.round(m.value)} ms)`) })

async function ask(text: string, stopAfterMs?: number): Promise<string[]> {
  const taskId = orchestrator.beginTask({ title: text, origin: 'text' })
  const stop = new AbortController()
  const used: string[] = []
  let said = ''
  const t = performance.now()
  if (stopAfterMs) setTimeout(() => { stop.abort(); orchestrator.interrupt('stop') }, stopAfterMs)
  await brain.run({
    text, signal: stop.signal, onText: (d) => (said += d), context: talk.length ? `Conversation so far:\n${talk.slice(-8).join('\n')}` : '',
    runTool: async (tool, args) => {
      const started = performance.now()
      const r = await orchestrator.run({ tool, args, taskId, origin: 'text' })
      used.push(tool)
      console.log(`   ${tool}${JSON.stringify(args)} → ${r.ok ? (r.verified ? 'verified' : 'unverified') : 'FAILED'} ${Math.round(performance.now() - started)} ms: ${r.summary}${r.error ? ` [${r.error}]` : ''}`)
      return r
    }
  })
  orchestrator.endTask(taskId)
  talk.push(`User: ${text}`, `NEXORA: ${said.trim()}`)
  console.log(`«${text}» ${Math.round(performance.now() - t)} ms → ${said.trim() || '(silent)'}`)
  return used
}
async function look(label: string): Promise<any> {
  const r = await registry.get('blender.inspect')!.run({}, { taskId: '', stepId: '', epoch: orchestrator.epoch, signal: new AbortController().signal, log: () => {} })
  if (r.image) writeFileSync(join(out, `${label}.png`), Buffer.from(r.image.split(',')[1]!, 'base64'))
  return r.data
}

try {
  await brain.warm()
  await ask('اعملي طاولة خشب ببلندر لونها بني غامق وأرجلها سودا')
  const one = await look('1-table')
  assert.match(JSON.stringify(one), /table/i)
  await ask('خلي الإضاءة زي وقت الغروب')
  assert.equal((await look('2-sunset')).lighting, 'sunset')
  await ask('كبّرها شوي')
  await ask('ضيف جنبها كرسي أحمر ولمبة')
  const many = JSON.stringify(await look('3-more'))
  assert.match(many, /chair/i)
  assert.match(many, /lamp/i)
  const steps = await ask('صمملي غرفة نوم: سرير وخزانة رفوف وطاولة صغيرة، وبعدين غير الإضاءة لليل', 9000)
  const stopped = JSON.stringify(await look('4-stopped'))
  await new Promise((r) => setTimeout(r, 4000))
  assert.equal(JSON.stringify(await look('4-stopped-later')), stopped, 'something changed after the stop')
  console.log(`stopped after ${steps.length} step(s); nothing changed in the next 4 s`)
  console.log('WHOLE CHAIN PASSED')
} catch (e) {
  console.log('FAILED', e)
  process.exitCode = 1
} finally {
  const { pid } = blender.status()
  await brain.dispose()
  await blender.dispose()
  if (pid) process.kill(pid)
  orchestrator.dispose()
  store.close()
}
