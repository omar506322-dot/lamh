/**
 * Turns the blocks of a build into as few /fill commands as possible, in an order that is safe (what hangs comes after what
 * it hangs from) and good to watch (from the ground up). Nothing here ever replaces a block that is not ours: new blocks go
 * only where there is air or a plant, and changes name the block they replace.
 */
import { forVersion, idOf, isPlant, stageOf, toBedrock, turned, atLeast, type State, type Version } from './blocks'
import { boundsOf, pack, unpack, type Box, type Cells } from './canvas'

export const MAX_FILL = 32768

export interface Fill {
  box: Box
  state: State
  /** How many blocks of the box this command is meant to place or change. */
  count: number
  /** Only blocks of this kind are replaced; without it, only air and plants. */
  over?: State
  /** Meets solid ground most of the time, so "nothing filled" is no news. */
  footing?: true
  /** Blocks of a footing the game confirmed. */
  laid?: number
}

const volume = (b: Box): number => (b.x2 - b.x1 + 1) * (b.y2 - b.y1 + 1) * (b.z2 - b.z1 + 1)
const ORDERS = [['x', 'z', 'y'], ['z', 'x', 'y'], ['x', 'y', 'z'], ['z', 'y', 'x'], ['y', 'x', 'z'], ['y', 'z', 'x']] as const

/**
 * Boxes for one set of cells. `through` are cells a box may also cover, because the command leaves them alone. A wall also runs
 * across windows and posts that are still to come: those are then set first, and the wall fills the air around them.
 */
function boxes(want: Cells, through: Set<number>, topDown: boolean, over?: State): Fill[] {
  const out: Fill[] = []
  const open = new Map(want)
  const levels = new Map<number, number[]>()
  for (const k of want.keys()) { const y = unpack(k)[1]; const l = levels.get(y); if (l) l.push(k); else levels.set(y, [k]) }
  const grow = (seed: number, s: State, order: readonly ('x' | 'y' | 'z')[], across: boolean): { box: Box; count: number } => {
    const [x, y, z] = unpack(seed)
    const box: Box = { x1: x, y1: y, z1: z, x2: x, y2: y, z2: z }
    let count = 1
    for (const axis of order) for (const dir of axis !== 'y' || !across ? [1, -1] : [topDown ? -1 : 1]) {
      for (;;) {
        const face: Box = { ...box }
        const at = dir > 0 ? box[`${axis}2`] + 1 : box[`${axis}1`] - 1
        face[`${axis}1`] = face[`${axis}2`] = at
        if (volume(box) + volume(face) > MAX_FILL) break
        let fresh = 0
        let fits = true
        for (let yy = face.y1; fits && yy <= face.y2; yy++) for (let zz = face.z1; fits && zz <= face.z2; zz++) for (let xx = face.x1; xx <= face.x2; xx++) {
          const k = pack(xx, yy, zz)
          const here = open.get(k)
          if (here === s) fresh++
          else if (!through.has(k) && !(across && !over && here && !isLoose(here))) { fits = false; break }
        }
        if (!fits || !fresh) break
        box[`${axis}${dir > 0 ? 2 : 1}`] = at
        count += fresh
      }
    }
    return { box, count }
  }
  const best = (k: number, s: State, across: boolean): { box: Box; count: number } => {
    let first = grow(k, s, ORDERS[0], across)
    for (const order of ORDERS.slice(1)) { const other = grow(k, s, order, across); if (other.count > first.count) first = other }
    return first
  }
  const each = (b: Box, visit: (k: number) => void): void => {
    for (let yy = b.y1; yy <= b.y2; yy++) for (let zz = b.z1; zz <= b.z2; zz++) for (let xx = b.x1; xx <= b.x2; xx++) visit(pack(xx, yy, zz))
  }
  const place = ({ box, count }: { box: Box; count: number }, s: State): void => {
    out.push({ box, state: s, count, ...(over && { over }) })
    each(box, (c) => { if (open.get(c) === s) { open.delete(c); if (!over && !isLoose(s)) through.add(c) } })
  }
  for (const y of [...levels.keys()].sort((a, b) => (topDown ? b - a : a - b))) {
    const cells = levels.get(y)!.sort((a, b) => a - b)
    const sizes = new Map<State, number>()
    for (const k of cells) sizes.set(want.get(k)!, (sizes.get(want.get(k)!) ?? 0) + 1)
    // Large groups first: what they run across is set just before them.
    for (const s of [...sizes].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k]) => k)) {
      for (const k of cells) {
        if (open.get(k) !== s) continue
        const box = best(k, s, true)
        each(box.box, (c) => { const other = open.get(c); if (other && other !== s) place(best(c, other, false), other) })
        place(box, s)
      }
    }
  }
  return out
}
/** Blocks the "only air and plants" filter would replace again. */
const isLoose = (s: State): boolean => /^(water|snow|fire|vine)$/.test(idOf(s)) || isPlant(idOf(s))

const byStage = (cells: Cells): Cells[] => {
  // Structure, then chains, then what needs a neighbour, then water and plants.
  const out: Cells[] = [new Map(), new Map(), new Map(), new Map()]
  for (const [k, s] of cells) { const stage = stageOf(s); out[stage === 0 ? 0 : stage === 2 ? 3 : /chain/.test(s) ? 1 : 2]!.set(k, s) }
  return out
}

/** Commands for a new build. `standing` is what is already there from us. */
export function compile(cells: Cells, standing: Cells = new Map()): Fill[] {
  const through = new Set<number>()
  for (const [k, s] of standing) if (!isLoose(s)) through.add(k)
  return byStage(cells).flatMap((stage) => boxes(stage, through, false))
}

