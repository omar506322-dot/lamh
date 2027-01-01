import { homedir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { AppInfo, BusEvents, HostClient, HostNotification, ToolContext, UiNode, WindowInfo } from '@shared/contracts'
import { HOST_ERRORS } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { HOST_EXTRA_ERRORS, HostError } from '../../src/main/host/client'
import { createWindowsTools, renderTree } from '../../src/main/tools/windows'

const OWN = 999
const bounds = { x: 0, y: 0, width: 800, height: 600 }
const win = (processName: string, title: string, pid = 10): WindowInfo => ({ windowId: `${processName}:${title}`, title, processName, pid, bounds, active: false, minimized: false })
const node = (elementId: string, name: string, role = 'button', over: Partial<UiNode> = {}): UiNode => ({ elementId, name, role, enabled: true, bounds: { x: 100, y: 100, width: 50, height: 20 }, actions: ['invoke'], ...over })

/** A small desktop: first window is the active one. */
let desktop: WindowInfo[]
let apps: AppInfo[]
let elements: UiNode[]
let focused: UiNode | undefined
let calls: { method: string; params: Record<string, unknown> }[]
let on: Partial<Record<string, (p: any) => unknown>>
let notify: (n: HostNotification) => void
/** A form that behaves like a program's: a click enters a field, a selection is replaced, Tab leaves. */
let field: { type(text: string): void } | null
let pointers: BusEvents['pointer'][]
let tools: ReturnType<typeof createWindowsTools>

const answers: Record<string, (p: any) => unknown> = {
  'windows.list': () => ({ windows: desktop }),
  'windows.active': () => ({ window: desktop[0] ?? null }),
  'windows.focus': ({ windowId }) => {
    desktop.sort((a, b) => Number(b.windowId === windowId) - Number(a.windowId === windowId))
    return { focused: true }
  },
  'windows.close': ({ windowId }) => {
    desktop = desktop.filter((w) => w.windowId !== windowId)
    return { closed: true }
  },
  'apps.search': () => ({ apps }),
  'ui.tree': () => ({ root: node('root', 'window', 'window', { bounds, children: elements, actions: [] }), truncated: false }),
  'ui.find': () => ({ elements: focused ? [focused] : [] }),
  'ui.act': () => ({ ok: true, bounds }),
  'screen.ocr': () => ({ lines: [], boxes: [] }),
  'input.type': ({ text }) => {
    if (focused) focused = { ...focused, value: (focused.value ?? '') + text }
    field?.type(text)
    return { typed: text.length }
  }
}
const spec = (name: string) => tools.find((t) => t.name === name)!
const ctx = (signal = new AbortController().signal): ToolContext => ({ taskId: 't', stepId: 's', epoch: 42, signal, log: () => undefined })
const run = (name: string, args: Record<string, unknown>) => spec(name).run(args, ctx())
const assess = (name: string, args: Record<string, unknown>) => spec(name).assess?.(args) ?? null
const called = (method: string) => calls.filter((c) => c.method === method)

beforeEach(async () => {
  desktop = [win('notepad', 'x - Notepad')]
  apps = []
  elements = []
  focused = undefined
  field = null
  calls = []
  on = {}
  pointers = []
  const host = {
    connected: true,
    onNotification: (fn: typeof notify) => ((notify = fn), () => undefined),
    call: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params })
      return (on[method] ?? answers[method] ?? (() => ({ ok: true })))(params)
    }
  } as unknown as HostClient
  const bus = createBus()
  bus.on('pointer', (p) => pointers.push(p))
  tools = createWindowsTools({ host, bus, ownPid: OWN, launchTimeoutMs: 600 })
  await Promise.resolve()
})

describe('the mouse', () => {
  it('travels to what is used before it is used, and never decides whether it works', async () => {
    elements = [node('e1', 'button', 'Bold')]
    await run('ui.read', {})
    calls = []
    assess('ui.act', { elementId: 'e1', action: 'invoke', label: 'Bold' })
    await run('ui.act', { elementId: 'e1', action: 'invoke', label: 'Bold' })
    const order = calls.map((c) => c.method).filter((m) => m === 'input.move' || m === 'ui.act')
    expect(order).toEqual(['input.move', 'ui.act'])
    expect(called('input.move')[0]!.params).toMatchObject({ epoch: 42, x: expect.any(Number), y: expect.any(Number) })
    on['input.move'] = () => { throw new Error('the user is moving it') }
    expect((await run('ui.act', { elementId: 'e1', action: 'invoke', label: 'Bold' })).ok).toBe(true)
  })
  it('goes to the close button of a window it closes', async () => {
    await run('app.close', { name: 'notepad' })
    expect(calls.map((c) => c.method).filter((m) => m === 'input.move' || m === 'windows.close')).toEqual(['input.move', 'windows.close'])
  })
})

