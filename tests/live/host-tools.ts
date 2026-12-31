/** The Windows and file tools on real windows and files, all of them this script's own. */
import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { ToolContext, ToolResult } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { createHostClient } from '../../src/main/host/client'
import { defaultRoots } from '../../src/main/host/paths'
import { createFileTools } from '../../src/main/tools/files'
import { createWindowsTools } from '../../src/main/tools/windows'

const root = resolve('.')
const base = join(root, 'test-results/host-live/tools')
rmSync(base, { recursive: true, force: true })
const home = join(base, 'home')
const roots = { ...defaultRoots(home), data: join(base, 'data') }
const bin = join(base, 'bin')
for (const d of [roots.desktop, roots.documents, roots.downloads, bin]) mkdirSync(d, { recursive: true })

let failures = 0
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const host = createHostClient({ exePath: join(root, 'runtime/host/NexoraHost.exe'), log: (m, d) => console.log('     ', m, d ?? '') })
let lastUserInput = Date.now()
host.onNotification((n) => {
  if (n.method === 'event.userInput') lastUserInput = Date.now()
})
const bus = createBus()
const started: ChildProcess[] = []
const tools = [
  ...createWindowsTools({ host, bus, roots }),
  // Electron's shell is not available here: a move stands in for the Recycle Bin, and the test window stands in for a viewer.
  ...createFileTools({ host, roots, trash: async (p) => renameSync(p, join(bin, basename(p))), openPath: async (p) => (openWindow(basename(p)), '') })
]
function openWindow(title: string) {
  started.push(spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', join(root, 'tests/live/host-testwindow.ps1'), '-Title', title], { windowsHide: true, stdio: 'ignore' }))
}
const spec = (name: string) => tools.find((t) => t.name === name)!
const ctx: ToolContext = { taskId: 't', stepId: 's', epoch: 1, signal: new AbortController().signal, log: () => undefined }
async function use(name: string, args: Record<string, unknown>): Promise<ToolResult & { risk: string; ms: number }> {
  const risk = spec(name).assess?.(args)?.risk ?? spec(name).risk
  const at = performance.now()
  return { risk, ...(await spec(name).run(args, ctx)), ms: Math.round(performance.now() - at) }
}
const title = `NEXORA Tools Test ${process.pid}`
/** Windows take the focus and input needs it, so both wait until nobody is using the PC. */
async function userAway() {
  for (const until = Date.now() + 60_000; Date.now() - lastUserInput < 4000; await sleep(200)) if (Date.now() > until) throw new Error('the user is busy at the PC; run the check later')
}
/** Input goes out only when the user is away from the keyboard and our window is in front. */
async function front() {
  await userAway()
  const r = await use('window.focus', { name: title })
  const { window } = await host.call('windows.active', {})
  if (!r.ok || !window?.title.includes(title)) throw new Error(`our window is not in front: ${r.summary}`)
}

try {
  await host.start()
  // ── Files ──
  const w = await use('file.write', { path: 'سطح المكتب/ملاحظة.txt', content: 'مرحبا NEXORA', mode: 'create' })
  check('file.write', w.verified && readFileSync(join(roots.desktop, 'ملاحظة.txt'), 'utf8') === 'مرحبا NEXORA', [w.ms, w.summary])
  check('file.search', (await use('file.search', { query: 'ملاحظه' })).summary.includes('ملاحظة.txt'))
  check('file.read', JSON.stringify((await use('file.read', { path: 'سطح المكتب/ملاحظة.txt' })).data).includes('مرحبا NEXORA'))
  check('file.mkdir', (await use('file.mkdir', { path: 'documents/مشروع' })).verified)
  check('file.move', (await use('file.move', { from: 'سطح المكتب/ملاحظة.txt', to: 'documents/مشروع' })).verified && existsSync(join(roots.documents, 'مشروع/ملاحظة.txt')))
  writeFileSync(join(roots.documents, 'yours.txt'), 'original')
  const over = await use('file.write', { path: 'yours.txt', content: 'new', mode: 'overwrite' })
  check('overwriting a foreign file is sensitive, with a backup', over.risk === 'sensitive' && readFileSync((over.data as { backup: string }).backup, 'utf8') === 'original', over.summary)
  const trash = await use('file.trash', { path: 'yours.txt' })
  check('file.trash', trash.risk === 'sensitive' && trash.verified, trash.summary)
  check('system file refused', !(await use('file.read', { path: 'C:\\Windows\\win.ini' })).ok)

  // ── The application's own notch ──
  await userAway()
  openWindow('LAMH Notch')
  const notch = started.at(-1)!
  const titleOf = () => spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${notch.pid}).MainWindowTitle`], { encoding: 'utf8', windowsHide: true }).stdout.trim()
  for (let i = 0; i < 15 && titleOf() !== 'LAMH Notch'; i++) await sleep(200)
  check('our notch is never listed nor active', titleOf() === 'LAMH Notch' && !(await host.call('windows.list', {})).windows.some((x) => x.title === 'LAMH Notch') && (await host.call('windows.active', {})).window?.title !== 'LAMH Notch')
  notch.kill()

  // ── Windows ──
  writeFileSync(join(roots.documents, `${title}.txt`), 'x')
  await userAway()
  const opened = await use('file.open', { path: `${title}.txt` })
  check('file.open is verified by the window', opened.verified, [opened.ms, opened.summary])
  await sleep(500)
  const windows = await use('window.list', {})
  check('window.list', String(windows.data).includes(title), windows.summary)
  const read = await use('ui.read', { window: title })
  const elements = String((read.data as { elements: string }).elements)
  const idOf = (name: string) => elements.split('\n').find((l) => l.includes(JSON.stringify(name)))?.trim().split(' ')[0] ?? 'missing'
  check('ui.read', idOf('زر الاختبار') !== 'missing', [read.ms, read.summary])
  await front()
  const set = await use('ui.act', { elementId: idOf('نص الاختبار'), action: 'setValue', value: 'أول ', label: 'نص الاختبار' })
  check('ui.act setValue', set.verified, set.summary)
  await use('ui.act', { elementId: idOf('نص الاختبار'), action: 'focus', label: 'نص الاختبار' })
  await front()
  const typed = await use('input.type', { text: 'كتابة mixed 123 ' })
  check('input.type verified', typed.verified, [typed.ms, typed.summary])
  await front()
  const all = await use('input.hotkey', { keys: ['ctrl', 'a'] })
  check('input.hotkey', all.ok, all.summary)
  const pressed = await use('ui.act', { elementId: idOf('زر الاختبار'), action: 'invoke', label: 'زر الاختبار' })
  check('ui.act invoke, change observed', pressed.verified, [pressed.ms, pressed.summary])
  await use('ui.act', { elementId: idOf('نص الاختبار'), action: 'setValue', value: Array.from({ length: 80 }, (_, i) => `سطر ${i}`).join('\n'), label: 'نص الاختبار' })
  await front()
  const field = (await host.call('ui.find', { role: 'edit', name: 'نص الاختبار' })).elements[0]!
  await host.call('input.move', { epoch: 1, x: field.bounds.x + 200, y: field.bounds.y + 100 })
  const scrolled = await use('input.scroll', { amount: 3 })
  check('input.scroll', scrolled.verified, scrolled.summary)
  await front()
  const look = await use('screen.look', {})
  check('screen.look', look.ok && !!look.image && JSON.stringify(look.data).includes('مرحبا بك في نظام التحكم'), [look.ms, look.summary])
  const label = { x: field.bounds.x + 100, y: field.bounds.y - 90 }
  await front()
  const click = await use('input.click', { ...label, label: 'النص' })
  check('input.click on plain text', click.ok, click.summary)
  check('window.state', (await use('window.state', { name: title, state: 'maximize' })).verified && (await use('window.state', { name: title, state: 'restore' })).verified)
  const closing = await use('app.close', { name: title })
  check('app.close reports the save question', closing.error === 'blocked', closing.summary)
  const dialog = await use('ui.read', {})
  const lines = String((dialog.data as { elements: string } | undefined)?.elements)
  const no = lines.split('\n').find((l) => /button "(No|لا)"/.test(l))?.trim()
  const answer = { elementId: no?.split(' ')[0] ?? 'missing', action: 'invoke', label: no?.includes('"No"') ? 'No' : 'لا' }
  const answered = await use('ui.act', answer)
  await sleep(300)
  check('discarding is sensitive, then closes the window', answered.risk === 'sensitive' && !(await host.call('windows.list', {})).windows.some((x) => x.title.includes(title)), answered.summary)
  check('app.open of a missing program', (await use('app.open', { name: 'برنامج غير موجود xyz' })).error === 'not installed')
} catch (e) {
  check('run', false, e instanceof Error ? (e.stack ?? e.message) : String(e))
} finally {
  await host.dispose()
  for (const p of started) if (p.exitCode === null) p.kill()
  rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
  process.exit(failures ? 1 : 0)
}
