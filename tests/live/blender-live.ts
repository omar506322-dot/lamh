/**
 * End-to-end check against the real Blender through the tool layer:  node tests/live/blender-run.mjs tests/live/blender-live.ts
 * Opens its own Blender window, works only inside test-results/blender, and closes only the process it started.
 */
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Bus, ToolContext, ToolResult } from '@shared/contracts'
import { type BlenderTools, createBlenderTools } from '../../src/main/tools/blender'

const root = resolve('.')
const outputDir = join(root, 'test-results', 'blender', 'live')
rmSync(outputDir, { recursive: true, force: true })
mkdirSync(outputDir, { recursive: true })
const bus: Bus = { emit: (name, payload) => name === 'health' && console.log('  health', (payload as { message: string }).message), on: () => () => {} }
const blender: BlenderTools = createBlenderTools({ bus, bridgePath: join(root, 'integrations', 'blender', 'nexora_bridge.py'), outputDir, launchArgs: ['--no-window-focus'] })
const tools = new Map(blender.tools.map((t) => [t.name, t]))
let epoch = 1
let shots = 0

function start(name: string, args: object = {}, signal = new AbortController().signal, at = epoch): Promise<ToolResult> {
  const tool = tools.get(name)!
  const parsed = tool.input.parse(args)
  const context: ToolContext = { taskId: 't', stepId: name, epoch: at, signal, log: (m) => m.includes('%') || console.log('   ·', m) }
  return tool.run(parsed, context)
}
async function run(name: string, args: object = {}): Promise<ToolResult> {
  const t = performance.now()
  const r = await start(name, args)
  console.log(`${r.ok && r.verified ? 'OK  ' : 'FAIL'} ${name} ${Math.round(performance.now() - t)} ms — ${r.summary}${r.error ? ` [${r.error}]` : ''}`)
  return r
}
const good = (r: ToolResult) => (assert.ok(r.ok && r.verified, JSON.stringify(r).slice(0, 1500)), r)
async function shot(label: string) {
  const r = await start('blender.inspect')
  assert.ok(r.image, JSON.stringify(r.data).slice(0, 600))
  writeFileSync(join(outputDir, `${String(++shots).padStart(2, '0')}-${label}.png`), Buffer.from(r.image.split(',')[1]!, 'base64'))
  return r.data as any
}