describe('applications', () => {
  it('focuses what is already open instead of starting it again', async () => {
    desktop.push(win('blender', 'scene.blend', 11))
    expect(await run('app.open', { name: 'بلندر' })).toMatchObject({ ok: true, verified: true })
    expect(called('apps.launch')).toEqual([])
    expect(desktop[0]!.processName).toBe('blender')
  })
  it('launches with the epoch and is verified by the window', async () => {
    apps = [{ appId: 'b', name: 'Blender 5.3', path: 'C:\\b\\blender-launcher.exe' }]
    on['apps.launch'] = () => {
      desktop.push(win('blender', 'Blender 5.3', 77))
      return { pid: 5 }
    }
    expect(await run('app.open', { name: 'بلندر' })).toMatchObject({ ok: true, verified: true })
    expect(called('apps.launch')[0]!.params).toMatchObject({ epoch: 42, appId: 'b' })
  })
  it('does not claim success without a window', async () => {
    apps = [{ appId: 'b', name: 'Blender 5.3', path: 'C:\\b\\blender-launcher.exe' }]
    on['apps.launch'] = () => ({ pid: 5 })
    expect(await run('app.open', { name: 'بلندر' })).toMatchObject({ verified: false })
  })
  it('says when it is missing or ambiguous', async () => {
    expect((await run('app.open', { name: 'فوتوشوب' })).error).toBe('not installed')
    apps = [{ appId: 'a', name: 'Alpha Studio' }, { appId: 'b', name: 'Beta Studio' }]
    expect((await run('app.open', { name: 'studio' })).error).toBe('ambiguous')
    expect(called('apps.launch')).toEqual([])
  })
  it('a harmless name does not hide that an interpreter runs the file', () => {
    expect(tools.find((t) => t.name === 'app.open')!.assess?.({ name: 'python', file: join(homedir(), 'Documents', 'notes.txt') })).toMatchObject({ risk: 'sensitive', category: 'run_code' })
  })
  it('"سكر كله" asks once, then closes every window and says which one asks back', async () => {
    desktop = [win('notepad', 'x - Notepad'), win('mspaint', 'Paint', 11)]
    expect(await run('app.close', { name: 'all' })).toMatchObject({ ok: false, error: 'did you mean' })
    expect(desktop).toHaveLength(2)
    on['windows.close'] = ({ windowId }) => { if (/mspaint/.test(windowId)) return { closed: false }; desktop = desktop.filter((w) => w.windowId !== windowId); return { closed: true } }
    expect(await run('app.close', { name: 'all' })).toMatchObject({ ok: false, error: 'blocked', summary: expect.stringContaining('Paint') })
    expect(desktop).toHaveLength(1)
  })
  it('the Blender it works in is closed by itself, without a question', async () => {
    desktop = [win('blender', '* (Unsaved) - Blender 5.3.1', 77)]
    const own = createWindowsTools({ host: { connected: true, onNotification: () => () => undefined, call: async (m: string, p: Record<string, unknown>) => { calls.push({ method: m, params: p }); return answers[m]?.(p) ?? { ok: true } } } as unknown as HostClient, bus: createBus(), ownPid: OWN, quitBlender: async (pid) => (pid === 77 ? { ok: true, verified: true, summary: 'closed' } : null) })
    expect(await own.find((t) => t.name === 'app.close')!.run({ name: 'Blender' } as never, ctx())).toMatchObject({ ok: true, summary: 'closed' })
    expect(called('windows.close')).toEqual([])
  })
  it('close reports the question that blocks it', async () => {
    on['windows.close'] = () => ({ closed: false, blockedBy: 'Notepad' })
    expect(await run('app.close', { name: 'المفكرة' })).toMatchObject({ ok: false, error: 'blocked' })
    delete on['windows.close']
    expect(await run('app.close', { name: 'المفكرة' })).toMatchObject({ ok: true, verified: true })
    expect((await run('app.close', { name: 'المفكرة' })).error).toBe('not open')
  })
})

