/**
 * A build in its own coordinates: x to the right (0 in the middle), y up from the ground the player stands on, z away
 * from the player. The front looks at the player, so it faces "south" and what lies further away is "north".
 */
import { idOf, isSolid, log, slab, stageOf, stairs, state, type Material, type Side, type State } from './blocks'

const R = 512
const KEY = 2 * R
export const pack = (x: number, y: number, z: number): number => ((y + 64) * KEY + (z + R)) * KEY + (x + R)
export const unpack = (k: number): [x: number, y: number, z: number] => [(k % KEY) - R, Math.floor(k / KEY / KEY) - 64, (Math.floor(k / KEY) % KEY) - R]

export type Cells = Map<number, State>
export interface Box { x1: number; y1: number; z1: number; x2: number; y2: number; z2: number }

/** Where one step in this direction leads. */
export const STEP: Record<Side, readonly [dx: number, dz: number]> = { south: [0, -1], north: [0, 1], east: [1, 0], west: [-1, 0] }

export function boundsOf(cells: Iterable<number>): Box | null {
  let b: Box | null = null
  for (const k of cells) {
    const [x, y, z] = unpack(k)
    if (!b) { b = { x1: x, y1: y, z1: z, x2: x, y2: y, z2: z }; continue }
    b.x1 = Math.min(b.x1, x); b.x2 = Math.max(b.x2, x); b.y1 = Math.min(b.y1, y); b.y2 = Math.max(b.y2, y); b.z1 = Math.min(b.z1, z); b.z2 = Math.max(b.z2, z)
  }
  return b
}

export class Canvas {
  readonly cells: Cells = new Map()

  /** An empty state carves. */
  set(x: number, y: number, z: number, s: State | null): this {
    x = Math.round(x); y = Math.round(y); z = Math.round(z)
    if (Math.abs(x) >= R || Math.abs(z) >= R || y < -32 || y > 250) return this
    const k = pack(x, y, z)
    if (s === null || s === 'air') this.cells.delete(k)
    else this.cells.set(k, s)
    return this
  }
  get(x: number, y: number, z: number): State | undefined { return this.cells.get(pack(x, y, z)) }
  has(x: number, y: number, z: number): boolean { return this.cells.has(pack(x, y, z)) }
  /** Only where nothing is yet. */
  put(x: number, y: number, z: number, s: State): this { return this.has(x, y, z) ? this : this.set(x, y, z, s) }

