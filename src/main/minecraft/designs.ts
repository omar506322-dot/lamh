/**
 * Ready designs. Each one is drawn from a few measures, so it can be made bigger, taller or of other materials and stay in
 * proportion. What makes them look built by a person: walls that step back behind their posts, roofs that overhang, a base
 * and a cornice, two or three materials that belong together, light inside, and something green around them.
 */
import { log, MATERIALS as M, slab, stairs, state, type Material, type Side, type State } from './blocks'
import { Canvas } from './canvas'
import { DEFAULT_PALETTE, writeText, type Palette, type Role } from './parts'

export const DESIGNS = ['house', 'cottage', 'castle', 'tower', 'bridge', 'pyramid', 'pagoda', 'mosque', 'lighthouse', 'ship', 'statue', 'pixel_art', 'garden', 'pool', 'farm', 'fountain', 'wall'] as const
export type Design = (typeof DESIGNS)[number]
export const ART = ['heart', 'star', 'creeper', 'sword', 'diamond', 'smile', 'flower', 'cat'] as const
export type Art = (typeof ART)[number]

export interface Plan {
  /** One of the ready designs, or `kind`: an entry of the encyclopedia. */
  design?: Design
  kind?: string
  /** A style of the encyclopedia, over either of them. */
  style?: string
  /** 1 is the medium size. */
  scale: number
  /** Extra height of the walls, 1 is normal. */
  tall: number
  floors?: number
  art?: Art
  text?: string
  materials: Partial<Record<Role, string>>
}
type P = Palette
interface Ctx { c: Canvas; p: P; s: number; tall: number; floors: number; plan: Plan }

const palette = (o: Partial<Record<Role, keyof typeof M & string>>): P => ({ ...DEFAULT_PALETTE, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, M[v]!])) })
const PALETTES: Record<Design, P> = {
  house: palette({ wall: 'white_concrete', trim: 'gray_concrete', roof: 'gray_concrete', floor: 'oak', base: 'andesite', accent: 'spruce' }),
  cottage: palette({ wall: 'oak', trim: 'spruce', roof: 'dark_oak', floor: 'spruce', base: 'cobblestone', accent: 'brick' }),
  castle: palette({ wall: 'stone', trim: 'deepslate', roof: 'blue_concrete', floor: 'spruce', base: 'cobblestone', accent: 'red_wool' }),
  tower: palette({ wall: 'stone', trim: 'deepslate', roof: 'spruce', floor: 'spruce', base: 'cobblestone', accent: 'dark_oak' }),
  bridge: palette({ wall: 'stone', trim: 'deepslate', roof: 'spruce', floor: 'spruce', base: 'cobblestone', accent: 'spruce' }),
  pyramid: palette({ wall: 'sandstone', trim: 'red_sandstone', roof: 'gold', floor: 'sandstone', base: 'sandstone', accent: 'gold' }),
  pagoda: palette({ wall: 'white_concrete', trim: 'mangrove', roof: 'deepslate', floor: 'spruce', base: 'stone', accent: 'red_concrete' }),
  mosque: palette({ wall: 'quartz', trim: 'sandstone', roof: 'gold', floor: 'red_wool', base: 'sandstone', accent: 'cyan_concrete' }),
  lighthouse: palette({ wall: 'white_concrete', trim: 'red_concrete', roof: 'red_concrete', floor: 'spruce', base: 'cobblestone', accent: 'deepslate' }),
  ship: palette({ wall: 'spruce', trim: 'dark_oak', roof: 'white_wool', floor: 'oak', base: 'dark_oak', accent: 'red_wool' }),
  statue: palette({ wall: 'quartz', trim: 'gold', roof: 'gold', floor: 'stone', base: 'stone', accent: 'andesite' }),
  pixel_art: palette({ wall: 'white_concrete', trim: 'black_concrete', roof: 'red_concrete', floor: 'stone', base: 'stone', accent: 'red_concrete' }),
  garden: palette({ wall: 'oak', trim: 'spruce', roof: 'spruce', floor: 'andesite', base: 'stone', accent: 'quartz' }),
  pool: palette({ wall: 'quartz', trim: 'light_blue_concrete', roof: 'white_wool', floor: 'birch', base: 'quartz', accent: 'spruce' }),
  farm: palette({ wall: 'red_concrete', trim: 'white_concrete', roof: 'gray_concrete', floor: 'spruce', base: 'cobblestone', accent: 'oak' }),
  fountain: palette({ wall: 'stone', trim: 'quartz', roof: 'quartz', floor: 'andesite', base: 'stone', accent: 'quartz' }),
  wall: palette({ wall: 'stone', trim: 'deepslate', roof: 'spruce', floor: 'spruce', base: 'cobblestone', accent: 'red_wool' })
}
export const paletteOf = (plan: Plan, find: (said: string) => Material | null): P => {
  const p = { ...(plan.design ? PALETTES[plan.design] : DEFAULT_PALETTE) }
  for (const [role, said] of Object.entries(plan.materials)) { const m = said ? find(said) : null; if (m) p[role as Role] = m }
  return p
}

const odd = (n: number, least = 3): number => { const r = Math.max(least, Math.round(n)); return r % 2 ? r : r + 1 }
const flower = ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'allium', 'azure_bluet']
const GLASS = 'glass_pane'
const woodOf = (p: P): string => p.trim.wood ?? p.accent.wood ?? p.floor.wood ?? 'spruce'
const leaf = (kind: string): State => state(`${kind}_leaves`, { persistent: true })

/** Slabs that lead from the player to the door. */
function path(c: Canvas, x1: number, x2: number, z1: number, z2: number, m: Material): void {
  for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) c.put(x, 0, z, slab(m))
}
/** Low green along a wall, broken up by flowers. */
function planting(c: Canvas, x1: number, z1: number, x2: number, z2: number, kind = 'azalea'): void {
  let i = 0
  for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++, i++) {
    if (c.has(x, 0, z)) continue
    if (i % 3 === 0) c.bush(x, 0, z, kind === 'azalea' ? 'oak' : kind)
    else c.put(x, 0, z, flower[(i + Math.abs(x)) % flower.length]!)
  }
}

// ───────────────────────────── Houses ─────────────────────────────

function cottage({ c, p, s, tall, floors }: Ctx): void {
  const W = odd(11 * s, 7)
  const D = odd(10 * s, 7)
  const hw = (W - 1) / 2
  const H = Math.max(3, Math.round(4 * tall))
  const wood = woodOf(p)
  const top = floors * (H + 1)
  // Frame outside, walls one step behind it.
  c.box(-hw, 0, 0, hw, 0, D - 1, p.base.block).box(-hw + 1, 0, 1, hw - 1, 0, D - 2, p.floor.block)
  c.skirt(-hw - 1, 0, -1, hw + 1, D, p.base, 'bottom')
  const span = W >= 11 ? 4 : 3
  const posts = [...new Set([-hw, hw, ...(hw > 4 ? [-2, 2] : [])])]
  const deep = [0, D - 1, ...(D >= 11 ? [Math.round((D - 1) / 2)] : [])]
  for (let f = 0; f < floors; f++) {
    const y = f * (H + 1) + 1
    c.walls(-hw + 1, y, 1, hw - 1, y + H - 1, D - 2, p.wall.block)
    for (const x of posts) { c.box(x, y, 0, x, y + H - 1, 0, log(p.trim)); c.box(x, y, D - 1, x, y + H - 1, D - 1, log(p.trim)) }
    for (const z of deep) { c.box(-hw, y, z, -hw, y + H - 1, z, log(p.trim)); c.box(hw, y, z, hw, y + H - 1, z, log(p.trim)) }
    c.box(-hw, y + H, 0, hw, y + H, 0, log(p.trim, 'x')).box(-hw, y + H, D - 1, hw, y + H, D - 1, log(p.trim, 'x'))
    c.box(-hw, y + H, 1, -hw, y + H, D - 2, log(p.trim, 'z')).box(hw, y + H, 1, hw, y + H, D - 2, log(p.trim, 'z'))
    c.box(-hw + 1, y + H, 1, hw - 1, y + H, D - 2, p.floor.block)
    // Windows with open shutters and a flower box below.
    const windowAt = (x: number, z: number, out: Side): void => {
      const front = out === 'south' || out === 'north'
      const o = out === 'south' || out === 'west' ? -1 : 1
      const shut = state(`${wood}_trapdoor`, { facing: out, open: true })
      for (const h of [y + 1, y + 2]) {
        c.set(x, h, z, GLASS)
        for (const k of [-1, 1]) front ? c.put(x + k, h, z + o, shut) : c.put(x + o, h, z + k, shut)
      }
      if (f === 0) front ? c.put(x, y, z + o, leaf('oak')) : c.put(x + o, y, z, leaf('oak'))
      else front ? c.put(x, y, z + o, state(`${wood}_trapdoor`, { facing: out, half: 'top' })) : c.put(x + o, y, z, state(`${wood}_trapdoor`, { facing: out, half: 'top' }))
    }
    const near = hw > 4 ? Math.round((hw + 2) / 2) : hw - 1
    for (const side of [-1, 1]) { windowAt(side * near, 1, 'south'); windowAt(side * near, D - 2, 'north') }
    if (f > 0) windowAt(0, 1, 'south')
    for (let z = 3; z <= D - 4; z += span) { windowAt(-hw + 1, z, 'west'); windowAt(hw - 1, z, 'east') }
    c.hang(0, y + H - 1, Math.round(D / 2), 1)
  }
  // Roof with its triangle to the front, boards of the frame wood at the verge.
  c.gable(-hw, top + 1, 0, hw, D - 1, p.roof, { along: 'z', gable: p.wall.block, trim: p.trim.shapes ? p.trim : p.roof })
  const peak = top + hw + 1
  c.box(0, top + 1, 0, 0, peak - 2, 0, log(p.trim))
  for (const x of [-1, 1]) c.set(x, top + 2, 0, GLASS).set(x, top + 3, 0, GLASS)
  // Porch: two posts, a small roof and lanterns.
  c.door(0, 1, 1, 'north', wood)
  for (const x of [-1, 1]) c.set(x, 1, 1, p.wall.block).set(x, 2, 1, p.wall.block)
  c.box(-1, 0, -1, 1, 0, -1, stairs(p.base, 'north'))
  for (const x of [-2, 2]) c.box(x, 0, -2, x, 0, -1, p.base.block).box(x, 1, -2, x, 2, -2, `${wood}_fence`)
  c.box(-2, 0, -2, 2, 0, -1, p.base.block).box(-1, 0, -3, 1, 0, -3, stairs(p.base, 'north'))
  c.box(-3, 3, -3, 3, 3, -3, stairs(p.roof, 'north')).box(-3, 3, -2, 3, 3, -2, p.roof.block).box(-3, 4, -2, 3, 4, -2, stairs(p.roof, 'north')).box(-3, 4, -1, 3, 4, -1, slab(p.roof))
  c.box(-3, 3, -1, 3, 3, -1, p.roof.block)
  for (const x of [-1, 1]) c.set(x, 2, -2, 'lantern[hanging=true]')
  // Chimney with real smoke.
  const cz = Math.round(D * 0.65)
  c.box(hw + 1, 0, cz - 1, hw + 1, Math.round(top * 0.6), cz + 1, p.accent.block)
  c.box(hw + 1, Math.round(top * 0.6) + 1, cz, hw + 1, peak, cz, p.accent.block)
  c.set(hw + 1, Math.round(top * 0.6) + 1, cz - 1, stairs(p.accent, 'north')).set(hw + 1, Math.round(top * 0.6) + 1, cz + 1, stairs(p.accent, 'south'))
  c.set(hw + 1, peak + 1, cz, 'campfire')
  // Inside.
  c.box(-1, 1, 3, 1, 1, D - 4, 'red_carpet')
  c.set(-hw + 2, 1, D - 3, 'crafting_table').set(-hw + 3, 1, D - 3, 'barrel[facing=up]').box(-hw + 2, 1, 2, -hw + 2, 2, 2, 'bookshelf')
  c.set(hw - 2, 1, D - 4, 'red_bed[facing=north,part=foot]').set(hw - 2, 1, D - 3, 'red_bed[facing=north,part=head]')
  if (floors > 1) for (let f = 1; f < floors; f++) for (let k = 0; k <= H; k++) {
    const y = (f - 1) * (H + 1) + 1 + k
    c.set(-hw + 2, y, 4, 'ladder[facing=east]')
  }
  path(c, -1, 1, -8, -4, p.base)
  planting(c, -hw, -2, -4, -2); planting(c, 4, -2, hw, -2)
  c.tree(-hw - 4, 0, 1, 'oak', 5)
  for (const x of [-3, 3]) c.post(x, 0, -7, 2, `${wood}_fence`)
}

