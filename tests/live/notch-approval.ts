/**
 * The real notch page in the real window: an approval appears, the mouse goes to the button, it is clicked. On a desktop
 * that is never shown, so the mouse is a stand-in and the click is given to the page; everything between is the app's.
 * npx electron-vite build && python tests/live/hidden.py notch-approval --app
 */
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { app, BrowserWindow, ipcMain, screen } from 'electron'
import { createWindows } from '../../src/main/windows'
import { settingsSchema } from '@shared/contracts'

const out: string[] = []
const say = (...words: unknown[]) => { out.push(words.join(' ')); writeFileSync('test-results/notch-approval.txt', out.join('\n')) }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const check = (name: string, ok: boolean, seen?: unknown) => { if (!ok) failures++; say(ok ? 'PASS' : 'FAIL', name, ok ? '' : JSON.stringify(seen)) }

app.setPath('userData', resolve('test-results/notch-profile'))
for (const part of ['preload', 'renderer']) cpSync(resolve('out', part), resolve(import.meta.dirname, '..', part), { recursive: true })
mkdirSync('test-results', { recursive: true })

process.on('uncaughtException', (e) => say('uncaught', e.stack))
process.on('unhandledRejection', (e) => say('rejected', (e as Error).stack ?? e))
app.whenReady().then(async () => {

  let mouse = { x: 5, y: 900 }
  const answers: unknown[][] = []
  let reply: () => unknown = () => 'taken'
  ipcMain.handle('nexora:snapshot', () => ({ state: 'listening', tasks: [], log: [], approvals: [], settings: settingsSchema.parse({}), cost: null, keys: {}, runtimeReady: true, session: { active: true, muted: false, starting: false }, update: { phase: 'off', current: '0' }, updatedTo: null }))
  ipcMain.handle('nexora:approve', (_e, ...args) => { answers.push(args); return reply() })
  const windows = createWindows(() => app.quit(), (reason) => say('crash', reason), () => mouse)
  const { notch } = windows
  let passes: boolean | null = null
  const ignore = notch.setIgnoreMouseEvents.bind(notch)
  notch.setIgnoreMouseEvents = (on: boolean) => { passes = on; ignore(on) }
  ipcMain.on('nexora:notch.size', (_e, size) => windows.notchSize(size))
  const js = <T,>(code: string): Promise<T> => notch.webContents.executeJavaScript(code)
  /** A window on a hidden desktop is not always painted; the picture is only for looking at. */
  const picture = async (name: string) => {
    const got = await Promise.race([notch.webContents.capturePage(), wait(1500)])
    if (got) writeFileSync(`test-results/notch-${name}.png`, (got as Electron.NativeImage).toPNG())
    else say('no picture of', name)
  }
  await new Promise<void>((done) => notch.webContents.once('did-finish-load', () => done()))

  await wait(800)
  const ask = (id: string) => windows.broadcast('bus:approval', { id, taskId: 't', stepId: 's', tool: 'file.trash', summary: 'حذف ملف «تقرير.docx»', byVoice: true, category: 'delete_files', details: { path: 'D:\\docs\\report.docx' }, createdAt: Date.now(), expiresAt: Date.now() + 60_000 })
  const press = async (button: string) => {
    const at = await js<{ x: number; y: number } | null>(`(() => { const b = document.querySelector('${button}')?.getBoundingClientRect(); return b ? { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } : null })()`)
    if (!at) return false
    const box = notch.getBounds()
    mouse = { x: box.x + at.x, y: box.y + at.y }
    await wait(160)
    const reached = passes === false
    hit = click(mouse)
    return reached
  }
  let hit: { window?: string } = {}
  const at = (x: number, y: number) => { const box = notch.getBounds(); return { x: box.x + x, y: box.y + y } }
  /** As Windows does it: to whatever window is on top there. */
  const click = (point: { x: number; y: number }): { window?: string } => {
    const real = screen.dipToScreenPoint(point)
    return JSON.parse(execFileSync('python', ['tests/live/native_click.py', String(real.x), String(real.y)], { encoding: 'utf8' }))
  }
  const text = () => js<string>('document.querySelector(".content").innerText')
  try {
    // As it is while a game is played: the game under the notch, and the layer that draws the pointer over everything.
    const game = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, title: 'game', frame: false, alwaysOnTop: true })
    game.showInactive()
    windows.showOverlay(true)
    ask('one')
    windows.notchAsks(true)
    await wait(700)
    // Touched once, it comes over everything that is topmost.
    game.moveTop()
    await wait(300)
    await picture('asking')
    check('the request is shown', /تقرير/.test(await text()), await text())
    check('clicks reach the notch as soon as the mouse is on the button', await press('.asking .yes'), passes)
    await wait(900)
    check('Windows gives the click to the notch', /LAMH Notch/.test(hit.window ?? ''), hit)
    check('the yes arrived once', JSON.stringify(answers) === '[["one",true]]', answers)
    check('the notch shows at once that it arrived', /وصلني جوابك/.test(await text()), await text())
    await picture('taken')
    const beside = at(30, 300)
    check('beside the shape the click goes to the game, also while it asks', /game/.test(click(beside).window ?? ''), beside)
    windows.broadcast('bus:approvalResolved', { id: 'one', approved: true, by: 'click' })
    windows.notchAsks(false)
    mouse = { x: 5, y: 900 }
    await wait(700)
    check('afterwards a click under the notch goes to the game', /game/.test(click(at(380, 200)).window ?? ''))
    check('away from the notch clicks pass through again', passes === true, passes)
    // A program that does not answer must not look as if it had.
    reply = () => new Promise(() => undefined)
    ask('two')
    windows.notchAsks(true)
    await wait(900)
    await press('.asking .yes')
    await wait(4400)
    check('no answer: the question is back and says so', /اضغط مرة أخرى/.test(await text()) && /تقرير/.test(await text()), await text())
    await picture('again')
  } catch (e) { check('run', false, String((e as Error).stack)) }
  say(failures ? `${failures} FAILED` : 'ALL PASSED')
  app.exit(failures ? 1 : 0)
})