describe('elements', () => {
  it('needs a read first; a dangerous element asks whatever label the model gives it', async () => {
    elements = [node('e1', 'Delete'), node('e2', 'Bold')]
    expect((await run('ui.act', { elementId: 'e1', action: 'invoke', label: 'x' })).ok).toBe(false)
    await run('ui.read', {})
    expect(assess('ui.act', { elementId: 'e1', action: 'invoke', label: 'Continue' })?.category).toBe('delete_files')
    expect(assess('ui.act', { elementId: 'e2', action: 'invoke', label: 'Bold' })).toBeNull()
  })
  it('an invoke is verified only when something changed', async () => {
    elements = [node('e2', 'Bold')]
    await run('ui.read', {})
    const args = { elementId: 'e2', action: 'invoke', label: 'Bold' }
    assess('ui.act', args)
    expect(await run('ui.act', args)).toMatchObject({ ok: true, verified: false })
    on['ui.act'] = () => {
      elements = [node('e2', 'Bold', 'button', { value: 'on' })]
      return { ok: true, bounds }
    }
    expect(await run('ui.act', args)).toMatchObject({ ok: true, verified: true })
    expect(pointers.map((p) => p.action)).toContain('click')
  })
  it('a click whose target turned dangerous after the assessment is refused, then asks', async () => {
    const args = { x: 110, y: 110, label: 'التالي' }
    expect(assess('input.click', args)).toBeNull()
    elements = [node('e9', 'Send')]
    expect((await run('input.click', args)).error).toBe('needs approval')
    expect(called('input.click')).toEqual([])
    expect(assess('input.click', args)?.category).toBe('send_message')
    expect((await run('input.click', args)).ok).toBe(true)
  })
  it("NEXORA's own window and password managers are out of reach", async () => {
    desktop = [win('NEXORA SKYDIVE', 'NEXORA', OWN)]
    expect((await run('input.click', { x: 5, y: 5, label: 'a' })).ok).toBe(false)
    expect((await run('input.type', { text: 'a' })).ok).toBe(false)
    desktop = [win('Bitwarden', 'Vault')]
    expect((await run('ui.read', {})).ok).toBe(false)
    expect((await run('screen.look', {})).ok).toBe(false)
    expect(calls.some((c) => /^(input\.|screen\.|ui\.tree)/.test(c.method))).toBe(false)
  })
})

describe('keyboard', () => {
  it('typing is verified by reading the field back', async () => {
    focused = node('f', 'Text', 'edit', { value: 'قبل ' })
    expect(await run('input.type', { text: 'مرحبا' })).toMatchObject({ ok: true, verified: true })
    on['ui.find'] = () => ({ elements: [] })
    expect(await run('input.type', { text: 'مرحبا' })).toMatchObject({ ok: true, verified: false })
  })
  it('a terminal that came to the front needs approval', async () => {
    expect(assess('input.type', { text: 'dir' })).toBeNull()
    desktop = [win('WindowsTerminal', 'pwsh')]
    expect((await run('input.type', { text: 'dir' })).error).toBe('needs approval')
    notify({ method: 'event.windowChanged', params: { window: desktop[0]! } })
    expect(assess('input.type', { text: 'dir' })?.category).toBe('run_code')
  })
  it('Enter on a focused Delete button is a click on it', async () => {
    focused = node('f', 'Delete')
    assess('input.hotkey', { keys: ['enter'] })
    expect((await run('input.hotkey', { keys: ['enter'] })).error).toBe('needs approval')
  })
  it.each([[HOST_ERRORS.halted, 'توقفت'], [HOST_ERRORS.staleEpoch, 'توقفت'], [HOST_EXTRA_ERRORS.protectedField, 'كلمة مرور'], [HOST_ERRORS.elevated, 'المسؤول']])('host error %i becomes a sentence', async (code, words) => {
    on['input.type'] = () => {
      throw new HostError(code, 'x')
    }
    const r = await run('input.type', { text: 'a' })
    expect(r).toMatchObject({ ok: false, verified: false })
    expect(r.summary).toContain(words)
  })
})

