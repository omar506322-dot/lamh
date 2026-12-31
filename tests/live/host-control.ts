/** Real-machine check of NexoraHost through the real client. Touches only windows and files it creates itself. */
import { type ChildProcess, spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { HostNotification, Rect, UiNode, WindowInfo } from '@shared/contracts'
import { createHostClient, HostError } from '../../src/main/host/client'

const root = resolve('.')
const out = join(root, 'test-results/host-live')
mkdirSync(out, { recursive: true })
let failures = 0
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const timed = async <T>(p: Promise<T>): Promise<[T, number]> => {
  const t = performance.now()
  const v = await p
  return [v, Math.round((performance.now() - t) * 10) / 10]
}
const codeOf = (p: Promise<unknown>) => p.then(() => 0, (e) => (e instanceof HostError ? e.code : String(e)))
const flat = (n: UiNode): UiNode[] => [n, ...(n.children ?? []).flatMap(flat)]
const inside = (r: Rect, o: Rect) => r.x < o.x + o.width && o.x < r.x + r.width && r.y < o.y + o.height && o.y < r.y + r.height

const log: string[] = []
const host = createHostClient({ exePath: join(root, 'runtime/host/NexoraHost.exe'), log: (m, d) => log.push(d ? `${m} ${JSON.stringify(d)}` : m) })
const events: HostNotification[] = []
let lastUserInput = Date.now()
host.onNotification((n) => {
  events.push(n)
  if (n.method === 'event.userInput') lastUserInput = Date.now()
})
const started: ChildProcess[] = []
let epoch = 1

async function focused() {
  return (await host.call('ui.find', { role: 'focused' })).elements[0]
}
/** Someone may be working on this PC: nothing takes the focus until mouse and keyboard have been still for a while. */
async function userIdle(quietMs = 6000, giveUpMs = 9 * 60_000) {
  const until = Date.now() + giveUpMs
  while (Date.now() - lastUserInput < quietMs) {
    if (Date.now() > until) throw new Error('the user is busy at the PC; run the check later')
    await sleep(200)
  }
}
/** Input goes out only while a window of ours is in front. */
async function requireFront(w: WindowInfo) {
  await userIdle()
  const { focused: ok } = await host.call('windows.focus', { epoch, windowId: w.windowId })
  const { window } = await host.call('windows.active', {})
  if (!ok || window?.pid !== w.pid) throw new Error(`our window ${w.title} is not in front (${window?.title})`)
}

try {
  const [hello, helloMs] = await timed(host.start())
  check('hello', hello.version === '0.1.0', { ms: helloMs, elevated: hello.elevated, monitors: hello.monitors, ocr: hello.ocrLanguages, hotkeys: hello.hotkeys })
  await host.call('host.setEpoch', { epoch })
  const [list, listMs] = await timed(host.call('windows.list', {}))
  check('windows.list', list.windows.length > 0, { ms: listMs, count: list.windows.length })

  // ── Test window ──
  await userIdle()
  const title = `NEXORA Live Test ${process.pid}`
  started.push(spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', join(root, 'tests/live/host-testwindow.ps1'), '-Title', title], { windowsHide: true, stdio: 'ignore' }))
  const { window: mine } = await host.call('windows.waitFor', { titleContains: title, timeoutMs: 20000 })
  if (!mine) throw new Error('the test window did not appear')
  await sleep(400)
  const [f, focusMs] = await timed(host.call('windows.focus', { epoch, windowId: mine.windowId }))
  check('windows.focus', f.focused, { ms: focusMs })
  const [tree, treeMs] = await timed(host.call('ui.tree', { windowId: mine.windowId }))
  const nodes = flat(tree.root)
  const node = (name: string) => nodes.find((n) => n.name === name)
  check('ui.tree', !!node('زر الاختبار') && !!node('تفعيل الخيار'), { ms: treeMs, nodes: nodes.length, truncated: tree.truncated })
  const again = flat((await host.call('ui.tree', { windowId: mine.windowId })).root)
  check('elementIds are stable', again.every((n, i) => n.elementId === nodes[i]?.elementId))
  check('password value is hidden', node('كلمة المرور')?.value === '(password)', node('كلمة المرور')?.actions ?? 'missing')

  // ── OCR and capture of our own window ──
  await sleep(300)
  const [shot, shotMs] = await timed(host.call('screen.capture', { windowId: mine.windowId }))
  writeFileSync(join(out, 'window.jpg'), Buffer.from(shot.dataUrl.split(',')[1]!, 'base64'))
  check('screen.capture window', shot.width > 800, { ms: shotMs, width: shot.width, height: shot.height, scale: shot.scale, origin: shot.origin, kb: Math.round(shot.dataUrl.length / 1365) })
  const [full, fullMs] = await timed(host.call('screen.capture', {}))
  check('screen.capture screen', full.width === 1600 || full.width === hello.monitors[0]!.width, { ms: fullMs, width: full.width, scale: full.scale })
  const [ocr, ocrMs] = await timed(host.call('screen.ocr', { windowId: mine.windowId }))
  const read = ocr.lines.map((l) => l.text)
  console.log('      OCR:', ocrMs, 'ms', ocr.lines.map((l) => [l.language, l.text, l.bounds]))
  for (const expected of ['مرحبا بك في نظام التحكم', 'Open the file menu', 'اضغط على زر الحفظ ثم أغلق البرنامج', 'فتح برنامج Blender 5.3 الآن']) check(`OCR reads "${expected}"`, read.includes(expected))
  const menuLine = ocr.lines.find((l) => l.text.includes('Open the file'))
  const menuNode = node('Open the file menu')
  check('OCR and UIA coordinates agree', !!menuLine && !!menuNode && Math.abs(menuLine.bounds.x - menuNode.bounds.x) < 25 && inside(menuLine.bounds, menuNode.bounds), { ocr: menuLine?.bounds, uia: menuNode?.bounds })

  // ── Typing ──
  const field = node('نص الاختبار')!
  await requireFront(mine)
  check('ui.act focus', (await host.call('ui.act', { epoch, elementId: field.elementId, action: 'focus' })).ok)
  const line = 'مرحباً NEXORA، اكتب 123 سطراً: Hello عالم! ﷺ 😀 "a\\b"'
  const [typed, typeMs] = await timed(host.call('input.type', { epoch, text: line }))
  await sleep(150)
  check('type Arabic + English + emoji, read back through UIA', (await focused())?.value === line, { ms: typeMs, typed: typed.typed, value: (await focused())?.value })
  await requireFront(mine)
  await host.call('input.hotkey', { epoch, keys: ['ctrl', 'a'] })
  await host.call('input.hotkey', { epoch, keys: ['delete'] })
  await sleep(100)
  check('hotkey ctrl+a, delete', (await focused())?.value !== line, (await focused())?.value ?? '(empty)')
  await host.call('ui.act', { epoch, elementId: field.elementId, action: 'setValue', value: 'قيمة مباشرة' })
  check('ui.act setValue', (await focused())?.value === 'قيمة مباشرة')
  await host.call('ui.act', { epoch, elementId: field.elementId, action: 'setValue', value: '' })

  // ── Halt in the middle of a long text ──
  for (let round = 1; round <= 3; round++) {
    await requireFront(mine)
    await host.call('ui.act', { epoch, elementId: field.elementId, action: 'focus' })
    await host.call('ui.act', { epoch, elementId: field.elementId, action: 'setValue', value: '' })
    const long = host.call('input.type', { epoch, text: 'abcdefghij '.repeat(400) })
    const failed = codeOf(long)
    await sleep(700)
    epoch++
    const [halt, haltMs] = await timed(host.call('host.halt', { epoch, reason: 'live test' }))
    const atHalt = (await focused())?.value?.length ?? 0
    const code = await failed
    await sleep(1000)
    const later = (await focused())?.value?.length ?? 0
    check(`halt during typing #${round}`, code === -32002 && later < 4400 && later > 0, { roundTripMs: haltMs, hostMs: halt.tookMs, charsFirstRead: atHalt, charsAfter1s: later, landedAfterFirstRead: later - atHalt })
    check('  typing while halted is refused', (await codeOf(host.call('input.type', { epoch, text: 'x' }))) === -32002)
    await host.call('host.resume', { epoch })
  }
  check('stale epoch is refused', (await codeOf(host.call('input.type', { epoch: epoch - 1, text: 'x' }))) === -32001)
  {
    await requireFront(mine)
    const running = codeOf(host.call('input.type', { epoch, text: 'z'.repeat(2000) }))
    await sleep(200)
    epoch++
    const [, ms] = await timed(host.call('host.setEpoch', { epoch }))
    check('setEpoch stops a running action', (await running) === -32001, { ms })
    const aborter = new AbortController()
    const aborted = codeOf(host.call('input.type', { epoch, text: 'y'.repeat(3000) }, { signal: aborter.signal }))
    await sleep(200)
    aborter.abort()
    check('AbortSignal rejects', (await aborted) === -32008)
    await sleep(200)
    const a = (await focused())?.value?.length
    await sleep(500)
    check('AbortSignal also stops the host', a === (await focused())?.value?.length, { length: a })
  }

  // ── Password field ──
  await requireFront(mine)
  await host.call('ui.act', { epoch, elementId: node('كلمة المرور')!.elementId, action: 'focus' })
  check('typing into a password field is refused', (await codeOf(host.call('input.type', { epoch, text: 'x' }))) === -32006)

  // ── screen.watch, click ──
  await host.call('screen.watch', { enabled: true, intervalMs: 300 })
  await sleep(1500)
  const button = node('زر الاختبار')!
  const paint = { x: mine.bounds.x + 560, y: mine.bounds.y + 430, width: 300, height: 150 }
  events.length = 0
  await requireFront(mine)
  const [, clickMs] = await timed(host.call('input.click', { epoch, x: button.bounds.x + button.bounds.width / 2, y: button.bounds.y + button.bounds.height / 2 }))
  await sleep(1200)
  const names = flat((await host.call('ui.tree', { windowId: mine.windowId })).root).map((n) => n.name)
  check('input.click presses the button', names.includes('تم الضغط'), { ms: clickMs, names })
  check('ui.find by name', (await host.call('ui.find', { windowId: mine.windowId, name: 'تم الضغط' })).elements.some((n) => n.role === 'text'))
  const cursor = await host.call('input.cursor', {})
  check('cursor is exactly there', cursor.x === Math.round(button.bounds.x + button.bounds.width / 2) && cursor.y === Math.round(button.bounds.y + button.bounds.height / 2), cursor)
  const seen = events.filter((e) => e.method === 'event.screenChanged')
  check('screen.watch saw the painted panel', seen.some((e) => e.method === 'event.screenChanged' && e.params.regions.some((r) => inside(r, paint))), seen.map((e) => e.params))
  const own = events.filter((e) => e.method === 'event.userInput')
  check('our own click is not reported as user input', own.length === 0, own.length ? `${own.length} events: the user may have moved the mouse` : '')
  events.length = 0
  await sleep(2500)
  // One tile (60 px) in from the edges: what other windows do next to ours is not ours.
  const interior = { x: mine.bounds.x + 60, y: mine.bounds.y + 60, width: mine.bounds.width - 120, height: mine.bounds.height - 120 }
  const quiet = events.filter((e) => e.method === 'event.screenChanged' && e.params.regions.some((r) => inside(r, interior)))
  check('screen.watch is quiet over our idle window', quiet.length === 0, quiet.map((e) => e.params))
  await host.call('screen.watch', { enabled: false })

  check('ui.act invoke', (await host.call('ui.act', { epoch, elementId: button.elementId, action: 'invoke' })).ok)
  check('ui.act toggle', (await host.call('ui.act', { epoch, elementId: node('تفعيل الخيار')!.elementId, action: 'toggle' })).ok)
  for (const state of ['maximize', 'restore', 'minimize', 'restore'] as const) check(`setState ${state}`, (await host.call('windows.setState', { epoch, windowId: mine.windowId, state })).ok)

  // ── A frozen application must not freeze the host ──
  const freeze = node('تجميد')!
  await codeOf(host.call('ui.act', { epoch, elementId: freeze.elementId, action: 'invoke' }))
  await sleep(200)
  const [frozen, frozenMs] = await timed(codeOf(host.call('ui.tree', { windowId: mine.windowId })))
  const [, listWhileFrozen] = await timed(host.call('windows.list', {}))
  check('frozen window: ui.tree gives up, the host keeps answering', frozen !== 0 && frozenMs < 7000 && listWhileFrozen < 500, { code: frozen, ms: frozenMs, listMs: listWhileFrozen })
  await sleep(Math.max(0, 9000 - frozenMs))
  check('works again after the window recovers', flat((await host.call('ui.tree', { windowId: mine.windowId })).root).length > 5)

  // ── Close: blocked by the save question, answered with No ──
  const [closing, closeMs] = await timed(host.call('windows.close', { epoch, windowId: mine.windowId }))
  check('close is blocked by the dialog', !closing.closed && closing.blockedBy === 'NEXORA Save', { ...closing, ms: closeMs })
  const no = (await host.call('ui.find', { name: 'No', role: 'button', windowId: mine.windowId })).elements[0] ?? (await host.call('ui.find', { name: 'لا', role: 'button', windowId: mine.windowId })).elements[0]
  check('dialog button found', !!no, no?.name ?? '')
  if (no) await host.call('ui.act', { epoch, elementId: no.elementId, action: 'invoke' })
  await sleep(500)
  check('closed without saving', !(await host.call('windows.list', {})).windows.some((w) => w.windowId === mine.windowId))
  check('old windowId is refused', (await codeOf(host.call('windows.focus', { epoch, windowId: mine.windowId }))) === -32003)

  // ── Classic Notepad from a private copy: the Store Notepad would reopen the user's own unsaved tabs. ──
  mkdirSync(join(out, 'notepad/en-US'), { recursive: true })
  copyFileSync('C:/Windows/System32/notepad.exe', join(out, 'notepad/notepad.exe'))
  copyFileSync('C:/Windows/System32/en-US/notepad.exe.mui', join(out, 'notepad/en-US/notepad.exe.mui'))
  await userIdle()
  const [launch, launchMs] = await timed(host.call('apps.launch', { epoch, path: join(out, 'notepad/notepad.exe') }))
  const { window: note } = await host.call('windows.waitFor', { processName: 'notepad', timeoutMs: 8000 })
  check('apps.launch Notepad', !!note && note.pid === launch.pid, { ms: launchMs, title: note?.title, class: note?.processName })
  if (note && note.pid === launch.pid) {
    await requireFront(note)
    const text = 'سطر عربي with English 2026 ✓'
    await host.call('input.type', { epoch, text })
    await sleep(200)
    check('Notepad: typed text read back', (await focused())?.value === text, (await focused())?.value ?? '')
    const closed = await host.call('windows.close', { epoch, windowId: note.windowId })
    check('Notepad: close is blocked', !closed.closed, closed)
    const dont = (await host.call('ui.find', { name: "Don't Save", role: 'button', windowId: note.windowId })).elements[0]
    if (dont) await host.call('ui.act', { epoch, elementId: dont.elementId, action: 'invoke' })
    await sleep(500)
    check('Notepad: closed through "Don\'t Save"', !!dont && !(await host.call('windows.list', {})).windows.some((w) => w.windowId === note.windowId))
  }

  const samples: number[] = []
  let last
  for (let i = 0; i < 5; i++) {
    const [s, ms] = await timed(host.call('metrics.sample', {}))
    last = s
    samples.push(ms)
    await sleep(200)
  }
  check('metrics.sample', !!last && last.systemMemoryTotalMb > 1000, { ms: samples, last })
} catch (e) {
  check('run', false, e instanceof Error ? (e.stack ?? e.message) : String(e))
} finally {
  await host.dispose()
  for (const p of started) if (p.exitCode === null) p.kill()
  console.log('real user input events during the run:', events.filter((e) => e.method === 'event.userInput').length)
  if (log.length) console.log('host log:', log)
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
  process.exit(failures ? 1 : 0)
}