function house({ c, p, s, tall, floors }: Ctx): void {
  const u = (n: number): number => Math.round(n * s)
  const H = Math.max(4, Math.round(4 * tall))
  const wood = p.accent.wood ?? 'spruce'
  const [x1, x2, D] = [-u(8), u(6), u(11)]
  // A dark plinth that carries house, terrace and pool.
  c.box(x1 - 1, 0, -1, x2 + u(4), 0, D, p.base.block)
  c.box(x1 + 1, 0, 1, x2 - 1, 0, D - 2, p.floor.block)
  // Ground floor: white walls, a wall of wood, glass from floor to ceiling.
  c.walls(x1, 1, 0, x2, H, D - 1, p.wall.block)
  const glassFrom = x1 + u(6)
  c.box(glassFrom, 1, 0, x2 - 1, H - 1, 0, GLASS)
  for (let x = glassFrom; x <= x2 - 1; x += 4) c.box(x, 1, 0, x, H - 1, 0, p.trim.block)
  c.box(x1, 1, -1, x1 + u(3), H, -1, p.accent.block)
  c.box(x1 + 1, 2, -1, x1 + u(3) - 1, 2, -1, GLASS)
  c.box(x2, 1, 3, x2, H - 1, D - 4, GLASS)
  c.box(x1, 2, u(4), x1, 3, u(7), GLASS)
  const doorX = x1 + u(4) + 1
  c.box(doorX - 1, 1, 0, doorX + 1, 3, 0, p.trim.block).door(doorX, 1, 0, 'north', wood)
  c.box(doorX - 1, 0, -2, doorX + 1, 0, -2, stairs(p.base, 'north'))
  c.set(doorX + 1, 3, -1, 'lantern[hanging=true]').box(doorX - 1, 4, -1, doorX + 1, 4, -1, slab(p.trim))
  c.set(doorX + 1, 4, -1, p.trim.block)
  // Upper floors slide forward and to the right and hang over the terrace.
  let roofY = H + 1
  let [a1, a2, b1, b2] = [x1, x2, 0, D - 1]
  c.box(a1 - 1, roofY, b1 - 1, a2 + 1, roofY, b2 + 1, p.trim.block)
  for (let f = 1; f < floors; f++) {
    const y = roofY
    const shift = f % 2 ? 1 : -1
    ;[a1, a2, b1, b2] = f % 2 ? [x1 + u(4), x2 + u(3), -u(2), D - u(3)] : [x1 + u(1), x2, 0, D - u(2)]
    c.box(a1, y, b1, a2, y, b2, p.wall.block)
    c.walls(a1, y + 1, b1, a2, y + H, b2, p.wall.block)
    c.box(a1 + 2, y + 1, b1, a2 - u(4), y + H - 1, b1, GLASS)
    c.box(a2 - u(4) + 1, y + 1, b1, a2 - 1, y + H - 1, b1, p.accent.block).box(a2 - u(4) + 2, y + 2, b1, a2 - 2, y + 2, b1, GLASS)
    c.box(a2, y + 1, b1 + 2, a2, y + H - 1, b1 + u(5), GLASS).box(a1, y + 2, b1 + 3, a1, y + 3, b2 - 3, GLASS)
    // Fins in front of the glass give it depth.
    for (let x = a1 + 2; x <= a2 - u(4); x += 4) c.box(x, y + 1, b1 - 1, x, y + H, b1 - 1, p.trim.block)
    c.box(a1, y, b1 - 1, a2, y, b1 - 1, p.trim.block).box(a1 - 1, y + H + 1, b1 - 1, a2 + 1, y + H + 1, b2 + 1, p.trim.block)
    c.box(a1 + 1, y + H + 1, b1 + 1, a2 - 1, y + H + 1, b2 - 1, p.wall.block)
    // Terrace with a glass rail on what the floor below leaves free.
    if (f === 1) {
      c.box(x1, y, 0, a1 - 1, y, D - 1, p.floor.block)
      c.box(x1 - 1, y + 1, -1, a1 - 1, y + 1, -1, GLASS).box(x1 - 1, y + 1, 0, x1 - 1, y + 1, D, GLASS).box(x1, y + 1, D, a1 - 1, y + 1, D, GLASS)
      c.set(x1 + 1, y + 1, D - 2, 'moss_block').set(x1 + 1, y + 2, D - 2, leaf('oak')).box(x1 + 1, y + 1, 2, x1 + 1, y + 1, 4, stairs(p.accent, 'west'))
      c.box(a1, y + 1, b1 + u(5), a1, y + 2, b1 + u(5), null).door(a1, y + 1, b1 + u(5), 'east', wood)
    }
    // Slim columns below the part that hangs over.
    if (shift > 0) for (const x of [a2, a1 + 2]) c.box(x, 1, b1, x, y - 1, b1, p.trim.block)
    for (const [x, z] of [[a1 + 3, b1 + 3], [a2 - 3, b2 - 3]] as const) c.set(x, y + H + 1, z, 'sea_lantern')
    roofY = y + H + 1
  }
  c.ring(a1 - 1, roofY + 1, b1 - 1, a2 + 1, b2 + 1, slab(p.trim))
  // Inside.
  for (const [x, z] of [[x1 + 3, 3], [x2 - 3, 3], [x1 + 3, D - 4], [x2 - 3, D - 4]] as const) c.set(x, H + 1, z, 'sea_lantern')
  c.box(glassFrom + 1, 1, 3, glassFrom + 4, 1, 3, 'light_gray_carpet').box(glassFrom + 1, 1, 5, glassFrom + 4, 1, 5, stairs(M.quartz!, 'north'))
  c.box(x1 + 1, 1, D - 2, x1 + 5, 1, D - 2, M.quartz!.block).set(x1 + 3, 1, D - 2, 'barrel[facing=up]')
  if (floors > 1) {
    const zs = D - 3
    for (let k = 0; k <= H; k++) c.set(x2 - 2 - k, 1 + k, zs, stairs(p.accent, 'west')).box(x2 - 2 - k, 1, zs, x2 - 2 - k, k, zs, k ? p.accent.block : null)
    c.box(x2 - 2 - H, H + 1, zs, x2 - 3, H + 1, zs, null).set(x2 - 2 - H, H + 1, zs, stairs(p.accent, 'west'))
  }
  // Pool beside the terrace, planting and path.
  const [px1, px2, pz1, pz2] = [doorX + 5, x2 + u(3), -u(7), -3]
  c.box(px1 - 1, 0, pz1 - 1, px2 + 1, 0, pz2 + 1, p.trim.block).box(px1 - 1, 1, pz1 - 1, px2 + 1, 1, pz2 + 1, p.base.shapes ? p.base.block : M.quartz!.block)
  c.box(px1, 1, pz1, px2, 1, pz2, 'water')
  for (const [x, z] of [[px1, pz1], [px2, pz1], [px1, pz2], [px2, pz2]] as const) c.set(x, 0, z, 'sea_lantern')
  c.box(px1 - 2, 0, pz1, px1 - 2, 0, pz2, stairs(p.base, 'east'))
  path(c, doorX - 1, doorX + 1, -u(9), -3, p.base)
  planting(c, x1 - 1, -2, doorX - 3, -2)
  c.box(x1 - 3, 0, -2, x1 - 3, 1, D, leaf('oak'))
  c.tree(x1 - 1, 0, -u(6), 'birch', 6)
  for (const z of [-u(8), -u(4)]) c.box(doorX - 3, 0, z, doorX - 3, 0, z, p.trim.block).set(doorX - 3, 1, z, 'sea_lantern')
}

