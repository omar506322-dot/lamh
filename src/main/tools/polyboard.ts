/**
 * PolyBoard by its own menu commands, with the habits of a carpenter: which opening is meant, how deep a drawer can be,
 * when a door needs two leaves. The numbers of the entries and of the fields are the same in every language of
 * PolyBoard 7; they were read from the program and tried in it. The program does the work, the mouse shows it.
 */
import type { HostClient, Rect, ToolContext, ToolResult, ToolSpec, WindowPart } from '@shared/contracts'
import { implement, type ToolArgs } from '@shared/tool-catalog'
import { failure } from '../common'
import { hostFailure } from '../host/errors'
import { screenOf, type SeenWindow } from '../host/screen'
import { inMillimetres } from '../host/sight'
import { quote } from '../host/text'
import { behindDoor, drawerDepth, drawersFor, kindOf, leavesFor, mainParts, pickOpenings, pickParts, shelvesFor, unitsIn, whereWords, type Opening, type Part, type Sizes } from './carpenter'

const NEW_CABINET = 57600
const UNDO = 57643
const DESELECT = 32863
const DELETE = 32861
const OK = 1
/** The pane "Front View" and the drawing in it. A click there chooses the opening at that place, over the whole depth; a second click the larger one around it. */
const FRONT_PANE = 131
const DRAWING = 'CtrlDrawingMeuble'
/** The pane "Properties": a list of all parts of the cabinet, and the sizes of what is chosen. */
const PROPERTIES = 32825
const PART_LIST = 1
const QUANTITY = 4006
const TYPES = 4008
const FROM_BOTTOM = 4010
const BOTTOM_FIELD = 4012
const THICKNESS = 4019
/** "Do you wish to distribute the Volume freed": the shelves that stay are spread evenly. */
const YES = 6
const SIZE_GRID = 'BoPropertyGridCtrl'
/** Where the sizes stand in the dialog of a new cabinet, in any language: third, fourth and fifth line, each as high as this. */
const SIZE_ROWS = { height_cm: 2, width_cm: 3, depth_cm: 4 } as const
const ROW_HEIGHT = 17

interface Adding { command: number; usual: number; said: (n: number) => string; /** Lists to set before OK: which one, and how many entries below the first. */ lists?: (n: number) => [id: number, down: number | 'last'][] }

