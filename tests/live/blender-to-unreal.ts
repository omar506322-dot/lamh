/**
 * Builds in the real Blender, brings it into the real Unreal editor that already runs with its server, and takes pictures of both.
 *   node tests/live/blender-run.mjs tests/live/blender-to-unreal.ts ['<blender tool> <json>' …]
 * Opens its own Blender without taking the focus; closes only that one.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createBus } from '../../src/main/bus'
import { createStore } from '../../src/main/memory'
import { createBlenderTools } from '../../src/main/tools/blender'
import { createMcpHub } from '../../src/main/tools/mcp'
import { createRegistry } from '../../src/main/tools/registry'
import { createUnrealSceneTools } from '../../src/main/tools/unreal-scene'

const out = resolve('test-results/unreal')
mkdirSync(join(out, 'models'), { recursive: true })
const bus = createBus()
const store = createStore({ path: ':memory:' })
const registry = createRegistry()
const mcp = createMcpHub({ getSettings: () => store.settings.get(), registry: createRegistry(), bus })
const blender = createBlenderTools({ bus, bridgePath: resolve('integrations/blender/nexora_bridge.py'), outputDir: join(out, 'models'), launchArgs: ['--no-window-focus'] })
for (const t of [...blender.tools, ...createUnrealSceneTools({ call: mcp.call, host: { call: (async () => ({ windows: [] })) as never }, fromBlender: (ctx) => registry.get('blender.export')!.run({ format: 'fbx', unreal: true } as { format: 'fbx' }, ctx) })]) registry.register(t)
async function run(name: string, args: object = {}) {
  const t = registry.get(name)!
  const from = performance.now()
  const r = await t.run(t.input.parse(args) as never, { taskId: '', stepId: '', epoch: 1, signal: new AbortController().signal, log: (m, d) => { const e = d as { done?: number; total?: number } | undefined; if (m.startsWith('blender job')) console.log('   ', Math.round(performance.now() - from), 'ms', m, e?.done ?? '', e?.total ?? '') } })
  console.log(`${name} ${r.ok && r.verified ? 'ok' : 'FAILED'} ${Math.round(performance.now() - from)} ms: ${r.summary}${r.error ? ` [${r.error}]` : ''} ${name.startsWith('unreal') ? JSON.stringify(r.data ?? '').slice(0, 700) : ''}`)
  return r
}
const picture = (r: { image?: string }, name: string) => r.image && writeFileSync(join(out, `${name}.png`), Buffer.from(r.image.split(',')[1]!, 'base64'))
const steps = process.argv.slice(2)
await run('blender.open')
for (const line of steps.length ? steps : ['blender.create_furniture {"kind":"chair"}']) { const [, name, json] = /^(\S+)\s*(.*)$/s.exec(line)!; await run(name!, json ? JSON.parse(json) : {}) }
picture(await run('blender.inspect'), 'b1')
await run('unreal.import', { name: 'كرسي' })
picture(await run('unreal.look', { name: 'كرسي' }), 'b2')
const pid = blender.status().pid
await blender.dispose()
if (pid) try { process.kill(pid) } catch { /* closed already */ }
await mcp.dispose()
process.exit(0)