  box(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, s: State | null): this {
    for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) for (let z = Math.min(z1, z2); z <= Math.max(z1, z2); z++) for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) this.set(x, y, z, s)
    return this
  }
  /** The four upright sides, one block thick. */
  walls(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, s: State): this {
    return this.box(x1, y1, z1, x2, y2, z1, s).box(x1, y1, z2, x2, y2, z2, s).box(x1, y1, z1, x1, y2, z2, s).box(x2, y1, z1, x2, y2, z2, s)
  }
  hollow(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, s: State): this {
    return this.box(x1, y1, z1, x2, y1, z2, s).box(x1, y2, z1, x2, y2, z2, s).walls(x1, y1, z1, x2, y2, z2, s)
  }
  /** The twelve edges, as beams. */
  frame(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, m: Material): this {
    for (const y of [y1, y2]) {
      for (const z of [z1, z2]) this.box(x1, y, z, x2, y, z, log(m, 'x'))
      for (const x of [x1, x2]) this.box(x, y, z1, x, y, z2, log(m, 'z'))
    }
    for (const x of [x1, x2]) for (const z of [z1, z2]) this.box(x, y1, z, x, y2, z, log(m))
    return this
  }
  /** One outline of slabs or full blocks around a rectangle. */
  ring(x1: number, y: number, z1: number, x2: number, z2: number, s: State): this { return this.walls(x1, y, z1, x2, y, z2, s) }
  /** Stairs around a rectangle: a ledge that leans outwards (cornice) when upside down, a base when not. */
  skirt(x1: number, y: number, z1: number, x2: number, z2: number, m: Material, half: 'bottom' | 'top'): this {
    if (!m.shapes) return this.ring(x1, y, z1, x2, z2, m.block)
    this.box(x1, y, z1, x2, y, z1, stairs(m, 'north', half)).box(x1, y, z2, x2, y, z2, stairs(m, 'south', half))
    return this.box(x1, y, z1 + 1, x1, y, z2 - 1, stairs(m, 'east', half)).box(x2, y, z1 + 1, x2, y, z2 - 1, stairs(m, 'west', half))
  }

  // ── Round things ──
  /** Cells of a disc; for a ring only its outermost line. */
  disc(r: number, ring = false): [number, number][] {
    const out: [number, number][] = []
    const inside = (x: number, z: number): boolean => x * x + z * z <= (r + 0.35) ** 2
    const n = Math.ceil(r)
    for (let x = -n; x <= n; x++) for (let z = -n; z <= n; z++) {
      if (!inside(x, z)) continue
      if (ring && inside(x + 1, z) && inside(x - 1, z) && inside(x, z + 1) && inside(x, z - 1)) continue
      out.push([x, z])
    }
    return out
  }
  cylinder(cx: number, y: number, cz: number, r: number, h: number, s: State, hollow = false): this {
    for (const [x, z] of this.disc(r, hollow)) this.box(cx + x, y, cz + z, cx + x, y + h - 1, cz + z, s)
    return this
  }
  /** Closed at every height: each course overlaps the one below it. */
  cone(cx: number, y: number, cz: number, r: number, h: number, s: State, hollow = true): this {
    let above = 0
    for (let k = h - 1; k >= 0; k--) {
      const here = h > 1 ? r * (1 - k / (h - 1)) : r
      for (const [x, z] of this.disc(here)) if (!hollow || k === h - 1 || Math.hypot(x, z) > above - 1) this.set(cx + x, y + k, cz + z, s)
      above = here
    }
    return this
  }
  /** `from` cuts the ball off below that height, so 0 gives a dome. */
  sphere(cx: number, cy: number, cz: number, r: number, s: State, hollow = true, from = -Infinity, squash = 1): this {
    const n = Math.ceil(r)
    const inside = (x: number, y: number, z: number): boolean => x * x + (y / squash) ** 2 + z * z <= (r + 0.3) ** 2
    const top = Math.ceil(r * squash)
    for (let y = Math.max(-top, from); y <= top; y++) for (let x = -n; x <= n; x++) for (let z = -n; z <= n; z++) {
      if (!inside(x, y, z)) continue
      if (hollow && inside(x + 1, y, z) && inside(x - 1, y, z) && inside(x, y, z + 1) && inside(x, y, z - 1) && inside(x, y + 1, z) && (y === from || inside(x, y - 1, z))) continue
      this.set(cx + x, cy + y, cz + z, s)
    }
    return this
  }
  line(x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, s: State, thick = 1): this {
    const n = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1), Math.abs(z2 - z1), 1)
    const lo = -Math.floor((thick - 1) / 2)
    for (let i = 0; i <= n; i++) {
      const [x, y, z] = [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n, z1 + ((z2 - z1) * i) / n].map(Math.round) as [number, number, number]
      this.box(x + lo, y + lo, z + lo, x + lo + thick - 1, y + lo + thick - 1, z + lo + thick - 1, s)
    }
    return this
  }

  // ── Roofs ──
  /**
   * Two slopes over a rectangle. `along` is the direction of the ridge: "z" shows its triangle to the player.
   * The triangles are closed with `gable`; the underside of the overhang gets upside-down stairs, which makes it thick.
   */
  gable(x1: number, y: number, z1: number, x2: number, z2: number, m: Material, o: { along: 'x' | 'z'; gable?: State; overhang?: number; trim?: Material }): this {
    const over = o.overhang ?? 1
    const alongZ = o.along === 'z'
    const [a1, a2, b1, b2] = alongZ ? [x1 - over, x2 + over, z1 - over, z2 + over] : [z1 - over, z2 + over, x1 - over, x2 + over]
    const at = (a: number, h: number, b: number, s: State | null): void => void (alongZ ? this.set(a, h, b, s) : this.set(b, h, a, s))
    const [rise, fall]: [Side, Side] = alongZ ? ['east', 'west'] : ['north', 'south']
    const width = a2 - a1 + 1
    for (let i = 0; i < Math.ceil(width / 2); i++) {
      const h = y - over + i
      const left = a1 + i
      const right = a2 - i
      if (o.gable) for (let a = left + 1; a < right; a++) if (h >= y) { at(a, h, b1 + over, o.gable); at(a, h, b2 - over, o.gable) }
      for (let b = b1; b <= b2; b++) {
        const edge = o.trim && (b === b1 || b === b2) ? o.trim : m
        if (left === right) at(left, h, b, edge.shapes ? slab(edge) : edge.block)
        else {
          at(left, h, b, stairs(edge, rise)); at(right, h, b, stairs(edge, fall))
          // The boards at both ends are two blocks thick, like a real verge.
          if ((b === b1 || b === b2) && i > 0 && edge.shapes && over) { at(left, h - 1, b, stairs(edge, fall, 'top')); at(right, h - 1, b, stairs(edge, rise, 'top')) }
        }
      }
    }
    return this
  }
  /** Four slopes. Ends in a ridge when the sides differ. Returns the height of the last course. */
  hip(x1: number, y: number, z1: number, x2: number, z2: number, m: Material, overhang = 1, courses = Infinity): number {
    let [a, b, c, d] = [x1 - overhang, z1 - overhang, x2 + overhang, z2 + overhang]
    let h = y
    for (let i = 0; i < courses && a <= c && b <= d; i++, h++) {
      if (a === c || b === d) this.box(a, h, b, c, h, d, m.shapes ? slab(m) : m.block)
      else this.skirt(a, h, b, c, d, m, 'bottom')
      a++; b++; c--; d--
    }
    return h - 1
  }

  // ── Openings and small things ──
  door(x: number, y: number, z: number, facing: Side, wood: string, hinge: 'left' | 'right' = 'left'): this {
    // A door opens towards the inside, so it faces away from who comes in.
    return this.set(x, y, z, state(`${wood}_door`, { facing, half: 'lower', hinge })).set(x, y + 1, z, state(`${wood}_door`, { facing, half: 'upper', hinge }))
  }
  lantern(x: number, y: number, z: number): this {
    const hanging = this.has(x, y + 1, z) && !this.has(x, y - 1, z)
    return this.set(x, y, z, hanging ? 'lantern[hanging=true]' : 'lantern')
  }
  /** A lantern on a chain below what is above it. */
  hang(x: number, top: number, z: number, length: number): this {
    for (let i = 0; i < length; i++) this.set(x, top - i, z, 'iron_chain[axis=y]')
    return this.set(x, top - length, z, 'lantern[hanging=true]')
  }
  post(x: number, y: number, z: number, h: number, s: State, light = true): this {
    this.box(x, y, z, x, y + h - 1, z, s)
    return light ? this.set(x, y + h, z, 'lantern') : this
  }
  tree(x: number, y: number, z: number, kind = 'oak', h = 5): this {
    const leaves = state(`${kind}_leaves`, { persistent: true })
    if (kind === 'spruce') {
      for (let k = 2; k <= h + 1; k++) for (const [dx, dz] of this.disc(k === h + 1 ? 0 : (h + 1 - k) % 2 ? Math.min(2.2, 0.7 + (h - k) * 0.35) : 1)) this.put(x + dx, y + k, z + dz, leaves)
    } else {
      const wide = h >= 7 ? 3 : 2
      for (const [k, r] of [[h - 2, wide + 0.2], [h - 1, wide + 0.2], [h, wide - 0.6], [h + 1, 1]] as const) {
        for (const [dx, dz] of this.disc(r)) if (!(Math.abs(dx) === wide && Math.abs(dz) >= wide - 1 && (x * 7 + z * 3 + k + dx) % 2)) this.put(x + dx, y + k, z + dz, leaves)
      }
    }
    this.box(x, y, z, x, y + h - 1, z, `${kind}_log[axis=y]`)
    return this
  }
  /** Rounded green volume, for hedges and beds. */
  bush(x: number, y: number, z: number, kind = 'oak'): this { return this.put(x, y, z, state(`${kind}_leaves`, { persistent: true })) }

  merge(other: Canvas): this { for (const [k, s] of other.cells) this.cells.set(k, s); return this }
  clone(): Canvas { const c = new Canvas(); for (const [k, s] of this.cells) c.cells.set(k, s); return c }
}

