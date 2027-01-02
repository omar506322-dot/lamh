/** What every shape of the encyclopedia draws with: measures from its line, the look of a style, roofs, windows, signs and furniture. */
import { isSolid, log, slab, stairs, state, MATERIALS as M, type Material, type Side, type State } from '../blocks'
import { Canvas, unpack, unsupported } from '../canvas'
import type { Palette } from '../parts'
import { SIGNS } from './signs'

export const ROOFS = ['gable', 'side', 'steep', 'hip', 'flat', 'crenel', 'dome', 'onion', 'barrel', 'shed', 'pagoda', 'mansard', 'glass', 'spire', 'garden', 'none'] as const
export type Roof = (typeof ROOFS)[number]
export const WINDOWS = ['pane', 'wide', 'tall', 'band', 'arch', 'slit', 'none'] as const
export type Window = (typeof WINDOWS)[number]

/** What a style asks for beyond its materials. */
export interface Look { roof?: Roof; window?: Window; glass?: State; posts?: boolean; extras?: readonly string[] }

export interface Kit {
  c: Canvas
  p: Palette
  s: number
  tall: number
  floors: number
  look: Look
  /** A measure of the line, grown with the size that was asked for. */
  n(key: string, otherwise: number, least?: number): number
  /** The same, left alone: counts and the like. */
  raw(key: string, otherwise: number): number
  word(key: string, otherwise: string): string
  is(key: string, word: string): boolean
  /** Another entry of the book, drawn on its own. */
  other(id: string, more?: Partial<{ s: number; tall: number }>): Canvas
}

export const odd = (n: number, least = 3): number => { const r = Math.max(least, Math.round(n)); return r % 2 ? r : r + 1 }
export const woodOf = (p: Palette): string => p.trim.wood ?? p.accent.wood ?? p.floor.wood ?? 'spruce'
export const leaf = (kind: string): State => state(`${kind}_leaves`, { persistent: true })
export const solid = (m: Material): State => (isSolid(m.block) ? m.block : M.stone!.block)
const dyeOf = (m: Material): string => /^(white|light_gray|gray|black|brown|red|orange|yellow|lime|green|cyan|light_blue|blue|purple|magenta|pink)_/.exec(m.name)?.[1] ?? 'white'

/** Puts one drawing into another. Nothing of the first is overwritten when `under` is set. */
export function stamp(c: Canvas, other: Canvas, dx: number, dy: number, dz: number, under = false): void {
  for (const [k, s] of other.cells) { const [x, y, z] = unpack(k); if (under) c.put(x + dx, y + dy, z + dz, s); else c.set(x + dx, y + dy, z + dz, s) }
}
/** Two up, one down, counted from the middle so that both ends look alike. */
export function battlements(c: Canvas, x1: number, y: number, z1: number, x2: number, z2: number, s: State): void {
  const up = (a: number, from: number, to: number): boolean => Math.round(Math.abs(a - (from + to) / 2)) % 3 !== 2 || a === from || a === to
  for (let x = x1; x <= x2; x++) if (up(x, x1, x2)) { c.put(x, y, z1, s); c.put(x, y, z2, s) }
  for (let z = z1; z <= z2; z++) if (up(z, z1, z2)) { c.put(x1, y, z, s); c.put(x2, y, z, s) }
}
/** An arched passage through a wall that faces the player. */
export function archway(c: Canvas, x: number, y: number, z1: number, z2: number, half: number, h: number, m: Material): void {
  c.box(x - half, y, z1, x + half, y + h - 1, z2, null)
  if (half > 0) for (let z = z1; z <= z2; z++) c.set(x - half, y + h - 1, z, stairs(m, 'west', 'top')).set(x + half, y + h - 1, z, stairs(m, 'east', 'top'))
}
/** A sign of 7 by 7: a picture of five by five on a board, so that a shop says what it is without letters. */
export function sign(c: Canvas, name: string, x: number, y: number, z: number, board: Material, ink: Material, second: Material): void {
  const rows = SIGNS[name]
  if (!rows) return
  // A picture in the colour of its board would not be seen.
  if (board.color === ink.color) board = ink.name === 'white_concrete' || ink.name === 'quartz' ? M.black_concrete! : M.white_concrete!
  c.box(x - 3, y, z, x + 3, y + 6, z, board.block)
  rows.forEach((row, r) => [...row].forEach((dot, k) => { if (dot !== '.') c.set(x - 2 + k, y + 5 - r, z, dot === 'o' ? second.block : ink.block) }))
}