/** From what stands to what should stand, touching only the difference. */
export function compileChange(from: Cells, to: Cells): Fill[] {
  const gone = new Map<State, Cells>()
  const swapped = new Map<State, Cells>()
  const fresh: Cells = new Map()
  const into = (m: Map<State, Cells>, key: State, k: number, s: State): void => { const c = m.get(key); if (c) c.set(k, s); else m.set(key, new Map([[k, s]])) }
  for (const [k, s] of from) {
    const next = to.get(k)
    if (next === s) continue
    // A block that hangs or flows is taken away and set anew: swapping it in place would let its other half fall.
    if (next && stageOf(s) === 0 && stageOf(next) === 0) into(swapped, idOf(s), k, next)
    else { into(gone, idOf(s), k, 'air'); if (next) fresh.set(k, next) }
  }
  for (const [k, s] of to) if (!from.has(k)) fresh.set(k, s)
  const remove = [...gone].flatMap(([id, c]) => boxes(c, new Set(), true, id)).sort((a, b) => stageOf(b.over!) - stageOf(a.over!) || b.box.y2 - a.box.y2)
  const swap = [...swapped].flatMap(([id, c]) => boxes(c, new Set(), false, id)).sort((a, b) => a.box.y1 - b.box.y1)
  const kept: Cells = new Map([...from].filter(([k]) => to.has(k) && !fresh.has(k)))
  return [...remove, ...swap, ...compile(fresh, kept)]
}

/** Three blocks of wall below the lowest course, for ground that is not flat. The game fills only where there is air. */
export function footing(cells: Cells, block: State, depth = 3): Fill[] {
  const under: Cells = new Map()
  for (const [k, s] of cells) {
    const [x, y, z] = unpack(k)
    if (y === 0 && stageOf(s) === 0 && !/(_fence|_leaves|_wall|_log)$/.test(idOf(s))) for (let d = 1; d <= depth; d++) under.set(pack(x, -d, z), block)
  }
  return boxes(under, new Set(), true).map((f) => ({ ...f, footing: true }))
}

// ───────────────────────────── Into the world ─────────────────────────────

/** Where local (0,0,0) lies, and how often the build was turned clockwise from "the player looks north". */
export interface Site {
  x: number
  y: number
  z: number
  turns: number
  /** Where nothing can be asked: the command that stands at a marked place, and coordinates counted from there. */
  anchor?: string
}
const area = (site: Site, a: readonly number[], b: readonly number[]): string => {
  const mark = site.anchor ? '~' : ''
  return [...a.map((v, i) => Math.min(v, b[i]!)), ...a.map((v, i) => Math.max(v, b[i]!))].map((v) => `${mark}${v}`).join(' ')
}
export interface Dialect { edition: 'java' | 'bedrock'; version: Version; /** Ids the running game refused, and what is used instead. */ swaps: Map<string, State> }

export function toWorld(site: Site, x: number, y: number, z: number): [number, number, number] {
  let [dx, dz] = [x, -z]
  for (let i = 0; i < site.turns; i++) [dx, dz] = [-dz, dx]
  return [site.x + dx, site.y + y, site.z + dz]
}
export function blockIn(d: Dialect, s: State): State {
  const own = d.edition === 'java' ? forVersion(s, d.version) : s
  return d.swaps.get(idOf(own)) ?? own
}

/** The text of a command. Java filters by the game's own list of what may be built over; older games and Bedrock know only "keep". */
export function write(f: Fill, site: Site, d: Dialect): string {
  const a = toWorld(site, f.box.x1, f.box.y1, f.box.z1)
  const b = toWorld(site, f.box.x2, f.box.y2, f.box.z2)
  const s = turned(blockIn(d, f.state), site.turns)
  const how = f.over ? `replace ${blockId(d, f.over)}` : d.edition === 'java' && atLeast(d.version, [1, 20]) ? 'replace #replaceable' : 'keep'
  return `${site.anchor ?? ''}fill ${area(site, a, b)} ${d.edition === 'java' ? s : toBedrock(s)} ${how}`
}
const blockId = (d: Dialect, s: State): string => {
  const own = blockIn(d, s)
  return d.edition === 'java' ? idOf(own) : toBedrock(own).split(' ')[0]!
}

/** Plants the filter does not count as empty: they would leave holes in the first course. */
export function clearPlants(cells: Cells, site: Site, d: Dialect): string[] {
  const b = boundsOf(cells.keys())
  if (!b) return []
  const kinds = d.edition === 'java'
    ? atLeast(d.version, [1, 20]) ? ['#small_flowers'] : [atLeast(d.version, [1, 20, 3]) ? 'short_grass' : 'grass', 'tall_grass', 'fern', 'snow', '#small_flowers']
    : ['short_grass', 'tall_grass', 'fern', 'snow_layer', 'dandelion', 'poppy', 'oxeye_daisy', 'azure_bluet', 'cornflower']
  const out: string[] = []
  // Plants stand on the ground, so three layers are enough.
  for (let x = b.x1; x <= b.x2; x += 100) for (let z = b.z1; z <= b.z2; z += 100) {
    const p = toWorld(site, x, 0, z)
    const q = toWorld(site, Math.min(b.x2, x + 99), 2, Math.min(b.z2, z + 99))
    for (const kind of kinds) out.push(`${site.anchor ?? ''}fill ${area(site, p, q)} air replace ${kind}`)
  }
  return out
}
