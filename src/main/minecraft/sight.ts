/** Reads the picture of a window and finds labels in it: menus of a game are only a picture. */
import type { HostClient, Rect, ToolContext, WindowInfo } from '@shared/contracts'
import { fold } from '../host/text'
import { createReturn, Trouble } from './hands'

export interface Line { text: string; bounds: Rect }

/** What is left of a text after everything a reader of pictures confuses. */
export const plain = (text: string): string => fold(text).replace(/[^\p{L}\p{N}]+/gu, '').replace(/[1|]/g, 'l').replace(/0/g, 'o')

/** Letters that differ, up to `most`. */
export function distance(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]!
}
/** One wrong letter in six is a mistake of the reader; short words have to be right. */
export const alike = (a: string, b: string): boolean => a === b || (b.length >= 5 && distance(a, b, Math.floor(b.length / 6) || 1) <= (Math.floor(b.length / 6) || 1))

export interface Found { at: Rect; line: Line; /** What stands on the same line after the label. */ rest: string }

/** Finds a label as a line of its own, or inside a line when the reader joined two buttons or a label and its value. */
export function find(lines: Line[], labels: string[], inside = true): Found[] {
  const wanted = [...new Set(labels.map(plain))].filter(Boolean)
  const whole = lines.filter((l) => wanted.some((w) => alike(plain(l.text), w))).map((line) => ({ at: line.bounds, line, rest: '' }))
  if (whole.length || !inside) return whole
  return lines.flatMap((line) => {
    const words = fold(line.text).split(' ')
    for (const label of labels) {
      const [want, n] = [plain(label), fold(label).split(' ').length]
      if (want.length < 4) continue
      for (let i = 0; i + n <= words.length; i++) {
        if (!alike(plain(words.slice(i, i + n).join(' ')), want)) continue
        const letters = words.join(' ').length
        const from = words.slice(0, i).join(' ').length + (i ? 1 : 0)
        const part = words.slice(i, i + n).join(' ').length
        // An Arabic line starts at its right end.
        const rtl = /[\u0600-\u06ff]/.test(line.text)
        const x = line.bounds.x + (line.bounds.width * (rtl ? letters - from - part : from)) / letters
        return [{ at: { ...line.bounds, x, width: (line.bounds.width * part) / letters }, line, rest: words.slice(i + n).join(' ') }]
      }
    }
    return []
  })
}

export function createSight(host: HostClient, window: WindowInfo) {
  const read = async (ctx: ToolContext, region?: Rect): Promise<Line[]> =>
    (await host.call('screen.ocr', region ? { region } : { windowId: window.windowId }, { signal: ctx.signal, timeoutMs: 12_000 })).lines
  const front = async (ctx: ToolContext): Promise<boolean> => (await host.call('windows.active', {}, { signal: ctx.signal })).window?.pid === window.pid
  const comeBack = createReturn(host, window)
  const stay = async (ctx: ToolContext): Promise<void> => { if (!(await comeBack(ctx))) throw new Trouble('النافذة ليست في المقدمة. عد إليها ثم أعد الطلب.', 'window') }
  return {
    window,
    read,
    front,
    /** Small writing in a large window is read better from a part of it: the middle column, then the foot. */
    async look(ctx: ToolContext, labels: string[]): Promise<Found | undefined> {
      const { x, y, width, height } = window.bounds
      const parts: (Rect | undefined)[] = [undefined, { x: Math.round(x + width * 0.25), y, width: Math.round(width * 0.5), height }, { x, y: Math.round(y + height * 0.75), width, height: Math.round(height * 0.25) }]
      for (const part of parts) { const found = find(await read(ctx, part), labels); if (found.length) return found.at(-1) }
      return undefined
    },
    async click(at: Rect, ctx: ToolContext): Promise<void> {
      await stay(ctx)
      await host.call('input.click', { epoch: ctx.epoch, x: Math.round(at.x + at.width / 2), y: Math.round(at.y + at.height / 2) }, { signal: ctx.signal })
    },
    async press(keys: string[], ctx: ToolContext): Promise<void> {
      await stay(ctx)
      await host.call('input.hotkey', { epoch: ctx.epoch, keys }, { signal: ctx.signal })
    },
    /** Turns the wheel over a point; down when `steps` is positive. */
    async scroll(x: number, y: number, steps: number, ctx: ToolContext): Promise<void> { await host.call('input.scroll', { epoch: ctx.epoch, x: Math.round(x), y: Math.round(y), dy: steps }, { signal: ctx.signal }) },
    async type(text: string, ctx: ToolContext): Promise<void> { await host.call('input.type', { epoch: ctx.epoch, text }, { signal: ctx.signal }) }
  }
}
export type Sight = ReturnType<typeof createSight>