/** Closes a rectangle from above. Returns the height of its highest block. */
export function roofOn(k: Pick<Kit, 'c' | 'p'>, kind: Roof, x1: number, y: number, z1: number, x2: number, z2: number): number {
  const { c, p } = k
  const [w, d] = [x2 - x1 + 1, z2 - z1 + 1]
  const [mx, mz] = [(x1 + x2) / 2, (z1 + z2) / 2]
  const m = p.roof
  const wall = solid(p.wall)
  if (kind !== 'none') c.box(x1, y, z1, x2, y, z2, solid(p.floor))
  switch (kind) {
    case 'none': return y - 1
    case 'gable': case 'side': {
      const along = kind === 'side' ? 'x' : 'z'
      c.gable(x1, y + 1, z1, x2, z2, m, { along, gable: p.wall.block, trim: p.trim.shapes ? p.trim : m })
      return y + Math.ceil((along === 'z' ? w : d) / 2) + 1
    }
    case 'steep': {
      // Two up for each one in, as on a northern church.
      const half = Math.ceil(w / 2)
      for (let i = 0; i <= half; i++) for (const q of [0, 1]) {
        const [l, r, h] = [x1 - 1 + i, x2 + 1 - i, y + i * 2 + q]
        if (l > r) continue
        for (const z of [z1, z2]) for (let x = l + 1; x < r; x++) if (h > y) c.set(x, h, z, p.wall.block)
        for (let z = z1 - 1; z <= z2 + 1; z++) {
          if (l === r) { if (q === 0) c.set(l, h, z, m.block); continue }
          c.set(l, h, z, q ? stairs(m, 'east') : m.block).set(r, h, z, q ? stairs(m, 'west') : m.block)
        }
      }
      return y + half * 2
    }
    case 'hip': return Math.min(w, d) > 23 ? roofOn(k, 'mansard', x1, y, z1, x2, z2) : c.hip(x1, y + 1, z1, x2, z2, m)
    case 'mansard': {
      const n = Math.min(4, Math.floor(Math.min(w, d) / 2) - 1)
      for (let i = 0; i < n; i++) c.ring(x1 + Math.floor(i / 2), y + 1 + i, z1 + Math.floor(i / 2), x2 - Math.floor(i / 2), z2 - Math.floor(i / 2), m.block)
      c.skirt(x1 - 1, y, z1 - 1, x2 + 1, z2 + 1, p.trim, 'top')
      const q = Math.floor((n - 1) / 2)
      c.box(x1 + q + 1, y + n, z1 + q + 1, x2 - q - 1, y + n, z2 - q - 1, m.block).ring(x1 + q, y + n + 1, z1 + q, x2 - q, z2 - q, slab(p.trim))
      return y + n + 1
    }
    case 'flat':
      c.ring(x1, y, z1, x2, z2, p.trim.block).box(x1 + 1, y, z1 + 1, x2 - 1, y, z2 - 1, solid(m)).ring(x1, y + 1, z1, x2, z2, slab(p.trim))
      return y + 1
    case 'garden':
      c.box(x1, y, z1, x2, y, z2, 'grass_block').ring(x1, y, z1, x2, z2, p.trim.block).ring(x1, y + 1, z1, x2, z2, p.trim.rail)
      for (let x = x1 + 1; x < x2; x++) for (let z = z1 + 1; z < z2; z++) { const q = (x * 7 + z * 13 + 900) % 9; if (q === 0) c.bush(x, y + 1, z, 'azalea'); else if (q === 4) c.set(x, y + 1, z, 'poppy') }
      return y + 1
    case 'crenel':
      c.skirt(x1 - 1, y, z1 - 1, x2 + 1, z2 + 1, p.trim, 'top')
      c.box(x1, y, z1, x2, y, z2, wall).ring(x1 - 1, y + 1, z1 - 1, x2 + 1, z2 + 1, p.wall.block)
      battlements(c, x1 - 1, y + 2, z1 - 1, x2 + 1, z2 + 1, p.wall.block)
      return y + 2
    case 'dome': case 'onion': {
      const r = Math.min(w, d) / 2 - 1
      c.ring(x1, y, z1, x2, z2, p.trim.block).ring(x1, y + 1, z1, x2, z2, slab(p.trim))
      const [cx, cz] = [Math.round(mx), Math.round(mz)]
      if (kind === 'dome') { c.cylinder(cx, y + 1, cz, r, 1, p.trim.block, true).sphere(cx, y + 2, cz, r, m.block, true, 0); c.box(cx, y + 2 + Math.ceil(r), cz, cx, y + 4 + Math.ceil(r), cz, p.accent.block); return y + 4 + Math.ceil(r) }
      onion(c, cx, y + 1, cz, Math.max(2, r * 0.8), m, p)
      return y + 1 + Math.ceil(r * 2.2)
    }
    case 'barrel': {
      const r = w / 2
      for (let x = x1; x <= x2; x++) {
        const h = Math.round(Math.sqrt(Math.max(0, r * r - (x - mx) ** 2)) * 0.8)
        const next = Math.round(Math.sqrt(Math.max(0, r * r - (Math.abs(x - mx) + 1) ** 2)) * 0.8)
        c.box(x, y + 1, z1, x, y + h, z1, p.wall.block).box(x, y + 1, z2, x, y + h, z2, p.wall.block)
        c.box(x, y + Math.min(h, next + 1), z1, x, y + Math.max(1, h), z2, m.block)
      }
      return y + Math.round(r * 0.8)
    }
    case 'shed': {
      const rise = Math.min(Math.ceil(d / 2), 7)
      for (let z = z1 - 1; z <= z2 + 1; z++) {
        const t = ((z - z1 + 1) * rise) / (d + 1)
        const h = y + 1 + Math.floor(t)
        if (z >= z1 && z <= z2) { c.box(x1, y + 1, z, x1, h - 1, z, p.wall.block).box(x2, y + 1, z, x2, h - 1, z, p.wall.block); if (z === z2) c.box(x1, y + 1, z, x2, h - 1, z, p.wall.block) }
        c.box(x1 - 1, h, z, x2 + 1, h, z, t % 1 < 0.5 ? slab(m) : m.block)
      }
      return y + 1 + rise
    }
    case 'pagoda': {
      c.skirt(x1 - 2, y, z1 - 2, x2 + 2, z2 + 2, m, 'bottom').skirt(x1 - 1, y, z1 - 1, x2 + 1, z2 + 1, p.trim, 'top')
      for (const [x, z] of [[x1 - 2, z1 - 2], [x2 + 2, z1 - 2], [x1 - 2, z2 + 2], [x2 + 2, z2 + 2]] as const) c.set(x, y, z, m.block).set(x, y + 1, z, slab(m))
      const top = c.hip(x1, y + 1, z1, x2, z2, m, 0, Math.min(6, Math.ceil(Math.min(w, d) / 2)))
      const i = top - y
      if (x1 + i <= x2 - i && z1 + i <= z2 - i) c.box(x1 + i, top, z1 + i, x2 - i, top, z2 - i, m.block).ring(x1 + i, top + 1, z1 + i, x2 - i, z2 - i, slab(p.accent))
      return top + 1
    }
    case 'glass': {
      c.box(x1, y, z1, x2, y, z2, null).ring(x1, y, z1, x2, z2, p.trim.block)
      for (let i = 0; x1 + i <= x2 - i; i++) {
        const rib = (z: number): State => ((z - z1) % 4 === 0 ? p.trim.block : 'glass')
        for (let z = z1; z <= z2; z++) c.set(x1 + i, y + 1 + i, z, rib(z)).set(x2 - i, y + 1 + i, z, rib(z))
        for (const z of [z1, z2]) for (let x = x1 + i + 1; x < x2 - i; x++) c.set(x, y + 1 + i, z, 'glass')
      }
      return y + 1 + Math.floor(w / 2)
    }
    case 'spire': {
      const r = Math.floor(Math.min(w, d) / 2)
      c.skirt(x1 - 1, y, z1 - 1, x2 + 1, z2 + 1, p.trim, 'top')
      let h = y + 1
      for (let i = 0; i <= r; i++) for (let q = 0; q < 3; q++, h++) {
        if (x1 + i >= x2 - i || z1 + i >= z2 - i) { c.set(Math.round(mx), h, Math.round(mz), m.block); continue }
        c.ring(x1 + i, h, z1 + i, x2 - i, z2 - i, m.block)
        if (i && q === 0) c.ring(x1 + i - 1, h, z1 + i - 1, x2 - i + 1, z2 - i + 1, slab(m))
      }
      return h
    }
  }
}
/** The swelling dome of Russian and Indian towers. */
export function onion(c: Canvas, x: number, y: number, z: number, r: number, m: Material, p: Palette): number {
  const h = Math.max(5, Math.round(r * 2.4))
  const at = (t: number): number => (t < 0.35 ? r * (0.8 + Math.sin((t / 0.35) * Math.PI) * 0.35) : r * 0.8 * (1 - (t - 0.35) / 0.65) ** 1.5)
  for (let i = 0; i < h; i++) for (const [dx, dz] of c.disc(Math.max(0, at(i / (h - 1))), i < h - 3 && r > 2)) c.set(x + dx, y + i, z + dz, m.block)
  // A hollow course leaves gaps where it narrows quickly, so the shell is two thick there.
  if (r > 2) for (let i = 1; i < h - 2; i++) { const [a, b] = [at(i / (h - 1)), at((i + 1) / (h - 1))]; if (a - b > 0.6) for (const [dx, dz] of c.disc(a)) if (Math.hypot(dx, dz) > b - 1) c.put(x + dx, y + i, z + dz, m.block) }
  c.box(x, y + h, z, x, y + h + 1, z, p.accent.block)
  return y + h + 1
}

