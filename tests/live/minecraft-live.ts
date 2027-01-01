/**
 * The real game, for a run with the user beside it. It makes one new flat creative world called "LAMH Test" and works
 * only in there: any other world open means it stops. It starts nothing and signs in to nothing; open the game first.
 * The window comes to the front, the mouse moves and the chat is typed in, so ask before running. Touching the mouse
 * or the keyboard stops it.
 *   node tests/live/host-run.mjs minecraft-live --go            new world, then every step
 *   node tests/live/host-run.mjs minecraft-live --go --here     the world "LAMH Test" is already open
 *   node tests/live/host-run.mjs minecraft-live                 only looks: which game, which screen
 * The test world stays; delete it in the game if it is not wanted.
 */
import { resolve } from 'node:path'
import type { ToolContext, ToolResult } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { createHostClient } from '../../src/main/host/client'
import { createMinecraftTools } from '../../src/main/tools/minecraft'

const WORLD = 'LAMH Test'
const go = process.argv.includes('--go')
const here = process.argv.includes('--here')
const host = createHostClient({ exePath: resolve('runtime/host/NexoraHost.exe'), log: (m, d) => console.log('     ', m, d ?? '') })
const bus = createBus()
bus.on('voice', (e) => { if (e.type === 'assistant_text') console.log('     says:', e.text) })
const stop = new AbortController()
host.onNotification((n) => { if (n.method === 'event.userInput' && go) stop.abort() })
const { tools, dispose } = createMinecraftTools({ host, bus })

let failures = 0
async function step(name: string, args: Record<string, unknown>, o: { stopAfterMs?: number; want?: (r: ToolResult) => boolean } = {}): Promise<ToolResult> {
  const spec = tools.find((t) => t.name === name)!
  const input = spec.input.parse(args)
  const risk = spec.assess?.(input)
  if (risk?.risk === 'sensitive') throw new Error(`${name} would need an approval: ${risk.reason}`)
  const own = new AbortController()
  const timer = o.stopAfterMs === undefined ? null : setTimeout(() => own.abort(), o.stopAfterMs)
  const ctx: ToolContext = { taskId: 't', stepId: 's', epoch: 1, signal: AbortSignal.any([own.signal, stop.signal]), log: () => undefined }
  const at = performance.now()
  const result = await spec.run(input, ctx).catch((e: Error): ToolResult => ({ ok: false, verified: false, summary: e.message, error: e.name }))
  if (timer) clearTimeout(timer)
  if (stop.signal.aborted) throw new Error('stopped: the mouse or the keyboard was used')
  const good = o.want ? o.want(result) : result.ok && result.verified
  if (!good) failures++
  console.log(`${good ? 'PASS' : 'FAIL'}  ${name} ${JSON.stringify(args)}  ${Math.round(performance.now() - at)} ms\n      ${result.summary}${result.error ? ` [${result.error}]` : ''} ${JSON.stringify(result.data ?? {})}`)
  return result
}

try {
  await host.start()
  const before = await step('minecraft.status', {})
  if (go) {
    const { running } = before.data as { running: boolean }
    if (!running) throw new Error('open the game first (its main menu is enough)')
    let made = false
    if (!here) {
      const r = await step('minecraft.world', { action: 'create', mode: 'creative', cheats: true, type: 'flat', name: WORLD })
      made = r.ok && (r.data as { world?: string }).world === WORLD
      if (!made) throw new Error('the test world was not made, so nothing is built')
    }
    const now = (await step('minecraft.status', {})).data as { edition?: string; place?: string; world?: string }
    // Java names the open world in its log only once it has saved it, which pausing the game does.
    if (now.edition === 'java' && now.place !== 'own') throw new Error('no world of your own is open')
    if (now.edition === 'java' && now.world !== WORLD && !(made && now.world === undefined)) throw new Error(now.world ? `the world open now is ${now.world}, not ${WORLD}` : `cannot see which world is open: press Esc once in ${WORLD} and run again`)
    if (now.edition !== 'java' && !here && !made) throw new Error(`cannot confirm the world in Bedrock: look that ${WORLD} is open and run again with --here`)
    await step('minecraft.command', { command: 'time set day', purpose: 'خليتها نهار' })
    await step('minecraft.build', { design: 'cottage', walls: 'oak' })
    await step('minecraft.change', { roof: 'red' })
    await step('minecraft.change', { scale: 1.4 })
    await step('minecraft.undo', {})
    await step('minecraft.undo', { whole: true })
    await step('minecraft.build', { design: 'castle' }, { stopAfterMs: 4000, want: (r) => !r.ok })
    await step('minecraft.build', { resume: true })
    await step('minecraft.undo', { whole: true })
    await step('minecraft.build', { purpose: 'محل صغير', parts: ['floor -5 0 0 11 9 stone', 'walls -5 1 0 11 5 9 oak', 'roof -5 6 0 11 9 gable red', 'door 0 1 0', 'windows -4 2 0 2 5 2 2 front', 'lantern -2 1 -2'] })
    await step('minecraft.undo', { whole: true })
    await step('minecraft.status', {})
  }
  console.log(failures ? `${failures} failed` : 'all passed')
} catch (e) {
  failures++
  console.log('STOPPED ', (e as Error).message)
} finally {
  dispose()
  await host.dispose()
}
process.exit(failures ? 1 : 0)