// ───────────────────────────── Stone ─────────────────────────────

/** A round tower with a base, a band and battlements or a pointed roof. Returns the height of its top floor. */
function roundTower(c: Canvas, p: P, x: number, z: number, r: number, h: number, roof: 'cone' | 'crenels', spire = Math.round(r * 2.2)): void {
  c.cylinder(x, 0, z, r + 1, 1, p.base.block)
  c.cylinder(x, 1, z, r, h - 1, p.wall.block, true)
  c.cylinder(x, 0, z, r - 1, 1, p.base.block)
  c.cylinder(x, h, z, r + 1, 1, p.trim.block)
  for (const f of [1 / 3, 2 / 3]) for (const [dx, dz] of [[0, -r], [r, 0], [-r, 0], [0, r]] as const) c.box(x + dx, Math.round(h * f), z + dz, x + dx, Math.round(h * f) + 1, z + dz, 'iron_bars')
  if (roof === 'crenels') {
    c.disc(r + 1, true).forEach(([dx, dz]) => { if ((dx + dz) % 2 === 0) c.set(x + dx, h + 1, z + dz, p.wall.block) })
    c.set(x, h + 1, z, 'lantern')
  } else {
    c.cone(x, h + 1, z, r + 1, spire, p.roof.block, false)
    c.box(x, h + 1 + spire, z, x, h + 2 + spire, z, `${p.floor.wood ?? 'spruce'}_fence`)
    c.box(x + 1, h + 2 + spire, z, x + 2, h + 2 + spire, z, p.accent.block)
  }
}
function battlements(c: Canvas, x1: number, y: number, z1: number, x2: number, z2: number, s: State): void {
  // Two up, one down, counted from the middle so that both ends look alike.
  const up = (a: number, from: number, to: number): boolean => Math.round(Math.abs(a - (from + to) / 2)) % 3 !== 2 || a === from || a === to
  for (let x = x1; x <= x2; x++) if (up(x, x1, x2)) { c.put(x, y, z1, s); c.put(x, y, z2, s) }
  for (let z = z1; z <= z2; z++) if (up(z, z1, z2)) { c.put(x1, y, z, s); c.put(x2, y, z, s) }
}
/** An arched passage through a wall that faces the player. */
function archway(c: Canvas, x: number, y: number, z1: number, z2: number, half: number, h: number, m: Material): void {
  c.box(x - half, y, z1, x + half, y + h - 1, z2, null)
  for (let z = z1; z <= z2; z++) c.set(x - half, y + h - 1, z, stairs(m, 'west', 'top')).set(x + half, y + h - 1, z, stairs(m, 'east', 'top'))
}

function castle({ c, p, s, tall, floors }: Ctx): void {
  const R = Math.round(15 * s)
  const H = Math.round(7 * tall * Math.max(1, s * 0.9))
  const D = 2 * R
  // Curtain wall, two thick, with a walk on top.
  c.walls(-R, 0, 0, R, 1, D, p.base.block).walls(-R, 2, 0, R, H, D, p.wall.block).walls(-R + 1, 0, 1, R - 1, H - 1, D - 1, p.wall.block)
  c.ring(-R, H, 0, R, D, p.trim.block)
  battlements(c, -R, H + 1, 0, R, D, p.wall.block)
  for (let x = -R + 6; x <= R - 6; x += 4) if (Math.abs(x) > 6) c.box(x, 0, -1, x, H - 2, -1, p.wall.block).set(x, H - 1, -1, stairs(p.wall, 'north'))
  const r = Math.max(3, Math.round(4 * s))
  for (const [x, z] of [[-R, 0], [R, 0], [-R, D], [R, D]] as const) roundTower(c, p, x, z, r, H + 6, 'cone')
  // Gatehouse.
  c.box(-5, 0, -2, 5, H + 3, 3, p.wall.block).box(-5, 0, -2, 5, 1, -2, p.base.block)
  c.box(-5, H + 4, -3, 5, H + 4, 4, p.trim.block).box(-5, H + 3, -3, 5, H + 3, -3, stairs(p.trim, 'north', 'top'))
  battlements(c, -5, H + 5, -3, 5, 4, p.wall.block)
  archway(c, 0, 0, -2, 3, 1, 5, p.wall)
  for (const x of [-2, 2]) c.box(x, 0, -3, x, 5, -3, log(M.dark_oak!)).set(x, 4, -4, 'lantern').set(x, 3, -4, stairs(p.trim, 'north', 'top'))
  c.box(-2, 5, -3, 2, 5, -3, log(M.dark_oak!, 'x')).box(-1, 3, 1, 1, 4, 1, 'iron_bars')
  for (const x of [-4, 4]) c.box(x, H - 3, -3, x, H, -3, p.accent.block)
  c.box(-1, H, -2, 1, H + 1, -2, 'iron_bars')
  // Keep at the back of the courtyard.
  const k = Math.max(4, Math.round(6 * s))
  const [z1, z2] = [D - 2 * k - 3, D - 4]
  const K = Math.round((9 + 4 * floors) * tall)
  c.box(-k, 0, z1, k, 1, z2, p.base.block).walls(-k, 2, z1, k, K, z2, p.wall.block)
  c.box(-k + 1, 1, z1 + 1, k - 1, 1, z2 - 1, p.floor.block).box(-k + 1, 7, z1 + 1, k - 1, 7, z2 - 1, p.floor.block)
  for (const x of [-k, k]) for (const z of [z1, z2]) c.box(x, 0, z, x, K + 3, z, p.trim.block).set(x, K + 4, z, 'lantern')
  c.skirt(-k - 1, K, z1 - 1, k + 1, z2 + 1, p.trim, 'top').box(-k, K, z1, k, K, z2, p.trim.block)
  battlements(c, -k - 1, K + 1, z1 - 1, k + 1, z2 + 1, p.wall.block)
  for (const y of [4, 9]) for (let x = -k + 2; x <= k - 2; x += 3) if (y > 4 || Math.abs(x) > 1) c.box(x, y, z1, x, y + 1, z1, GLASS).set(x, y + 2, z1, stairs(p.trim, 'north', 'top')).box(x, y, z2, x, y + 1, z2, GLASS)
  for (const y of [4, 9]) for (let z = z1 + 3; z <= z2 - 2; z += 3) c.box(-k, y, z, -k, y + 1, z, GLASS).box(k, y, z, k, y + 1, z, GLASS)
  c.box(-1, 2, z1, 1, 5, z1, p.trim.block).box(0, 2, z1, 0, 3, z1, null).door(0, 2, z1, 'north', 'dark_oak')
  c.box(-1, 0, z1 - 1, 1, 0, z1 - 1, p.base.block).box(-1, 1, z1 - 1, 1, 1, z1 - 1, stairs(p.base, 'north')).box(-1, 0, z1 - 2, 1, 0, z1 - 2, stairs(p.base, 'north'))
  c.box(-1, 2, z1 + 2, 1, 2, z2 - 2, 'red_carpet').box(-1, 2, z2 - 1, 1, 2, z2 - 1, p.trim.block).set(0, 3, z2 - 1, stairs(M.gold!.shapes ? M.gold! : p.trim, 'north'))
  for (const x of [-k + 2, k - 2]) c.hang(x, 6, Math.round((z1 + z2) / 2), 1)
  // A tall turret on the keep carries the flag.
  c.cylinder(0, K + 1, z2 - 2, 2, 5, p.wall.block).cylinder(0, K + 6, z2 - 2, 3, 1, p.trim.block).cone(0, K + 7, z2 - 2, 3, 7, p.roof.block, false)
  c.box(0, K + 14, z2 - 2, 0, K + 16, z2 - 2, 'dark_oak_fence').box(1, K + 15, z2 - 2, 3, K + 16, z2 - 2, p.accent.block)
  path(c, -1, 1, -9, -3, p.base); path(c, -1, 1, 4, z1 - 3, p.base)
  for (const x of [-R + 5, R - 5]) { c.tree(x, 0, Math.round(R * 0.7), 'oak', 5); c.post(x, 0, 5, 3, 'dark_oak_fence') }
  for (const x of [-3, 3]) for (let z = 7; z < z1 - 3; z += 5) c.post(x, 0, z, 2, 'dark_oak_fence')
}