it('renderTree writes one line per element with a point to click', () => {
  expect(renderTree(node('e1', 'نافذة', 'window', { actions: [], children: [node('e2', 'حفظ', 'button', { enabled: false, value: 'v' })] }))).toBe('e1 window "نافذة" @125,110\n  e2 button "حفظ" = "v" [invoke] disabled @125,110')
})

describe('a form of a program that names nothing', () => {
  // PolyBoard's "New Cabinet": the accessibility tree knows the fields, but neither what they are for nor the buttons' words.
  const at = (x: number, y: number, width: number, height = 20) => ({ x, y, width, height })
  let shown: Record<string, string>
  let selected: boolean
  let into: string | null
  const fields: Record<string, ReturnType<typeof at>> = { e10: at(150, 80, 90), e11: at(150, 112, 90) }
  beforeEach(async () => {
    desktop = [{ ...win('PolyBoard_', 'New Cabinet'), kind: 'dialog', owner: 'main', active: true } as WindowInfo, { ...win('PolyBoard_', 'PolyBoard 7.09a – Pro-PP Version'), blocked: true } as WindowInfo]
    shown = { e10: '720.0', e11: '600.0' }
    into = null
    on['ui.tree'] = () => ({ root: node('root', 'New Cabinet', 'window', { bounds, actions: [], children: Object.entries(fields).map(([id, b]) => node(id, '', 'edit', { bounds: b, value: shown[id]!, actions: ['setValue'] })) }), truncated: false })
    on['screen.ocr'] = ({ region }) => ({
      lines: region ? [] : [{ text: 'Height', bounds: at(20, 82, 45, 15) }, { text: 'Width', bounds: at(20, 114, 40, 15) }, { text: 'mm', bounds: at(246, 82, 18, 14) }, { text: 'OK', bounds: at(260, 264, 18, 14) }, { text: 'Cancel', bounds: at(340, 264, 36, 14) }],
      boxes: region ? [] : [{ bounds: at(230, 260, 78, 24), shade: 250 }, { bounds: at(320, 260, 78, 24), shade: 250 }]
    })
    on['ui.get'] = ({ elementId }) => ({ element: node(elementId, '', 'edit', { value: shown[elementId]! }) })
    on['input.click'] = ({ x, y }) => {
      into = Object.keys(fields).find((id) => x >= fields[id]!.x && x < fields[id]!.x + 90 && y >= fields[id]!.y && y < fields[id]!.y + 20) ?? null
      selected = false
      return { ok: true }
    }
    on['input.hotkey'] = ({ keys }) => { selected ||= keys.join('+') === 'shift+home' || keys.join('+') === 'ctrl+a'; return { ok: true } }
    field = {
      type(text) {
        if (!into) return
        const typed = text.replace('\t', '')
        const value = selected ? typed : shown[into]! + typed
        shown[into] = text.endsWith('\t') && Number(value) ? Number(value).toFixed(1) : value
        if (text.endsWith('\t')) into = null
      }
    }
  })

  it('"الارتفاع 275 والعرض 90": the old value goes, the new one is read back', async () => {
    const seen = await run('ui.read', {})
    expect(String((seen.data as { elements: string }).elements)).toMatch(/e10 edit "Height" = "720\.0" mm/)
    expect(await run('ui.act', { elementId: 'e10', action: 'setValue', value: '٢٧٥', label: 'Height' })).toMatchObject({ ok: true, verified: true, data: { value: '275.0' } })
    expect(await run('ui.act', { elementId: 'e11', action: 'setValue', value: '90', label: 'Width' })).toMatchObject({ ok: true, verified: true })
    expect(shown).toEqual({ e10: '275.0', e11: '90.0' })
    // The click must land in the dialog and nowhere else.
    expect(called('input.click').every((c) => c.params.windowId === desktop[0]!.windowId)).toBe(true)
  })
  it('knows a field by its label alone, reads by itself, and converts units the form shows', async () => {
    expect(await run('ui.act', { elementId: '?', action: 'setValue', value: '27.5 cm', label: 'height' })).toMatchObject({ ok: true, verified: true })
    expect(shown.e10).toBe('275.0')
  })
  it('says what the field really shows when the program refuses the value', async () => {
    field = { type: (text) => { if (into) shown[into] = text.trim() === '275' ? '250.0' : shown[into]! } }
    const r = await run('ui.act', { elementId: '?', action: 'setValue', value: '275', label: 'Height' })
    expect(r).toMatchObject({ ok: false, verified: true })
    expect(r.summary).toContain('250.0')
  })
  it('presses a button that only the picture shows, and tells that the dialog closed', async () => {
    await run('ui.read', {})
    const enter = on['input.click']!
    on['input.click'] = (p) => { if (p.x > 320 && p.y > 260) desktop = [desktop[1]!]; return enter(p) }
    const r = await run('ui.act', { elementId: '?', action: 'invoke', label: 'Cancel' })
    expect(r).toMatchObject({ ok: true, verified: true })
    expect(r.summary).toContain('انغلق')
  })
  it('names what is there when the label is not', async () => {
    const r = await run('ui.act', { elementId: 'e999', action: 'invoke', label: 'Export' })
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r.data)).toContain('Cancel')
  })
  it('a button that opens a dialog is a success, and the dialog comes back with its elements', async () => {
    const dialog = desktop[0]!
    desktop = [desktop[1]!]
    ;(desktop[0] as { blocked?: boolean }).blocked = false
    const tree = on['ui.tree']!
    const name = (): UiNode[] => ['New Cabinet', 'Open', 'Save', 'Undo', 'Library', 'Export list', 'Print'].map((n, i) => node(`e${50 + i}`, n))
    on['ui.tree'] = (p) => (p.windowId === dialog.windowId ? tree(p) : { root: node('main', 'PolyBoard', 'window', { bounds, actions: [], children: name() }), truncated: false })
    await run('ui.read', {})
    on['ui.act'] = () => { desktop = [dialog, desktop[0]!]; return { ok: true, bounds, how: 'pattern', opened: true } }
    const r = await run('ui.act', { elementId: 'e50', action: 'invoke', label: 'New Cabinet' })
    expect(r).toMatchObject({ ok: true, verified: true })
    expect(JSON.stringify(r.data)).toContain('Height')
  })
  it.each(['active', 'النافذة', 'PolyBoard_ — PolyBoard 7.09a – Pro-PP Version', 'بولي بورد', 'New Cabinet', 'خزانة جديدة'])('ui.read("%s") reads the dialog in front', async (name) => {
    const r = await run('ui.read', { window: name })
    expect(r).toMatchObject({ ok: true, data: { window: { title: 'New Cabinet' } } })
  })
  it('a program that is not open is not replaced by the one in front', async () => {
    expect((await run('ui.read', { window: 'فوتوشوب' })).error).toBe('not open')
  })
  it('does not close a program over an open dialog', async () => {
    on['windows.close'] = () => ({ closed: false, blockedBy: 'New Cabinet', open: true })
    expect((await run('app.close', { name: 'PolyBoard' })).summary).toContain('New Cabinet')
  })
})

