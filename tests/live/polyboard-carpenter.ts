/**
 * The cabinet tools in the real PolyBoard, on a desktop of its own that is never shown: nothing of the user's is touched,
 * nothing is saved, and the program is ended, not closed. Windows only lets real input reach the visible desktop, so
 * clicks and keys are posted (hidden_hands.py); everything else goes the normal way.
 * python tests/live/hidden.py polyboard-carpenter
 */
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { HostClient, ToolContext } from '@shared/contracts'
import { createHostClient } from '../../src/main/host/client'
import { mainParts } from '../../src/main/tools/carpenter'
import { createPolyBoardTools } from '../../src/main/tools/polyboard'

const EXE = 'C:\\Program Files (x86)\\Boole & Partners\\PolyBoard 7\\Polyboard_.exe'
const out: string[] = []
const say = (...words: unknown[]) => { out.push(words.join(' ')); writeFileSync('test-results/polyboard-carpenter.txt', out.join('\n')) }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const real = createHostClient({ exePath: resolve('runtime/host/NexoraHost.exe'), log: (m, d) => say('     ', m, JSON.stringify(d ?? '')) })
const poly = spawn(EXE, [], { cwd: resolve(EXE, '..') })
let failures = 0
const check = (name: string, ok: boolean, seen?: unknown) => { if (!ok) failures++; say(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(seen)) }
try {
  await real.start()
  const hands = spawn('python', [resolve('tests/live/hidden_hands.py'), String(poly.pid)])
  hands.stderr.on('data', (d) => say('hands:', d))
  const answers = createInterface({ input: hands.stdout })
  const act = (order: object) => new Promise<void>((done) => { answers.once('line', () => done()); hands.stdin.write(`${JSON.stringify(order)}\n`) })
  const host: HostClient = {
    connected: true, onNotification: () => () => undefined,
    call: (async (method: string, p: any, o: any) => {
      if (method === 'input.click') { await act({ click: [p.x, p.y, p.count ?? 1] }); return { ok: true } }
      if (method === 'input.type') { await act({ type: p.text }); return { typed: p.text.length } }
      if (method === 'input.hotkey') { await act({ keys: p.keys }); return { ok: true } }
      if (method === 'windows.focus') return { focused: true }
      return real.call(method as never, p as never, o)
    }) as HostClient['call']
  }
  const list = async () => (await real.call('windows.list', {})).windows.filter((w) => w.pid === poly.pid)
  const find = async (title: RegExp, ms = 15_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(100)) { const w = (await list()).find((x) => title.test(x.title)); if (w) return w } throw new Error(`no window ${title}: ${(await list()).map((w) => w.title)}`) }
  const parts = async (windowId: string) => (await real.call('windows.parts', { windowId })).parts
  const press = async (windowId: string, id: number) => { const b = (await parts(windowId)).find((p) => p.id === id)!.bounds; await act({ click: [b.x + 20, b.y + 10, 1] }) }
  await press((await find(/activation/i, 25_000)).windowId, 1)
  await wait(1500)

  const tools = createPolyBoardTools({ host })
  const ctx: ToolContext = { taskId: 'live', stepId: 's', epoch: 1, signal: new AbortController().signal, log: () => undefined }
  const use = async (name: string, args: Record<string, unknown>) => {
    const at = performance.now()
    const r = await tools.find((t) => t.name === name)!.run(args, ctx)
    say(`      ${name} ${JSON.stringify(args)} → ${Math.round(performance.now() - at)} ms ${r.ok ? 'ok' : 'FAILED'}${r.verified ? ' verified' : ''} ${r.summary} ${r.error ?? ''} ${JSON.stringify(r.data ?? '').slice(0, 260)}`)
    return r
  }
  const names = async () => mainParts(await all())
  const all = async () => { const main = await find(/^PolyBoard/); return (await parts(main.windowId)).find((p) => p.class === 'ComboBox' && p.items)?.items ?? [] }

  const fresh = await use('polyboard.new', {})
  const sized = await use('polyboard.new', { height_cm: 200, width_cm: 100, depth_cm: 40 })
  check('"سوي خزانة ارتفاع 200 عرض 100 عمق 40": written and read back', fresh.ok && sized.ok && sized.verified, sized)
  const shelves = await use('polyboard.add', { part: 'shelves', count: 3 })
  check('three shelves, seen in the list of parts', shelves.ok && shelves.verified && (await names()).length === 3, await names())
  const again = await use('polyboard.add', { part: 'shelves', count: 3, total: true })
  check('the same said again adds nothing', again.ok && (await names()).length === 3, await names())
  const drawer = await use('polyboard.add', { part: 'drawers', count: 1, row: 'bottom' })
  check('"باخر فتحة تحت جرار": in the bottom opening, 35 deep in a cabinet of 40', drawer.ok && (drawer.data as any)?.depth_cm === 35 && (await names()).includes('Drawer 350CM [1]'), drawer)
  const gone = await use('polyboard.remove', { part: 'drawers' })
  check('"احذف الجرار": gone without a question', gone.ok && !(await names()).some((n) => /drawer/i.test(n)), await names())
  const top = await use('polyboard.add', { part: 'drawers', count: 2, row: 'top' })
  check('two drawers in the top opening', top.ok && (await all()).includes('Top Drawer 350CM [1]_2'), await names())
  check('undone in one go', (await use('polyboard.undo', {})).ok && !(await names()).some((n) => /drawer/i.test(n)), await names())
  const door = await use('polyboard.add', { part: 'door' })
  check('a door of two leaves over the whole front', door.ok && (door.data as any)?.count === 2 && (door.data as any)?.opening_cm?.height > 180, door)
  const main = await find(/^PolyBoard/)
  const shot = await real.call('screen.capture', { windowId: main.windowId, maxWidth: 1936, quality: 90 })
  writeFileSync('test-results/carpenter.jpg', Buffer.from(shot.dataUrl.split(',')[1]!, 'base64'))
  const behind = await use('polyboard.add', { part: 'drawers', count: 1, row: 'bottom' })
  check('a drawer behind the door, in the bottom opening', behind.ok && Math.abs((behind.data as any)?.opening_cm?.height - 45.25) < 1, behind)
  {
    const w = await find(/^PolyBoard/)
    const front = (await parts(w.windowId)).find((p) => p.class === 'CtrlDrawingMeuble' && p.parent === 131)!.bounds
    say(JSON.stringify(front), JSON.stringify((await real.call('screen.spaces', { windowId: w.windowId, region: front })).spaces))
  }
  const inside = await real.call('screen.capture', { windowId: main.windowId, maxWidth: 1936, quality: 90 })
  writeFileSync('test-results/carpenter2.jpg', Buffer.from(inside.dataUrl.split(',')[1]!, 'base64'))
  await use('polyboard.remove', { part: 'drawers' })
  const shelf = await use('polyboard.remove', { part: 'shelves', row: 'bottom' })
  check('the bottom shelf taken out', shelf.ok && (await names()).filter((n) => /shelf/i.test(n)).length === 2, await names())
  const every = await use('polyboard.add', { part: 'uprights', row: 'every' })
  check("\"every\" behind a door is refused with a reason", every.error === "a door covers the openings", every)
  hands.kill()
} catch (e) { check('run', false, String((e as Error).stack ?? e)) } finally {
  poly.kill()
  say(failures ? `${failures} FAILED` : 'ALL PASSED')
  process.exit(failures ? 1 : 0)
}