function tower({ c, p, s, tall, floors }: Ctx): void {
  const r = Math.max(3, Math.round(4 * s))
  const h = Math.round((8 + 5 * floors) * tall * Math.max(0.8, s))
  c.cylinder(0, 0, r, r + 2, 1, p.base.block).cylinder(0, 1, r, r + 1, 2, p.base.block).cylinder(0, 3, r, r, h - 3, p.wall.block)
  c.cylinder(0, 1, r, r - 1, h - 1, 'x').cells.forEach((v, k) => { if (v === 'x') c.cells.delete(k) })
  for (let y = 0; y < h - 3; y += 5) c.cylinder(0, y, r, r - 1, 1, p.floor.block)
  for (let y = 5; y < h - 3; y += 5) {
    c.set(0, y + 2, 0, GLASS).set(0, y + 3, 0, GLASS).box(-1, y + 1, -1, 1, y + 1, -1, slab(p.trim, 'top')).set(0, y + 4, -1, stairs(p.trim, 'north', 'top'))
    for (const x of [-r, r]) c.set(x, y + 2, r, GLASS).set(x, y + 3, r, GLASS)
  }
  // The head is wider than the shaft and rests on brackets.
  for (const [dx, dz] of c.disc(r + 1, true)) if ((dx + dz) % 2 === 0) c.put(dx, h - 1, r + dz, p.trim.block)
  c.cylinder(0, h, r, r + 2, 1, p.trim.block)
  c.cylinder(0, h + 1, r, r + 1, 4, p.wall.block, true)
  for (const [dx, dz] of c.disc(r + 1, true)) if ((dx === 0 || dz === 0 || Math.abs(dx) === Math.abs(dz)) && !(dx === 0 && dz === 0)) c.box(dx, h + 2, r + dz, dx, h + 3, r + dz, GLASS)
  c.cone(0, h + 5, r, r + 2.4, Math.round(r * 2.4), p.roof.block, false)
  const tip = h + 5 + Math.round(r * 2.4)
  c.box(0, tip, r, 0, tip + 1, r, `${p.floor.wood ?? 'spruce'}_fence`)
  c.box(1, tip + 1, r, 2, tip + 1, r, 'red_wool')
  c.set(0, h + 1, r, 'lantern')
  // Way in, and a ladder all the way up.
  c.box(-1, 1, -1, 1, 4, -1, p.trim.block).box(0, 1, -1, 0, 2, 0, null).door(0, 1, -1, 'north', 'dark_oak').set(0, 3, 0, p.wall.block)
  c.box(0, 1, 0, 0, 2, 1, null).box(-1, 0, -2, 1, 0, -2, p.base.block).box(-1, 0, -3, 1, 0, -3, stairs(p.base, 'north'))
  for (const x of [-2, 2]) c.set(x, 1, -1, p.trim.block).set(x, 2, -1, 'lantern')
  const back = 2 * r - 1
  for (let y = 1; y <= h; y++) c.set(0, y, back, 'ladder[facing=south]')
  path(c, -1, 1, -8, -4, p.base)
  planting(c, -r - 1, -2, -3, -1); planting(c, 3, -2, r + 1, -1)
  c.tree(r + 5, 0, 1, 'spruce', 7)
}

function pyramid({ c, p, s, tall }: Ctx): void {
  const R = Math.round(13 * s)
  const step = Math.max(1, Math.round(tall))
  let y = 0
  for (let r = R; r >= 0; r--) {
    const m = r === 0 || r === 1 ? p.accent : (R - r) % 5 === 4 ? p.trim : p.wall
    if (r > 1) c.skirt(-r, y + step - 1, R - r, r, R + r, m, 'bottom').box(-r + 1, y, R - r + 1, r - 1, y + step - 1, R + r - 1, p.wall.block)
    else c.box(-r, y, R - r, r, y + step - 1, R + r, m.block)
    for (let k = 0; k < step - 1; k++) c.ring(-r, y + k, R - r, r, R + r, m.block)
    y += step
  }
  // Burial chamber with a lit passage, and a portal that stands out of the slope.
  const h = 4
  c.box(-4, 1, R - 4, 4, 5, R + 4, null).box(-4, 0, R - 4, 4, 0, R + 4, p.trim.block)
  c.box(-1, 0, 0, 1, 0, R - 4, p.wall.block).box(-1, 1, 0, 1, 3, R - 4, null)
  c.box(-3, 0, -2, 3, h + 1, 2, p.wall.block).box(-1, 1, -2, 1, h - 1, 2, null).box(-3, h + 1, -2, 3, h + 1, 2, p.trim.block)
  c.box(-3, h + 2, -2, 3, h + 2, 2, slab(p.wall)).box(-2, h, -3, 2, h, -3, slab(p.accent, 'top')).set(0, h + 1, -3, p.accent.block)
  c.box(-1, 0, -3, 1, 0, -3, stairs(p.wall, 'north'))
  for (const x of [-3, 3]) {
    c.box(x, 0, -4, x, 5, -4, p.trim.block).box(x, 6, -4, x, 6, -4, p.accent.block)
    c.set(x * 1 + Math.sign(x), 0, -2, p.wall.block)
  }
  for (let z = 4; z < R - 4; z += 4) c.set(0, 4, z, 'glowstone')
  c.box(-1, 1, R, 1, 1, R + 1, p.accent.block).set(0, 2, R, 'gold_block')
  for (const x of [-4, 4]) for (const z of [R - 4, R + 4]) c.box(x, 1, z, x, 4, z, p.trim.block).set(x, 5, z, 'glowstone')
  path(c, -2, 2, -12, -5, p.wall)
  for (const z of [-11, -8]) for (const x of [-4, 4]) c.box(x, 0, z, x, 1, z, p.trim.block).set(x, 2, z, 'lantern')
}

function bridge({ c, p, s, tall }: Ctx): void {
  // It leads away from the player, so it can be walked at once.
  const L = Math.max(11, odd(27 * s))
  const rise = Math.max(2, Math.round(5 * tall * Math.sqrt(s)))
  const w = Math.max(2, Math.round(2 * Math.sqrt(s)))
  const deck = (z: number): number => Math.round(2 * rise * Math.sin((Math.PI * z) / (L - 1))) / 2
  for (let z = 0; z < L; z++) {
    const h = deck(z)
    const full = Math.floor(h)
    const half = h - full >= 0.5
    c.box(-w, full, z, w, full, z, half ? p.floor.block : slab(p.floor))
    if (full) c.box(-w, full - 1, z, w, full - 1, z, p.wall.block)
    // Railing on beams that stand out at both sides.
    for (const x of [-w - 1, w + 1]) c.box(x, Math.max(0, full - 1), z, x, full, z, p.wall.block).set(x, full + 1, z, z % 6 === 0 ? p.trim.block : p.wall.rail).set(x, full + 2, z, z % 6 === 0 ? 'lantern' : null)
  }
  // Piers and the arches between them.
  const spans = L > 21 ? 3 : 1
  for (let k = 0; k <= spans; k++) {
    const z = Math.round(((L - 1) * k) / spans)
    const [z1, z2] = [Math.max(0, z - 1), Math.min(L - 1, z + 1)]
    const top = Math.max(0, Math.floor(Math.min(deck(z1), deck(z2))) - 1)
    c.box(-w - 1, 0, z1, w + 1, top, z2, p.wall.block).box(-w - 1, 0, z1, w + 1, 0, z2, p.base.block)
    for (const [zz, up] of [[z1 - 1, 'north'], [z2 + 1, 'south']] as const) if (zz > 0 && zz < L - 1) {
      const t = Math.floor(deck(zz)) - 2
      if (t > 1) c.box(-w - 1, t, zz, w + 1, t, zz, stairs(p.wall, up, 'top'))
    }
  }
  c.box(-w, 0, -1, w, 0, -1, stairs(p.wall, 'north')).box(-w, 0, L, w, 0, L, stairs(p.wall, 'south'))
  for (const z of [0, L - 1]) for (const x of [-w - 1, w + 1]) c.box(x, 0, z, x, 3, z, p.trim.block).set(x, 4, z, slab(p.wall)).set(x, 4, z, 'lantern')
}

// ───────────────────────────── Places of worship and the east ─────────────────────────────

function pagoda({ c, p, s, tall, floors }: Ctx): void {
  const tiers = Math.max(3, floors)
  const H = Math.max(3, Math.round(4 * tall))
  let r = Math.max(4, Math.round(5 * s)) + Math.floor((tiers - 3) / 2)
  const cz = r + 1
  c.box(-r - 2, 0, cz - r - 2, r + 2, 0, cz + r + 2, p.base.block).skirt(-r - 3, 0, cz - r - 3, r + 3, cz + r + 3, p.base, 'bottom')
  let y = 1
  for (let t = 0; t < tiers; t++) {
    const [z1, z2] = [cz - r, cz + r]
    c.box(-r, y - 1, z1, r, y - 1, z2, p.floor.block)
    c.walls(-r + 1, y, z1 + 1, r - 1, y + H - 2, z2 - 1, p.wall.block)
    // Red posts carry a red beam; between them paper windows.
    const at = [-r, r, ...(r > 3 ? [-Math.round(r / 3), Math.round(r / 3)] : [])]
    for (const a of at) for (const [x, z] of [[a, z1], [a, z2], [-r, cz + a], [r, cz + a]] as const) c.box(x, y, z, x, y + H - 2, z, p.accent.block)
    c.ring(-r, y + H - 1, z1, r, z2, p.accent.block).box(-r + 1, y + H - 1, z1 + 1, r - 1, y + H - 1, z2 - 1, p.floor.block)
    const g = Math.max(1, r - 2)
    for (const a of [-g, g]) if (r > 2) for (const [x, z] of [[a, z1 + 1], [a, z2 - 1], [-r + 1, cz + a], [r - 1, cz + a]] as const) c.set(x, y + 1, z, GLASS)
    if (t > 0) for (const [x, z] of [[0, z1 + 1], [0, z2 - 1], [-r + 1, cz], [r - 1, cz]] as const) c.set(x, y + 1, z, GLASS)
    // The roof reaches far out and turns up at its corners.
    const e = r + 2
    c.skirt(-e, y + H - 1, cz - e, e, cz + e, p.roof, 'bottom')
    c.skirt(-e + 1, y + H - 1, cz - e + 1, e - 1, cz + e - 1, p.trim, 'top')
    const last = t === tiers - 1
    if (last) {
      const tip = c.hip(-e + 1, y + H, cz - e + 1, e - 1, cz + e - 1, p.roof, 0)
      c.box(0, tip + 1, cz, 0, tip + 1, cz, 'gold_block').box(0, tip + 2, cz, 0, tip + 4, cz, 'end_rod[facing=up]')
    } else c.hip(-e + 1, y + H, cz - e + 1, e - 1, cz + e - 1, p.roof, 0, 2)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      c.set(sx * e, y + H - 1, cz + sz * e, p.roof.block).set(sx * e, y + H, cz + sz * e, slab(p.roof))
      c.set(sx * (e + 1), y + H, cz + sz * (e + 1), slab(p.roof)).set(sx * e, y + H - 2, cz + sz * e, 'lantern[hanging=true]')
    }
    y += H + 2
    r = Math.max(2, r - 1)
  }
  const r0 = Math.max(4, Math.round(5 * s)) + Math.floor((tiers - 3) / 2)
  c.box(-1, 1, 2, 1, 2, 2, p.wall.block).box(0, 1, 1, 0, 2, 1, null).door(0, 1, 2, 'north', p.trim.wood ?? 'mangrove')
  c.box(0, 1, 1, 0, H - 1, 1, null).box(-1, 0, -r0 - 2 + r0, 1, 0, -2, stairs(p.base, 'north'))
  c.hang(0, H - 1, cz, 1)
  path(c, -1, 1, -9, -3, p.base)
  // Gate on the way.
  for (const x of [-3, 3]) c.box(x, 0, -7, x, 4, -7, p.accent.block)
  c.box(-4, 5, -7, 4, 5, -7, p.accent.block).box(-5, 6, -7, 5, 6, -7, slab(p.roof)).box(-3, 3, -7, 3, 3, -7, p.accent.block)
  for (const x of [-r0 - 5, r0 + 5]) c.tree(x, 0, 1, 'cherry', 5)
  for (const x of [-4, 4]) c.set(x, 0, -4, p.base.block).set(x, 1, -4, p.base.rail).set(x, 2, -4, 'lantern')
}

