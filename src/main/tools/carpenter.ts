/** What a carpenter takes for granted about a cabinet. Pure rules, sizes in millimetres, no I/O. */
import type { Rect } from '@shared/contracts'
import type { ToolArgs } from '@shared/tool-catalog'

export type Part = ToolArgs<'polyboard.add'>['part']
export interface Opening { bounds: Rect; color: string }
export interface Sizes { height: number; width: number; depth: number }
export type Place = Pick<ToolArgs<'polyboard.add'>, 'row' | 'nth' | 'side'>

const centre = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
const area = (r: Rect) => r.width * r.height
const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n))

/** Books and folded clothes want about 35 cm between two shelves. */
export const shelvesFor = (space: Sizes | null): number | undefined => (space ? clamp(Math.round(space.height / 350) - 1, 1, 8) : undefined)
/** "أدراج" without a number: fronts of about 20 cm. */
export const drawersFor = (space: Sizes | null): number | undefined => (space ? clamp(Math.round(space.height / 200), 1, 5) : undefined)
/** A leaf wider than 60 cm hangs from its hinges, so the door gets two. */
export const leavesFor = (space: Sizes | null): number => (space && space.width > 620 ? 2 : 1)

/** Room that a back panel and the air behind a drawer take away. */
const BEHIND = 30

/**
 * The drawer type to use, out of names such as "Drawer 25CM" and "Drawer 350CM" (which is 350 mm): the deepest one that
 * still goes in. A cabinet of 40 cm takes a drawer of 35.
 */
export function drawerDepth(types: readonly string[], want: { inside: number } | { exactly: number }): { index: number; depth: number } | null {
  const sized = types.flatMap((text, index) => {
    const number = Number(/(\d{2,4})(?!.*\d{2})/.exec(text)?.[1])
    const depth = number < 100 ? number * 10 : number
    return depth >= 150 && depth <= 1200 ? [{ index, depth }] : []
  })
  if (!sized.length) return null
  const limit = 'inside' in want ? want.inside - BEHIND : want.exactly
  const fitting = sized.filter((t) => t.depth <= limit + 1).sort((a, b) => b.depth - a.depth)[0]
  return fitting ?? sized.sort((a, b) => a.depth - b.depth)[0]!
}

/** The openings above and below each other that one of them belongs to, the lowest first. */
function stackOf(one: Opening, all: readonly Opening[]): Opening[] {
  const overlap = (a: Rect, b: Rect) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  return all.filter((o) => overlap(o.bounds, one.bounds) > 0.5 * Math.min(o.bounds.width, one.bounds.width)).sort((a, b) => centre(b.bounds).y - centre(a.bounds).y)
}

const placeIn = (one: Opening, stack: readonly Opening[], { row, nth = 1 }: Place): boolean => {
  const up = stack.indexOf(one) + 1
  if (row === 'top') return stack.length + 1 - up === nth
  if (row === 'middle') return up === Math.ceil(stack.length / 2)
  return up === nth
}

function bySide(found: Opening[], all: readonly Opening[], side: Place['side']): Opening[] {
  if (!side || found.length < 2) return found
  const xs = all.flatMap((o) => [o.bounds.x, o.bounds.x + o.bounds.width])
  const at = side === 'left' ? Math.min(...xs) : side === 'right' ? Math.max(...xs) : (Math.min(...xs) + Math.max(...xs)) / 2
  const away = (o: Opening) => Math.abs((side === 'left' ? o.bounds.x : side === 'right' ? o.bounds.x + o.bounds.width : centre(o.bounds).x) - at)
  const near = Math.min(...found.map(away))
  return found.filter((o) => away(o) <= near + 6)
}

/**
 * Which openings are meant. Drawers that nobody placed go to the bottom, where they are pulled out standing; shelves and
 * uprights into the largest opening.
 */
export function pickOpenings(all: readonly Opening[], part: Part, place: Place): Opening[] {
  if (!all.length) return []
  const big = [...all].sort((a, b) => area(b.bounds) - area(a.bounds))[0]!
  if (place.row === 'whole') return [big]
  if (place.row === 'every') return bySide([...all], all, place.side)
  const row = place.row ?? (place.nth ? 'top' : part === 'drawers' ? 'bottom' : undefined)
  const found = row ? all.filter((o) => placeIn(o, stackOf(o, all), { ...place, row })) : [...all]
  const sided = bySide(found, all, place.side)
  const size = row ? (o: Opening) => o.bounds.width : (o: Opening) => area(o.bounds)
  return sided.sort((a, b) => size(b) - size(a) > 6 ? 1 : size(a) - size(b) > 6 ? -1 : centre(b.bounds).y - centre(a.bounds).y || a.bounds.x - b.bounds.x).slice(0, 1)
}

