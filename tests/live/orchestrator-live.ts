/**
 * Live check in Electron's Node with the real SQLite file, the real NexoraHost.exe and the real intent engine.
 * It touches no window, mouse or key: the probe tool asks the host to focus a window id that does not exist.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { catalog, implement } from '@shared/tool-catalog'
import { createBus } from '../../src/main/bus'
import { createHostClient } from '../../src/main/host/client'
import { createStore } from '../../src/main/memory/store'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { createOrchestrator } from '../../src/main/orchestrator'
import { createPolicyEngine } from '../../src/main/policy'
import { createTelemetry, percentile } from '../../src/main/telemetry'
import { createRegistry } from '../../src/main/tools/registry'

const root = process.cwd()
const dir = resolve(root, 'test-results/orchestrator')
let failures = 0
const check = (name: string, pass: boolean, detail = ''): void => { if (!pass) failures++; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail && `  (${detail})`}`) }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const spread = (list: number[]): string => { const s = list.toSorted((a, b) => a - b); return `n=${s.length} p50=${percentile(s, 0.5).toFixed(2)} p95=${percentile(s, 0.95).toFixed(2)} max=${s.at(-1)!.toFixed(2)} ms` }

if (process.argv[2] === 'crash') {
  // A second process that dies in the middle of a task, like a power cut would.
  const store = createStore({ path: resolve(dir, 'crash.db') })
  store.tasks.save({ id: 'crashed', title: 'مهمة', status: 'active', origin: 'voice', createdAt: 1, updatedAt: 1, steps: [
    { id: 'a', tool: 'window.focus', args: { name: 'x' }, title: 'a', status: 'running', dependsOn: [] }, { id: 'b', tool: 'input.type', args: { text: 'x' }, title: 'b', status: 'pending', dependsOn: ['a'] }] })
  createPolicyEngine({ store: store.audit, now: Date.now }).audit.append({ kind: 'session', message: 'قبل الانهيار' })
  process.kill(process.pid, 'SIGKILL')
}

rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })
console.log(`Electron ${process.versions.electron ?? '—'}, Node ${process.versions.node}, SQLite ${process.versions.sqlite}`)
check('runs inside Electron', process.versions.electron !== undefined)

const store = createStore({ path: resolve(dir, 'live.db') })
const bus = createBus()
const telemetry = createTelemetry({ bus, now: Date.now })
const policy = createPolicyEngine({ store: store.audit, now: Date.now })
const appends: number[] = []
for (let i = 0; i < 500; i++) { const t = performance.now(); policy.audit.append({ kind: 'action', message: `سطر ${i}`, ok: true }); appends.push(performance.now() - t) }
check('audit chain on disk verifies', policy.audit.verify().ok, spread(appends))

const host = createHostClient({ exePath: resolve(root, 'runtime/host/NexoraHost.exe'), log: () => {} })
const hello = await host.start()
console.log(`host ${hello.version}, pid ${hello.pid}`)
const registry = createRegistry()
const answers: string[] = []
let stubborn = false
registry.register(implement('window.focus', {
  async run(_args, ctx) {
    // Ignores the abort signal on purpose: the epoch alone must keep it out.
    if (stubborn) await wait(60)
    const answer = await host.call('windows.focus', { epoch: ctx.epoch, windowId: '1' }).then(() => 'accepted', (e: { code?: number }) => String(e.code))
    answers.push(answer)
    return { ok: true, verified: false, summary: answer }
  }
}))
for (const name of ['input.type', 'file.trash'] as const) registry.register(implement(name, { run: async () => { answers.push(`${name} RAN`); return { ok: true, verified: false, summary: '' } } }))
const orchestrator = createOrchestrator({ registry, policy, host, bus, store, now: Date.now })

try {
  await orchestrator.run({ tool: 'window.focus', args: { name: 'x' }, origin: 'text' })
  check('a current command reaches the host', answers.at(-1) === '-32003', `answer ${answers.at(-1)}, -32003 = no such window`)

  const engine = createLiveIntentEngine({ now: () => performance.now(), hasTool: (n) => n in catalog })
  const toHalt: number[] = [], toConfirmed: number[] = [], toResumed: number[] = []
  const call = host.call.bind(host)
  let halted: Promise<unknown> = Promise.resolve()
  let sentAt = 0
  host.call = ((method: 'host.halt', params: never, opts?: never) => {
    const p = call(method, params, opts)
    if (method === 'host.halt') { sentAt = performance.now(); halted = p }
    return p
  }) as typeof host.call
  stubborn = true
  for (let i = 0; i < 40; i++) {
    const began = performance.now()
    const result = orchestrator.run({ tool: 'window.focus', args: { name: 'x' }, origin: 'text' })
    while (!telemetry.snapshot()['action.start_ms'] || telemetry.snapshot()['action.start_ms']!.count < i + 2) await wait(1)
    toResumed.push(performance.now() - began)
    const heard = performance.now()
    for (const intent of engine.onPartial(`u${i}`, 'لا لا وقف')) orchestrator.handleIntent(intent)
    toHalt.push(sentAt - heard)
    await halted
    toConfirmed.push(performance.now() - heard)
    if ((await result).error !== 'interrupted') check('the caller hears about the interrupt', false)
    await wait(70)
  }
  check('late commands of cancelled steps are refused by the host', answers.slice(1).length === 40 && answers.slice(1).every((a) => a === '-32001' || a === '-32002'), [...new Set(answers.slice(1))].join())
  console.log(`      "وقف" heard → halt sent       ${spread(toHalt)}`)
  console.log(`      "وقف" heard → host confirmed  ${spread(toConfirmed)}`)
  console.log(`      new request after a stop → running  ${spread(toResumed)}`)
  check('halt confirmed under 50 ms (p95)', percentile(toConfirmed.toSorted((a, b) => a - b), 0.95) < 50)

  // The host is working again for a newer command when the old one finally arrives.
  answers.length = 0
  const old = orchestrator.run({ tool: 'window.focus', args: { name: 'old' }, origin: 'text' })
  while (!host.connected || orchestrator.tasks().at(-1)!.steps[0]!.status !== 'running') await wait(1)
  orchestrator.interrupt('cancel')
  stubborn = false
  await orchestrator.run({ tool: 'window.focus', args: { name: 'new' }, origin: 'text' })
  await old
  await wait(80)
  check('with the host running again, only the old command is refused', answers.join() === '-32003,-32001', answers.join())

  const trash = orchestrator.run({ tool: 'file.trash', args: { path: resolve(dir, 'nothing.txt') }, origin: 'text' })
  await wait(20)
  orchestrator.interrupt('cancel')
  await trash
  check('an unapproved deletion never ran', !answers.includes('file.trash RAN'))

  const child = spawn(process.execPath, [process.argv[1]!, 'crash'], { env: process.env, stdio: 'inherit', windowsHide: true })
  await new Promise((r) => child.once('exit', r))
  const after = createStore({ path: resolve(dir, 'crash.db') })
  const audit = createPolicyEngine({ store: after.audit, now: Date.now })
  const revived = createOrchestrator({ registry, policy: audit, host, bus: createBus(), store: after, now: Date.now })
  revived.restore()
  await wait(50)
  check('a task cut off by a killed process comes back paused', revived.tasks()[0]?.status === 'paused' && revived.tasks()[0]?.steps[0]?.status === 'cancelled')
  check('and nothing of it ran', !answers.includes('input.type RAN'))
  check('its audit chain survived', audit.audit.verify().ok && audit.audit.verify().count > 0)
  revived.dispose()
  after.close()
} finally {
  orchestrator.dispose()
  await host.dispose()
  store.close()
}
let alive = true
try { process.kill(hello.pid, 0) } catch { alive = false }
check('the host process is gone', !alive)
console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
process.exit(failures ? 1 : 0)
