/**
 * PolyBoard by its own menu commands. The numbers of the entries and of the fields are the same in every language of
 * PolyBoard 7; they were read from the program and tried in it. The program does the work, the mouse shows it.
 */
import type { HostClient, Rect, ToolContext, ToolResult, ToolSpec, WindowPart } from '@shared/contracts'
import { implement, type ToolArgs } from '@shared/tool-catalog'
import { failure } from '../common'
import { hostFailure } from '../host/errors'
import { screenOf, type SeenWindow } from '../host/screen'
import { quote } from '../host/text'

type Part = ToolArgs<'polyboard.add'>['part']

const NEW_CABINET = 57600
const OK = 1
/** The pane "Front View" and the drawing in it. A click there chooses the space at that place, over the whole depth. */
const FRONT_PANE = 131
const DRAWING = 'CtrlDrawingMeuble'
const QUANTITY = 4006

interface Adding { command: number; usual: number; said: (n: number) => string; /** Lists to set before OK: which one, and how many entries below the first. */ lists?: (n: number) => [id: number, down: number | 'last'][] }

const counted = (one: string, two: string, few: string, many: string) => (n: number): string => (n === 1 ? one : n === 2 ? two : n <= 10 ? `${n} ${few}` : `${n} ${many}`)

const ADDING: Record<Part, Adding> = {
  shelves: { command: 32859, usual: 3, said: counted('رفاً', 'رفين', 'رفوف', 'رفاً') },
  uprights: { command: 32871, usual: 1, said: counted('قاطعاً عمودياً', 'قاطعين عموديين', 'قواطع عمودية', 'قاطعاً عمودياً') },
  // The dialog remembers the back as the place of the last door, so the front is always chosen.
  door: { command: 32880, usual: 1, said: (n) => (n > 1 ? 'بابين' : 'باباً'), lists: (n) => [[4024, 'last'], [4119, n > 1 ? 1 : 0]] },
  drawers: { command: 32881, usual: 3, said: counted('درجاً', 'درجين', 'أدراج', 'درجاً'), lists: () => [[4024, 'last']] }
}

/** Where to look for a free space in the front view: the middle first, then beside what may already stand there. */
const SPOTS = [[0.5, 0.5], [0.5, 0.38], [0.35, 0.44], [0.65, 0.44], [0.5, 0.7], [0.35, 0.72]] as const

const isPolyBoard = (w: SeenWindow): boolean => /^polyboard/i.test(w.processName)
const middle = (r: Rect) => ({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) })