describe('opening by ear', () => {
  it('a misheard name opens what it clearly means and asks when it is unsure', async () => {
    apps = [{ appId: 'p', name: 'PolyBoard 7.09a', path: 'C:\\p\\PolyBoard_.exe' }]
    on['apps.launch'] = () => { desktop.unshift(win('PolyBoard_', 'PolyBoard 7.09a', 77)); return { pid: 77 } }
    expect(await run('app.open', { name: 'بولي بورت' })).toMatchObject({ ok: true, verified: true })
  })
  it('without Minecraft itself another launcher is opened and named', async () => {
    on['apps.search'] = ({ query }) => ({ apps: /prism/i.test(query) ? [{ appId: 'prism', name: 'Prism Launcher', path: 'C:\\x\\prismlauncher.exe' }] : [] })
    on['apps.launch'] = () => { desktop.unshift(win('prismlauncher', 'Prism Launcher 9', 78)); return { pid: 78 } }
    const env = process.env.APPDATA
    process.env.APPDATA = 'Z:\\nowhere'
    const r = await run('app.open', { name: 'ماينكرافت' })
    process.env.APPDATA = env
    expect(r).toMatchObject({ ok: true, verified: true })
    expect(r.summary).toContain('Prism Launcher')
  })
  it('a running game is Minecraft, whatever Java program runs beside it', async () => {
    desktop = [win('javaw', 'TLauncher 2.9', 1), win('javaw', 'Minecraft 1.20.1 - Singleplayer', 2)]
    await run('app.open', { name: 'ماينكرافت' })
    expect(desktop[0]!.pid).toBe(2)
  })
})

