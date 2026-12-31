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
  'input.type': ({ text }) => {
    if (focused) focused = { ...focused, value: (focused.value ?? '') + text }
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
