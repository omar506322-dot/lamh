import { beforeEach, describe, expect, it } from 'vitest'
import type { HostClient, ToolContext, UiNode, WindowInfo } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { createBrowserTools } from '../../src/main/tools/browser'
import { createWindowsTools } from '../../src/main/tools/windows'

const bounds = { x: 0, y: 0, width: 800, height: 600 }
const node = (elementId: string, role: string, name: string, over: Partial<UiNode> = {}): UiNode => ({ elementId, role, name, enabled: true, bounds: { x: 10, y: 10, width: 60, height: 20 }, actions: ['invoke'], ...over })

let windows: WindowInfo[]
let calls: { method: string; params: Record<string, unknown> }[]
let tools: { name: string; run: (a: never, c: ToolContext) => Promise<any>; assess?: (a: never) => any }[]
const ctx: ToolContext = { taskId: 't', stepId: 's', epoch: 1, signal: new AbortController().signal, log: () => undefined }
const run = (name: string, args: object) => tools.find((t) => t.name === name)!.run(args as never, ctx)

beforeEach(() => {
  windows = [{ windowId: 'c1', title: 'Shop - Google Chrome', processName: 'chrome', pid: 50, bounds, active: true, minimized: false }]
  calls = []
  const page = node('e2', 'document', 'Shop', { actions: ['scroll'], children: [node('e3', 'link', 'Tables'), node('e4', 'edit', 'Card number', { value: '4111', actions: ['setValue'] }), node('e5', 'button', 'Buy now'), node('e6', 'edit', 'Search', { value: '', actions: ['setValue'] }), node('e7', 'text', 'Oak table', { actions: [] }), node('e8', 'button', 'Next page')] })
  const answers: Record<string, () => unknown> = {
    'windows.list': () => ({ windows }),
    'windows.active': () => ({ window: windows[0] }),
    'ui.tree': () => ({ root: node('e1', 'window', 'Shop - Google Chrome', { bounds, actions: [], children: [node('e9', 'button', 'Reload'), page] }), truncated: false }),
    'screen.ocr': () => ({ lines: [], boxes: [] }),
    'ui.act': () => ({ ok: true, bounds })
  }
  const host = { connected: true, onNotification: () => () => undefined, call: async (method: string, params: Record<string, unknown>) => { calls.push({ method, params }); return (answers[method] ?? (() => ({ ok: true })))() } } as unknown as HostClient
  const bus = createBus()
  tools = [...createWindowsTools({ host, bus, ownPid: 1 }), ...createBrowserTools({ userDataDir: 'unused', bus, host }).tools] as unknown as typeof tools
})

describe("the page in the user's own browser", () => {
  it('is read through the screen, without the buttons of the browser and without card numbers', async () => {
    const r = await run('browser.read', {})
    expect(r).toMatchObject({ ok: true, verified: true })
    expect(r.data.page).toContain('Oak table')
    expect(r.data.page).not.toContain('Reload')
    expect(r.data.page).not.toContain('4111')
  })
  it('its refs are used with the same care: buying asks, cards are refused', async () => {
    await run('browser.read', {})
    const assess = (args: object) => tools.find((t) => t.name === 'browser.act')!.assess!(args as never)
    expect(assess({ ref: 'e5', action: 'click', label: 'Continue' })?.category).toBe('purchase')
    expect(assess({ ref: 'e3', action: 'click', label: 'Tables' })).toBeNull()
    expect((await run('browser.act', { ref: 'e3', action: 'click', label: 'Tables' })).ok).toBe(true)
    expect(calls.find((c) => c.method === 'ui.act')?.params).toMatchObject({ elementId: 'e3', action: 'invoke' })
    expect((await run('browser.act', { ref: 'e4', action: 'fill', value: '1', label: 'Card number' })).ok).toBe(false)
    expect(calls.some((c) => c.method === 'input.type')).toBe(false)
  })
  it('without any browser there is no page', async () => {
    windows = [{ ...windows[0]!, processName: 'notepad' }]
    expect((await run('browser.read', {})).error).toBe('no page')
  })
})