function mosque({ c, p, s, tall, floors }: Ctx): void {
  const R = Math.max(7, Math.round(9 * s))
  const H = Math.max(6, Math.round(8 * tall * Math.sqrt(s)))
  const [z1, z2] = [5, 5 + 2 * R]
  const cz = z1 + R
  c.box(-R - 2, 0, 0, R + 2, 0, z2 + 2, p.base.block).box(-R - 2, 0, -1, R + 2, 0, -1, stairs(p.base, 'north'))
  c.box(-R + 1, 0, z1 + 1, R - 1, 0, z2 - 1, p.wall.block).box(-R + 1, 1, z1 + 1, R - 1, 1, z2 - 1, `${p.floor.name.replace(/_(wool|concrete)$/, '')}_carpet`.replace(/^(?!white|light_gray|gray|black|brown|red|orange|yellow|lime|green|cyan|light_blue|blue|purple|magenta|pink).*/, 'red_carpet'))
  // Hall: pilasters, a tall band of tiles, a cornice.
  c.walls(-R, 1, z1, R, H, z2, p.wall.block)
  c.ring(-R, H - 1, z1, R, z2, p.accent.block).box(-R, H + 1, z1, R, H + 1, z2, p.wall.block).skirt(-R - 1, H + 1, z1 - 1, R + 1, z2 + 1, p.trim, 'top')
  battlements(c, -R - 1, H + 2, z1 - 1, R + 1, z2 + 1, slab(p.trim))
  for (let a = -R; a <= R; a += Math.max(3, Math.round(R / 3))) for (const x of [-R - 1, R + 1]) c.box(x, 1, cz + a, x, H, cz + a, p.trim.block)
  const bay = Math.max(3, Math.round(R / 2.5))
  for (let a = bay; a < R - 1; a += bay) for (const k of [-1, 1]) {
    for (const x of [-R, R]) c.box(x, 3, cz + k * a, x, H - 4, cz + k * a, 'cyan_stained_glass_pane').set(x, H - 3, cz + k * a, stairs(p.trim, x < 0 ? 'east' : 'west', 'top'))
    if (a > 3) c.box(k * a, 3, z1, k * a, H - 4, z1, 'cyan_stained_glass_pane').set(k * a, H - 3, z1, stairs(p.trim, 'north', 'top'))
    c.box(k * a, 3, z2, k * a, H - 4, z2, 'cyan_stained_glass_pane')
  }
  // Main dome on a drum with windows, crescent on top.
  const r = R - 2.5
  c.cylinder(0, H + 2, cz, r + 0.6, 2, p.wall.block, true)
  for (const [x, z] of c.disc(r + 0.6, true)) if ((x + z) % 3 === 0) c.set(x, H + 2, cz + z, 'cyan_stained_glass')
  c.cylinder(0, H + 4, cz, r + 1, 1, p.trim.block, true)
  c.sphere(0, H + 4, cz, r, p.roof.block, true, 0, 1.08)
  for (const [x, z] of c.disc(r - 1)) c.set(x, H + 1, cz + z, null)
  const crown = H + 4 + Math.ceil(r * 1.08)
  const crescent = (x: number, y: number, z: number): void => void c.box(x, y, z, x, y + 1, z, 'lightning_rod[facing=up]').set(x, y + 2, z, 'gold_block').set(x - 1, y + 3, z, 'gold_block').set(x + 1, y + 3, z, 'gold_block').set(x - 1, y + 4, z, 'gold_block').set(x + 1, y + 4, z, 'gold_block')
  crescent(0, crown, cz)
  for (const x of [-R + 1, R - 1]) for (const z of [z1 + 1, z2 - 1]) c.cylinder(x, H + 2, z, 2, 1, p.wall.block).sphere(x, H + 3, z, 2, p.roof.block, true, 0).set(x, H + 6, z, 'lightning_rod[facing=up]')
  // Portal.
  c.box(-3, 1, z1 - 2, 3, H + 2, z1, p.wall.block).box(-3, H + 3, z1 - 2, 3, H + 3, z1, p.trim.block).box(-2, H, z1 - 3, 2, H + 1, z1 - 3, p.accent.block)
  c.box(-2, 1, z1 - 2, 2, H - 2, z1 - 1, null)
  for (const [k, side] of [[-2, 'west'], [2, 'east']] as const) c.box(k, H - 2, z1 - 2, k, H - 2, z1 - 1, stairs(p.trim, side, 'top'))
  c.box(-2, 1, z1, 2, H - 2, z1, p.accent.block).box(-1, 1, z1, 1, 3, z1, p.trim.block).box(0, 1, z1, 0, 2, z1, null)
  c.door(0, 1, z1, 'north', 'dark_oak').hang(0, H - 2, z1 - 1, 1)
  // Minarets: square foot, round shaft, two balconies, a pointed cap.
  const M1 = Math.round((H + 14) * tall * Math.max(1, Math.sqrt(s)))
  for (const x of floors > 1 ? [-R - 1, R + 1] : [R + 1]) {
    const z = 2
    c.box(x - 2, 1, z - 2, x + 2, 5, z + 2, p.wall.block).skirt(x - 2, 6, z - 2, x + 2, z + 2, p.trim, 'bottom').box(x - 1, 6, z - 1, x + 1, 6, z + 1, p.wall.block)
    c.cylinder(x, 7, z, 1.2, M1 - 7, p.wall.block)
    for (const y of [Math.round(M1 * 0.6), M1]) {
      c.skirt(x - 2, y, z - 2, x + 2, z + 2, p.trim, 'top').box(x - 1, y, z - 1, x + 1, y, z + 1, p.wall.block)
      c.ring(x - 2, y + 1, z - 2, x + 2, z + 2, 'iron_bars').cylinder(x, y + 1, z, 1.2, 1, p.wall.block)
    }
    c.box(x, M1 + 1, z, x, M1 + 3, z, p.wall.block)
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) c.box(x + dx, M1 + 2, z + dz, x + dx, M1 + 3, z + dz, p.trim.rail)
    for (const [dx, dz] of [[0, -1], [0, 1], [-1, 0], [1, 0]] as const) c.set(x + dx, M1 + 1, z + dz, p.wall.block).set(x + dx, M1 + 2, z + dz, 'lantern')
    c.box(x - 1, M1 + 4, z - 1, x + 1, M1 + 4, z + 1, p.trim.block).box(x - 1, M1 + 5, z - 1, x + 1, M1 + 6, z + 1, p.roof.block).box(x, M1 + 7, z, x, M1 + 9, z, p.roof.block)
    crescent(x, M1 + 10, z)
  }
  // Light, prayer niche, and a fountain in the forecourt.
  // The ceiling is open under the dome, so the lanterns hang from its edge.
  for (const x of [-Math.round(r), Math.round(r)]) for (const z of [cz - 3, cz + 3]) c.set(x, H + 1, z, p.wall.block).hang(x, H, z, 2)
  c.box(-1, 2, z2 - 1, 1, 5, z2 - 1, p.accent.block).box(0, 2, z2 - 1, 0, 4, z2 - 1, 'gold_block')
  path(c, -2, 2, -9, -2, p.base)
  for (const x of [-5, 5]) for (const z of [-3, -7]) c.tree(x, 0, z, 'spruce', 4)
  for (const x of [-3, 3]) c.set(x, 1, 1, p.trim.block).set(x, 2, 1, 'lantern')
}

// ───────────────────────────── By the water ─────────────────────────────

