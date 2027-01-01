/**
 * LAMH's Unreal tools against a real editor that already runs with its server, without a model and without touching a window.
 *   node tests/live/blender-run.mjs tests/live/unreal-scene.ts '<tool> <json>' …      a picture after each: test-results/unreal/s1.png …
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { createBus } from '../../src/main/bus'
import { createStore } from '../../src/main/memory'
import { createMcpHub } from '../../src/main/tools/mcp'
import { createRegistry } from '../../src/main/tools/registry'
import { createUnrealSceneTools } from '../../src/main/tools/unreal-scene'

mkdirSync('test-results/unreal', { recursive: true })
const store = createStore({ path: ':memory:' })
const mcp = createMcpHub({ getSettings: () => store.settings.get(), registry: createRegistry(), bus: createBus() })
const tools = createUnrealSceneTools({ call: mcp.call, host: { call: (async () => ({ windows: [] })) as never } })
const ctx = { taskId: '', stepId: '', epoch: 1, signal: new AbortController().signal, log: () => undefined }
const run = async (name: string, args: unknown) => { const t = tools.find((x) => x.name === name)!; return t.run(t.input.parse(args), ctx) }
for (const [i, line] of process.argv.slice(2).entries()) {
  const [, name, json] = /^(\S+)\s*(.*)$/s.exec(line)!
  const from = performance.now()
  const r = await run(name!, json ? JSON.parse(json) : {})
  console.log(`${name} ${r.ok ? 'ok' : 'FAILED'} ${Math.round(performance.now() - from)} ms: ${r.summary}${r.error ? ` [${r.error}]` : ''} ${JSON.stringify(r.data ?? '').slice(0, Number(process.env.SHOW ?? 300))}`)
  const look = name === 'unreal.look' ? r : await run('unreal.look', {})
  if (look.image) writeFileSync(`test-results/unreal/s${i + 1}.png`, Buffer.from(look.image.split(',')[1]!, 'base64'))
}
await mcp.dispose()
process.exit(0)