// ───────────────────────────── Furniture ─────────────────────────────

const two = (a: State, b: State) => (c: Canvas, x: number, y: number, z: number): void => void c.set(x, y, z, a).set(x, y + 1, z, b)
const one = (...list: State[]) => (c: Canvas, x: number, y: number, z: number, i: number): void => void c.set(x, y, z, list[i % list.length]!)
type Piece = (c: Canvas, x: number, y: number, z: number, i: number, p: Palette) => void
/** What stands along the back wall, one block wide each. */
const PIECES: Record<string, Piece> = {
  books: two('bookshelf', 'bookshelf'),
  chests: one('barrel[facing=up]', 'barrel[facing=up]', 'crafting_table'),
  kitchen: one('smoker[facing=south]', 'barrel[facing=up]', 'furnace[facing=south]', 'cauldron'),
  forge: one('blast_furnace[facing=south]', 'anvil[facing=east]', 'smithing_table', 'cauldron', 'grindstone[face=floor,facing=south]'),
  lab: (c, x, y, z, i) => void c.set(x, y, z, i % 2 ? 'quartz_block' : 'cauldron').set(x, y + 1, z, i % 2 ? 'sea_lantern' : null),
  hay: (c, x, y, z, i) => void c.box(x, y, z, x, y + (i % 3), z, 'hay_block[axis=y]'),
  shelves: (c, x, y, z, i, p) => void c.set(x, y, z, i % 2 ? 'barrel[facing=south]' : solid(p.accent)).set(x, y + 1, z, i % 2 ? solid(p.accent) : 'barrel[facing=south]'),
  gold: (c, x, y, z, i) => void c.box(x, y, z, x, y + (i % 2), z, i % 3 ? 'gold_block' : 'iron_block'),
  plants: (c, x, y, z, i) => void c.set(x, y, z, i % 2 ? leaf('azalea') : leaf('oak')),
  music: one('note_block', 'jukebox', 'note_block'),
  cells: (c, x, y, z, i) => void (i % 3 === 0 ? c.box(x, y, z - 2, x, y + 1, z, 'iron_bars') : c.box(x, y, z - 2, x, y + 1, z - 2, 'iron_bars')),
  screens: (c, x, y, z, i) => void c.set(x, y, z, 'black_concrete').set(x, y + 1, z, i % 2 ? 'light_blue_concrete' : 'sea_lantern'),
  ores: one('coal_block', 'iron_block', 'copper_block', 'redstone_block', 'lapis_block', 'diamond_block'),
  wool: one('red_wool', 'yellow_wool', 'light_blue_wool', 'lime_wool', 'pink_wool'),
  eggs: one('hay_block[axis=x]', 'barrel[facing=up]', 'composter'),
  stones: one('chiseled_stone_bricks', 'polished_andesite', 'chiseled_deepslate')
}
/** What stands in the middle of a room. */
const MIDDLES: Record<string, (c: Canvas, y: number, x1: number, z1: number, x2: number, z2: number, p: Palette) => void> = {
  beds: (c, y, x1, z1, x2, z2, p) => { for (let z = z1 + 2; z <= z2; z += 3) for (const [x, f] of [[x1, 'west'], [x2, 'east']] as const) { const d = f === 'west' ? 1 : -1; c.set(x, y, z, `${dyeOf(p.accent)}_bed[facing=${f},part=head]`).set(x + d, y, z, `${dyeOf(p.accent)}_bed[facing=${f},part=foot]`) } },
  tables: (c, y, x1, z1, x2, z2, p) => { for (let z = z1 + 2; z < z2 - 1; z += 3) for (const x of [x1 + 1, x2 - 1]) if (Math.abs(x) > 1) c.set(x, y, z, `${woodOf(p)}_fence`).set(x, y + 1, z, `${dyeOf(p.accent)}_carpet`).set(x, y, z - 1, stairs(p.floor, 'south')) },
  desks: (c, y, x1, z1, x2, z2, p) => { for (let z = z1 + 2; z < z2; z += 2) for (let x = x1 + 1; x < x2; x += 2) if (Math.abs(x) > 1) c.set(x, y, z, slab(p.trim, 'top')) },
  counter: (c, y, x1, _z1, x2, z2, p) => { for (let x = x1 + 1; x <= x2 - 2; x++) c.set(x, y, z2 - 2, solid(p.accent)) },
  altar: (c, y, x1, z1, x2, z2, p) => { for (let z = z1 + 2; z < z2 - 3; z += 2) for (let x = x1; x <= x2; x++) if (Math.abs(x) > 1) c.set(x, y, z, stairs(p.trim, 'south')); c.box(-1, y, z2 - 1, 1, y, z2 - 1, 'gold_block').set(0, y + 1, z2 - 1, 'lantern') },
  stage: (c, y, x1, z1, x2, z2, p) => { c.box(x1, y, z2 - 2, x2, y, z2, solid(p.floor)).box(x1, y, z2 - 3, x2, y, z2 - 3, stairs(p.floor, 'north')); for (let z = z1 + 2; z < z2 - 4; z += 2) for (let x = x1; x <= x2; x++) if (x) c.set(x, y, z, stairs(M.red_wool!.shapes && p.trim.shapes ? p.trim : M.spruce!, 'south')) },
  pool: (c, y, x1, z1, x2, z2, p) => { if (x2 - x1 < 5 || z2 - z1 < 5) return; c.ring(x1 + 1, y, z1 + 2, x2 - 1, z2 - 1, p.trim.block).box(x1 + 2, y, z1 + 3, x2 - 2, y, z2 - 2, 'water') },
  carpet: (c, y, _x1, z1, _x2, z2, p) => void c.box(-1, y, z1 + 1, 1, y, z2 - 1, `${dyeOf(p.accent)}_carpet`),
  statue: (c, y, _x1, z1, _x2, z2, p) => { const z = Math.round((z1 + z2) / 2); c.set(0, y, z, 'chiseled_stone_bricks').set(0, y + 1, z, p.accent.block) },
  car: (c, y, _x1, z1, _x2, z2, p) => { const z = Math.round((z1 + z2) / 2); c.box(-1, y, z - 2, 1, y, z + 2, p.accent.block).box(-1, y + 1, z - 1, 1, y + 1, z + 1, 'light_blue_stained_glass') }
}
/** "of:hay_block" is a store of that block. */
const pieceOf = (name: string): Piece | undefined => PIECES[name] ?? (name.startsWith('of:') ? (c, x, y, z, i) => void c.box(x, y, z, x, y + (i % 3 === 1 ? 0 : 1), z, name.slice(3)) : undefined)
export function furnish(k: Kit, list: readonly string[], y: number, x1: number, z1: number, x2: number, z2: number, skip: (x: number, z: number) => boolean): void {
  const inside = new Canvas()
  for (const name of list) MIDDLES[name]?.(inside, y, x1, z1, x2, z2, k.p)
  const along = list.filter(pieceOf)
  if (along.length) for (let x = x1, i = 0; x <= x2; x++, i++) pieceOf(along[Math.floor(((x - x1) * along.length) / (x2 - x1 + 1))]!)!(inside, x, y, z2, i, k.p)
  for (const [key, s] of inside.cells) {
    const [x, yy, z] = unpack(key)
    // The way in stays free, and nothing grows out of the room.
    if (x < x1 || x > x2 || z <= z1 || z > z2 || (Math.abs(x) < 1 && z < z1 + 3 && !/_carpet$/.test(s)) || skip(x, z)) continue
    k.c.put(x, yy, z, s)
  }
}

