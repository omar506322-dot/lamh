/** PolyBoard as its windows were read from the program itself: menu numbers, field numbers, and a front view to click in. */
import { beforeEach, describe, expect, it } from 'vitest'
import type { HostClient, ToolContext, WindowPart } from '@shared/contracts'
import { createPolyBoardTools } from '../../src/main/tools/polyboard'

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height })
const main = { windowId: 'main', title: 'PolyBoard 7.09a', processName: 'Polyboard_', pid: 5, bounds: rect(0, 0, 1600, 900), active: true, minimized: false, kind: 'main' }
const part = (id: number, cls: string, text: string, bounds = rect(700, 400, 80, 24), parent = 0): WindowPart => ({ id, class: cls, text, bounds, enabled: true, parent })
const dialogs: Record<number, { title: string; parts: WindowPart[] }> = {
  57600: { title: 'New Cabinet', parts: [part(1, 'Button', 'OK', rect(900, 700, 80, 24)), part(2, 'Button', 'Cancel')] },
  32859: { title: 'Add Shelves', parts: [part(4006, 'Edit', '1', rect(700, 300, 60, 20)), part(1, 'Button', 'OK', rect(900, 700, 80, 24))] },
  32880: { title: 'Add Doors', parts: [part(4024, 'ComboBox', 'Back', rect(700, 300, 90, 20)), part(4119, 'ComboBox', 'Doors (Single)', rect(700, 340, 90, 20)), part(1, 'Button', 'OK', rect(900, 700, 80, 24))] }
}
/** Openings of the front view that can be seen; none: the drawing cannot be read. */
let openings: number[][]
let open: number | null, chosen: boolean, cabinet: boolean, log: string[], refuses: boolean
const inside = (b: WindowPart['bounds'], x: number, y: number) => x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height
const FRONT = rect(20, 500, 300, 300)
const host = { connected: true, on: () => () => {}, call: async (method: string, p: any) => {
  const list = () => [...(open ? [{ ...main, windowId: 'dialog', title: dialogs[open]!.title, kind: 'dialog', owner: 'main', bounds: rect(600, 250, 500, 500) }] : []), { ...main, active: !open }]
  if (method === 'windows.list') return { windows: list() }
  if (method === 'windows.active') return { window: list()[0] }
  if (method === 'windows.parts') return { parts: p.windowId === 'dialog' ? dialogs[open!]!.parts : cabinet ? [part(9, 'CtrlDrawingMeuble', '', rect(400, 100, 900, 380), 132), part(9, 'CtrlDrawingMeuble', '', FRONT, 131)] : [] }
  if (method === 'screen.spaces') return { spaces: openings.map(([x, y, width, height]) => ({ bounds: rect(x!, y!, width!, height!), color: '#a9a9a9' })) }
  if (method === 'screen.ocr') return { lines: [] }
  if (method === 'windows.command') { if (p.command === 32863) return { ok: true }; log.push(`command ${p.command}`); if (p.command === 57600 || chosen) open = p.command; return { ok: true } }
  if (method === 'input.click') {
    if (open) {
      const hit = dialogs[open]!.parts.find((k) => inside(k.bounds, p.x, p.y))
      log.push(`press ${hit?.text || hit?.id}`)
      if (hit?.id === 1 && !refuses) { if (open === 57600) cabinet = true; open = null }
    } else if (inside(FRONT, p.x, p.y)) { chosen = true; log.push(openings.length ? `choose ${p.x},${p.y}` : 'choose') }
    return { ok: true }
  }
  if (method === 'input.type') { log.push(`type ${p.text}`); return { typed: p.text.length } }
  if (method === 'input.hotkey') { log.push(`key ${p.keys}`); return { ok: true } }
  return { ok: true, focused: true }
} } as unknown as HostClient
const ctx: ToolContext = { taskId: 't', stepId: 's', epoch: 1, signal: new AbortController().signal, log: () => undefined }
const run = (name: string, args: unknown) => createPolyBoardTools({ host }).find((t) => t.name === name)!.run(args as never, ctx)
beforeEach(() => { openings = []; open = null; chosen = false; cabinet = true; refuses = false; log = [] })

describe('PolyBoard', () => {
  it('opens a new cabinet at once, and only one', async () => {
    expect(await run('polyboard.new', {})).toMatchObject({ ok: true, verified: true })
    expect(await run('polyboard.new', {})).toMatchObject({ ok: true })
    expect(log).toEqual(['command 57600'])
  })
  it('chooses the space by itself and puts three shelves in', async () => {
    expect(await run('polyboard.add', { part: 'shelves', count: 3 })).toMatchObject({ ok: true })
    expect(log).toEqual(['command 32859', 'choose', 'command 32859', 'press 1', 'type 3', 'press OK'])
    expect(open).toBeNull()
  })
  it('"حط جواتها الرفوف" while the new cabinet still waits for its OK', async () => {
    cabinet = false
    await run('polyboard.new', {})
    expect(await run('polyboard.add', { part: 'shelves' })).toMatchObject({ ok: true })
    expect(log.slice(0, 2)).toEqual(['command 57600', 'press OK'])
  })
  it('a door goes to the front, whatever the dialog remembers', async () => {
    chosen = true
    expect(await run('polyboard.add', { part: 'door', count: 2 })).toMatchObject({ ok: true })
    expect(log).toEqual(['command 32880', 'press Back', 'key end', 'key enter', 'press Doors (Single)', 'key home', 'key down', 'key enter', 'press OK'])
  })
  it('"باخر فتحة تحت" is the bottom opening, chosen in one click', async () => {
    openings = [[30, 510, 200, 80], [30, 600, 200, 80], [30, 690, 200, 80]]
    expect(await run('polyboard.add', { part: 'shelves', count: 1, row: 'bottom' })).toMatchObject({ ok: true, summary: 'وضعت رفاً في الفتحة السفلى.' })
    expect(log.slice(0, 2)).toEqual(['choose 130,730', 'command 32859'])
    expect(await run('polyboard.add', { part: 'shelves', row: 'bottom', nth: 7 })).toMatchObject({ ok: false, error: 'no free opening there' })
  })
  it('says what is in the way instead of standing still', async () => {
    cabinet = false
    expect(await run('polyboard.add', { part: 'shelves' })).toMatchObject({ ok: false, error: 'no front view of a cabinet' })
    cabinet = chosen = refuses = true
    expect(await run('polyboard.add', { part: 'shelves' })).toMatchObject({ ok: false, error: 'the dialog stayed open' })
  })
})