function lighthouse({ c, p, s, tall, floors }: Ctx): void {
  const r = Math.max(3, 4.2 * s)
  const h = Math.round((14 + 5 * floors) * tall * Math.max(0.8, s))
  const cz = Math.round(r) + 2
  // Rock it stands on.
  c.cylinder(0, 0, cz, r + 3, 1, 'stone').cylinder(1, 0, cz - 1, r + 3, 1, p.base.block).cylinder(0, 1, cz, r + 1.6, 1, p.base.block)
  const band = Math.max(4, Math.round(h / 5))
  for (let y = 2; y < h; y++) {
    const here = r - (r * 0.32 * (y - 2)) / h
    const m = Math.floor((y - 2) / band) % 2 ? p.trim : p.wall
    for (const [x, z] of c.disc(here)) if (Math.hypot(x, z) > here - 1.5) c.set(x, y, cz + z, m.block)
  }
  for (let y = 6; y < h - 3; y += band) { const here = Math.round(r - (r * 0.32 * (y - 2)) / h); c.box(0, y, cz - here, 0, y + 1, cz - here, GLASS) }
  const top = r * 0.68
  c.cylinder(0, h, cz, top + 1.6, 1, p.accent.block)
  for (const [x, z] of c.disc(top + 1.6, true)) c.set(x, h + 1, cz + z, 'iron_bars')
  const q = Math.max(1.4, top - 0.8)
  c.cylinder(0, h + 1, cz, q, 4, 'glass', true).cylinder(0, h + 1, cz, 0.4, 3, 'sea_lantern').cylinder(0, h + 1, cz, q, 1, p.accent.block, true)
  c.cylinder(0, h + 5, cz, q + 1, 1, p.accent.block).cone(0, h + 6, cz, q + 0.6, Math.round(q * 1.6) + 1, p.roof.block, false)
  c.set(0, h + 7 + Math.round(q * 1.6), cz, 'lightning_rod[facing=up]')
  const front = cz - Math.round(r)
  for (let y = 2; y <= h; y++) { const here = Math.round(r - (r * 0.32 * h) / h) - 1; c.set(0, y, cz + here, 'ladder[facing=south]').put(0, y, cz + here + 1, p.wall.block) }
  c.box(-1, 2, front - 1, 1, 4, front - 1, p.accent.block).box(0, 2, front - 1, 0, 3, front + 1, null).door(0, 2, front - 1, 'north', 'dark_oak')
  c.box(-1, 1, front - 2, 1, 1, front - 2, stairs(p.base, 'north')).box(-1, 0, front - 2, 1, 0, front - 2, p.base.block).box(-1, 0, front - 3, 1, 0, front - 3, stairs(p.base, 'north'))
  // Keeper's house.
  const x1 = Math.round(r) + 3
  c.box(x1, 0, cz - 3, x1 + 7, 0, cz + 3, p.base.block).walls(x1, 1, cz - 3, x1 + 7, 3, cz + 3, p.wall.block)
  c.gable(x1, 4, cz - 3, x1 + 7, cz + 3, p.roof, { along: 'x', gable: p.wall.block })
  for (const x of [x1 + 2, x1 + 5]) c.box(x, 2, cz - 3, x, 2, cz - 3, GLASS)
  c.box(x1 + 4, 1, cz - 3, x1 + 4, 2, cz - 3, null).door(x1 + 4, 1, cz - 3, 'north', 'spruce').hang(x1 + 4, 3, cz, 0)
  c.box(x1 + 1, 4, cz, x1 + 6, 4, cz, p.floor.block)
  path(c, -1, 1, front - 8, front - 4, p.base)
  for (const x of [-3, 3]) c.post(x, 0, front - 5, 2, 'spruce_fence')
}

function ship({ c, p, s, tall }: Ctx): void {
  // Broadside to the player: the bow points right.
  const L = Math.round(31 * s)
  const B = Math.max(3, Math.round(4 * s))
  const hull = Math.max(4, Math.round(5 * s))
  const x0 = -Math.round(L / 2)
  const beam = (t: number, y: number): number => {
    const plan = t < 0.12 ? 0.75 + t * 2 : t > 0.62 ? Math.sqrt(Math.max(0, 1 - ((t - 0.62) / 0.38) ** 2)) : 1
    return B * plan * (0.45 + 0.55 * Math.sqrt((y + 1) / hull))
  }
  const cz = B + 1
  /** Half the width of the hull there; -1 in front of the stem. */
  const side = (i: number, y: number): number => {
    const depth = hull - 1 - Math.min(y, hull - 1)
    return i / L > 1 - depth * 0.022 ? -1 : Math.round(beam(i / L - depth * 0.02, hull - 1 - depth))
  }
  for (let i = 0; i <= L; i++) {
    const t = i / L
    const sheer = Math.round(1.6 * s * (Math.max(0, t - 0.75) * 4 + Math.max(0, 0.2 - t) * 5))
    for (let y = 0; y < hull + sheer; y++) {
      const w = side(i, y)
      if (w < 0) continue
      const m = y === 0 ? p.base : y === hull - 2 ? p.trim : p.wall
      // Planks reach the narrower ones ahead and below, so the hull has no gaps where it curves.
      const inner = Math.max(0, Math.min(w, side(i + 1, y) + 1, y ? side(i, y - 1) + 1 : w))
      for (const k of [-1, 1]) c.box(x0 + i, y, cz + k * inner, x0 + i, y, cz + k * w, m.block)
      if (y === 0 || i === 0) c.box(x0 + i, y, cz - w, x0 + i, y, cz + w, m.block)
      if (y === hull - 2) c.box(x0 + i, y, cz - w + 1, x0 + i, y, cz + w - 1, p.floor.block)
      if (w === 0) c.set(x0 + i, y, cz, p.trim.block)
    }
    const w = Math.round(beam(t, hull - 1))
    if (i % 2 === 0) for (const z of [-w, w]) c.put(x0 + i, hull + sheer, cz + z, slab(p.trim))
  }
  // Stern castle with windows and a lantern.
  const e = Math.round(L * 0.24)
  const w = Math.round(beam(0.12, hull - 1))
  c.box(x0, hull - 1, cz - w, x0 + e, hull + 2, cz + w, p.wall.block).box(x0 + 1, hull - 1, cz - w + 1, x0 + e - 1, hull + 1, cz + w - 1, null)
  c.box(x0 - 1, hull + 2, cz - w, x0 + e, hull + 2, cz + w, p.trim.block)
  for (let x = x0 + 2; x < x0 + e - 1; x += 2) for (const z of [-w, w]) c.set(x, hull, cz + z, GLASS)
  for (let z = -w + 1; z < w; z += 2) c.set(x0, hull, cz + z, GLASS)
  for (let x = x0 - 1; x <= x0 + e; x++) for (const z of [-w, w]) c.set(x, hull + 3, cz + z, `${p.trim.wood ?? 'dark_oak'}_fence`)
  for (const z of [-w, w]) c.set(x0 - 1, hull + 4, cz + z, 'lantern')
  c.box(x0 + e, hull - 1, cz, x0 + e, hull, cz, null).door(x0 + e, hull - 1, cz, 'west', 'spruce')
  for (let k = 0; k < 4; k++) c.box(x0 + e + 1 + (3 - k), hull - 1, cz + w - 1, x0 + e + 1 + (3 - k), hull - 1 + k, cz + w - 1, stairs(p.trim, 'west'))
  // Masts with sails that belly out towards the bow.
  const masts = L > 24 ? [0.38, 0.7] : [0.5]
  masts.forEach((f, n) => {
    const x = x0 + Math.round(L * f)
    const h = Math.round((n ? 15 : 19) * tall * s)
    c.box(x, hull - 1, cz, x, hull + h, cz, log(p.trim))
    const wide = Math.round(B * (n ? 1.3 : 1.6))
    const [low, high] = [hull + Math.round(h * 0.25), hull + h - 3]
    c.box(x + 1, high + 1, cz - wide, x + 1, high + 1, cz + wide, log(p.trim, 'z')).box(x + 1, low - 1, cz - wide, x + 1, low - 1, cz + wide, log(p.trim, 'z'))
    for (let y = low; y <= high; y++) {
      const belly = Math.round(1.7 * Math.sin((Math.PI * (y - low + 1)) / (high - low + 2)))
      const m = Math.round((y - low) / 3) % 3 === 1 ? p.accent : p.roof
      c.box(x + 1 + belly, y, cz - wide + 1, x + 1 + belly, y, cz + wide - 1, m.block)
    }
    c.box(x - 1, hull + h - 1, cz - 1, x + 1, hull + h - 1, cz + 1, slab(p.trim)).box(x, hull + h + 1, cz, x, hull + h + 2, cz, `${p.trim.wood ?? 'dark_oak'}_fence`)
    c.box(x - 3, hull + h + 2, cz, x - 1, hull + h + 2, cz, p.accent.block)
  })
  const bow = x0 + L
  c.line(bow - 1, hull + 1, cz, bow + Math.round(6 * s), hull + 1 + Math.round(3 * s), cz, log(p.trim, 'x'))
  c.set(x0 + e + 6, hull - 1, cz - 1, 'barrel[facing=up]').set(x0 + e + 7, hull - 1, cz - 1, 'barrel[facing=up]').set(x0 + e + 6, hull, cz - 1, 'lantern')
}

// ───────────────────────────── Figures ─────────────────────────────