/** Whatever would fall or pop off is taken out: shapes are put together freely, and ruins lose their supports. */
export function tidy(c: Canvas): void {
  for (let i = 0; i < 12; i++) {
    const bad = unsupported(c.cells)
    if (!bad.length) return
    for (const [x, y, z, s] of bad) {
      c.set(x, y, z, null)
      if (s.includes('_bed[')) { const other = /facing=(\w+),part=(\w+)/.exec(s)!; const d = { west: -1, east: 1, north: 0, south: 0 }[other[1] as Side] * (other[2] === 'head' ? -1 : 1); if (c.get(x + d, y, z)?.includes('_bed[')) c.set(x + d, y, z, null) }
    }
  }
}
/** Nobody should stand in the dark in front of it: two lamps at the front when nothing else shines. */
export function lit(c: Canvas, p: Palette): void {
  for (const s of c.cells.values()) if (/lantern|glowstone|campfire|shroomlight|torch/.test(s)) return
  let [x1, x2, z1] = [Infinity, -Infinity, Infinity]
  for (const k of c.cells.keys()) { const [x, , z] = unpack(k); x1 = Math.min(x1, x); x2 = Math.max(x2, x); z1 = Math.min(z1, z) }
  for (const x of [x1, x2]) c.box(x, 0, z1 - 2, x, 2, z1 - 2, p.trim.wood ? `${p.trim.wood}_fence` : 'stone_brick_wall').set(x, 3, z1 - 2, 'lantern')
}
export { log, slab, stairs, state, M, Canvas }
export type { Material, Side, State, Palette }
