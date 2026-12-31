/**
 * Blender goes away in every way it can, and unsaved work has to come back:
 *   node tests/live/blender-run.mjs tests/live/blender-closed.ts
 * Opens its own Blender behind the other windows, writes only to test-results, ends only what it started.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ToolResult } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { createBlenderTools } from '../../src/main/tools/blender'

const out = resolve('test-results/blender/closed')
const recoveryDir = resolve('test-results/blender/recovery')
for (const d of [out, recoveryDir]) { rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }) }
const bus = createBus()
const told: string[] = []
bus.on('health', (h) => console.log(`  [${h.ok ? 'ok' : 'down'}] ${h.message}`))
bus.on('voice', (e) => { if (e.type === 'assistant_text') { told.push(e.text); console.log('  told:', e.text) } })
const blender = createBlenderTools({ bus, bridgePath: resolve('integrations/blender/nexora_bridge.py'), outputDir: out, recoveryDir, launchArgs: ['--no-window-focus'] })
const pids = new Set<number>()
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function run(name: string, args: object = {}): Promise<ToolResult> {
  const t = performance.now()
  const tool = blender.tools.find((x) => x.name === name)!
  const r = await tool.run(tool.input.parse(args), { taskId: 't', stepId: 's', epoch: 1, signal: new AbortController().signal, log: () => {} })
  const { pid } = blender.status()
  if (pid) pids.add(pid)
  console.log(`${name} ${Math.round(performance.now() - t)} ms: ${r.ok ? '' : 'FAILED '}${r.summary}${r.error ? ` [${r.error}]` : ''}`)
  return r
}
const names = async (): Promise<string> => JSON.stringify(((await run('blender.inspect')).data as { objects: { name: string }[] }).objects.map((o) => o.name))
const gone = async (): Promise<void> => { for (let i = 0; i < 60 && blender.status().connected; i++) await wait(100); assert.equal(blender.status().connected, false); await wait(1500) }
// What the save dialog's "Don't Save" button does, without a mouse: the exit goes through Blender's own path.
const discardAndQuit = "import bpy\nbpy.app.timers.register(lambda: bpy.ops.wm.quit_blender() and None, first_interval=0.3)"

try {
  assert.ok((await run('blender.create_table', { top: { color: '#3b2314' } })).verified)
  await wait(300)
  // 1. Closed politely while it holds unsaved work: Blender asks, and stays.
  const asked = execFileSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${blender.status().pid}).CloseMainWindow()`], { windowsHide: true }).toString().trim()
  await wait(3000)
  assert.equal(asked, 'True')
  assert.ok(blender.status().connected, 'Blender must ask before it drops unsaved work')
  console.log('1. a close request with unsaved work: Blender stays open and asks')

  // 2. Closed for good without saving.
  await run('blender.python', { purpose: 'اختبار', code: discardAndQuit })
  await gone()
  assert.match(told.at(-1)!, /تسكّر.*خبّيت نسخة/)
  const next = await run('blender.lighting', { preset: 'sunset' })
  assert.match(next.summary, /رجّعت الشغل/)
  assert.match(await names(), /Table/)
  console.log('2. closed without saving: the next request got the table back, and the user was told')

  // 3. Crash (ended from outside, as a driver fault would).
  assert.ok((await run('blender.create_furniture', { kind: 'chair' })).verified)
  await wait(1800)
  process.kill(blender.status().pid!)
  await gone()
  assert.match(told.at(-1)!, /وقف فجأة.*خبّيت نسخة/)
  const after = await run('blender.camera', {})
  assert.match(after.summary, /رجّعت الشغل/)
  const list = await names()
  assert.match(list, /Table/)
  assert.match(list, /Chair/)
  console.log('3. crash 1.8 s after the last change: table and chair are back')

  // 4. Saved work: reopened as it is, without a recovery file.
  const before = readdirSync(out).length
  assert.ok((await run('blender.save', { path: 'project.blend' })).verified)
  await wait(500)
  process.kill(blender.status().pid!)
  await gone()
  const again = await run('blender.inspect')
  assert.match(again.summary, /project\.blend/)
  assert.equal(readdirSync(out).length, before + 1)
  assert.equal(blender.status().file, resolve(out, 'project.blend'))
  console.log('4. crash after saving: the project itself was reopened')

  // 5. A new empty scene was asked for: nothing comes back into it, the copy is put next to the other files.
  assert.ok((await run('blender.add_object', { kind: 'sphere' })).verified)
  await wait(1800)
  process.kill(blender.status().pid!)
  await gone()
  const fresh = await run('blender.new')
  assert.match(fresh.summary, /حطيت نسخته/)
  assert.equal(await names(), '[]')
  console.log('5. "new scene" stays empty and names the copy')

  // 6. The app ends: Blender stays, with the user's work.
  const { pid } = blender.status()
  await blender.dispose()
  await wait(1500)
  assert.doesNotThrow(() => process.kill(pid!, 0))
  assert.ok(!told.at(-1)!.includes('undefined') && existsSync(recoveryDir))
  console.log('6. the app ended, Blender stayed open')
  console.log('ALL PASSED')
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  await blender.dispose()
  for (const pid of pids) try { process.kill(pid) } catch { /* already gone */ }
}