/** Things that would fall, pop off or hang in the air: [x, y, z, block]. The designs are checked with it, and parts from a model repaired. */
export function unsupported(cells: Cells): [number, number, number, State][] {
  const bad: [number, number, number, State][] = []
  const at = (x: number, y: number, z: number): State | undefined => cells.get(pack(x, y, z))
  for (const [k, s] of cells) {
    const [x, y, z] = unpack(k)
    const id = idOf(s)
    const below = at(x, y - 1, z)
    const above = at(x, y + 1, z)
    const ground = y <= 0 && !below
    const stands = ground || (below !== undefined && stageOf(below) !== 2 && !/(_carpet|^lantern|^soul_lantern)$/.test(idOf(below)))
    let ok = true
    if (id === 'lantern' || id === 'soul_lantern') ok = s.includes('hanging=true') ? above !== undefined : stands
    else if (/_door$/.test(id)) ok = s.includes('half=upper') ? !!below?.startsWith(id) : stands && !!above?.startsWith(id)
    else if (/(_carpet|_bed|^snow|campfire|candle)$/.test(id)) ok = stands
    else if (id === 'ladder') { const [dx, dz] = STEP[(/facing=(\w+)/.exec(s)?.[1] ?? 'south') as Side]; const back = at(x - dx, y, z - dz); ok = !!back && isSolid(back) }
    else if (/^(iron_)?chain$/.test(id)) ok = above !== undefined || below !== undefined
    else if (stageOf(s) === 2 && id !== 'water') ok = id === 'lily_pad' ? below === 'water' : ground || (!!below && /^(grass_block|dirt|farmland|moss_block|podzol|coarse_dirt|sand)/.test(below))
    if (!ok) bad.push([x, y, z, s])
  }
  return bad
}