/**
 * A door over the whole front hides the openings behind it. Where "تحت", "فوق" or a side is can still be told from the
 * outline; the second one from below cannot.
 */
export function behindDoor(front: Rect, { row, nth, side }: Place): Opening[] {
  if ((nth ?? 1) > 1 || row === 'every') return []
  const inset = (from: number, size: number, at: 'low' | 'mid' | 'high') => ({ low: from + size * 0.03, mid: from + size * 0.47, high: from + size * 0.91 })[at]
  const x = inset(front.x, front.width, side === 'left' ? 'low' : side === 'right' ? 'high' : 'mid')
  const y = inset(front.y, front.height, row === 'top' ? 'low' : row === 'bottom' ? 'high' : 'mid')
  return [{ bounds: { x, y, width: front.width * 0.06, height: front.height * 0.06 }, color: '#ffffff' }]
}

// ── Names of the parts, as PolyBoard lists them: "Fixed Shelf [2]", "Drawer 350CM [1]", "L Side Drawer 350CM [1]" ──

const KINDS: [Part, RegExp][] = [['drawers', /drawer|tiroir|schublade|درج/i], ['door', /door|porte|tür|باب/i], ['shelves', /shelf|shelv|[ée]tag[eè]re|regal|boden|رف/i], ['uprights', /upright|montant|divider|partition|middle side|قاطع/i]]
const base = (name: string) => name.replace(/\s*\[\d+\]$/, '')
const order = (name: string) => Number(/\[(\d+)\]$/.exec(name)?.[1] ?? 0)

/** Without the carcass, and without the boards a drawer is made of. */
export const mainParts = (names: readonly string[]): string[] => names.filter((name) => order(name) > 0 && !names.some((other) => other !== name && name.endsWith(` ${other}`)))
/** "درجين" are one part with boards named _1 and _2. */
export const unitsIn = (names: readonly string[], name: string): number => Math.max(1, ...names.map((n) => Number(n.includes(`${name}_`) ? n.slice(n.indexOf(`${name}_`) + name.length + 1) : 0) || 0))
export const kindOf = (name: string, learnt: ReadonlyMap<string, Part>): Part | null => learnt.get(base(name)) ?? KINDS.find(([, re]) => re.test(name))?.[0] ?? null

/** Which parts to take out, the highest number first: the program counts anew after each one. Shelves are numbered from the bottom. */
export function pickParts(parts: readonly { name: string; opening?: Opening }[], want: Place & { all?: boolean; count?: number }, latest: readonly string[]): string[] {
  const down = (names: string[]) => names.sort((a, b) => order(b) - order(a))
  const names = down(parts.map((p) => p.name))
  if (want.all || (want.count && want.count >= names.length)) return names
  const placed = parts.filter((p) => p.opening)
  if (placed.length && (want.row || want.side || want.nth)) {
    const openings = placed.map((p) => p.opening!)
    const [hit] = pickOpenings(openings, 'drawers', want)
    const name = placed.find((p) => p.opening === hit)?.name
    if (name) return [name]
  }
  if (want.row || want.nth) {
    const from = want.row === 'bottom' ? [...names].reverse() : names
    return [from[want.row === 'middle' ? from.length >> 1 : (want.nth ?? 1) - 1] ?? from.at(-1)!]
  }
  const mine = names.filter((n) => latest.includes(n))
  if (want.count) return [...mine, ...names.filter((n) => !mine.includes(n))].slice(0, want.count).sort((a, b) => order(b) - order(a))
  return mine.length ? mine : names.slice(0, 1)
}

const ROWS = { bottom: 'السفلى', top: 'العليا', middle: 'الوسطى' } as const
const NTH = ['', '', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة']
/** "في الفتحة السفلى على اليمين". */
export function whereWords({ row, nth, side }: Place, whole: boolean): string {
  const beside = side === 'right' ? ' على اليمين' : side === 'left' ? ' على اليسار' : side === 'middle' ? ' في الوسط' : ''
  if (whole || row === 'whole') return 'على واجهة الخزانة كلها'
  if (nth && nth > 1) return `في الفتحة ${NTH[nth] ?? `رقم ${nth}`} من ${row === 'bottom' ? 'الأسفل' : 'الأعلى'}${beside}`
  return row && row !== 'every' ? `في الفتحة ${ROWS[row]}${beside}` : `في الخزانة${beside}`
}