const PICTURES: Record<Art, { colors: Record<string, string>; rows: string }> = {
  heart: { colors: { k: 'black', r: 'red', w: 'white', d: 'brown' }, rows: '..kkk...kkk..|.krrrk.krrrk.|krwwrrkrrrrrk|krwrrrrrrrrrk|krrrrrrrrrrrk|krrrrrrrrrrrk|.krrrrrrrrrk.|..krrrrrrrk..|...krrrrrk...|....krrrk....|.....krk.....|......k......' },
  star: { colors: { k: 'black', y: 'yellow', o: 'orange' }, rows: '.......k.......|......kyk......|......kyk......|.....kyyyk.....|kkkkkkyyykkkkkk|kyyyyyyyyyyyyyk|.kyyykyyykyyyk.|..kyykyyykyyk..|...kyyyyyyyk...|...kyyyyyyyk...|..kyyyyoyyyyk..|..kyyookooyyk..|.kyookk.kkooyk.|.kokk.....kkok.|.kk.........kk.' },
  creeper: { colors: { g: 'lime', d: 'green', k: 'black', l: 'white' }, rows: 'gggdgggg|gdgggdgg|gkkggkkg|gkkggkkg|gggkkggd|ggkkkkgg|dgkkkkgg|ggkggkgg' },
  sword: { colors: { k: 'black', b: 'cyan', l: 'light_blue', w: 'white', n: 'brown' }, rows: '.............kkk|............klwk|...........klwbk|..........klwbk.|.........klwbk..|........klwbk...|.......klwbk....|..kk..klwbk.....|..kbkklwbk......|...kbkwbk.......|...kbbkk........|....kbbk........|...knkkbk.......|..knk..kk.......|kknk............|kbk.............|kkk.............' },
  diamond: { colors: { k: 'black', b: 'cyan', l: 'light_blue', w: 'white' }, rows: '...kkkkkkk...|..klwlllbbk..|.klwllllbbbk.|klwllllllbbbk|kkkkkkkkkkkkk|klwllllllbbbk|.klwllllbbbk.|..klwlllbbk..|...klwlbbk...|....klwbk....|.....klk.....|......k......' },
  smile: { colors: { k: 'black', y: 'yellow', o: 'orange', w: 'white', r: 'red' }, rows: '....kkkkk....|..kkyyyyykk..|.kyyyyyyyyyk.|.kyyyyyyyyyk.|kyykkyyykkyyk|kyykkyyykkyyk|kyyyyyyyyyyyk|kyyyyyyyyyyyk|kykyyyyyyykyk|.kykyyyyykyk.|.koykkkkkyok.|..kkoooookk..|....kkkkk....' },
  flower: { colors: { r: 'red', p: 'pink', y: 'yellow', g: 'green', l: 'lime' }, rows: '...rrr.....|..rpppr....|rrrpppprrr.|rppryyrppr.|rppyyyyppr.|rppryyrppr.|rrrpppprrr.|..rpppr....|...rrr.....|....g......|....g..ll..|.ll.g.lgl..|.lglgll....|..llg......|....g......' },
  cat: { colors: { k: 'black', o: 'orange', w: 'white', p: 'pink', g: 'green', b: 'brown' }, rows: 'kk.......kk|kokk...kkok|kpookkkoopk|koobooobook|kooooooooook|kogkoookgok|kogkoookgok|kowwwpwwwok|kbwwkwkwwbk|.kowwwwwok.|..kkkkkkk..' }
}
function pixelArt({ c, p, s, plan }: Ctx): void {
  const picture = PICTURES[plan.art ?? 'heart']
  const rows = picture.rows.split('|')
  const n = Math.max(1, Math.round(1.4 * s))
  const wide = rows[0]!.length * n
  const x0 = -Math.floor(wide / 2)
  c.box(x0 - 1, 0, -1, x0 + wide, 0, 1, p.base.block)
  rows.forEach((row, r) => [...row].forEach((dot, k) => {
    if (dot === '.') return
    const y = (rows.length - 1 - r) * n + 1
    c.box(x0 + k * n, y, 0, x0 + (k + 1) * n - 1, y + n - 1, 0, `${picture.colors[dot]!}_concrete`)
  }))
  for (const x of [x0 - 1, x0 + wide]) c.set(x, 1, -1, 'lantern')
}

function statue({ c, p, s, tall, plan }: Ctx): void {
  const n = Math.max(1, Math.round(1.5 * s))
  const H = Math.max(3, Math.round(3 * s))
  const [w, d] = [6 * n, 4 * n]
  // Pedestal with steps, and a name on it when one was given.
  c.box(-w, 0, -d, w, 0, d, p.accent.block).skirt(-w - 1, 0, -d - 1, w + 1, d + 1, p.accent, 'bottom')
  c.box(-w + 2, 1, -d + 2, w - 2, H, d - 2, p.base.block).skirt(-w + 1, H, -d + 1, w - 1, d - 1, p.accent, 'top').box(-w + 1, H + 1, -d + 1, w - 1, H + 1, d - 1, slab(p.accent))
  const y0 = H + 1
  const b = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, m: Material): void => void c.box(x1 * n, y0 + Math.round(y1 * n * tall), z1 * n, (x2 + 1) * n - 1, y0 + Math.round((y2 + 1) * n * tall) - 1, (z2 + 1) * n - 1, m.block)
  // A guard who stands with a raised sword and a shield.
  b(-2, 0, -1, -1, 4, 0, p.wall); b(0, 0, -1, 1, 4, 0, p.wall)
  b(-2, 5, -1, 1, 9, 0, p.wall); b(-2, 5, -1, 1, 5, 0, p.trim)
  b(-3, 5, -1, -3, 9, 0, p.wall); b(2, 8, -1, 2, 9, 0, p.wall); b(3, 9, -1, 3, 12, 0, p.wall)
  b(-2, 10, -2, 1, 13, 1, p.wall); b(-2, 13, -2, 1, 14, 1, p.trim); b(-1, 15, -1, 0, 15, 0, p.accent)
  b(-2, 12, -2, -2, 12, -2, M.black_concrete!); b(1, 12, -2, 1, 12, -2, M.black_concrete!)
  b(3, 13, -1, 3, 13, -1, p.accent); b(2, 14, -1, 4, 14, -1, p.trim); b(3, 15, -1, 3, 21, -1, M.iron!)
  b(-4, 4, -2, -2, 8, -2, p.trim); b(-3, 5, -2, -3, 7, -2, p.accent)
  if (plan.text) writeText(c, plan.text, 0, 1, -d + 1, 1, M.gold!.block)
  for (const x of [-w, w]) for (const z of [-d, d]) c.box(x, 1, z, x, 1, z, p.accent.rail).set(x, 2, z, 'lantern')
  path(c, -1, 1, -d - 7, -d - 2, p.accent)
}

// ───────────────────────────── Outdoors ─────────────────────────────

function basin(c: Canvas, p: P, x: number, z: number, r: number): void {
  c.cylinder(x, 0, z, r, 1, p.wall.block).cylinder(x, 1, z, r, 1, p.wall.block, true)
  for (const [dx, dz] of c.disc(r - 1)) if (!c.has(x + dx, 1, z + dz)) c.set(x + dx, 1, z + dz, 'water')
  c.box(x, 1, z, x, 4, z, p.trim.block).box(x - 1, 4, z - 1, x + 1, 4, z + 1, p.trim.shapes ? slab(p.trim, 'top') : p.trim.block).set(x, 4, z, p.trim.block).set(x, 5, z, 'water')
}
function fountain({ c, p, s }: Ctx): void {
  const r = Math.max(3, Math.round(5 * s))
  c.cylinder(0, 0, r + 2, r + 2, 1, slab(p.floor))
  basin(c, p, 0, r + 2, r)
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) c.box(dx * (r + 2), 0, r + 2 + dz * (r + 2), dx * (r + 2), 1, r + 2 + dz * (r + 2), p.trim.block).set(dx * (r + 2), 2, r + 2 + dz * (r + 2), 'lantern')
}

function garden({ c, p, s }: Ctx): void {
  const R = Math.max(8, Math.round(12 * s))
  const D = 2 * R
  const fence = p.wall.rail
  // Hedge with stone posts, a gate under an arch.
  for (const [x1, z1, x2, z2] of [[-R, 0, R, 0], [-R, D, R, D], [-R, 0, -R, D], [R, 0, R, D]] as const) c.box(x1, 0, z1, x2, 1, z2, leaf('oak'))
  for (let k = -R; k <= R; k += Math.round(R / 2)) for (const [x, z] of [[k, 0], [k, D], [-R, R + k], [R, R + k]] as const) c.box(x, 0, z, x, 2, z, p.base.block).set(x, 3, z, 'lantern')
  c.box(-2, 0, 0, 2, 3, 0, null)
  for (const x of [-2, 2]) c.box(x, 0, 0, x, 3, 0, log(p.trim))
  c.box(-3, 4, -1, 3, 4, 1, slab(p.trim)).box(-2, 5, 0, 2, 5, 0, leaf('flowering_azalea')).set(0, 3, 0, 'lantern[hanging=true]').set(0, 4, 0, p.trim.block)
  // Paths cross at the fountain.
  path(c, -1, 1, -5, D - 1, p.floor); path(c, -R + 1, R - 1, R - 1, R + 1, p.floor)
  c.cylinder(0, 0, R, 5, 1, slab(p.floor))
  basin(c, { ...p, wall: p.base, trim: p.accent }, 0, R, 3)
  // Four beds with their own flowers, edged with slabs.
  const beds = [['poppy', 'red_tulip'], ['cornflower', 'azure_bluet'], ['dandelion', 'oxeye_daisy'], ['allium', 'pink_tulip']] as const
  let b = 0
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const [x1, x2] = [sx * 5, sx * (R - 3)].sort((a, q) => a - q) as [number, number]
    const [z1, z2] = [R + sz * 5, R + sz * (R - 3)].sort((a, q) => a - q) as [number, number]
    const kinds = beds[b++]!
    for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) {
      if (x === x1 || x === x2 || z === z1 || z === z2) c.put(x, 0, z, slab(p.base))
      else if ((x + z) % 2 === 0) c.put(x, 0, z, kinds[(x * 3 + z) % 4 === 0 ? 1 : 0]!)
    }
    const [tx, tz] = [Math.round((x1 + x2) / 2), Math.round((z1 + z2) / 2)]
    c.tree(tx, 0, tz, b % 2 ? 'cherry' : 'birch', 5)
  }
  // Benches that look at the water.
  for (const sx of [-1, 1]) c.box(sx * 7, 0, R - 4, sx * 7, 0, R - 3, stairs(p.wall, sx < 0 ? 'west' : 'east'))
  // Pergola at the far end.
  for (const x of [-4, 0, 4]) for (const z of [D - 5, D - 2]) if (x) c.box(x, 0, z, x, 3, z, fence)
  c.box(-5, 4, D - 5, 5, 4, D - 5, log(p.trim, 'x')).box(-5, 4, D - 2, 5, 4, D - 2, log(p.trim, 'x'))
  for (let x = -5; x <= 5; x += 2) c.box(x, 5, D - 6, x, 5, D - 1, slab(p.trim))
  for (const x of [-4, 4]) c.set(x, 3, D - 4, null)
  c.set(0, 3, D - 5, 'lantern[hanging=true]').set(-4, 5, D - 5, leaf('azalea')).set(4, 5, D - 2, leaf('azalea'))
}