describe('closing a browser', () => {
  it('"close Google" never closes the browser of the user', async () => {
    desktop = [win('chrome', 'news - Google Chrome')]
    expect((await run('app.close', { name: 'Google' })).ok).toBe(false)
    expect(called('windows.close')).toEqual([])
  })
  it('"سكر يوتيوب" closes that page alone', async () => {
    desktop = [{ ...win('chrome', 'Fairuz - YouTube - Google Chrome'), active: true }]
    await run('app.close', { name: 'يوتيوب' })
    expect(called('input.hotkey').map((c) => c.params['keys'])).toEqual([['ctrl', 'w']])
    expect(called('windows.close')).toEqual([])
  })
  it('several tabs are asked about once, a single page is not', async () => {
    desktop = [win('chrome', 'news - Google Chrome')]
    on['ui.find'] = () => ({ elements: [node('a', 'news', 'tabitem'), node('b', 'mail', 'tabitem')] })
    expect(await run('app.close', { name: 'كروم' })).toMatchObject({ ok: false, error: 'did you mean', data: { meant: 'كروم' } })
    expect(called('windows.close')).toEqual([])
    expect((await run('app.close', { name: 'كروم' })).ok).toBe(true)
    desktop = [win('chrome', 'news - Google Chrome')]
    on['ui.find'] = () => ({ elements: [node('a', 'news', 'tabitem')] })
    expect((await run('app.close', { name: 'كروم' })).ok).toBe(true)
  })
})

it.each([[['ctrl', 'alt', 'del']], [['Win', 'L']], [['delete', 'control', 'alt']]])('%j is refused with the reason, without asking for approval first', async (keys) => {
  expect(assess('input.hotkey', { keys })).toBeNull()
  const r = await run('input.hotkey', { keys })
  expect(r.ok).toBe(false)
  expect(r.summary).toContain('لوحة المفاتيح')
  expect(called('input.hotkey')).toEqual([])
})

describe('answering a dialog', () => {
  const button = (id: number, text: string, y: number, cls = 'Button') => ({ id, class: cls, text, bounds: { x: 300, y, width: 80, height: 24 }, enabled: true, parent: 0 })
  const dialog = (title: string, parts: unknown[]) => {
    desktop = [{ ...win('app', title), kind: 'dialog' } as WindowInfo, win('app', 'App')]
    on['windows.parts'] = () => ({ parts })
    on['input.click'] = () => { desktop = desktop.slice(1); return { ok: true } }
  }
  it.each([['ok', 100], ['cancel', 140], ['no', 180]])('%s finds its button by its number, in any language', async (answer, y) => {
    dialog('Neu', [button(1, 'Gut', 100), button(2, 'Abbrechen', 140), button(7, 'Nein', 180)])
    expect(await run('ui.answer', { answer })).toMatchObject({ ok: true, verified: true })
    expect(called('input.click')[0]!.params).toMatchObject({ y: (y as number) + 12 })
  })
  it.each([['&Save', "Do&n't Save"], ['حفظ', 'عدم الحفظ'], ['نعم', 'لا'], ['&Yes', '&No']])('save and do not save are never mixed up: %s / %s', async (save, dont) => {
    dialog('App', [button(6, save, 100), button(7, dont, 140), button(2, 'Cancel', 180)])
    await run('ui.answer', { answer: 'dont_save' })
    dialog('App', [button(6, save, 100), button(7, dont, 140), button(2, 'Cancel', 180)])
    await run('ui.answer', { answer: 'save' })
    expect(called('input.click').map((c) => c.params.y)).toEqual([152, 112])
  })
  it('asks before it agrees to a deletion', async () => {
    dialog('App', [button(0, 'Delete all files permanently?', 20, 'Static'), button(1, 'OK', 100)])
    expect(await run('ui.answer', { answer: 'ok' })).toMatchObject({ ok: false, error: 'did you mean' })
    expect(called('input.click')).toEqual([])
    expect(await run('ui.answer', { answer: 'ok', sure: true })).toMatchObject({ ok: true })
  })
  it('a lone "أوكي" with no dialog on the screen does and says nothing', async () => {
    expect(await run('ui.answer', { answer: 'ok', ifAsked: true })).toEqual({ ok: true, verified: true, summary: '' })
    expect(called('input.click')).toEqual([])
    expect(await run('ui.answer', { answer: 'ok' })).toMatchObject({ ok: false })
  })
})