const counted = (one: string, two: string, few: string, many: string) => (n: number): string => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`)

const ADDING: Record<Part, Adding> = {
  shelves: { command: 32859, usual: 3, said: counted('رفاً', 'رفين', 'رفوف', 'رفاً') },
  uprights: { command: 32871, usual: 1, said: counted('قاطعاً عمودياً', 'قاطعين عموديين', 'قواطع عمودية', 'قاطعاً عمودياً') },
  // The dialog remembers the back as the place of the last door, so the front is always chosen.
  door: { command: 32880, usual: 1, said: (n) => (n > 1 ? 'باباً بدرفتين' : 'باباً'), lists: (n) => [[4024, 'last'], [4119, n > 1 ? 1 : 0]] },
  drawers: { command: 32881, usual: 1, said: counted('درجاً', 'درجين', 'أدراج', 'درجاً'), lists: () => [[4024, 'last']] }
}
const MISSING: Record<Part, string> = { shelves: 'لا يوجد رف في الخزانة.', uprights: 'لا يوجد قاطع في الخزانة.', door: 'لا يوجد باب للخزانة.', drawers: 'لا يوجد درج في الخزانة.' }

/** Where to look for a free space in the front view when the drawing cannot be read: the middle first, then beside what may already stand there. */
const SPOTS = [[0.5, 0.5], [0.5, 0.38], [0.35, 0.44], [0.65, 0.44], [0.5, 0.7], [0.35, 0.72]] as const

const isPolyBoard = (w: SeenWindow): boolean => /^polyboard/i.test(w.processName)
const middle = (r: Rect) => ({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) })
const holds = (r: Rect, p: { x: number; y: number }) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height
const channels = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) as [number, number, number]
/** What is chosen is drawn light blue, a chosen part light green, and the sheet around the cabinet is white. */
const isPaper = (color: string) => Math.min(...channels(color)) > 245
const isChosen = (color: string) => { const [r, g, b] = channels(color); return b > 240 && r < 235 && Math.abs(r - g) < 12 }
const isPart = (color: string) => { const [r, g, b] = channels(color); return g > 240 && r < 225 && b < 225 }
const STOPPED = failure('توقفت عن التنفيذ.', 'aborted')

export function createPolyBoardTools({ host }: { host: HostClient }): ToolSpec[] {
  const screen = screenOf(host)
  const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  /** Where the assistant itself clicked last: an opening chosen there was not chosen by the user. */
  let ours: { x: number; y: number } | null = null
  /** What the parts are called in this user's library, learnt from adding them: "middle side" is an upright. */
  const learnt = new Map<string, Part>()
  let added: { names: string[]; times: number } | null = null

  const windows = async () => (await screen.list()).filter(isPolyBoard)
  const mainOf = (all: SeenWindow[]) => all.find((w) => w.kind !== 'dialog' && w.kind !== 'popup')
  const dialogOf = (all: SeenWindow[]) => all.find((w) => w.kind === 'dialog')
  const partsOf = async (w: SeenWindow, ctx: ToolContext) => (await host.call('windows.parts', { windowId: w.windowId }, { signal: ctx.signal })).parts
  const command = (w: SeenWindow, number: number, ctx: ToolContext) => host.call('windows.command', { epoch: ctx.epoch, windowId: w.windowId, command: number }, { signal: ctx.signal })
  const keys = (ctx: ToolContext, ...names: string[]) => host.call('input.hotkey', { epoch: ctx.epoch, keys: names, fast: true }, { signal: ctx.signal })
  const type = (ctx: ToolContext, text: string) => host.call('input.type', { epoch: ctx.epoch, text }, { signal: ctx.signal })

  async function until<T>(look: () => Promise<T | undefined>, ms: number, ctx: ToolContext): Promise<T | undefined> {
    for (const end = Date.now() + ms; !ctx.signal.aborted; await pause(50)) {
      const found = await look()
      if (found !== undefined || Date.now() > end) return found
    }
    return undefined
  }

  const dialog = (ms: number, ctx: ToolContext) => until(async () => dialogOf(await windows()), ms, ctx)
  const gone = async (w: SeenWindow, ms: number, ctx: ToolContext) => !!(await until(async () => ((await windows()).some((x) => x.windowId === w.windowId) ? undefined : true), ms, ctx))

  async function press(w: SeenWindow, part: Pick<WindowPart, 'bounds'>, ctx: ToolContext, count = 1): Promise<void> {
    await screen.click(w, middle(part.bounds), { epoch: ctx.epoch, signal: ctx.signal, count })
  }
  /** An entry of a drop-down list, chosen with the keyboard once the mouse has opened it. */
  async function choose(w: SeenWindow, list: WindowPart, down: number | 'last', ctx: ToolContext): Promise<void> {
    await press(w, list, ctx)
    await pause(80)
    await keys(ctx, down === 'last' ? 'end' : 'home')
    for (let i = 0; i < (down === 'last' ? 0 : down); i++) await keys(ctx, 'down')
    await keys(ctx, 'enter')
    await pause(80)
  }

  /** The window to work in, in front of the others. A new cabinet that still waits for its OK gets it: what follows is about that cabinet. */
  async function ready(ctx: ToolContext, finishNew: boolean): Promise<{ main: SeenWindow } | { refuse: ToolResult }> {
    let all = await windows()
    const waiting = dialogOf(all)
    if (waiting && finishNew && /new cabinet/i.test(waiting.title)) {
      const ok = (await partsOf(waiting, ctx)).find((p) => p.id === OK && p.class === 'Button')
      if (ok) {
        await press(waiting, ok, ctx)
        await gone(waiting, 3000, ctx)
        all = await windows()
        // The views are drawn a moment after the dialog has closed.
        const made = mainOf(all)
        if (made) await until(async () => (frontOf(await partsOf(made, ctx)) ? true : undefined), 2500, ctx)
      }
    }
    const main = mainOf(all)
    if (!main) return { refuse: failure('PolyBoard غير مفتوح.', 'not open') }
    const open = dialogOf(all)
    if (open) return { refuse: { ...failure(`في PolyBoard مربع ${quote(open.title)} مفتوح. قل «موافق» أو «إلغاء» أولاً.`, 'a dialog is open'), verified: true } }
    if (!main.active) await host.call('windows.focus', { epoch: ctx.epoch, windowId: main.windowId }, { signal: ctx.signal })
    return { main }
  }

  // ── What stands in the cabinet ──

  const frontOf = (parts: WindowPart[]) => parts.find((p) => p.class === DRAWING && p.parent === FRONT_PANE)
  const listOf = (parts: WindowPart[]) => parts.find((p) => p.class === 'ComboBox' && p.id === PART_LIST && p.parent === PROPERTIES)
  /** Names of all parts, or undefined when the pane with them is closed. */
  const namesIn = async (main: SeenWindow, ctx: ToolContext) => listOf(await partsOf(main, ctx))?.items
  const changedNames = (main: SeenWindow, before: string[], ctx: ToolContext) => until(async () => {
    const now = await namesIn(main, ctx)
    return now && now.join('\n') !== before.join('\n') ? now : undefined
  }, 2500, ctx)

  async function drawing(main: SeenWindow, front: WindowPart, ctx: ToolContext): Promise<Opening[]> {
    const { spaces } = await host.call('screen.spaces', { windowId: main.windowId, region: front.bounds }, { signal: ctx.signal })
    return spaces.filter((s) => !isPaper(s.color))
  }
  /** The openings that can still take something, with nothing chosen. */
  async function openings(main: SeenWindow, front: WindowPart, ctx: ToolContext): Promise<Opening[]> {
    await command(main, DESELECT, ctx)
    await pause(150)
    return (await drawing(main, front, ctx)).filter((s) => !isPart(s.color))
  }
  /** Chooses a part by its name in the list, so that it lights up in the drawing. */
  async function select(main: SeenWindow, name: string, ctx: ToolContext): Promise<boolean> {
    const list = listOf(await partsOf(main, ctx))
    const at = list?.items?.indexOf(name) ?? -1
    if (!list || at < 0) return false
    await choose(main, list, at, ctx)
    return !!(await until(async () => (listOf(await partsOf(main, ctx))?.selected === at ? true : undefined), 800, ctx))
  }
  /** The front of the cabinet when a door covers it: where the door lights up. */
  async function outline(main: SeenWindow, front: WindowPart, ctx: ToolContext): Promise<Rect | undefined> {
    const door = ((await namesIn(main, ctx)) ?? []).find((name) => kindOf(name, learnt) === 'door')
    if (!door || !(await select(main, door, ctx))) return undefined
    await pause(150)
    const lit = (await drawing(main, front, ctx)).filter((s) => isPart(s.color)).map((s) => s.bounds)
    await command(main, DESELECT, ctx)
    if (!lit.length) return undefined
    const x = Math.min(...lit.map((b) => b.x)), y = Math.min(...lit.map((b) => b.y))
    return { x, y, width: Math.max(...lit.map((b) => b.x + b.width)) - x, height: Math.max(...lit.map((b) => b.y + b.height)) - y }
  }
  /** The sizes of what is chosen, in the order the pane has in every language: height, width, depth. */
  async function sizes(main: SeenWindow, ctx: ToolContext): Promise<Sizes | null> {
    const grid = (await partsOf(main, ctx)).find((p) => p.class === 'PropertyGridCtrl' && p.parent === PROPERTIES)
    if (!grid) return null
    const lines = await screen.textIn(main, { ...grid.bounds, height: Math.min(grid.bounds.height, 110) }, ctx.signal)
    const [height, width, depth] = [...lines].sort((a, b) => a.bounds.y - b.bounds.y).flatMap((l) => inMillimetres(l.text) ?? [])
    return height && width && depth ? { height, width, depth } : null
  }
  async function click(main: SeenWindow, at: { x: number; y: number }, ctx: ToolContext): Promise<void> {
    await screen.click(main, at, { epoch: ctx.epoch, signal: ctx.signal })
    ours = at
    await pause(200)
  }

  const guarded = <A>(run: (args: A, ctx: ToolContext) => Promise<ToolResult>) => (args: A, ctx: ToolContext) => run(args, ctx).catch(hostFailure)

  /** Writes the sizes into the dialog of a new cabinet and reads them back. null: none were given. */
  async function measure(w: SeenWindow, wanted: ToolArgs<'polyboard.new'>, ctx: ToolContext): Promise<ToolResult | null> {
    const given = (Object.keys(SIZE_ROWS) as (keyof typeof SIZE_ROWS)[]).filter((name) => wanted[name] !== undefined)
    if (!given.length) return null
    const grid = await until(async () => (await partsOf(w, ctx)).find((p) => p.class === SIZE_GRID), 1000, ctx)
    if (!grid) return failure('لا أرى حقول القياسات في مربع الخزانة الجديدة.', 'no size fields')
    const scale = grid.bounds.width > 0 ? Math.max(1, await rowScale(w, grid, ctx)) : 1
    const row = (name: keyof typeof SIZE_ROWS) => ({ x: Math.round(grid.bounds.x + grid.bounds.width * 0.75), y: Math.round(grid.bounds.y + ROW_HEIGHT * scale * (SIZE_ROWS[name] + 0.5)) })
    const read = async () => {
      const lines = await screen.textIn(w, { ...grid.bounds, height: Math.round(ROW_HEIGHT * scale * 7) }, ctx.signal)
      return (name: keyof typeof SIZE_ROWS) => lines.filter((l) => Math.abs(middle(l.bounds).y - row(name).y) < ROW_HEIGHT * scale * 0.5).map((l) => l.text)
    }
    const shown = await read()
    for (const name of given) {
      if (ctx.signal.aborted) return STOPPED
      const millimetres = shown(name).some((text) => /\d\s*mm\b/i.test(text))
      await screen.click(w, row(name), { epoch: ctx.epoch, signal: ctx.signal })
      await pause(120)
      await keys(ctx, 'home')
      await keys(ctx, 'shift', 'end')
      await type(ctx, String(millimetres ? wanted[name]! * 10 : wanted[name]))
      await keys(ctx, 'enter')
      await pause(80)
    }
    const now = await read()
    const wrong = given.filter((name) => now(name).length && !now(name).some((text) => Math.abs((inMillimetres(text) ?? 0) - wanted[name]! * 10) < 1))
    const said = ([['height_cm', 'الارتفاع'], ['width_cm', 'العرض'], ['depth_cm', 'العمق']] as const).filter(([name]) => given.includes(name)).map(([name, label]) => `${label} ${wanted[name]}`).join('، ')
    if (wrong.length) return { ...failure(`كتبت القياسات، لكن PolyBoard يعرض غيرها: ${wrong.flatMap(now).join('، ')}.`, 'the dialog shows other sizes'), verified: true }
    return { ok: true, verified: given.every((name) => now(name).length > 0), summary: `خزانة جديدة: ${said}.`, data: { window: w, ...wanted } }
  }
  /** Lines are higher on a screen with enlarged text: the first two lines of the list tell by how much. */
  async function rowScale(w: SeenWindow, grid: WindowPart, ctx: ToolContext): Promise<number> {
    const ys = (await screen.textIn(w, { ...grid.bounds, height: Math.min(grid.bounds.height, 260) }, ctx.signal)).map((l) => middle(l.bounds).y).sort((a, b) => a - b)
    const steps = ys.slice(1).map((y, i) => y - ys[i]!).filter((d) => d > ROW_HEIGHT * 0.7).sort((a, b) => a - b)
    const step = steps[steps.length >> 1]
    return step ? Math.round((step / ROW_HEIGHT) * 4) / 4 : 1
  }

  const fresh = implement('polyboard.new', {
    run: guarded(async (args, ctx) => {
      const already = dialogOf(await windows())
      if (already && /new cabinet/i.test(already.title)) return (await measure(already, args, ctx)) ?? { ok: true, verified: true, summary: 'مربع الخزانة الجديدة مفتوح أمامك.', data: { window: already } }
      const found = await ready(ctx, false)
      if ('refuse' in found) return found.refuse
      added = null
      await command(found.main, NEW_CABINET, ctx)
      const opened = await dialog(4000, ctx)
      if (ctx.signal.aborted) return STOPPED
      if (opened) return (await measure(opened, args, ctx)) ?? { ok: true, verified: true, summary: 'فتحت خزانة جديدة.', data: { window: opened } }
      return failure('لم يفتح PolyBoard مربع الخزانة الجديدة.', 'the dialog did not open')
    })
  })

  type Add = ToolArgs<'polyboard.add'>
  interface Filled { ok: boolean; n: number; depth?: number; result?: ToolResult }

  /** Fills the dialog that has just opened and confirms it. */
  async function fill(opened: SeenWindow, args: Add, space: Sizes | null, ctx: ToolContext): Promise<Filled> {
    const { part } = args
    const what = ADDING[part]
    const n = part === 'door' ? Math.min(args.count ?? leavesFor(space), 2) : args.count ?? (part === 'shelves' ? shelvesFor(space) : part === 'drawers' ? drawersFor(space) : undefined) ?? what.usual
    let parts = await partsOf(opened, ctx)
    const has = (id: number) => parts.find((p) => p.id === id && p.enabled)
    for (const [id, down] of what.lists?.(n) ?? []) {
      const list = has(id)
      if (list) await choose(opened, list, down, ctx)
    }
    if (what.lists) parts = await partsOf(opened, ctx)
    let depth: number | undefined
    const types = part === 'drawers' && parts.find((p) => p.id === TYPES && p.class !== 'Static')
    if (types && (args.depth_cm || space)) {
      const lines = await screen.textIn(opened, types.bounds, ctx.signal)
      const fits = drawerDepth(lines.map((l) => l.text), args.depth_cm ? { exactly: args.depth_cm * 10 } : { inside: space!.depth })
      if (fits) {
        await screen.click(opened, middle(lines[fits.index]!.bounds), { epoch: ctx.epoch, signal: ctx.signal })
        depth = fits.depth
        await pause(60)
      }
    }
    const quantity = has(QUANTITY)
    if (quantity && part !== 'door') {
      await press(opened, quantity, ctx, 2)
      await type(ctx, String(n))
      await pause(60)
    }
    const height = has(FROM_BOTTOM)
    const shown = inMillimetres(parts.find((p) => p.id === THICKNESS)?.text ?? '')
    if (part === 'shelves' && args.from_bottom_cm && height) {
      await press(opened, height, ctx)
      await pause(80)
      parts = await partsOf(opened, ctx)
      const field = has(BOTTOM_FIELD)
      if (field) {
        await press(opened, field, ctx)
        await keys(ctx, 'home')
        await keys(ctx, 'shift', 'end')
        const unit = /\p{L}+/u.exec(parts.find((p) => p.id === THICKNESS)?.text ?? '')?.[0]
        await type(ctx, shown && unit === 'mm' ? String(args.from_bottom_cm * 10) : String(args.from_bottom_cm))
      }
    }
    if (ctx.signal.aborted) return { ok: false, n, result: STOPPED }
    const ok = has(OK)
    if (!ok) return { ok: false, n, result: failure('لم أجد زر OK في المربع.', 'no OK button') }
    await press(opened, ok, ctx)
    if (!(await gone(opened, 3000, ctx))) return { ok: false, n, result: failure(`لم يقبل PolyBoard إضافة ${what.said(n)}.`, 'the dialog stayed open') }
    // What does not fit is answered with a message.
    const message = await dialog(250, ctx)
    if (!message) return { ok: true, n, ...(depth && { depth }) }
    const words = (await partsOf(message, ctx)).filter((p) => p.class === 'Static' && p.text.trim()).map((p) => p.text.trim()).join(' ')
    return { ok: false, n, result: { ...failure(`رد PolyBoard: ${quote(words || message.title)}.`, 'the program answered with a message'), verified: true } }
  }

  const add = implement('polyboard.add', {
    run: guarded(async (args, ctx) => {
      const { part } = args
      const what = ADDING[part]
      const found = await ready(ctx, true)
      if ('refuse' in found) return found.refuse
      const { main } = found
      const all = await partsOf(main, ctx)
      const before = listOf(all)?.items
      const standing = before ? mainParts(before).filter((name) => kindOf(name, learnt) === part) : []
      // "بدي يكون فيها ثلاثة رفوف", said again: she has them already.
      if (args.total && args.count && standing.reduce((n, name) => n + unitsIn(before!, name), 0) === args.count) return { ok: true, verified: true, summary: `في الخزانة ${what.said(args.count)} أصلاً.`, data: { part, count: args.count } }

      const front = frontOf(all)
      const placed = !!(args.row || args.side || args.nth)
      let targets: Opening[] | null = null
      let whole = false
      if (front) {
        const now = await drawing(main, front, ctx)
        const chosen = now.find((s) => isChosen(s.color))
        const row = args.row ?? (args.nth ? 'top' : part === 'drawers' ? 'bottom' : undefined)
        // An opening the user has chosen themselves comes first.
        if (!placed && chosen && !(ours && holds(chosen.bounds, ours))) targets = []
        else {
          const free = await openings(main, front, ctx)
          const picked = pickOpenings(free, part, args)
          if (free.length && !picked.length) return { ...failure('لا توجد فتحة فارغة في هذا المكان من الخزانة.', 'no free opening there'), verified: true }
          if (picked.length) targets = picked
          else if (placed && row !== 'whole') {
            const all = await outline(main, front, ctx)
            targets = all ? behindDoor(all, { ...args, row }) : []
            if (!targets.length) return { ...failure('الباب يغطي الفتحات فلا أميّز المقصودة. قل «تحت» أو «فوق»، أو احذف الباب أولاً.', 'a door covers the openings'), verified: true }
          }
          whole = args.row === 'whole' || (part === 'door' && !placed && picked.length > 0)
        }
      }

      const open = async (ms: number) => { await command(main, what.command, ctx); return dialog(ms, ctx) }
      const measures = part === 'drawers' ? !args.depth_cm || !args.count : part === 'door' || part === 'shelves' ? !args.count : false
      let space: Sizes | null = null
      let last: Filled | null = null
      let times = 0
      for (const target of targets?.length ? targets : [null]) {
        if (ctx.signal.aborted) return STOPPED
        if (target) {
          await click(main, middle(target.bounds), ctx)
          space = measures || whole ? await sizes(main, ctx) : null
          // Each click on the same place chooses the larger opening around the last one.
          for (let i = 0; whole && space && i < 5; i++) {
            await click(main, middle(target.bounds), ctx)
            const larger = await sizes(main, ctx)
            if (!larger || larger.height * larger.width <= space.height * space.width + 1) break
            space = larger
          }
        } else if (measures) space = await sizes(main, ctx)
        let opened = await open(target ? 900 : 350)
        // The drawing could not be read: look for a space the program accepts.
        for (const [x, y] of !target && !opened && front ? SPOTS : []) {
          if (ctx.signal.aborted) return STOPPED
          await click(main, { x: Math.round(front!.bounds.x + front!.bounds.width * x), y: Math.round(front!.bounds.y + front!.bounds.height * y) }, ctx)
          if (measures) space = await sizes(main, ctx)
          if ((opened = await open(500))) break
        }
        if (ctx.signal.aborted) return STOPPED
        if (!opened) {
          if (!front) return failure('لا أرى خزانة مفتوحة في PolyBoard، أو أن لوحة Front View مخفية. افتح خزانة أولاً.', 'no front view of a cabinet')
          return failure(`لا يسمح PolyBoard بإضافة ${what.said(args.count ?? what.usual)} في هذا الفراغ.`, 'the command is not available for the spaces of this cabinet')
        }
        last = await fill(opened, args, space, ctx)
        if (!last.ok) return last.result!
        times++
      }
      const { n, depth } = last!
      const after = before && (await changedNames(main, before, ctx))
      if (before && !after) return failure(`لم تظهر الإضافة في الخزانة: ${what.said(n)}.`, 'the list of parts did not change')
      const names = after ? mainParts(after).filter((name) => !before!.includes(name)) : []
      for (const name of names) learnt.set(name.replace(/\s*\[\d+\]$/, ''), part)
      added = { names, times }
      const put = args.row === 'every' && times > 1 ? `${what.said(n)} في كل فتحة` : `${what.said(n)} ${whereWords(args, whole)}`
      return { ok: true, verified: true, summary: `وضعت ${put}${depth ? `، بعمق ${Number((depth / 10).toFixed(1))} سم` : ''}.`, data: { part, count: n, ...(depth && { depth_cm: depth / 10 }), ...(space && { opening_cm: { height: space.height / 10, width: space.width / 10, depth: space.depth / 10 } }) } }
    })
  })

  const undoing = async (main: SeenWindow, times: number, ctx: ToolContext): Promise<ToolResult> => {
    for (let i = 0; i < times; i++) {
      if (ctx.signal.aborted) return STOPPED
      const before = await namesIn(main, ctx)
      await command(main, UNDO, ctx)
      if (before && !(await changedNames(main, before, ctx)) && i === 0) return { ok: true, verified: false, summary: 'طلبت من PolyBoard التراجع خطوة.' }
    }
    return { ok: true, verified: true, summary: 'تراجعت عن آخر تعديل في الخزانة.' }
  }

  const undo = implement('polyboard.undo', {
    run: guarded(async (_, ctx) => {
      const found = await ready(ctx, false)
      if ('refuse' in found) return found.refuse
      const times = added?.times ?? 1
      added = null
      return undoing(found.main, times, ctx)
    })
  })

  const remove = implement('polyboard.remove', {
    run: guarded(async (args, ctx) => {
      const found = await ready(ctx, false)
      if ('refuse' in found) return found.refuse
      const { main } = found
      let names = await namesIn(main, ctx)
      const last = added
      added = null
      if (!names) return undoing(main, last?.times ?? 1, ctx)
      const part = args.part ?? (last?.names[0] && kindOf(last.names[0], learnt)) ?? null
      const all = mainParts(names).filter((name) => (part ? kindOf(name, learnt) === part : kindOf(name, learnt) !== null))
      if (!all.length) return { ...failure(part ? MISSING[part] : 'لا توجد قطعة لأحذفها في الخزانة.', 'no such part'), verified: true }
      // Drawers and doors fill their opening, so the one that is meant is found by looking where it lights up.
      const seen: { name: string; opening?: Opening }[] = all.map((name) => ({ name }))
      const front = frontOf(await partsOf(main, ctx))
      if ((args.row || args.side || args.nth) && !args.all && all.length > 1 && all.length <= 10 && front && (part === 'drawers' || part === 'door')) {
        for (const one of seen) {
          if (ctx.signal.aborted) return STOPPED
          if (await select(main, one.name, ctx)) one.opening = (await drawing(main, front, ctx)).find((s) => isPart(s.color))
        }
      }
      const doomed = pickParts(seen, args, last?.names ?? [])
      const removed: string[] = []
      let units = 0
      for (const name of doomed) {
        if (ctx.signal.aborted) return STOPPED
        names = (await namesIn(main, ctx)) ?? []
        if (!(await select(main, name, ctx))) break
        await command(main, DELETE, ctx)
        const question = await dialog(120, ctx)
        const spread = question && (await partsOf(question, ctx)).find((p) => p.id === YES && p.class === 'Button')
        if (spread) await press(question, spread, ctx)
        else if (question) return { ...failure(`يسأل PolyBoard: ${quote(question.title)}. قل «نعم» أو «لا».`, 'a dialog is open'), verified: true }
        if (!(await changedNames(main, names, ctx))) break
        removed.push(name)
        units += unitsIn(names, name)
      }
      if (!removed.length) return failure('لم يحذف PolyBoard القطعة.', 'the list of parts did not change')
      added = { names: [], times: removed.length }
      const kind = part ?? kindOf(removed[0]!, learnt)
      return { ok: true, verified: true, summary: kind ? `حذفت ${ADDING[kind].said(units).replace('باباً بدرفتين', 'البابين')} من الخزانة.` : 'حذفت القطعة من الخزانة.', data: { removed } }
    })
  })

  return [fresh, add, remove, undo]
}