function pool({ c, p, s }: Ctx): void {
  const [W, D] = [Math.round(7 * s), Math.round(13 * s)]
  // Raised deck: the ground itself is never dug.
  c.box(-W - 4, 0, 0, W + 4, 1, D + 4, p.floor.block).walls(-W - 4, 0, 0, W + 4, 0, D + 4, p.base.block).ring(-W - 4, 1, 0, W + 4, D + 4, p.floor.block)
  c.box(-W - 1, 1, 2, W + 1, 1, D + 2, p.wall.block).box(-W, 0, 3, W, 0, D + 1, p.trim.block).box(-W, 1, 3, W, 1, D + 1, 'water')
  for (let x = -W + 2; x <= W - 2; x += 4) for (const z of [4, D]) c.set(x, 0, z, 'sea_lantern')
  c.box(-3, 0, -2, 3, 0, -2, stairs(p.base, 'north')).box(-3, 0, -1, 3, 0, -1, p.base.block).box(-3, 1, -1, 3, 1, -1, stairs(p.base, 'north'))
  // Sun beds with parasols, on both sides.
  for (const sx of [-1, 1]) for (let z = 5; z <= D - 1; z += 5) {
    const x = sx * (W + 3)
    c.set(x, 2, z, stairs(M.white_wool!.shapes ? p.accent : p.accent, 'north')).set(x, 2, z - 1, slab(p.accent))
    c.box(x, 2, z + 1, x, 4, z + 1, `${p.accent.wood ?? 'spruce'}_fence`).box(x - 1, 5, z, x + 1, 5, z + 2, slab(p.roof)).set(x, 5, z + 1, p.roof.block)
  }
  // Springboard, and a bar at the far end.
  c.box(0, 2, D + 2, 0, 2, D + 3, p.wall.block).box(0, 3, D, 0, 3, D + 3, slab(p.wall))
  for (const x of [-W - 4, W + 4]) for (const z of [0, D + 4]) c.box(x, 2, z, x, 2, z, p.base.block).set(x, 3, z, 'lantern')
  for (const x of [-W - 4, W + 4]) for (let z = 2; z <= D + 2; z += 1) c.set(x, 2, z, z % 4 === 2 ? leaf('oak') : GLASS)
  for (let x = -W - 2; x <= W + 2; x++) if (Math.abs(x) > 1) c.set(x, 2, D + 4, leaf(x % 3 ? 'oak' : 'flowering_azalea'))
  path(c, -1, 1, -8, -3, p.base)
  for (const x of [-W - 7, W + 7]) c.tree(x, 0, 4, 'jungle', 7)
}

function farm({ c, p, s }: Ctx): void {
  const u = (n: number): number => Math.round(n * s)
  // Barn at the back left.
  const [x1, x2, z1, z2] = [-u(12), -u(1), u(9), u(9) + u(12)]
  const mid = (x1 + x2) / 2
  c.box(x1, 0, z1, x2, 0, z2, p.base.block).box(x1 + 1, 0, z1 + 1, x2 - 1, 0, z2 - 1, p.floor.block)
  c.walls(x1, 1, z1, x2, 5, z2, p.wall.block)
  for (const x of [x1, x2]) for (const z of [z1, z2]) c.box(x, 1, z, x, 5, z, p.trim.block)
  c.ring(x1, 6, z1, x2, z2, p.trim.block).box(x1 + 1, 6, z1 + 1, x2 - 1, 6, z2 - 1, p.floor.block)
  c.gable(x1, 7, z1, x2, z2, p.roof, { along: 'z', gable: p.wall.block, trim: p.trim })
  const [dl, dr] = [Math.floor(mid) - 1, Math.ceil(mid) + 1]
  c.box(dl - 1, 1, z1, dr + 1, 5, z1, p.trim.block).box(dl, 1, z1, dr, 4, z1, null)
  c.box(Math.floor(mid), 8, z1, Math.ceil(mid), 9, z1, GLASS)
  for (const z of [z1 + 3, z1 + 7]) for (const x of [x1, x2]) c.box(x, 2, z, x, 3, z, GLASS)
  for (const [x, z, h] of [[x1 + 2, z2 - 2, 2], [x1 + 3, z2 - 2, 3], [x1 + 2, z2 - 3, 1], [x2 - 2, z2 - 2, 2]] as const) c.box(x, 1, z, x, h, z, 'hay_block[axis=y]')
  c.hang(Math.floor(mid), 5, Math.round((z1 + z2) / 2), 1)
  // Silo beside it.
  const sx = x1 - 4
  c.cylinder(sx, 0, z1 + 4, 2.4, 10, p.trim.block, true).cylinder(sx, 4, z1 + 4, 2.4, 1, p.wall.block, true).sphere(sx, 10, z1 + 4, 2.4, p.roof.block, true, 0)
  // Fields: raised beds with water in the middle, so nothing below is dug.
  const crops = ['wheat[age=7]', 'carrots[age=7]', 'potatoes[age=7]', 'wheat[age=5]']
  const [w, d] = [7, 7]
  // A bed and its edge are nine wide, however small the farm is.
  const [near, right, far] = [u(3), Math.max(u(12), u(3) + w + 2), Math.max(u(9) + 1, d + 3)]
  let k = 0
  for (const [bx, bz] of [[near, 1], [near, far], [right, 1], [right, far]] as const) {
    c.ring(bx - 1, 0, bz - 1, bx + w, bz + d, log(p.accent, 'x'))
    c.box(bx, 0, bz, bx + w - 1, 0, bz + d - 1, 'farmland[moisture=7]').box(bx, 1, bz, bx + w - 1, 1, bz + d - 1, crops[k++]!)
    c.box(bx + 3, 0, bz, bx + 3, 0, bz + d - 1, 'water').box(bx + 3, 1, bz, bx + 3, 1, bz + d - 1, null).box(bx + 3, 1, bz + 3, bx + 3, 1, bz + 3, slab(p.accent)).set(bx + 3, 0, bz + 3, log(p.accent))
  }
  // Scarecrow, fence and a gate.
  const [ex, ez] = [right - 1, far - 1]
  c.box(ex, 0, ez, ex, 1, ez, 'oak_fence').set(ex, 2, ez, 'hay_block[axis=y]').set(ex - 1, 2, ez, 'oak_fence').set(ex + 1, 2, ez, 'oak_fence').set(ex, 3, ez, 'jack_o_lantern[facing=south]')
  const [fx1, fx2, fz1, fz2] = [sx - 4, right + 10, -3, Math.max(z2 + 3, far + d + 2)]
  c.ring(fx1, 0, fz1, fx2, fz2, `${p.accent.wood ?? 'oak'}_fence`)
  c.box(-u(6) - 1, 0, fz1, -u(6) + 1, 0, fz1, state(`${p.accent.wood ?? 'oak'}_fence_gate`, { facing: 'north' }))
  for (const x of [-u(6) - 2, -u(6) + 2]) c.box(x, 0, fz1, x, 2, fz1, log(p.accent)).set(x, 3, fz1, 'lantern')
  path(c, dl, dr, fz1 + 1, z1 - 1, M.cobblestone!)
}

function curtain({ c, p, s, tall }: Ctx): void {
  const L = Math.round(16 * s)
  const H = Math.max(3, Math.round(6 * tall))
  c.box(-L, 0, 0, L, 1, 2, p.base.block).box(-L, 2, 0, L, H, 2, p.wall.block).box(-L, H, 0, L, H, 2, p.trim.block)
  battlements(c, -L, H + 1, 0, L, 2, p.wall.block)
  for (let x = -L; x <= L; x += 8) c.box(x, 0, -1, x, H - 1, -1, p.trim.block).set(x, H, -1, stairs(p.trim, 'north'))
  for (let x = -L + 4; x <= L; x += 8) c.set(x, H + 1, 1, 'lantern')
  archway(c, 0, 0, 0, 2, 1, 4, p.trim)
}

const DRAW: Record<Design, (ctx: Ctx) => void> = { house, cottage, castle, tower, bridge, pyramid, pagoda, mosque, lighthouse, ship, statue, pixel_art: pixelArt, garden, pool, farm, fountain, wall: curtain }
const FLOORS: Record<Design, number> = { house: 2, cottage: 1, castle: 1, tower: 2, bridge: 1, pyramid: 1, pagoda: 4, mosque: 2, lighthouse: 2, ship: 1, statue: 1, pixel_art: 1, garden: 1, pool: 1, farm: 1, fountain: 1, wall: 1 }

export function draw(plan: Plan, p: Palette): Canvas {
  const c = new Canvas()
  const { design = 'house' } = plan
  DRAW[design]({ c, p, s: plan.scale, tall: plan.tall, floors: Math.max(1, Math.min(8, plan.floors ?? FLOORS[design])), plan })
  return c
}
export const floorsOf = (plan: Plan): number => plan.floors ?? (plan.design ? FLOORS[plan.design] : 1)
