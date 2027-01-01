/**
 * The whole chain in the real Unreal Engine: Arabic sentence → local model → orchestrator and policy → the editor's own server.
 *   node tests/live/blender-run.mjs tests/live/brain-unreal.ts ["sentence" …]
 * Opens its own empty project under test-results, never one of the user's. 
 * HANDS=0: the editor is open already; no window is touched, so the user can go on working.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createBrain } from '../../src/main/brain'
import { freeRamMb, freeVramMb } from '../../src/main/brain/capacity'
import { createBus } from '../../src/main/bus'
import { createHostClient } from '../../src/main/host/client'
import { createMemory, createStore } from '../../src/main/memory'
import { createOrchestrator } from '../../src/main/orchestrator'
import { createPolicyEngine } from '../../src/main/policy'
import { createCostTracker } from '../../src/main/telemetry'
import { createBlenderTools } from '../../src/main/tools/blender'
import { createMcpHub } from '../../src/main/tools/mcp'
import { createRegistry } from '../../src/main/tools/registry'
import { createUnrealTools } from '../../src/main/tools/unreal'
import { createUnrealSceneTools } from '../../src/main/tools/unreal-scene'
import { busy } from './host-away'

const hands = process.env.HANDS !== '0'
const why = process.env.IDLE === '0' || !hands ? null : busy()
if (why || freeRamMb() < 5_000) { console.log(`NOT RUN  ${why ?? `only ${freeRamMb()} MB of memory is free`}`); process.exit(3) }
const wishes = process.argv.slice(2)
const out = resolve('test-results/unreal')
mkdirSync(out, { recursive: true })
const now = Date.now
const bus = createBus()
const store = createStore({ path: ':memory:' })
const settings = () => store.settings.get()
const registry = createRegistry()
const host = hands ? createHostClient({ exePath: resolve('runtime/host/NexoraHost.exe'), log: () => undefined })
  : new Proxy({ call: async () => ({ windows: [] }) }, { get: (o, k) => (k === 'call' ? o.call : k === 'then' ? undefined : () => () => undefined) }) as unknown as ReturnType<typeof createHostClient>
await host.start()
const mcp = createMcpHub({ getSettings: settings, registry, bus })
for (const t of createUnrealTools({ host, searchRoots: [out], onOpened: () => mcp.poke('unreal') })) registry.register(t)
const blender = createBlenderTools({ bus, bridgePath: resolve('integrations/blender/nexora_bridge.py'), outputDir: join(out, 'models'), launchArgs: ['--no-window-focus'] })
for (const t of [...blender.tools, ...createUnrealSceneTools({ call: mcp.call, host, fromBlender: (c) => registry.get('blender.export')!.run({ format: 'fbx', unreal: true } as { format: 'fbx' }, c) })]) registry.register(t)
const orchestrator = createOrchestrator({ registry, policy: createPolicyEngine({ store: store.audit, now }), host, bus, store, now })
const brain = createBrain({ getKey: () => null, getSettings: settings, registry, memory: createMemory({ store, now }), cost: createCostTracker({ store, settings, now, bus }), bus, host, runtimeDir: resolve('runtime') } as Parameters<typeof createBrain>[0])
bus.on('health', (h) => console.log(`  [${h.component}] ${h.ok ? 'ok' : 'DOWN'} ${h.message}`))
const talk: string[] = []
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function ask(text: string): Promise<void> {
  const taskId = orchestrator.beginTask({ title: text, origin: 'text' })
  let said = ''
  const t = performance.now()
  await brain.run({
    text, signal: AbortSignal.timeout(Number(process.env.EACH ?? 120_000)), onText: (d) => (said += d), context: `${talk.length ? `Conversation so far:\n${talk.slice(-8).join('\n')}\n` : ''}Window in front: ${JSON.stringify('UnrealEditor — LAMHTest - Unreal Editor')}`,
    runTool: async (tool, args) => {
      const at = performance.now()
      const r = await orchestrator.run({ tool, args, taskId, origin: 'text' })
      console.log(`   ${tool}${JSON.stringify(args).slice(0, 700)} → ${r.ok ? 'ok' : 'FAILED'} ${Math.round(performance.now() - at)} ms: ${r.summary}${r.error ? ` [${r.error}]` : ''} ${JSON.stringify(r.data ?? '').slice(0, Number(process.env.SHOW ?? 500))}`)
      return r
    }
  }).catch((e: Error) => console.log('   ERROR', e.message))
  orchestrator.endTask(taskId)
  talk.push(`User: ${text}`, `LAMH: ${said.trim()}`)
  console.log(`«${text}» ${Math.round(performance.now() - t)} ms → ${said.trim() || '(silent)'}`)
}
async function shot(name: string): Promise<void> {
  const r = await registry.get('unreal.look')!.run({}, { taskId: '', stepId: '', epoch: orchestrator.epoch, signal: new AbortController().signal, log: () => undefined })
  if (r.image) writeFileSync(join(out, `${name}.${/^data:image\/(\w+)/.exec(r.image)![1]}`), Buffer.from(r.image.split(',')[1]!, 'base64'))
  else console.log('no picture', r.summary, r.error ?? '')
}
console.log('before', freeRamMb(), 'MB RAM free,', await freeVramMb(), 'MB video memory free')
const ctx = { taskId: '', stepId: '', epoch: orchestrator.epoch, signal: new AbortController().signal, log: () => undefined }
const from = performance.now()
const opened: { ok: boolean; summary: string; error?: string } = hands ? await registry.get('unreal.open')!.run({ project: 'LAMH Test' }, ctx) : { ok: true, summary: 'the editor is open' }
console.log(`open ${Math.round(performance.now() - from)} ms`, opened.summary, opened.error ?? '')
for (let i = 0; opened.ok && i < 90 && !mcp.status().find((m) => m.id === 'unreal')?.connected; i++) { mcp.poke('unreal'); await sleep(1000) }
console.log(`connected after ${Math.round(performance.now() - from)} ms:`, JSON.stringify(mcp.status()), registry.list().map((t) => t.name).join(' '))
if (mcp.status().find((m) => m.id === 'unreal')?.connected) {
  console.log('with the editor', freeRamMb(), 'MB RAM free,', await freeVramMb(), 'MB video memory free')
  for (const [i, w] of wishes.entries()) { await ask(w); await sleep(800); await shot(`u${i + 1}`) }
  if (!wishes.length) await shot('u0')
}
const { pid } = blender.status()
await blender.dispose()
if (pid) try { process.kill(pid) } catch { /* closed already */ }
await brain.dispose()
await mcp.dispose()
await host.dispose()
process.exit(0)