try {
  // The user keeps talking while Blender is still starting.
  const t0 = performance.now()
  const opening = start('blender.open')
  const table = start('blender.create_table', { top: { material: 'wood' } })
  const opened = await opening
  console.log(`open: ${Math.round(performance.now() - t0)} ms — ${opened.summary}`)
  good(opened)
  const made = good(await table)
  console.log(`table visible: ${Math.round(performance.now() - t0)} ms after the first word — ${made.summary}`)
  const size = (made.data as any).created.size as number[]
  assert.deepEqual(size.map((v) => Math.round(v * 100)), [160, 90, 75])
  assert.equal(blender.status().dirty, true)
  await new Promise((r) => setTimeout(r, 1500))
  await shot('table')

  good(await run('blender.set_look', { target: 'all', color: '#3b2314' }))
  await shot('dark-brown')
  good(await run('blender.set_look', { target: 'legs', color: '#101010' }))
  await shot('black-legs')
  good(await run('blender.lighting', { preset: 'sunset' }))
  await new Promise((r) => setTimeout(r, 800))
  const lit = await shot('sunset')
  assert.equal(lit.lighting, 'sunset')

  good(await run('blender.undo'))
  const undone = await shot('undo')
  assert.equal(undone.lighting, 'studio')
  good(await run('blender.lighting', { preset: 'sunset' }))

  // Cancel in the middle of a queue: twelve operations, stopped while an early one is running.
  const before = await shot('before-cancel')
  const kinds = ['chair', 'lamp', 'shelf', 'bed']
  const abort = new AbortController()
  const queue = Array.from({ length: 12 }, (_, i) => start('blender.create_furniture', { kind: kinds[i % 4] }, abort.signal))
  const first = await queue[0]!
  await new Promise((r) => setTimeout(r, 90))
  const t1 = performance.now()
  blender.cancelBelow(++epoch)
  abort.abort()
  const outcome = await Promise.all(queue)
  const settled = Math.round(performance.now() - t1)
  const finished = outcome.filter((r) => r.ok).length
  await new Promise((r) => setTimeout(r, 2500))
  const after = await shot('after-cancel')
  console.log(`cancel: ${finished} of 12 had finished, everything settled in ${settled} ms, objects ${before.objectCount} -> ${after.objectCount} (2.5 s later)`)
  assert.ok(first.ok)
  assert.equal(after.objectCount, before.objectCount + finished)
  assert.ok(finished < 4)
  const stale = await start('blender.add_object', { kind: 'cube' }, undefined, epoch - 1)
  assert.equal(stale.ok, false)
  console.log(`stale epoch refused: ${stale.error}`)
  good(await run('blender.undo', { steps: finished }))

  good(await run('blender.camera', { angle: 'three_quarter' }))
  await shot('camera')
  const saved = good(await run('blender.save', { path: 'table.blend' }))
  assert.equal(blender.status().dirty, false)
  assert.equal(tools.get('blender.new')!.assess!({}), null)
  good(await run('blender.save'))

  // An existing file that is not ours needs approval, and is refused when nobody was asked.
  writeFileSync(join(outputDir, 'someone-else.blend'), 'not mine')
  const refused = await start('blender.save', { path: 'someone-else.blend' })
  assert.match(refused.error!, /^overwrite/)
  assert.equal(tools.get('blender.save')!.assess!({ path: 'someone-else.blend' })?.risk, 'sensitive')

  const glb = good(await run('blender.export', { format: 'glb', path: 'table.glb' }))
  console.log('  glb', JSON.stringify(glb.data))
  // Editing continues while the render runs in the background.
  const t2 = performance.now()
  const rendering = start('blender.render', { quality: 'preview' })
  await new Promise((r) => setTimeout(r, 1200))
  const meanwhile = await run('blender.add_object', { kind: 'sphere', material: 'gold' })
  const during = Math.round(performance.now() - t2)
  const rendered = good(await rendering)
  console.log(`render ${JSON.stringify({ ...(rendered.data as object) })}; an edit finished ${during} ms after it began, render total ${Math.round(performance.now() - t2)} ms`)
  good(meanwhile)
  good(await run('blender.undo'))

  // A realistic render, first cancelled halfway, then finished.
  const stopRender = new AbortController()
  const doomed = start('blender.render', { quality: 'realistic' }, stopRender.signal)
  await new Promise((r) => setTimeout(r, 6000))
  const t4 = performance.now()
  stopRender.abort()
  assert.equal((await doomed).error, 'cancelled')
  console.log(`render cancelled in ${Math.round(performance.now() - t4)} ms`)
  const realistic = good(await run('blender.render', { quality: 'realistic' }))
  console.log('  realistic', JSON.stringify(realistic.data))
  for (const format of ['fbx', 'obj', 'stl']) good(await run('blender.export', { format }))

  const python = good(await run('blender.python', { purpose: 'اختبار', code: 'import bpy\nbpy.ops.mesh.primitive_cube_add(size=0.2, location=(0,0,2))\nprint(len(bpy.data.objects))' }))
  assert.equal((python.data as any).added.length, 1)
  const broken = await start('blender.python', { purpose: 'اختبار', code: 'import bpy\nbpy.ops.mesh.primitive_cube_add()\nraise ValueError("boom")' })
  assert.match(broken.error!, /ValueError: boom/)
  const loop = new AbortController()
  const endless = start('blender.python', { purpose: 'اختبار', code: 'while True:\n    try:\n        x = 1\n    except Exception:\n        pass' }, loop.signal)
  setTimeout(() => loop.abort(), 400)
  const t3 = performance.now()
  assert.equal((await endless).error, 'cancelled')
  console.log(`endless script stopped ${Math.round(performance.now() - t3 - 400)} ms after the stop`)
  const end = await shot('end')
  assert.equal(end.objectCount, 2)

  // Unsaved work: "new" is announced to the policy and refused without it.
  const refusal = await start('blender.new')
  assert.match(refusal.error!, /^unsaved/)
  assert.equal(tools.get('blender.new')!.assess!({})?.risk, 'sensitive')
  good(await run('blender.new'))
  for (const [name, args] of [
    ['blender.create_furniture', { kind: 'chair', main: { color: '#7a1f2b', material: 'leather' }, accent: { material: 'metal' } }],
    ['blender.create_furniture', { kind: 'lamp' }],
    ['blender.create_furniture', { kind: 'bed' }],
    ['blender.create_furniture', { kind: 'shelf' }],
    ['blender.create_table', { shape: 'round', top: { material: 'marble' }, legs: { material: 'gold' } }],
    ['blender.add_object', { kind: 'text', text: 'مرحبا 2026', material: 'metal' }]
  ] as const) good(await run(name, args))
  good(await run('blender.transform', { target: 'last', scale: 1.5, rotate: [0, 0, 20] }))
  good(await run('blender.set_look', { target: 'chair', material: 'wood' }))
  good(await run('blender.camera', { angle: 'front' }))
  await new Promise((r) => setTimeout(r, 1000))
  await shot('many')
  void saved
  console.log('ALL LIVE CHECKS PASSED')
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  const { pid } = blender.status()
  if (!process.argv.includes('--keep')) {
    await blender.dispose()
    if (pid) process.kill(pid)
  }
}