export function createPolyBoardTools({ host }: { host: HostClient }): ToolSpec[] {
  const screen = screenOf(host)
  const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

  const windows = async () => (await screen.list()).filter(isPolyBoard)
  const mainOf = (all: SeenWindow[]) => all.find((w) => w.kind !== 'dialog' && w.kind !== 'popup')
  const dialogOf = (all: SeenWindow[]) => all.find((w) => w.kind === 'dialog')
  const partsOf = async (w: SeenWindow, ctx: ToolContext) => (await host.call('windows.parts', { windowId: w.windowId }, { signal: ctx.signal })).parts
  const command = (w: SeenWindow, number: number, ctx: ToolContext) => host.call('windows.command', { epoch: ctx.epoch, windowId: w.windowId, command: number }, { signal: ctx.signal })
  const keys = (ctx: ToolContext, ...names: string[]) => host.call('input.hotkey', { epoch: ctx.epoch, keys: names, fast: true }, { signal: ctx.signal })

  async function until<T>(look: () => Promise<T | undefined>, ms: number, ctx: ToolContext): Promise<T | undefined> {
    for (const end = Date.now() + ms; !ctx.signal.aborted; await pause(50)) {
      const found = await look()
      if (found !== undefined || Date.now() > end) return found
    }
    return undefined
  }

  const dialog = (ms: number, ctx: ToolContext) => until(async () => dialogOf(await windows()), ms, ctx)
  const gone = async (w: SeenWindow, ms: number, ctx: ToolContext) => !!(await until(async () => ((await windows()).some((x) => x.windowId === w.windowId) ? undefined : true), ms, ctx))

  async function press(w: SeenWindow, part: WindowPart, ctx: ToolContext, count = 1): Promise<void> {
    await screen.click(w, middle(part.bounds), { epoch: ctx.epoch, signal: ctx.signal, count })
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
      }
    }
    const main = mainOf(all)
    if (!main) return { refuse: failure('PolyBoard غير مفتوح.', 'not open') }
    const open = dialogOf(all)
    if (open) return { refuse: { ...failure(`في PolyBoard مربع ${quote(open.title)} مفتوح. قل «موافق» أو «إلغاء» أولاً.`, 'a dialog is open'), verified: true } }
    if (!main.active) await host.call('windows.focus', { epoch: ctx.epoch, windowId: main.windowId }, { signal: ctx.signal })
    return { main }
  }

  const guarded = <A>(run: (args: A, ctx: ToolContext) => Promise<ToolResult>) => (args: A, ctx: ToolContext) => run(args, ctx).catch(hostFailure)

  const fresh = implement('polyboard.new', {
    run: guarded(async (_, ctx) => {
      const already = dialogOf(await windows())
      if (already && /new cabinet/i.test(already.title)) return { ok: true, verified: true, summary: 'مربع الخزانة الجديدة مفتوح أمامك.', data: { window: already } }
      const found = await ready(ctx, false)
      if ('refuse' in found) return found.refuse
      await command(found.main, NEW_CABINET, ctx)
      const opened = await dialog(4000, ctx)
      if (ctx.signal.aborted) return failure('توقفت عن التنفيذ.', 'aborted')
      return opened ? { ok: true, verified: true, summary: 'فتحت خزانة جديدة.', data: { window: opened } } : failure('لم يفتح PolyBoard مربع الخزانة الجديدة.', 'the dialog did not open')
    })
  })

  const add = implement('polyboard.add', {
    run: guarded(async ({ part, count }, ctx) => {
      const what = ADDING[part]
      const n = part === 'door' ? Math.min(count ?? 1, 2) : count ?? what.usual
      const found = await ready(ctx, true)
      if ('refuse' in found) return found.refuse
      const { main } = found
      // A space the user has chosen themselves comes first.
      await command(main, what.command, ctx)
      let opened = await dialog(350, ctx)
      if (!opened) {
        const front = (await partsOf(main, ctx)).find((p) => p.class === DRAWING && p.parent === FRONT_PANE)
        if (!front) return failure('لا أرى خزانة مفتوحة في PolyBoard، أو أن لوحة Front View مخفية. افتح خزانة أولاً.', 'no front view of a cabinet')
        for (const [x, y] of SPOTS) {
          if (ctx.signal.aborted) return failure('توقفت عن التنفيذ.', 'aborted')
          await screen.click(main, { x: front.bounds.x + front.bounds.width * x, y: front.bounds.y + front.bounds.height * y }, { epoch: ctx.epoch, signal: ctx.signal })
          await pause(200)
          await command(main, what.command, ctx)
          opened = await dialog(500, ctx)
          if (opened) break
        }
      }
      if (ctx.signal.aborted) return failure('توقفت عن التنفيذ.', 'aborted')
      if (!opened) return failure(`لا يسمح PolyBoard بإضافة ${what.said(n)} في هذا الفراغ.`, 'the command is not available for the spaces of this cabinet')
      let parts = await partsOf(opened, ctx)
      const has = (id: number) => parts.find((p) => p.id === id && p.enabled)
      for (const [id, down] of what.lists?.(n) ?? []) {
        const list = has(id)
        if (!list) continue
        await press(opened, list, ctx)
        await pause(80)
        await keys(ctx, down === 'last' ? 'end' : 'home')
        for (let i = 0; i < (down === 'last' ? 0 : down); i++) await keys(ctx, 'down')
        await keys(ctx, 'enter')
        await pause(80)
      }
      if (what.lists) parts = await partsOf(opened, ctx)
      const quantity = has(QUANTITY)
      if (quantity && part !== 'door') {
        await press(opened, quantity, ctx, 2)
        await host.call('input.type', { epoch: ctx.epoch, text: String(n) }, { signal: ctx.signal })
        await pause(60)
      }
      const ok = has(OK)
      if (!ok) return failure('لم أجد زر OK في المربع.', 'no OK button')
      await press(opened, ok, ctx)
      if (!(await gone(opened, 3000, ctx))) return failure(`لم يقبل PolyBoard إضافة ${what.said(n)}.`, 'the dialog stayed open')
      // What does not fit is answered with a message.
      const message = await dialog(250, ctx)
      if (message) {
        const words = (await partsOf(message, ctx)).filter((p) => p.class === 'Static' && p.text.trim()).map((p) => p.text.trim()).join(' ')
        return { ...failure(`رد PolyBoard: ${quote(words || message.title)}.`, 'the program answered with a message'), verified: true }
      }
      return { ok: true, verified: true, summary: `وضعت ${what.said(n)} في الخزانة.`, data: { part, count: n } }
    })
  })

  return [fresh, add]
}
