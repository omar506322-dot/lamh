/** Shapes one looks at: ships, aircraft, vehicles, trees, animals, people, pictures, gardens, rides, machines, and drawings made of other entries. */
import { drawParts, writeText } from '../parts'
import { idOf } from '../blocks'
import { unpack } from '../canvas'
import { leaf, log, M, roofOn, slab, solid, stairs, stamp, woodOf, type Kit, type Material, type State } from './kit'
import { sails } from './buildings'

const listOf = (k: Kit, key: string): string[] => k.word(key, '').split(',').filter(Boolean)

// ───────────────────────────── On the water ─────────────────────────────

/** Stands on the ground on its keel; its side faces the player. */
export function ship(k: Kit): void {
  const { c, p } = k
  const L = k.n('l', 14, 4)
  const W = k.n('w', 3, 1)
  const H = k.n('h', 4, 1)
  const masts = k.raw('masts', 0)
  const more = listOf(k, 'with')
  const cz = W + 1
  const blunt = k.is('bow', 'blunt')
  const wide = (x: number, y: number): number => {
    const t = Math.abs(x) / L
    const bow = blunt ? (t > 0.85 ? 0.7 : 1) : x > 0 ? Math.sqrt(Math.max(0, 1 - t ** 2.4)) : t > 0.9 ? 0.75 : 1
    return Math.round(W * bow * (0.55 + (0.45 * (y + 1)) / H))
  }
  for (let x = -L; x <= L; x++) {
    const lift = more.includes('curl') ? Math.round(Math.max(0, Math.abs(x) / L - 0.7) * 14) : x > L * 0.75 && !blunt ? 1 : 0
    for (let y = 0; y < H + lift; y++) {
      const w = wide(x, Math.min(y, H - 1))
      if (w < 0) continue
      const m = y === H - 1 ? p.trim : y < H * 0.3 ? p.base : p.wall
      if (y === 0 || w === 0) c.box(x, y, cz - w, x, y, cz + w, m.block)
      else { c.set(x, y, cz - w, m.block).set(x, y, cz + w, m.block); if (y === H - 2 || (H < 3 && y === 0)) c.box(x, y, cz - w + 1, x, y, cz + w - 1, solid(p.floor)) }
    }
  }
  for (const x of [-L, L]) { const w = wide(x, H - 1); c.box(x, 0, cz - w, x, H - 1, cz + w, p.wall.block) }
  const deck = H - 1
  for (let i = 0; i < masts; i++) {
    const x = masts === 1 ? 0 : Math.round(-L * 0.55 + (i * L * 1.15) / Math.max(1, masts - 1))
    const h = k.n('mast', 14)
    c.box(x, deck, cz, x, deck + h, cz, log(p.trim))
    const striped = more.includes('stripes')
    for (const [y1, y2, half] of more.includes('onesail') ? [[3, h - 2, W + 2]] as const : [[3, Math.round(h * 0.55), W + 2], [Math.round(h * 0.55) + 2, h - 1, W]] as const) {
      c.box(x, deck + y2 + 1, cz - half, x, deck + y2 + 1, cz + half, log(p.trim, 'z'))
      for (let y = y1; y <= y2; y++) { const out = y === y1 || y === y2 ? 1 : 2; for (let z = -half; z <= half; z++) c.set(x + out, deck + y, cz + z, striped && Math.abs(z) % 2 ? p.accent.block : p.roof.block) }
    }
    if (more.includes('lateen')) for (let q = 1; q < h; q++) c.box(x + 1, deck + q, cz, x + Math.round((h - q) * 0.7), deck + q, cz, p.roof.block)
    c.box(x - 1, deck + h + 1, cz, x - 3, deck + h + 1, cz, p.accent.block).set(x, deck + h + 1, cz, p.accent.block)
  }
  if (more.includes('cabin')) { const [a, b] = [-L + 1, -Math.round(L * 0.5)]; const w = Math.max(1, W - 1); c.walls(a, deck, cz - w, b, deck + 3, cz + w, p.wall.block).box(a - 0, deck + 4, cz - w, b, deck + 4, cz + w, solid(p.floor)).ring(a, deck + 5, cz - w, b, cz + w, p.trim.rail); for (let x = a + 1; x < b; x += 2) for (const z of [cz - w, cz + w]) c.set(x, deck + 2, z, 'glass_pane'); c.box(b, deck, cz, b, deck + 1, cz, null).set(a, deck + 5, cz, solid(p.trim)).set(a, deck + 6, cz, 'lantern') }
  if (more.includes('bridge')) { const x = k.is('bridgeat', 'front') ? Math.round(L * 0.4) : -Math.round(L * 0.6); const t = k.raw('storeys', 3); for (let i = 0; i < t; i++) { const q = Math.max(1, W - 1 - (i > 1 ? 1 : 0)); const e = Math.max(2, 4 - i); c.box(x - e, deck + i * 3, cz - q, x + e, deck + i * 3 + 2, cz + q, M.white_concrete!.block).box(x - e, deck + i * 3 + 1, cz - q, x + e, deck + i * 3 + 1, cz - q, 'light_blue_stained_glass').box(x - e, deck + i * 3 + 1, cz + q, x + e, deck + i * 3 + 1, cz + q, 'light_blue_stained_glass').box(x - e + 1, deck + i * 3 + 1, cz - q + 1, x + e - 1, deck + i * 3 + 1, cz + q - 1, null) } c.box(x, deck + t * 3, cz, x, deck + t * 3 + 4, cz, 'iron_bars') }
  if (more.includes('rows')) { const t = k.raw('storeys', 3); for (let i = 0; i < t; i++) { const e = Math.round(L * (0.75 - i * 0.1)); const q = Math.max(1, W - 1); c.box(-e, deck + i * 3, cz - q, e, deck + i * 3 + 2, cz + q, 'white_concrete').box(-e + 1, deck + i * 3 + 1, cz - q + 1, e - 1, deck + i * 3 + 1, cz + q - 1, null); for (let x = -e + 1; x < e; x += 2) for (const z of [cz - q, cz + q]) c.set(x, deck + i * 3 + 1, z, 'light_blue_stained_glass') } }
  const funnels = k.raw('funnels', 0)
  for (let i = 0; i < funnels; i++) { const x = Math.round(-L * 0.45 + (i * L * 0.9) / Math.max(1, funnels)); const y = deck + (more.includes('rows') ? k.raw('storeys', 3) * 3 : 0); c.cylinder(x, y, cz, 1.3, 5, p.accent.block).cylinder(x, y + 5, cz, 1.3, 1, 'black_concrete') }
  if (more.includes('containers')) { const colors = ['red_concrete', 'blue_concrete', 'orange_concrete', 'green_concrete', 'white_concrete', 'yellow_concrete']; let i = 0; for (let x = -Math.round(L * 0.3); x < L * 0.75; x += 5) for (let z = -W + 1; z < W - 1; z += 3) for (let y = 0; y < 3; y++) c.box(x, deck + y * 2, cz + z, x + 3, deck + y * 2 + 1, cz + z + 1, colors[(i++ * 5) % 6]!) }
  if (more.includes('guns')) for (const q of [-0.1, 0.45]) { const x = Math.round(L * q); c.box(x - 1, deck, cz - 1, x + 1, deck + 1, cz + 1, p.trim.block).box(x + 2, deck + 1, cz, x + 5, deck + 1, cz, 'iron_block') }
  if (more.includes('ports')) for (let x = -Math.round(L * 0.5); x < L * 0.6; x += 3) for (const q of [-1, 1]) { const w = wide(x, H - 3); c.set(x, H - 3, cz + q * (w + 1), 'blackstone').set(x, H - 3, cz + q * w, 'black_concrete') }
  if (more.includes('runway')) { c.box(-L, H, cz - W - 2, L, H, cz + W + 1, 'gray_concrete'); for (let x = -L + 2; x < L - 1; x += 4) c.box(x, H, cz, x + 1, H, cz, 'white_concrete'); c.box(0, H + 1, cz + W, 4, H + 7, cz + W + 1, 'light_gray_concrete').box(0, H + 5, cz + W, 4, H + 5, cz + W, 'light_blue_stained_glass'); for (const x of [-Math.round(L * 0.6), Math.round(L * 0.5)]) c.box(x, H + 1, cz - W, x + 3, H + 1, cz - W, 'iron_block').box(x + 1, H + 1, cz - W - 1, x + 1, H + 1, cz - W + 1, 'iron_block') }
  if (more.includes('sub')) { for (let x = -L; x <= L; x++) { const w = Math.round(wide(x, H - 1) * 0.8); c.box(x, H, cz - w, x, H, cz + w, p.wall.block); if (Math.abs(x) < L * 0.85) c.box(x, H + 1, cz - Math.max(0, w - 1), x, H + 1, cz + Math.max(0, w - 1), p.wall.block) } c.box(-1, H + 2, cz - 1, 3, H + 4, cz + 1, p.trim.block).box(1, H + 5, cz, 1, H + 8, cz, 'iron_bars').box(-L - 1, 1, cz - 2, -L - 1, H + 2, cz + 2, p.accent.block); for (let x = -L + 3; x < L - 2; x += 4) c.set(x, H - 1, cz - wide(x, H - 1), 'sea_lantern') }
  if (more.includes('dragon')) { c.box(L, H, cz, L, H + 6, cz, p.trim.block).box(L, H + 6, cz, L + 2, H + 7, cz, p.trim.block).set(L + 1, H + 8, cz, p.accent.block).box(-L, H, cz, -L, H + 4, cz, p.trim.block) }
  if (more.includes('shields')) for (let x = -Math.round(L * 0.6); x < L * 0.6; x += 2) for (const q of [-1, 1]) c.set(x, H - 1, cz + q * (wide(x, H - 1) + 1), x % 4 ? p.accent.block : 'yellow_concrete')
  if (more.includes('oars')) for (let x = -Math.round(L * 0.5); x < L * 0.5; x += 3) for (const q of [-1, 1]) { const w = wide(x, H - 1); c.line(x, H - 2, cz + q * (w + 1), x, 0, cz + q * (w + 4), 'oak_fence') }
  if (more.includes('pool')) c.box(Math.round(L * 0.5) - 2, deck, cz - 1, Math.round(L * 0.5) + 1, deck, cz + 1, 'light_blue_concrete')
  if (more.includes('gondola')) c.box(-1, deck, cz, 1, deck, cz, p.accent.block)
  if (more.includes('house')) { c.walls(-3, deck, cz - W + 1, 3, deck + 3, cz + W - 1, p.wall.block).box(0, deck, cz - W + 1, 0, deck + 1, cz - W + 1, null); roofOn(k, 'side', -3, deck + 4, cz - W + 1, 3, cz + W - 1) }
  for (const x of [-L + 1, L - 2]) { const w = Math.max(0, wide(x, H - 1)); c.put(x, H + (more.includes('runway') ? 1 : 0), cz - w, 'lantern') }
}

// ───────────────────────────── In the air ─────────────────────────────

export function craft(k: Kit): void {
  const { c, p } = k
  const L = k.n('l', 12, 4)
  const r = k.n('r', 2, 1)
  const kind = k.word('kind', 'jet')
  const y = k.raw('y', r + 2)
  const glass = 'light_blue_stained_glass'
  const body = (x: number, q: number, m: Material): void => { for (const [a, b] of c.disc(q)) c.set(x, y + a, r + 8 + b, m.block) }
  const z = r + 8
  const legs = (...at: number[]): void => { for (const x of at) for (const q of [-1, 1]) c.box(x, 0, z + q * Math.max(1, r - 1), x, y - Math.max(1, r - 1), z + q * Math.max(1, r - 1), 'iron_bars').set(x, 0, z + q * Math.max(1, r - 1), 'black_concrete') }
  switch (kind) {
    case 'rocket': case 'shuttle': {
      const q = r
      const h = L
      const cz = q + 3
      c.cylinder(0, 2, cz, q, h, p.wall.block, q > 2).cylinder(0, 2, cz, q, 1, p.trim.block).cylinder(0, 2 + Math.round(h * 0.35), cz, q, 2, p.accent.block, q > 2).cylinder(0, 2 + Math.round(h * 0.75), cz, q, 1, p.accent.block, q > 2).cone(0, 2 + h, cz, q, q * 2 + 2, p.roof.block)
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) for (let i = 1; i <= q + 1; i++) c.box(dx * (q + i), 0, cz + dz * (q + i), dx * (q + i), Math.max(1, Math.round(h * 0.35) - i * 2), cz + dz * (q + i), p.accent.block)
      c.cylinder(0, 0, cz, Math.max(1, q - 1), 2, 'gray_concrete').box(0, 2 + Math.round(h * 0.6), cz - q, 0, 3 + Math.round(h * 0.6), cz - q, glass)
      if (kind === 'shuttle') { for (const s of [-1, 1]) { const x = s * (2 * q + 1); c.cylinder(x, 0, cz, Math.max(1, q - 1), Math.round(h * 0.8), M.white_concrete!.block).cone(x, Math.round(h * 0.8), cz, Math.max(1, q - 1), 3, p.accent.block) } }
      for (const s of [-1, 1]) c.put(s * (3 * q + 3), 0, 0, solid(p.base)).put(s * (3 * q + 3), 1, 0, 'lantern')
      return
    }
    case 'ufo': { const R = r + 4; c.cylinder(0, y, R, R, 1, p.wall.block).cylinder(0, y + 1, R, R - 1, 1, p.trim.block).cylinder(0, y - 1, R, R - 2, 1, p.trim.block).sphere(0, y + 2, R, R - 3, glass, true, 0); for (const [dx, dz] of c.disc(R, true)) if ((dx * 3 + dz + 400) % 3 === 0) c.set(dx, y, R + dz, 'sea_lantern'); for (const [dx, dz] of [[R - 3, 0], [-R + 3, R - 3 > 2 ? 2 : 0], [0, R - 3]] as const) c.line(dx, y - 1, R + dz, Math.round(dx * 1.3), 0, R + Math.round(dz * 1.3), 'iron_block'); c.box(0, 0, R, 0, y - 2, R, 'lime_stained_glass'); return }
    case 'satellite': c.box(-1, y, 2, 1, y + 3, 4, p.wall.block); for (const q of [-1, 1]) { c.box(q * 2, y + 1, 3, q * 3, y + 1, 3, 'iron_block'); for (let i = 0; i < L; i++) c.box(q * (4 + i), y, 3, q * (4 + i), y + 3, 3, i % 3 === 2 ? 'light_gray_concrete' : p.accent.block) } for (const [x, z2] of c.disc(2)) c.set(x, y - 1, 3 + z2, 'white_concrete'); c.box(0, 0, 3, 0, y - 2, 3, 'iron_block').set(0, y + 4, 3, 'lantern').cylinder(0, 0, 3, 2, 1, solid(p.base)); return
    case 'balloon': { const R = r + 4; c.sphere(0, y + R + 4, R, R, p.wall.block); for (const key of [...c.cells.keys()]) { const [x, yy, zz] = unpack(key); const a = Math.round((Math.atan2(zz - R, x) / Math.PI) * 6 + 12); if (a % 2) c.cells.set(key, p.accent.block); if (yy < y + 6) c.cells.set(key, p.trim.block) } c.walls(-1, 0, R - 1, 1, 1, R + 1, log(M.oak!, 'x')).box(0, 0, R, 0, 0, R, 'oak_planks'); for (const a of [-1, 1]) for (const b of [-1, 1]) c.box(a, 2, R + b, a, y + 4, R + b, 'oak_fence'); c.set(0, 1, R, 'campfire'); return }
    case 'airship': { for (let x = -L; x <= L; x++) { const q = Math.round((r + 2) * Math.sqrt(Math.max(0, 1 - (x / (L + 0.5)) ** 2))); for (const [a, b] of c.disc(q, q > 2)) c.set(x, y + 8 + a, z + b, x % 6 === 0 ? p.trim.block : p.wall.block) } for (const [dy, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) c.box(-L, y + 8, z, -L + 3, y + 8 + dy * (r + 2), z + dz * (r + 2), p.accent.block); c.box(-3, y + 2, z - 1, 4, y + 4, z + 1, p.floor.block).box(-2, y + 3, z - 1, 3, y + 3, z - 1, glass).box(-2, y + 3, z + 1, 3, y + 3, z + 1, glass).box(0, y + 5, z, 0, y + 7, z, log(p.trim)); c.box(0, 0, z, 0, y + 1, z, 'oak_fence').set(1, y + 1, z, 'lantern[hanging=true]'); return }
    case 'heli': for (let x = -2; x <= 3; x++) body(x, x === 3 ? r - 1 : r, x > 1 ? M.glass! : p.wall); c.box(-L, y + 1, z, -3, y + 1, z, p.wall.block).box(-L, y + 1, z, -L, y + 4, z, p.accent.block).box(0, y + r + 1, z, 0, y + r + 2, z, 'iron_block').box(-L + 2, y + r + 2, z, L - 1, y + r + 2, z, slab(M.stone!)).box(0, y + r + 2, z - L + 3, 0, y + r + 2, z + L - 3, slab(M.stone!)); for (const q of [-r, r]) { c.box(-3, 0, z + q, 4, 0, z + q, 'iron_block'); for (const x of [-1, 2]) c.box(x, 1, z + q, x, y - 1, z + q, 'iron_bars') } c.set(0, y - r - 1, z, 'lantern[hanging=true]'); return
  }
  for (let x = -L; x <= L; x++) { const t = x / L; const q = t > 0.8 ? Math.round(r * (1 - (t - 0.8) * 3)) : t < -0.6 ? Math.max(0, Math.round(r * (1 - (-t - 0.6) * 1.6))) : r; body(x, Math.max(0, q), x > L * 0.72 && x < L * 0.85 && q > 1 ? M.black_concrete! : p.wall) }
  if (r > 1) for (let x = -Math.round(L * 0.5); x < L * 0.65; x += 2) for (const q of [-1, 1]) c.set(x, y + 1, z + q * r, glass).set(x, y + 1, z + q * (r - 0), glass)
  const span = k.n('span', Math.round(L * 0.9))
  const swept = k.raw('sweep', 1)
  for (let i = 1; i <= span; i++) for (const q of [-1, 1]) { const x = Math.round(L * 0.15 - i * 0.5 * swept); const chord = Math.max(1, Math.round((L * 0.35) * (1 - (i / span) * 0.6))); const zz = z + q * (r + i); if (zz < 0) continue; c.box(x - chord, y - (k.is('wing', 'high') ? -r : 1), zz, x, y - (k.is('wing', 'high') ? -r : 1), zz, p.trim.block); if (k.is('wing', 'double')) { c.box(x - chord, y + r + 1, zz, x, y + r + 1, zz, p.accent.block); if (i % 4 === 0) c.box(x - 1, y, zz, x - 1, y + r, zz, 'oak_fence') } }
  c.box(-L, y, z, -L + 2, y + r + 3, z, p.accent.block); for (const q of [1, 2, 3]) c.box(-L, y + 1, z - q, -L + 1, y + 1, z + q, p.trim.block)
  if (kind === 'prop') c.box(L + 1, y - 2, z, L + 1, y + 2, z, 'iron_bars').set(L + 1, y, z, p.accent.block).box(-Math.round(L * 0.1), y + r, z, Math.round(L * 0.15), y + r, z, glass)
  if (kind === 'jet') for (const q of [-1, 1]) { const zz = z + q * (r + Math.max(2, Math.round(span * 0.35))); if (zz > 0) c.box(0, y - 2, zz, 3, y - 2, zz, 'light_gray_concrete').set(4, y - 2, zz, 'black_concrete') }
  if (kind === 'fighter') { c.box(Math.round(L * 0.35), y + r + 0, z, Math.round(L * 0.6), y + r, z, glass); for (const q of [-1, 1]) c.box(-L, y, z + q, -L, y + 3, z + q, p.accent.block).box(0, y - 2, z + q * 3, 4, y - 2, z + q * 3, 'white_concrete') }
  legs(-Math.round(L * 0.2), Math.round(L * 0.6))
  c.put(Math.round(L * 0.2), y - r - 1, z, 'lantern[hanging=true]')
}

// ───────────────────────────── On the ground ─────────────────────────────

export function vehicle(k: Kit): void {
  const { c, p } = k
  const L = k.n('l', 6, 3)
  const W = k.n('w', 2, 1)
  const H = k.n('h', 2, 1)
  const kind = k.word('kind', 'car')
  const more = listOf(k, 'with')
  const z1 = 0
  const z2 = 2 * W
  const glass = 'light_blue_stained_glass'
  const wheels = (xs: number[], r = 1): void => { for (const x of xs) for (const z of [z1 - 1, z2 + 1]) { for (const [a, b] of c.disc(r)) c.set(x + a, r + b, z, 'black_concrete'); if (r > 0) c.set(x, r, z, 'light_gray_concrete') } }
  const r = k.raw('tyre', 1)
  const y = r
  const at = (...f: number[]): number[] => f.map((q) => Math.round(L * q))
  const lamps = (x = L): void => { for (const z of [z1, z2]) c.set(x, y + 1, z, 'sea_lantern').set(-L, y + 1, z, 'red_concrete') }
  switch (kind) {
    case 'bus': case 'van': {
      c.box(-L, y, z1, L, y + H + 2, z2, p.wall.block).box(-L + 1, y + 1, z1 + 1, L - 1, y + H + 1, z2 - 1, null).box(-L + 1, y + H, z1, L - 1, y + H + 1, z1, glass).box(-L + 1, y + H, z2, L - 1, y + H + 1, z2, glass).box(L, y + H, z1 + 1, L, y + H + 1, z2 - 1, glass).box(-L, y + 1, z1, L, y + 1, z1, p.accent.block).box(-L, y + 1, z2, L, y + 1, z2, p.accent.block)
      for (let x = -L + 3; x < L; x += 4) for (const z of [z1, z2]) c.box(x, y + H, z, x, y + H + 1, z, p.wall.block)
      if (kind === 'bus' && !more.includes('double')) c.box(L - 2, y + 1, z1, L - 2, y + 2, z1, null)
      if (more.includes('double')) { const q = y + H + 3; c.box(-L, q, z1, L, q + 2, z2, p.wall.block).box(-L + 1, q, z1 + 1, L - 1, q + 1, z2 - 1, null).box(-L + 1, q + 1, z1, L - 1, q + 1, z1, glass).box(-L + 1, q + 1, z2, L - 1, q + 1, z2, glass).box(L, q + 1, z1 + 1, L, q + 1, z2 - 1, glass) }
      c.set(0, y + H + 1, W, 'lantern[hanging=true]'); wheels(at(-0.6, 0.6), r); lamps(); break
    }
    case 'truck': c.box(L - 3, y, z1, L, y + H + 2, z2, p.accent.block).box(L, y + H, z1 + 1, L, y + H + 1, z2 - 1, glass).box(L - 2, y + H, z1, L - 1, y + H + 1, z1, glass).box(L - 2, y + H, z2, L - 1, y + H + 1, z2, glass).box(-L, y, z1, L - 4, y, z2, p.trim.block)
      if (more.includes('tank')) for (let x = -L; x <= L - 5; x++) for (const [a, b] of c.disc(W)) c.set(x, y + 1 + W + a, W + b, p.wall.block)
      else if (more.includes('dump')) c.walls(-L, y + 1, z1, L - 5, y + 3, z2, p.wall.block).box(-L + 1, y + 1, z1 + 1, L - 6, y + 2, z2 - 1, 'cobblestone')
      else if (more.includes('ladder')) { c.box(-L, y + 1, z1, L - 5, y + 2, z2, p.accent.block).line(-L, y + 3, W, L, y + H + 5, W, 'iron_bars').box(-L, y + 2, z1, L - 5, y + 2, z1, 'white_concrete') }
      else if (more.includes('logs')) for (let q = 0; q < 2; q++) for (let z = z1 + q; z <= z2 - q; z++) c.box(-L, y + 1 + q, z, L - 5, y + 1 + q, z, 'oak_log[axis=x]')
      else if (more.includes('mixer')) for (let x = -L; x <= L - 5; x++) for (const [a, b] of c.disc(x < -L + 2 ? 1 : 2)) c.set(x, y + 3 + a, W + b, (x + a + 50) % 4 ? p.wall.block : p.accent.block)
      else if (more.includes('mounted')) c.box(-L, y + 1, z1, L - 5, y + 2, z2, p.wall.block).box(-L + 1, y + 3, W - 1, -L + 3, y + 4, W + 1, p.trim.block).line(-L + 3, y + 4, W, L, y + 9, W, p.wall.block)
      else { c.box(-L, y + 1, z1, L - 5, y + H + 3, z2, p.wall.block); if (more.includes('window')) c.box(-L + 2, y + 2, z1, L - 7, y + 3, z1, null).box(-L + 2, y + 4, z1 - 1, L - 7, y + 4, z1 - 1, slab(p.accent)) }
      wheels(at(-0.7, -0.35, 0.75), r); lamps(); break
    case 'train': {
      const cars = k.raw('cars', 2)
      const long = L + 1
      for (let i = 0; i < cars; i++) {
        const ox = (cars - 1) * long - i * (2 * long)
        const m = i ? p.wall : p.accent
        c.box(ox - L, 1, z1, ox + L, 1, z2, p.trim.block)
        if (!i && more.includes('steam')) { for (let x = ox - 1; x <= ox + L; x++) for (const [a, b] of c.disc(W)) c.set(x, 2 + W + a, W + b, x === ox + L ? p.trim.block : m.block); c.walls(ox - L, 2, z1, ox - 2, 2 * W + 4, z2, m.block).box(ox - L, 2 * W + 5, z1, ox - 2, 2 * W + 5, z2, p.roof.block).box(ox - L + 1, 2 * W + 2, z1, ox - 3, 2 * W + 3, z1, glass).box(ox + L - 1, 2 * W + 3, W, ox + L - 1, 2 * W + 5, W, p.trim.block).set(ox + L - 1, 2 * W + 6, W, 'campfire').box(ox + L + 1, 1, z1, ox + L + 1, 1, z2, p.trim.block) }
        else { c.box(ox - L, 2, z1, ox + L, H + 4, z2, m.block).box(ox - L + 1, 2, z1 + 1, ox + L - 1, H + 3, z2 - 1, null).box(ox - L + 1, H + 2, z1, ox + L - 1, H + 3, z1, glass).box(ox - L + 1, H + 2, z2, ox + L - 1, H + 3, z2, glass).set(ox, H + 3, W, 'lantern[hanging=true]'); for (let x = ox - L + 3; x < ox + L; x += 4) c.box(x, H + 2, z1, x, H + 3, z1, m.block).box(x, H + 2, z2, x, H + 3, z2, m.block); if (!i) c.box(ox + L, H + 2, z1 + 1, ox + L, H + 3, z2 - 1, glass).box(ox + L + 1, 1, z1, ox + L + 1, 3, z2, m.block) }
        for (const x of [ox - L + 1, ox - L + 3, ox + L - 3, ox + L - 1]) for (const z of [z1, z2]) c.set(x, 0, z, 'black_concrete')
      }
      const e = cars * long + 1
      for (let x = -e; x <= e; x++) { c.put(x, 0, z1, 'iron_block').put(x, 0, z2, 'iron_block'); if (x % 2 === 0) for (let z = z1 - 1; z <= z2 + 1; z++) c.put(x, 0, z, slab(M.spruce!)) }
      c.put(e + 1, 0, z1, solid(p.base)).put(e + 1, 1, z1, 'lantern')
      break
    }
    case 'tank': for (const z of [z1 - 1, z2 + 1]) c.box(-L, 0, z, L, 1, z, 'black_concrete').box(-L + 1, 2, z, L - 1, 2, z, p.trim.block); c.box(-L, 1, z1, L, 2, z2, p.wall.block).box(-L + 2, 3, z1, L - 2, 3, z2, p.wall.block).box(-2, 4, W - 1, 2, 5, W + 1, p.accent.block).box(3, 5, W, L + 4, 5, W, p.trim.block).set(0, 6, W, p.trim.block).set(L, 2, z1, 'sea_lantern').set(L, 2, z2, 'sea_lantern'); break
    case 'tractor': c.box(0, 2, W - 1, L, 3, W + 1, p.wall.block).box(-L + 1, 2, W - 1, -1, 3, W + 1, p.wall.block).box(-L + 1, 4, W - 1, -1, 5, W + 1, glass).box(-L + 1, 6, W - 1, -1, 6, W + 1, p.accent.block).box(L - 1, 4, W, L - 1, 6, W, 'iron_bars'); for (const z of [W - 2, W + 2]) { for (const [a, b] of c.disc(2)) c.set(-L + 2 + a, 2 + b, z, 'black_concrete'); c.set(-L + 2, 2, z, p.accent.block); for (const [a, b] of c.disc(1)) c.set(L - 1 + a, 1 + b, z, 'black_concrete'); c.set(L - 1, 1, z, p.accent.block) } if (more.includes('bucket')) c.box(L + 1, 1, W - 2, L + 2, 1, W + 2, p.trim.block).box(L + 2, 2, W - 2, L + 2, 2, W + 2, p.trim.block); if (more.includes('arm')) c.line(-L, 3, W, -L - 4, 8, W, p.wall.block, 1).line(-L - 4, 8, W, -L - 7, 3, W, p.wall.block).box(-L - 8, 2, W - 1, -L - 7, 2, W + 1, p.trim.block); if (more.includes('reel')) c.box(L + 1, 1, W - 3, L + 2, 2, W + 3, 'red_concrete'); c.set(0, 4, W, 'lantern'); break
    case 'bike': for (const x of [-L, L]) { for (const [a, b] of c.disc(k.raw('tyre', 2), true)) c.set(x + a, k.raw('tyre', 2) + b, 0, 'black_concrete'); c.set(x, k.raw('tyre', 2), 0, 'light_gray_concrete') } c.line(-L, k.raw('tyre', 2), 0, 0, k.raw('tyre', 2) + 3, 0, p.wall.block).line(0, k.raw('tyre', 2) + 3, 0, L, k.raw('tyre', 2), 0, p.wall.block).line(-L, k.raw('tyre', 2), 0, L, k.raw('tyre', 2), 0, p.wall.block).box(-2, k.raw('tyre', 2) + 4, 0, 0, k.raw('tyre', 2) + 4, 0, p.accent.block).box(L - 1, k.raw('tyre', 2) + 3, 0, L - 1, k.raw('tyre', 2) + 5, 0, 'iron_block').box(L - 1, k.raw('tyre', 2) + 5, -1, L - 1, k.raw('tyre', 2) + 5, 1, 'iron_bars'); if (more.includes('motor')) c.box(-2, k.raw('tyre', 2), 0, 2, k.raw('tyre', 2) + 2, 0, p.trim.block).set(L, k.raw('tyre', 2) + 3, 0, 'sea_lantern'); break
    case 'cart': for (const z of [z1 - 1, z2 + 1]) for (const x of k.raw('axles', 2) === 1 ? [0] : [-L + 1, L - 1]) { for (const [a, b] of c.disc(2, true)) c.set(x + a, 2 + b, z, p.trim.block); c.set(x, 2, z, p.accent.block).set(x, 3, z, p.trim.rail).set(x, 1, z, p.trim.rail) } c.box(-L, 2, z1, L, 2, z2, p.floor.block).walls(-L, 3, z1, L, 3, z2, p.wall.block); if (more.includes('roof')) { c.walls(-L, 3, z1, L, 6, z2, p.wall.block).box(-L + 2, 4, z1, L - 2, 5, z1, glass).box(-L + 2, 4, z2, L - 2, 5, z2, glass); roofOn(k, 'barrel', -L, 7, z1, L, z2) } if (more.includes('cover')) for (let z = z1; z <= z2; z++) { const q = Math.round(Math.sqrt(Math.max(0, (W + 0.4) ** 2 - (z - W) ** 2))); c.box(-L, 3 + q, z, L, 4 + q, z, 'white_wool') } if (more.includes('hay')) c.box(-L + 1, 3, z1 + 1, L - 1, 4, z2 - 1, 'hay_block[axis=y]'); c.box(L + 1, 2, W, L + 4, 2, W, p.trim.rail).set(L, 4, z1, 'lantern'); break
    default: {
      // Cars: bonnet, cabin, boot.
      c.box(-L, y, z1, L, y + 1, z2, p.wall.block)
      const [a, b] = more.includes('pickup') ? at(-0.1, 0.45) : more.includes('long') ? at(-0.95, 0.4) : at(-0.6, 0.35)
      c.box(a!, y + 2, z1, b!, y + 1 + H, z2, glass).box(a!, y + 2 + H, z1, b!, y + 2 + H, z2, more.includes('open') ? null : p.roof.block)
      if (more.includes('open')) c.box(a!, y + 2, z1, b! - 1, y + 1 + H, z2, null).box(a! + 1, y + 2, z1 + 1, a! + 1, y + 2, z2 - 1, p.accent.block)
      else for (const x of [a!, b!]) for (const z of [z1, z2]) c.box(x, y + 2, z, x, y + 1 + H, z, p.wall.block)
      if (more.includes('pickup')) c.box(-L + 1, y + 1, z1 + 1, a! - 1, y + 1, z2 - 1, null).walls(-L, y + 2, z1, a! - 1, y + 2, z2, p.wall.block).box(-L + 1, y + 2, z1 + 1, a! - 2, y + 2, z2 - 1, null)
      if (more.includes('stripe')) c.box(-L, y + 1, W, L, y + 1, W, p.accent.block)
      if (more.includes('siren')) c.set(0 + Math.round((a! + b!) / 2), y + 3 + H, W - 1, 'red_concrete').set(Math.round((a! + b!) / 2), y + 3 + H, W + 1, 'blue_concrete').set(Math.round((a! + b!) / 2), y + 3 + H, W, 'sea_lantern')
      if (more.includes('taxi')) c.box(Math.round((a! + b!) / 2), y + 3 + H, W - 1, Math.round((a! + b!) / 2), y + 3 + H, W + 1, 'glowstone')
      if (more.includes('sides')) for (const z of [z1, z2]) c.box(-L + 1, y + 1, z, L - 1, y + 1, z, p.accent.block)
      if (more.includes('wing')) { for (const z of [z1, z2]) c.set(-L, y + 2, z, p.trim.block); c.box(-L, y + 3, z1 - 1, -L, y + 3, z2 + 1, p.accent.block).box(L + 1, y, z1 - 1, L + 1, y, z2 + 1, p.accent.block) }
      if (more.includes('spare')) c.box(-L - 1, y + 1, W - 1, -L - 1, y + 2, W, 'black_concrete')
      wheels(at(-0.65, 0.65), r)
      lamps()
    }
  }
}

// ───────────────────────────── Nature ─────────────────────────────

export function plant(k: Kit): void {
  const { c, p } = k
  const h = k.n('h', 10, 2)
  const r = k.n('r', 4, 1)
  const kind = k.word('kind', 'round')
  const t = k.raw('t', 0)
  const green = k.word('leaf', 'oak').includes('_') && !/^(dark_oak|pale_oak|flowering_azalea)$/.test(k.word('leaf', 'oak')) ? k.word('leaf', 'oak') : leaf(k.word('leaf', 'oak'))
  const trunk = log(M[k.word('trunk', 'oak')] ?? p.trim)
  const cz = r + 1
  const more = listOf(k, 'with')
  const stem = (top: number): void => { for (let y = 0; y <= top; y++) { const q = t + (y < 2 && t ? 1 : 0); c.cylinder(0, y, cz, q, 1, trunk) } }
  const blob = (x: number, y: number, z: number, q: number, squash = 0.8): void => { c.sphere(x, y, z, q, green, q > 3, -Infinity, squash) }
  switch (kind) {
    case 'pine': stem(h); for (let y = Math.round(h * 0.2), i = 0; y <= h + 1; y++, i++) { const q = Math.max(0, (r * (h + 1 - y)) / (h * 0.8)) * (i % 3 === 0 ? 1 : i % 3 === 1 ? 0.75 : 0.5); for (const [x, z] of c.disc(q)) c.put(x, y, cz + z, green) } break
    case 'palm': { let [x, y] = [0, 0]; for (; y <= h; y++) { x = Math.round(Math.sin((y / h) * 1.2) * 2); c.set(x, y, cz, trunk).put(x, y - 1, cz, trunk) } for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]] as const) for (let i = 0; i <= r; i++) c.set(Math.round(x + dx * i), h + 1 - Math.round((i / r) ** 2 * 2), Math.round(cz + dz * i), green); c.set(x + 1, h - 0, cz, 'brown_concrete'); break }
    case 'willow': stem(h - 1); blob(0, h, cz, r, 0.55); for (const [x, z] of c.disc(r, true)) c.box(x, h - 2 - ((x * 3 + z * 5 + 300) % 4), cz + z, x, h, cz + z, green); break
    case 'cactus': c.cylinder(0, 0, cz, Math.max(1, t), h, 'green_concrete'); for (const [q, y] of [[-1, 0.45], [1, 0.6]] as const) { const e = Math.round(h * y); c.box(q * (t + 1), e, cz, q * (t + 3), e, cz, 'green_concrete').box(q * (t + 3), e, cz, q * (t + 3), e + Math.round(h * 0.25), cz, 'green_concrete').set(q * (t + 3), e + Math.round(h * 0.25) + 1, cz, 'pink_concrete') } c.set(0, h, cz, 'pink_concrete'); break
    case 'mushroom': { c.cylinder(0, 0, cz, Math.max(1, t), h, 'mushroom_stem'); const cap = p.roof.block; c.sphere(0, h, cz, r, cap, r > 4, 0, 0.75); if (r > 4) c.cylinder(0, h, cz, r, 1, 'mushroom_stem'); for (const key of [...c.cells.keys()]) { const [x, y, z] = unpack(key); if (c.cells.get(key) === cap && (x * 7 + y * 11 + (z - cz) * 5 + 900) % 13 === 0) c.cells.set(key, p.accent.block) } break }
    case 'flower': c.box(0, 0, cz, 0, h, cz, 'green_concrete').box(1, Math.round(h * 0.4), cz, 2, Math.round(h * 0.4) + 1, cz, 'lime_concrete').box(-2, Math.round(h * 0.55), cz, -1, Math.round(h * 0.55) + 1, cz, 'lime_concrete'); for (const [x, y] of c.disc(r)) { const a = Math.round((Math.atan2(y, x) / Math.PI) * 4 + 8); if (Math.hypot(x, y) < r * 0.45) c.box(x, h + r + y, cz - 1, x, h + r + y, cz, p.accent.block); else if (k.is('petals', 'full') || a % 2 || Math.hypot(x, y) < r * 0.8) c.set(x, h + r + y, cz, p.wall.block) } break
    case 'bonsai': c.ring(-3, 0, cz - 2, 3, cz + 2, p.base.block).box(-2, 0, cz - 1, 2, 0, cz + 1, 'dirt').line(0, 1, cz, -2, 4, cz, trunk).line(-2, 4, cz, 2, 8, cz, trunk); for (const [x, y, q] of [[-4, 5, 2], [3, 9, 3], [-1, 12, 2]] as const) { c.cylinder(x, y, cz, q, 2, green); c.line(x > 0 ? 2 : -2, Math.min(y, 8), cz, x, y, cz, trunk) } break
    case 'dead': stem(h); for (const [a, y, l] of [[0, 0.5, 5], [2, 0.62, 5], [4, 0.75, 4], [1, 0.88, 3], [3, 1, 3]] as const) c.line(0, Math.round(h * y), cz, Math.round(Math.cos(a * 1.3) * l), Math.round(h * y) + l - 1, cz + Math.round(Math.sin(a * 1.3) * Math.min(l, r)), trunk); break
    case 'arbor': for (const q of [-r, r]) c.box(q, 0, cz, q, h, cz, trunk).sphere(q, h, cz, 2, green, false); for (let x = -r; x <= r; x++) c.set(x, h + Math.round(Math.sqrt(Math.max(0, r * r - x * x)) * 0.5), cz, green).set(x, h + 1 + Math.round(Math.sqrt(Math.max(0, r * r - x * x)) * 0.5), cz, green); break
    default: stem(h); blob(0, h + Math.round(r * 0.3), cz, r); if (r > 3) { for (const [x, z, y] of [[-r, 0, -1], [r, 1, 0], [0, r - 1, -2], [1, -r + 1, 0]] as const) { c.line(0, h - 3, cz, x, h + y, cz + z, trunk); blob(x, h + y + 1, cz + z, Math.max(2, r * 0.55)) } }
  }
  if (t > 0 && /round|dead|willow/.test(kind)) for (const [x, z] of [[-1, 0], [1, 0], [0, 1], [1, 1], [-1, -1]] as const) c.put(x * (t + 2), 0, cz + z * (t + 2), trunk)
  if (more.includes('lights')) for (const key of [...c.cells.keys()]) { const [x, y, z] = unpack(key); if (/_leaves/.test(c.cells.get(key)!) && (x * 5 + y * 3 + z * 7 + 900) % 9 === 0) c.cells.set(key, ['red_concrete', 'glowstone', 'blue_concrete', 'gold_block', 'sea_lantern'][(x + y + z + 900) % 5]!) }
  if (more.includes('star')) c.box(0, h + 2, cz, 0, h + 4, cz, 'gold_block').box(-1, h + 3, cz, 1, h + 3, cz, 'gold_block')
  if (more.includes('fruit')) for (const key of [...c.cells.keys()]) { const [x, y, z] = unpack(key); if (/_leaves/.test(c.cells.get(key)!) && (x * 5 + y * 7 + z * 3 + 900) % 8 === 0) c.cells.set(key, p.accent.block) }
  if (more.includes('swing')) { c.box(r - 1, 1, cz - 1, r - 1, h - 2, cz - 1, 'iron_chain[axis=y]').set(r - 1, 1, cz - 1, solid(M.oak!)) }
  if (more.includes('house')) { const y = Math.round(h * 0.55); c.box(-4, y, cz - 4, 4, y, cz + 4, solid(p.floor)).ring(-4, y + 1, cz - 4, 4, cz + 4, `${woodOf(p)}_fence`).walls(-3, y + 1, cz - 2, 3, y + 3, cz + 3, p.wall.block); for (const x of [-3, 3]) c.box(x, y + 2, cz, x, y + 2, cz + 1, 'glass_pane'); c.box(-2, y + 1, cz - 2, -2, y + 2, cz - 2, null).door(-2, y + 1, cz - 2, 'north', woodOf(p)).set(2, y + 2, cz - 2, 'glass_pane'); roofOn(k, 'hip', -3, y + 4, cz - 2, 3, cz + 3); stemAgain(h); c.box(4, 0, cz - 4, 4, y + 1, cz - 4, log(p.trim)).box(4, 0, cz - 5, 4, y, cz - 5, 'ladder[facing=south]').set(-4, y + 2, cz - 4, 'lantern') }
  if (more.includes('door')) c.box(0, 0, cz - t - 1, 0, 1, cz, null).set(0, 2, cz - t - 1, 'lantern')
  function stemAgain(top: number): void { for (let y = 0; y <= top; y++) c.cylinder(0, y, cz, t, 1, trunk) }
}

// ───────────────────────────── Animals and people ─────────────────────────────

/** An animal on four legs, seen from its side, with the head to the right. Every number is in blocks. */
export function animal(k: Kit): void {
  const { c, p } = k
  const [L, W, H] = [k.n('l', 8, 3), k.n('w', 1, 0), k.n('h', 4, 1)]
  const leg = k.n('leg', 4, 1)
  const [nx, ny] = [k.n('neck', 1, 0), k.raw('lift', 2)]
  const head = k.n('head', 3, 1)
  const more = listOf(k, 'with')
  const fur = p.wall.block
  const cz = W + 2
  const top = leg + H - 1
  const thick = W > 1 ? 1 : 0
  for (const x of [0, L - 1 - thick]) for (const q of [-1, 1]) { const z = cz + q * W; c.box(x, 0, z, x + thick, leg - 1, W > 1 ? z - q * 1 : z, fur).box(x, 0, z, x + thick, 0, W > 1 ? z - q * 1 : z, p.base.block) }
  c.box(0, leg, cz - W, L - 1, top, cz + W, fur).box(1, leg, cz - W, L - 2, leg, cz + W, p.floor.block)
  // Neck and head.
  const rise = Math.round(ny * k.s)
  c.line(L - 1, top - 1, cz, L - 1 + nx, top + rise, cz, fur, Math.max(1, Math.min(3, W)))
  const hw = Math.max(1, Math.round(head / 2) - 1 + (head > 3 ? 1 : 0))
  const [hx, hy] = [L - 1 + nx, top + rise]
  c.box(hx, hy, cz - hw, hx + head - 1, hy + head - 1, cz + hw, fur)
  const snout = k.n('snout', 1, 0)
  if (k.raw('snout', 1)) c.box(hx + head, hy, cz - Math.max(0, hw - 1), hx + head - 1 + snout, hy + Math.max(0, Math.round(head / 2) - 1), cz + Math.max(0, hw - 1), p.floor.block).set(hx + head - 1 + snout, hy + Math.max(0, Math.round(head / 2) - 1), cz, p.trim.block)
  const eye = hy + Math.max(1, Math.round(head * 0.6))
  for (const q of [-1, 1]) c.set(hx + head - 2 + (head < 3 ? 1 : 0), Math.min(hy + head - 1, eye), cz + q * hw, 'black_concrete')
  const crown = hy + head
  const ear = k.word('ear', 'small')
  for (const q of [-1, 1]) {
    const z = cz + q * hw
    if (ear === 'small') c.set(hx, crown, z, p.trim.block)
    if (ear === 'long') c.box(hx, crown, z, hx, crown + Math.max(2, Math.round(head * 0.9)), z, p.trim.block)
    if (ear === 'big') c.box(hx - 1, hy, z + q, hx + 1, crown, z + q * 2, p.trim.block)
    if (ear === 'flop') c.box(hx, hy + 1, z + q, hx, hy + head - 1, z + q, p.trim.block)
    if (more.includes('horns')) c.box(hx + 1, crown, z, hx + 1, crown + 1, z, p.accent.block).set(hx + 1, crown + 1, z + q, p.accent.block)
    if (more.includes('antlers')) c.box(hx, crown, z, hx, crown + 3, z, p.accent.block).box(hx - 1, crown + 2, z + q, hx + 1, crown + 2, z + q, p.accent.block).set(hx + 1, crown + 3, z + q, p.accent.block).set(hx - 1, crown + 4, z, p.accent.block).set(hx, crown + 4, z, p.accent.block)
  }
  if (more.includes('horn')) c.line(hx + head - 1, crown, cz, hx + head + 1, crown + 3, cz, p.accent.block)
  if (more.includes('nosehorn')) c.box(hx + head - 1 + snout, hy + Math.round(head / 2), cz, hx + head - 1 + snout, hy + Math.round(head / 2) + 2, cz, p.accent.block)
  if (more.includes('mane')) { for (const [a, b] of c.disc(hw + 2)) c.put(hx - 1, hy + Math.round(head / 2) + a, cz + b, p.accent.block).put(hx, hy + Math.round(head / 2) + a, cz + b, p.accent.block) }
  if (more.includes('crest')) for (let i = 0; i <= nx + 2; i++) c.put(L - 2 + i, top + 1 + Math.round((i / (nx + 2)) * (rise + head)), cz, p.accent.block)
  if (more.includes('trunk')) c.line(hx + head, hy + 1, cz, hx + head + 1, Math.max(0, leg - 2), cz, fur, 1).set(hx + head + 2, Math.max(0, leg - 2), cz, fur)
  if (more.includes('tusks')) for (const q of [-1, 1]) c.box(hx + head, hy, cz + q * hw, hx + head + 2, hy, cz + q * hw, 'quartz_block')
  const hump = k.raw('humps', 0)
  for (let i = 0; i < hump; i++) { const x = Math.round(((i + 1) * L) / (hump + 1)); c.box(x - 1, top + 1, cz - Math.max(0, W - 1), x + 1, top + 1, cz + Math.max(0, W - 1), fur).box(x, top + 2, cz, x, top + 2, cz, fur) }
  const tail = k.word('tail', 'down')
  if (tail === 'down') c.line(-1, top, cz, -2, Math.max(1, leg - 1), cz, p.trim.block)
  if (tail === 'up') c.line(-1, top, cz, -2, top + Math.max(2, H), cz, fur).set(-2, top + Math.max(2, H) + 1, cz, p.trim.block)
  if (tail === 'curl') c.box(-1, top, cz, -1, top + 1, cz, p.accent.block)
  if (tail === 'puff') c.box(-2, top - 1, cz - 1, -1, top, cz + 1, p.floor.block)
  if (tail === 'bush') c.line(-1, top, cz, -4, top + 2, cz, fur, 2).set(-5, top + 2, cz, p.floor.block)
  if (tail === 'long') c.line(-1, top, cz, -Math.round(L * 0.8), 1, cz, fur, Math.max(1, W))
  const coat = k.word('coat', '')
  for (const [key, s] of [...c.cells]) {
    const [x, y, z] = unpack(key)
    if (s !== fur) continue
    if (coat === 'stripes' && (x + Math.floor(y / 3) + 60) % 3 === 0) c.cells.set(key, p.accent.block)
    if (coat === 'spots' && (x * 5 + y * 7 + z * 3 + 600) % 7 === 0) c.cells.set(key, p.accent.block)
    if (coat === 'patches' && Math.sin(x * 0.9 + y * 0.6) + Math.cos(z * 1.1 + y * 0.5) > 0.9) c.cells.set(key, p.accent.block)
    if (coat === 'halves' && (x < L * 0.25 || (x > L * 0.72 && y < top))) c.cells.set(key, p.accent.block)
  }
  if (more.includes('wool')) c.box(0, top + 1, cz - W, L - 1, top + 1, cz + W, fur).box(-1, leg + 1, cz - W, -1, top, cz + W, fur).box(1, leg + 1, cz - W - 1, L - 2, top, cz - W - 1, fur).box(1, leg + 1, cz + W + 1, L - 2, top, cz + W + 1, fur)
  if (more.includes('shell')) c.sphere(Math.round((L - 1) / 2), leg + 1, cz, Math.max(3, Math.round(L * 0.55)), p.accent.block, true, 0, 0.7)
  if (more.includes('spines')) for (let x = 0; x < L; x++) c.box(x, top + 1, cz, x, top + 1 + (x % 2) + Math.round(Math.sin((x / L) * Math.PI) * 2), cz, p.accent.block)
  if (more.includes('wings')) wings(k, Math.round(L * 0.6), top + 1, cz, k.n('span', 9))
  if (more.includes('saddle')) c.box(Math.round(L * 0.35), top + 1, cz - W, Math.round(L * 0.6), top + 1, cz + W, slab(p.accent))
  if (k.is('stand', 'yes')) plinth(k, -2, L + nx + head, 2 * cz)
  function wings(kk: Kit, x: number, y: number, z: number, span: number): void { for (const q of [-1, 1]) for (let i = 1; i <= span; i++) { const h = y + Math.round(Math.sin((i / span) * 2) * span * 0.5); kk.c.box(x - Math.round((span - i) * 0.5) - 1, h, z + q * i, x + 1, h, z + q * i, i % 3 === 0 ? p.trim.block : p.accent.block) } }
}
function plinth(k: Kit, x1: number, x2: number, z2: number): void {
  const old = new Map(k.c.cells)
  k.c.cells.clear()
  k.c.box(x1 - 1, 0, 0, x2 + 1, 0, z2, k.p.base.block).box(x1, 1, 1, x2, 1, z2 - 1, solid(k.p.base))
  for (const [key, s] of old) { const [x, y, z] = unpack(key); k.c.set(x, y + 2, z, s) }
}

/** Animals without four legs, drawn from balls and lines. */
export function creature(k: Kit): void {
  const { c, p } = k
  const r = k.n('r', 3, 1)
  const kind = k.word('kind', 'bird')
  const [body, belly, dark, mark] = [p.wall.block, p.floor.block, p.trim.block, p.accent.block]
  const cz = r + 3
  switch (kind) {
    case 'bird': case 'penguin': case 'owl': {
      const tall = k.raw('long', 1.3)
      const legs = k.raw('leg', 2)
      const y = legs + Math.round(r * tall)
      c.sphere(0, y, cz, r, body, false, -Infinity, tall); for (const key of [...c.cells.keys()]) { const [x, yy, z] = unpack(key); if (z < cz - r * 0.55 && Math.abs(x) < r * 0.75 && yy < y + r * tall * 0.75) c.cells.set(key, belly) }
      const neck = k.raw('neck', 0)
      if (neck) c.box(0, y + Math.round(r * tall), cz - 1, 0, y + Math.round(r * tall) + neck, cz - 1, body)
      const hy = y + Math.round(r * tall) + neck + 1
      const q = Math.max(1, Math.round(r * 0.6))
      c.box(-q, hy - 1, cz - 1 - q, q, hy + 2 * q - 1, cz - 1 + q, body)
      const front = cz - 2 - q
      for (const s of [-1, 1]) c.set(s * Math.max(1, q - (kind === 'owl' ? 0 : 0)), hy + q, front + 1, kind === 'owl' ? 'yellow_concrete' : 'black_concrete').box(s * (r + 1), y - r + 1, cz - 1, s * (r + 1), y + r - 1, cz + 1, dark).box(s * Math.max(1, r - 1), 0, cz - 1, s * Math.max(1, r - 1), legs, cz - 1, mark).set(s * Math.max(1, r - 1), 0, cz - 2, mark)
      c.box(0, hy + q - 1, front, 0, hy + q - 1, front, mark)
      if (k.is('beak', 'long')) c.box(0, hy + q - 1, front - 2, 0, hy + q - 1, front, mark)
      if (k.is('crest', 'yes')) c.box(0, hy + 2 * q, cz - 1 - q, 0, hy + 2 * q + 1, cz - 1 + q, 'red_concrete')
      if (k.is('tail', 'fan')) for (let a = -6; a <= 6; a++) for (let i = 2; i < r * 3; i++) c.put(Math.round(Math.sin(a / 5) * i), y + Math.round(Math.cos(a / 5) * i) - 1, cz + r + 1, i % 3 === 2 ? mark : dark)
      else c.box(-1, y - 1, cz + r, 1, y, cz + r + 2, dark)
      if (kind === 'owl') for (const s of [-1, 1]) c.set(s * q, hy + 2 * q, cz - 1, dark)
      if (k.is('fly', 'yes')) for (const s of [-1, 1]) for (let i = 1; i <= r * 3; i++) c.box(s * (r + i), y + Math.round(i * 0.5), cz - 1, s * (r + i), y + Math.round(i * 0.5), cz + 2, i % 4 === 3 ? dark : body)
      break
    }
    case 'fish': case 'whale': case 'shark': case 'dolphin': {
      const L = k.n('l', 8, 3)
      const y = r + 3
      for (let x = -L; x <= L; x++) { const q = Math.round(r * Math.sqrt(Math.max(0, 1 - (x / (L + 0.3)) ** 2)) * (x < 0 ? 0.75 + 0.25 * (1 + x / L) : 1)); for (const [a, b] of c.disc(q, q > 2)) c.set(x, y + a, cz + b, a < -q * 0.3 ? belly : kind === 'fish' && (x + 50) % 4 === 0 ? mark : body) }
      const flat = kind === 'whale' || kind === 'dolphin'
      for (let i = 1; i <= r + 1; i++) for (const s of [-1, 1]) flat ? c.box(-L - i, y, cz + s * i, -L - i + 1, y, cz + s * i, body) : c.box(-L - i, y + s * i, cz, -L - i + 1, y + s * i, cz, dark)
      c.set(-L - 1, y, cz, body)
      if (kind !== 'whale') for (let i = 0; i < r + 1; i++) c.box(-i, y + r + i, cz, 1 - Math.round(i / 2), y + r + i, cz, kind === 'fish' ? dark : body)
      for (const s of [-1, 1]) c.set(Math.round(L * 0.65), y + 1, cz + s * Math.max(1, Math.round(r * 0.75)), 'black_concrete').box(0, y - 1, cz + s * (r + 1), 2, y - 1, cz + s * (r + 2), dark)
      if (kind === 'shark') c.box(Math.round(L * 0.6), y - 2, cz - 1, Math.round(L * 0.8), y - 2, cz + 1, 'quartz_block')
      if (kind === 'whale') { c.box(Math.round(L * 0.3), y + r + 1, cz, Math.round(L * 0.3), y + r + 4, cz, 'light_blue_stained_glass'); for (const s of [-1, 1]) c.set(Math.round(L * 0.3) + s, y + r + 4, cz, 'light_blue_stained_glass') }
      for (const x of [-Math.round(L * 0.4), Math.round(L * 0.4)]) c.box(x, 0, cz, x, y - r, cz, 'light_blue_stained_glass').cylinder(x, 0, cz, 1, 1, solid(p.base))
      break
    }
    case 'snake': { const L = k.n('l', 16, 8); for (let i = 0; i <= L * 2; i++) { const x = -L + i; const z = cz + Math.round(Math.sin(i / 2.6) * r); c.box(x, 0, z, x + (i % 2), 1, z + 1, (i % 6) < 3 ? body : mark) } const z = cz + Math.round(Math.sin((L * 2) / 2.6) * r); c.box(L, 0, z, L + 1, 5, z + 1, body).box(L, 5, z - 1, L + 3, 7, z + 2, body).set(L + 3, 6, z - 1, 'black_concrete').set(L + 3, 6, z + 2, 'black_concrete').box(L + 4, 5, z, L + 6, 5, z, 'red_concrete'); break }
    case 'spider': case 'crab': case 'scorpion': { const y = k.raw('leg', 3); c.sphere(0, y, cz + r + 1, r, body, r > 3, -Infinity, 0.7).sphere(0, y, cz - 1, Math.max(1, r - 1), body, false, -Infinity, 0.8); for (const s of [-1, 1]) { for (let i = 0; i < 4; i++) { const z = cz - 1 + i * Math.max(1, Math.round(r * 0.8)); c.line(s * Math.max(1, r - 1), y, z, s * (r + 3), y + 2, z + (i - 1.5) * 1.5, dark).line(s * (r + 3), y + 2, z + (i - 1.5) * 1.5, s * (r + 5), 0, z + (i - 1.5) * 2.5, dark) } c.set(s, y + 1, cz - 1 - Math.max(1, r - 1), mark); if (kind !== 'spider') c.line(s * r, y, cz - 2, s * (r + 2), y, cz - 5, body).box(s * (r + 1), y, cz - 7, s * (r + 3), y + 1, cz - 5, mark) } if (kind === 'scorpion') c.line(0, y, cz + 2 * r, 0, y + 5, cz + 2 * r + 4, body, 2).line(0, y + 5, cz + 2 * r + 4, 0, y + 9, cz + 2 * r, body, 2).box(0, y + 8, cz + 2 * r - 2, 0, y + 9, cz + 2 * r, mark); break }
    case 'butterfly': case 'bee': { const y = r + 5; c.box(0, y - r, cz, 0, y + r, cz, 'black_concrete').set(0, y + r + 1, cz, body).line(0, y + r + 1, cz, -2, y + r + 4, cz, 'iron_bars').line(0, y + r + 1, cz, 2, y + r + 4, cz, 'iron_bars'); for (const s of [-1, 1]) { for (const [a, b] of c.disc(r)) c.set(s * (r + 1 + a), y + 2 + b, cz, Math.hypot(a, b) < r * 0.45 ? mark : Math.hypot(a, b) > r - 0.7 ? dark : body); for (const [a, b] of c.disc(Math.max(1, r - 1))) c.put(s * (r + a), y - r + b, cz, Math.hypot(a, b) < 1 ? body : mark) } if (kind === 'bee') { c.box(-1, y - r, cz - 1, 1, y + r, cz + 1, 'yellow_concrete'); for (let q = y - r; q <= y + r; q += 2) c.ring(-1, q, cz - 1, 1, cz + 1, 'black_concrete') } c.box(0, 0, cz, 0, y - r - 1, cz, 'iron_bars').cylinder(0, 0, cz, 1, 1, solid(p.base)); break }
    case 'octopus': { const y = r + 3; c.sphere(0, y + 2, cz, r, body, r > 3, -2, 1.2); for (const s of [-1, 1]) c.box(s * Math.max(1, r - 2), y + 2, cz - r, s * Math.max(1, r - 2), y + 3, cz - r, 'black_concrete'); for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; c.line(Math.round(Math.cos(a) * (r - 1)), y, cz + Math.round(Math.sin(a) * (r - 1)), Math.round(Math.cos(a) * (r + 2)), 0, cz + Math.round(Math.sin(a) * (r + 2)), i % 2 ? body : mark).line(Math.round(Math.cos(a) * (r + 2)), 0, cz + Math.round(Math.sin(a) * (r + 2)), Math.round(Math.cos(a) * (r + 5)), 0, cz + Math.round(Math.sin(a) * (r + 5)), i % 2 ? body : mark) } break }
    case 'snail': c.sphere(0, r + 2, cz, r, mark, r > 3).box(-r - 2, 0, cz - 1, r + 3, 1, cz + 1, body).box(r + 2, 2, cz - 1, r + 4, 4, cz + 1, body); for (const s of [-1, 1]) c.box(r + 4, 5, cz + s, r + 4, 7, cz + s, body).set(r + 4, 8, cz + s, 'black_concrete'); for (const [a, b] of c.disc(Math.max(1, r - 2), true)) c.set(a, r + 2 + b, cz - r, dark); break
    case 'dragon': { const L = k.n('l', 12, 8); for (let i = 0; i <= L * 2; i++) { const x = -L + i; const y = 6 + Math.round(Math.sin(i / 4) * 3); const q = Math.max(1, Math.round(r * Math.sin(Math.min(1, (i + 3) / (L * 1.3)) * 1.6))); for (const [a, b] of c.disc(q)) c.set(x, y + a, cz + b, a < -q / 2 ? belly : body); c.set(x, y + q + 1, cz, i % 2 ? mark : body) } const y = 6 + Math.round(Math.sin(L / 2) * 3); c.box(L, y, cz - 2, L + 4, y + 3, cz + 2, body).box(L + 4, y, cz - 1, L + 7, y + 1, cz + 1, body).box(L + 4, y - 1, cz - 1, L + 6, y - 1, cz + 1, belly); for (const s of [-1, 1]) c.set(L + 4, y + 2, cz + s * 2, 'glowstone').line(L, y + 4, cz + s * 2, L - 3, y + 7, cz + s * 2, 'quartz_block'); for (const x of [-Math.round(L * 0.4), Math.round(L * 0.5)]) for (const s of [-1, 1]) c.box(x, 0, cz + s * 2, x + 1, 6, cz + s * 2, body).box(x, 0, cz + s * 2, x + 2, 0, cz + s * 2, mark); if (!k.is('wings', 'no')) for (const s of [-1, 1]) for (let i = 1; i <= 12; i++) { const z = cz + s * (i + 1); if (z < -6) continue; c.box(-4 + Math.round(i * 0.3), 9 + Math.round(Math.sin(i / 4) * 6), z, 4 - Math.round(i * 0.3), 9 + Math.round(Math.sin(i / 4) * 6), z, i % 4 === 0 ? dark : mark) } if (k.is('fire', 'yes')) c.box(L + 8, y, cz, L + 11, y + 1, cz, 'orange_stained_glass').box(L + 10, y - 1, cz - 1, L + 13, y + 2, cz + 1, 'yellow_stained_glass'); break }
  }
  c.put(-r - 6, 0, 0, solid(p.base)).put(-r - 6, 1, 0, 'lantern')
}

/** Somebody who stands: the figures of the game, heroes, robots. Head, shirt, trousers and shoes have their own material. */
export function figure(k: Kit): void {
  const { c, p } = k
  const u = Math.max(1, Math.round(k.raw('u', 2) * k.s))
  const more = listOf(k, 'with')
  const [skin, shirt, legs, shoe, hair] = [p.wall.block, p.roof.block, p.floor.block, p.base.block, p.trim.block]
  const up = more.includes('plinth') ? 3 : 0
  const B = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number, s: State): void => void c.box(x1 * u, y1 * u + up, z1 * u, x2 * u + u - 1, y2 * u + u - 1 + up, z2 * u + u - 1, s)
  const thin = more.includes('thin')
  const tall = more.includes('tall') ? 2 : 0
  const kind = k.word('kind', 'man')
  if (kind === 'creeper') { for (const x of [-2, 1]) for (const z of [0, 3]) B(x, 0, z, x, 1, z, shoe); B(-2, 0, 0, 1, 1, 0, skin); B(-2, 0, 3, 1, 1, 3, skin); B(-2, 0, 0, 1, 0, 0, shoe); B(-2, 0, 3, 1, 0, 3, shoe); B(-2, 2, 1, 1, 6, 2, skin) }
  else if (kind === 'snowman') { const r = 2 * u; c.sphere(0, up + r, 2 * r, r + 1, skin, r > 3).sphere(0, up + 2 * r + r, 2 * r, r, skin, r > 3).sphere(0, up + 4 * r + 1, 2 * r, Math.max(2, r - 1), skin, false); const f = 2 * r - Math.max(2, r - 1); for (const q of [-1, 1]) c.set(q, up + 4 * r + 2, f, 'black_concrete').line(q * r, up + 3 * r, 2 * r, q * (2 * r + 1), up + 4 * r, 2 * r, 'spruce_fence'); c.box(0, up + 4 * r + 1, f - 2, 0, up + 4 * r + 1, f, 'orange_concrete').cylinder(0, up + 5 * r, 2 * r, r, 1, hair).cylinder(0, up + 5 * r + 1, 2 * r, r - 1, 3, hair).cylinder(0, up + 3 * r + 2, 2 * r, r, 1, p.accent.block); for (const y of [2, 3]) c.set(0, up + y * r + 1, 2 * r - r - (y === 2 ? 0 : 0), 'black_concrete') }
  else {
    const [a, b] = [0, 2 + tall]
    if (thin) { for (const x of [-1, 0]) B(x === -1 ? -1 : 0, a, 1, x === -1 ? -1 : 0, b, 1, legs) } else { B(-2, a, 1, -1, b, 2, legs); B(0, a, 1, 1, b, 2, legs); B(-2, 0, 1, 1, 0, 2, shoe) }
    B(-2, b + 1, 1, 1, b + 4, 2, shirt)
    const arm = more.includes('arms') ? 1 : 0
    if (arm) { B(-3, b + 3, -1, -3, b + 4, 2, shirt); B(2, b + 3, -1, 2, b + 4, 2, shirt); B(-3, b + 3, -2, -3, b + 4, -2, skin); B(2, b + 3, -2, 2, b + 4, -2, skin) }
    else { B(-3, b + 1, 1, -3, b + 4, 2, shirt); B(2, b + 1, 1, 2, b + 4, 2, shirt); B(-3, b + 1, 1, -3, b + 1, 2, skin); B(2, b + 1, 1, 2, b + 1, 2, skin) }
  }
  const b = kind === 'creeper' ? 7 : 7 + tall
  if (kind !== 'snowman') {
    B(-2, b, 0, 1, b + 3, 3, skin)
    // The face, two blocks to each dot where there is room.
    const dot = (x: number, y: number, s: State): void => B(x, b + y, 0, x, b + y, 0, s)
    const eye = more.includes('red') ? 'red_concrete' : more.includes('glow') ? 'sea_lantern' : more.includes('white') ? 'white_concrete' : 'black_concrete'
    dot(-2, 1, eye); dot(1, 1, eye)
    if (kind === 'creeper') { dot(-2, 2, 'black_concrete'); dot(1, 2, 'black_concrete'); dot(-2, 1, skin); dot(1, 1, skin); dot(-1, 1, 'black_concrete'); dot(0, 1, 'black_concrete'); dot(-1, 0, 'black_concrete'); dot(0, 0, 'black_concrete') }
    else { if (!more.includes('bald')) { B(-2, b + 3, 0, 1, b + 3, 3, hair); B(-2, b + 1, 3, 1, b + 3, 3, hair) } if (more.includes('beard')) B(-2, b, 0, 1, b, 0, hair); if (more.includes('nose')) B(-1, b, -1, 0, b + 1, -1, p.accent.block); if (more.includes('mouth')) { dot(-1, 0, 'black_concrete'); dot(0, 0, 'black_concrete') } }
    const t = b + 4
    if (more.includes('hat')) { B(-3, t, -1, 2, t, 4, hair); B(-2, t + 1, 0, 1, t + 1, 3, hair); B(-1, t + 2, 1, 0, t + 2, 2, hair); if (more.includes('point')) B(-1, t + 3, 1, -1, t + 4, 1, hair) }
    if (more.includes('crown')) { for (const x of [-2, 0, 1]) for (const z of [0, 3]) B(x, t, z, x, t, z, 'gold_block'); B(-2, t, 1, -2, t, 2, 'gold_block'); B(1, t, 1, 1, t, 2, 'gold_block') }
    if (more.includes('helmet')) { B(-2, b + 2, 0, 1, b + 3, 3, p.accent.block); B(-2, b, 3, 1, b + 3, 3, p.accent.block); dot(-1, 1, p.accent.block) }
    if (more.includes('visor')) B(-2, b + 1, 0, 1, b + 2, 0, 'light_blue_concrete')
    if (more.includes('antenna')) { B(-1, t, 1, -1, t + 1, 1, 'iron_bars'); B(-1, t + 2, 1, -1, t + 2, 1, 'redstone_block') }
    if (more.includes('horns')) for (const x of [-3, 2]) { B(x, b + 2, 1, x, b + 4, 1, 'quartz_block') }
    if (more.includes('ears')) for (const x of [-2, 1]) B(x, t, 1, x, t + 2, 1, skin)
    if (more.includes('sword')) { B(2, b - 6 + 0, -1, 2, b + 1, -1, 'light_blue_concrete'); B(2, b - 5, -2, 2, b - 5, 0, 'dark_oak_planks') }
    if (more.includes('staff')) { c.box(3 * u + 1, up, 0, 3 * u + 1, up + (b + 3) * u, 0, 'dark_oak_log[axis=y]').set(3 * u + 1, up + (b + 3) * u + 1, 0, 'sea_lantern') }
    if (more.includes('shield')) B(-4, b - 5, 0, -3, b - 3, 0, p.accent.block)
    if (more.includes('cape')) B(-2, b - 6, 3, 1, b - 1, 3, p.accent.block)
    if (more.includes('belt')) { B(-2, b - 4, 1, 1, b - 4, 1, p.accent.block) }
    if (more.includes('badge')) { B(-1, b - 2, 1, 0, b - 2, 1, p.accent.block) }
    if (more.includes('wings')) for (const q of [-1, 1]) for (let i = 1; i <= 6 * u; i++) c.box(q * (u + i), up + (b - 5) * u + Math.round(i * 0.6), 3 * u, q * (u + i), up + (b - 1) * u + Math.round(i * 0.4), 3 * u, p.accent.block)
    if (more.includes('torch')) { B(2, b - 1, 1, 2, b + 3, 1, skin); c.box(2 * u, up + (b + 4) * u, u, 2 * u, up + (b + 4) * u + 1, u, p.accent.block).set(2 * u, up + (b + 4) * u + 2, u, 'campfire') }
  }
  if (up) c.box(-3 * u - 2, 0, -2, 3 * u + 1, 0, 4 * u + 1, solid(p.base)).box(-3 * u - 1, 1, -1, 3 * u, up - 1, 4 * u, k.word('foot', 'quartz_block'))
  else c.put(-4 * u - 1, 0, 0, 'stone_bricks').put(-4 * u - 1, 1, 0, 'lantern')
}

// ───────────────────────────── Pictures and writing ─────────────────────────────

const DOTS: Record<string, string> = { r: 'red', o: 'orange', y: 'yellow', l: 'lime', g: 'green', c: 'cyan', b: 'blue', s: 'light_blue', p: 'purple', m: 'magenta', i: 'pink', n: 'brown', w: 'white', a: 'light_gray', d: 'gray', k: 'black' }
/** rows=..rr..,.rrrr.: one letter for each dot, as large as asked for. */
export function picture(k: Kit): void {
  const { c, p } = k
  const rows = k.word('rows', 'kk,kk').split(',')
  const u = Math.max(1, Math.round(k.raw('u', 1) * k.s))
  const w = Math.max(...rows.map((r) => r.length))
  rows.forEach((row, y) => [...row].forEach((dot, x) => { const s = DOTS[dot]; if (s) c.box((x - Math.floor(w / 2)) * u, (rows.length - 1 - y) * u + 1, 0, (x - Math.floor(w / 2)) * u + u - 1, (rows.length - y) * u, u - 1, `${s}_concrete`) }))
  const e = Math.ceil((w * u) / 2) + 1
  c.box(-e, 0, 0, e, 0, u, solid(p.base)); for (const q of [-e, e]) c.set(q, 1, 0, 'lantern')
}
export function letters(k: Kit): void {
  const { c, p } = k
  const u = Math.max(1, Math.round(k.raw('u', 1) * k.s))
  const w = writeText(c, k.word('text', 'OK').replace(/_/g, ' '), 0, 1, 0, u, p.wall.block)
  c.box(-Math.floor(w / 2) - 1, 0, 0, Math.ceil(w / 2), 0, u, solid(p.base)).set(-Math.floor(w / 2) - 1, 1, 0, 'lantern').set(Math.ceil(w / 2), 1, 0, 'lantern')
}

// ───────────────────────────── Gardens and fields ─────────────────────────────

const FLOWERS = ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'allium', 'azure_bluet', 'red_tulip', 'pink_tulip']
export function garden(k: Kit): void {
  const { c, p } = k
  const [W, D] = [k.n('w', 10, 5), k.n('d', 18, 8)]
  const kind = k.word('kind', 'park')
  const edge = k.word('edge', 'fence')
  const rail = edge === 'hedge' ? leaf('oak') : edge === 'wall' ? p.wall.block : `${woodOf(p)}_fence`
  const open = (): void => { if (edge !== 'none') { c.ring(-W, 0, 0, W, D, rail); c.box(-1, 0, 0, 1, 0, 0, null); for (const q of [-2, 2]) c.box(q, 0, 0, q, 1, 0, solid(p.base)).set(q, 2, 0, 'lantern') } }
  const path = (x1: number, z1: number, x2: number, z2: number): void => { for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) c.put(x, 0, z, slab(p.floor.shapes ? p.floor : M.stone!)) }
  const bed = (x1: number, z1: number, x2: number, z2: number, pick: (x: number, z: number) => State): void => { for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) c.put(x, 0, z, pick(x, z)) }
  const crop = k.word('crop', 'wheat')
  switch (kind) {
    case 'field': { open(); const n = k.raw('rows', 3); const w = Math.max(2, Math.floor((2 * W - 2) / n) - 1); for (let i = 0; i < n; i++) { const x = -W + 2 + i * (w + 1); c.box(x - 1, 0, 2, x - 1, 0, D - 2, log(p.accent, 'z')).box(x, 0, 2, x + w - 1, 0, D - 2, /reeds/.test(crop) ? 'sand' : 'farmland[moisture=7]'); for (let z = 2; z <= D - 2; z++) for (let q = x; q < x + w; q++) { if (/wheat|carrots|potatoes/.test(crop)) c.set(q, 1, z, `${crop}[age=7]`); else if (crop === 'pumpkin' || crop === 'melon') { if ((q + z) % 3 === 0) c.set(q, 1, z, crop); else c.set(q, 0, z, 'grass_block') } else if (crop === 'flowers') c.set(q, 0, z, 'grass_block').set(q, 1, z, FLOWERS[(i * 3 + 1) % 8]!) ; else if (crop === 'hay') { c.set(q, 0, z, 'coarse_dirt'); if ((q * 3 + z * 5) % 9 === 0) c.set(q, 1, z, 'hay_block[axis=x]') } } } c.box(W - 1, 0, 2, W - 1, 0, D - 2, log(p.accent, 'z')); break }
    case 'maze': { const [mw, mh] = [Math.floor(W / 1), Math.floor(D / 2)]; const seen = new Set<number>(); const H = Math.max(2, Math.round(3 * k.tall)); const wall = k.is('of', 'stone') ? p.wall.block : leaf('oak'); c.box(-W, 0, 0, -W + 2 * Math.floor(mw), H - 1, 2 * mh, wall); const at = (a: number, b: number): [number, number] => [-W + 1 + 2 * a, 1 + 2 * b]; let seed = 17; const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n }; const stack: [number, number][] = [[0, 0]]; seen.add(0); const clear = (x: number, z: number): void => void c.box(x, 0, z, x, H - 1, z, null); clear(...at(0, 0)); while (stack.length) { const [a, b] = stack.at(-1)!; const next = ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).map(([x, z]) => [a + x, b + z] as [number, number]).filter(([x, z]) => x >= 0 && z >= 0 && x < mw && z < mh && !seen.has(z * 100 + x)); if (!next.length) { stack.pop(); continue } const [x, z] = next[rnd(next.length)]!; seen.add(z * 100 + x); clear(...at(x, z)); clear(-W + 1 + a + x, 1 + b + z); stack.push([x, z]) } clear(-W + 1, 0); clear(-W + 2 * mw - 1, 2 * mh); for (const q of [-W, -W + 2]) c.set(q, H, 0, k.is('of', 'stone') ? 'lantern' : solid(p.base)).set(q, k.is('of', 'stone') ? H : H + 1, 0, 'lantern'); return }
    case 'zen': c.box(-W, 0, 0, W, 0, D, 'smooth_sandstone').ring(-W, 0, 0, W, D, p.trim.block); for (let z = 2; z < D - 1; z += 2) for (let x = -W + 2; x < W - 1; x++) if ((x + 50) % 11) c.set(x, 0, z, 'white_concrete'); for (const [x, z, h] of [[-4, 5, 2], [3, 9, 3], [-2, 13, 1]] as const) c.sphere(x, 1, z, h, 'andesite', false, 0, 0.8); c.tree(W - 3, 1, D - 4, 'cherry', 5); c.set(W - 3, 0, D - 4, 'grass_block').box(-W + 2, 1, D - 3, -W + 2, 1, D - 3, 'stone_bricks').set(-W + 2, 2, D - 3, 'lantern'); break
    case 'orchard': open(); for (let x = -W + 3; x <= W - 3; x += 5) for (let z = 4; z <= D - 3; z += 5) { c.tree(x, 0, z, k.word('tree', 'oak'), 4); if (k.word('fruit', '')) for (const key of [...c.cells.keys()]) { const [a, b, d] = unpack(key); if (Math.abs(a - x) < 3 && Math.abs(d - z) < 3 && /_leaves/.test(c.cells.get(key)!) && (a * 3 + b * 5 + d * 7 + 300) % 6 === 0) c.cells.set(key, `${k.word('fruit', 'red')}_concrete`) } } break
    case 'vines': open(); for (let x = -W + 2; x <= W - 2; x += 3) { for (let z = 2; z <= D - 2; z += 3) c.box(x, 0, z, x, 2, z, `${woodOf(p)}_fence`); c.box(x, 2, 2, x, 2, D - 2, leaf('oak')); for (let z = 2; z <= D - 2; z++) if (z % 3) c.set(x, 1, z, z % 2 ? 'purple_concrete' : leaf('oak')) } break
    case 'pond': { const R = Math.min(W, Math.floor(D / 2)) - 1; const cz = R + 2; for (const [x, z] of c.disc(R + 1, true)) c.box(x, 0, cz + z, x, 0, cz + z, (x * 3 + z + 99) % 3 ? 'cobblestone' : 'mossy_cobblestone'); for (const [x, z] of c.disc(R)) if (!c.has(x, 0, cz + z)) c.set(x, 0, cz + z, 'water'); for (const [x, z] of [[-R + 2, 1], [1, -R + 2], [R - 3, 2]] as const) c.set(x, 1, cz + z, 'lily_pad'); if (k.is('with', 'bridge')) for (let x = -R - 2; x <= R + 2; x++) { const y = 1 + Math.round((1 - (x / (R + 2)) ** 2) * 2); c.box(x, y, cz - 1, x, y, cz + 1, solid(p.floor)).set(x, y + 1, cz - 1, `${woodOf(p)}_fence`).set(x, y + 1, cz + 1, `${woodOf(p)}_fence`) } if (k.is('with', 'fountain')) c.box(0, 0, cz, 0, 3, cz, p.wall.block).box(-1, 3, cz - 1, 1, 3, cz + 1, slab(p.wall)).set(0, 4, cz, 'water'); for (const q of [-1, 1]) c.tree(q * (R + 4), 0, cz, 'cherry', 5); for (const q of [-R - 2, R + 2]) c.put(q, 0, 1, solid(p.base)).put(q, 1, 1, 'lantern'); return }
    case 'graves': open(); for (let x = -W + 2; x <= W - 2; x += 3) for (let z = 4; z <= D - 2; z += 4) { if (Math.abs(x) < 2) continue; c.set(x, 0, z, 'podzol').set(x, 0, z + 1, 'stone_bricks').set(x, 1, z + 1, (x + z) % 2 ? 'stone_bricks' : 'mossy_stone_bricks').put(x, 1, z, (x * z) % 3 ? 'poppy' : 'azure_bluet') } path(-1, 1, 1, D - 3); c.box(0, 1, D - 2, 0, 5, D - 2, 'stone_bricks').box(-1, 4, D - 2, 1, 4, D - 2, 'stone_bricks'); break
    case 'play': open(); c.box(-W + 2, 0, D - 4, -W + 2, 4, D - 4, 'iron_block').box(-W + 8, 0, D - 4, -W + 8, 4, D - 4, 'iron_block').box(-W + 2, 5, D - 4, -W + 8, 5, D - 4, p.accent.block); for (const x of [-W + 4, -W + 6]) c.box(x, 1, D - 4, x, 4, D - 4, 'iron_chain[axis=y]').set(x, 1, D - 4, 'red_concrete'); for (let i = 0; i < 5; i++) c.set(W - 3, 4 - i, 4 + i, stairs(M.yellow_concrete!.shapes ? p.accent : M.spruce!, 'north')).box(W - 3, 0, 4 + i, W - 3, 3 - i, 4 + i, 'yellow_concrete'); c.box(W - 3, 0, 3, W - 3, 4, 3, 'blue_concrete'); c.ring(-4, 0, 3, 0, 7, log(M.spruce!, 'x')).box(-3, 0, 4, -1, 0, 6, 'sandstone'); c.cylinder(4, 0, D - 5, 2, 1, 'red_concrete').box(4, 1, D - 5, 4, 2, D - 5, 'iron_bars'); break
    case 'flowers': { open(); const r = Math.min(W - 2, Math.floor(D / 2) - 2); const cz = Math.round(D / 2); for (const [x, z] of c.disc(r)) { const q = Math.round(Math.hypot(x, z)); if (q % 3 === 2) c.put(x, 0, cz + z, slab(p.floor.shapes ? p.floor : M.stone!)); else if (x) c.put(x, 0, cz + z, FLOWERS[(q + (k.raw('hue', 0))) % 8]!) } c.box(0, 0, cz, 0, 2, cz, p.wall.block).set(0, 3, cz, 'lantern'); break }
    case 'lawn': open(); path(-1, 1, 1, D - 1); for (const q of [-1, 1]) for (let z = 3; z < D - 1; z += 5) { c.tree(q * Math.round(W * 0.6), 0, z, k.word('tree', 'birch'), 5); c.box(q * 3, 0, z + 2, q * 3, 0, z + 3, stairs(M.spruce!, q < 0 ? 'west' : 'east')); c.put(q * 3, 0, z + 1, leaf('azalea')) } break
    case 'pens': open(); for (const [x1, x2, z1, z2] of [[-W + 1, -2, 3, Math.round(D / 2) - 1], [2, W - 1, 3, Math.round(D / 2) - 1], [-W + 1, -2, Math.round(D / 2) + 1, D - 1], [2, W - 1, Math.round(D / 2) + 1, D - 1]] as const) { c.ring(x1, 0, z1, x2, z2, k.is('of', 'glass') ? 'glass' : 'iron_bars').ring(x1, 1, z1, x2, z2, k.is('of', 'glass') ? 'glass' : 'iron_bars').set(x1 + 1, 0, z2 - 1, 'hay_block[axis=y]').set(x2 - 1, 0, z2 - 1, 'cauldron').put(Math.round((x1 + x2) / 2), 0, Math.round((z1 + z2) / 2), leaf('oak')) } path(-1, 1, 1, D - 1); break
    default: {
      open(); path(-1, 1, 1, D - 1); const cz = Math.round(D / 2); path(-W + 1, cz - 1, W - 1, cz + 1)
      c.box(-2, 0, cz - 2, 2, 0, cz + 2, null); c.ring(-2, 0, cz - 2, 2, cz + 2, p.wall.block).box(-1, 0, cz - 1, 1, 0, cz + 1, 'water').box(0, 0, cz, 0, 2, cz, p.wall.block).set(0, 3, cz, 'lantern')
      for (const a of [-1, 1]) for (const z of [3, cz + 4]) { c.tree(a * Math.round(W * 0.6), 0, z + 1, ['oak', 'birch', 'cherry', 'spruce'][(z + a + 4) % 4]!, 5); bed(a < 0 ? -W + 2 : 3, z, a < 0 ? -3 : W - 2, z, (x) => FLOWERS[(x + 40) % 8]!) }
    }
  }
}

// ───────────────────────────── Wheels, rides, machines ─────────────────────────────

export function ride(k: Kit): void {
  const { c, p } = k
  const r = k.n('r', 9, 4)
  const kind = k.word('kind', 'ferris')
  const colors = ['red_concrete', 'yellow_concrete', 'light_blue_concrete', 'lime_concrete', 'magenta_concrete', 'orange_concrete']
  switch (kind) {
    case 'ferris': { const y = r + 4; for (const z of [0, 4]) { for (const [a, b] of c.disc(r, true)) c.set(a, y + b, z, p.wall.block); for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; c.line(0, y, z, Math.round(Math.cos(a) * r), y + Math.round(Math.sin(a) * r), z, 'iron_bars') } for (const q of [-1, 1]) c.line(0, y, z + (z ? 1 : -1), q * Math.round(r * 0.6), 0, z + (z ? 1 : -1), p.trim.block) } c.box(0, y, -1, 0, y, 5, p.accent.block); for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; const [x, h] = [Math.round(Math.cos(a) * r), y + Math.round(Math.sin(a) * r)]; c.box(x, h, 0, x, h, 4, 'iron_bars').box(x - 1, h - 2, 1, x + 1, h - 1, 3, colors[i % 6]!).box(x, h - 1, 1, x, h - 1, 3, 'glass') } c.box(-r - 2, 0, -2, r + 2, 0, 6, solid(p.base)).set(-r - 2, 1, -2, 'lantern').set(r + 2, 1, -2, 'lantern'); break }
    case 'carousel': { const cz = r + 1; c.cylinder(0, 0, cz, r, 1, solid(p.floor)).cylinder(0, 1, cz, 1, 6, p.wall.block).cone(0, 7, cz, r + 0.6, Math.round(r * 0.8), p.roof.block); for (const key of [...c.cells.keys()]) { const [x, y, z] = unpack(key); if (y >= 7) { const a = Math.round((Math.atan2(z - cz, x) / Math.PI) * 6 + 12); if (a % 2) c.cells.set(key, p.accent.block) } } for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; const [x, z] = [Math.round(Math.cos(a) * (r - 2)), cz + Math.round(Math.sin(a) * (r - 2))]; const y = 1 + (i % 2); c.box(x, 1, z, x, 7, z, 'iron_bars').box(x, y + 1, z, x, y + 1, z, 'white_concrete').box(x + 1, y + 1, z, x + 1, y + 2, z, 'white_concrete').set(x - 1, y + 1, z, colors[i % 6]!) } c.set(0, Math.round(r * 0.8) + 8, cz, 'glowstone').set(2, 6, cz, 'lantern[hanging=true]'); break }
    case 'coaster': { const [W, D] = [r * 2, r + 2]; const at = (t: number): [number, number, number] => { const a = t * Math.PI * 2; return [Math.cos(a) * W, 4 + (1 + Math.sin(a * 3)) * r * 0.55, D + Math.sin(a) * D] }; let old = at(0); for (let i = 1; i <= 220; i++) { const b = at(i / 220); c.line(...(old.map(Math.round) as [number, number, number]), ...(b.map(Math.round) as [number, number, number]), p.accent.block); const [x, y, z] = b.map(Math.round) as [number, number, number]; if (i % 9 === 0) c.box(x, 0, z, x, y - 1, z, 'iron_bars'); old = b } c.box(-3, 0, 0, 3, 0, 2, solid(p.base)).set(-3, 1, 0, 'lantern').set(3, 1, 0, 'lantern'); const [x, y, z] = at(0.3).map(Math.round) as [number, number, number]; c.box(x - 1, y + 1, z, x + 1, y + 1, z, 'yellow_concrete'); break }
    case 'swing': for (const q of [-r, r]) for (const z of [0, 4]) c.line(q, 0, z, q, 7, 2, p.trim.block); c.box(-r, 7, 2, r, 7, 2, p.trim.block); for (let x = -r + 2; x < r; x += 3) c.box(x, 2, 2, x, 6, 2, 'iron_chain[axis=y]').set(x, 1, 2, p.accent.block).set(x, 2, 2, 'iron_chain[axis=y]'); c.put(-r - 1, 0, 0, solid(p.base)).put(-r - 1, 1, 0, 'lantern'); break
    case 'slide': { const h = r; c.box(-1, 0, 0, 1, h, 0, null); for (let i = 0; i < h; i++) { c.box(-1, 0, i + 3, 1, h - 1 - (h - 1 - i) - 0, i + 3, i % 2 ? p.accent.block : p.wall.block); for (const q of [-2, 2]) c.box(q, 0, i + 3, q, i + 1, i + 3, p.trim.block) } c.box(-2, 0, h + 3, 2, h, h + 5, p.wall.block).ring(-2, h + 1, h + 3, 2, h + 5, p.trim.rail).box(-1, h + 1, h + 3, 1, h + 1, h + 3, null).box(0, 0, h + 6, 0, h, h + 6, 'ladder[facing=north]').box(0, h + 1, h + 5, 0, h + 1, h + 5, null); if (k.is('with', 'water')) { c.ring(-4, 0, -4, 4, 2, p.trim.block).box(-3, 0, -3, 3, 0, 1, 'water') } c.set(-2, h + 2, h + 5, 'lantern'); break }
    case 'windmill': { const h = k.n('h', 12, 6); for (let y = 0; y < h; y++) c.cylinder(0, y, r, Math.max(2, r - 1 - Math.floor((y / h) * (r * 0.45))), 1, y < 2 ? p.base.block : p.wall.block, y % 5 !== 4); const q = Math.max(2, r - 1 - Math.floor(r * 0.45)); c.cone(0, h, r, q + 1.4, q + 3, p.roof.block); sails(k, 0, h - 1, r - q - 2, Math.round(h * 0.7)); const f = r - (r - 1); c.box(0, 0, f - 1, 0, 2, f + 1, null).door(0, 1, f, 'north', woodOf(p)).set(0, 0, f, solid(p.base)).put(0, 0, f - 1, stairs(p.base, 'north')).set(0, 3, r, 'lantern[hanging=true]').set(0, 4, r, solid(p.floor)); for (const a of [-1, 1]) c.put(a * r, 0, 0, solid(p.base)).put(a * r, 1, 0, 'lantern'); break }
    case 'turbine': { const h = k.n('h', 26, 10); c.cylinder(0, 0, r, 2, 1, solid(p.base)).box(0, 1, r, 0, h, r, p.wall.block).box(0, h, r - 1, 0, h, r + 3, p.trim.block).set(0, h, r - 2, p.accent.block); for (const a of [90, 210, 330]) { const t = (a * Math.PI) / 180; c.line(0, h, r - 2, Math.round(Math.cos(t) * r), h + Math.round(Math.sin(t) * r), r - 2, p.wall.block) } c.put(2, 1, r - 1, 'lantern').put(2, 0, r - 1, solid(p.base)); break }
    case 'wheel': { const y = r; for (const z of [0, 2]) for (const [a, b] of c.disc(r, true)) c.set(a, y + b, z, p.wall.block); for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; c.box(Math.round(Math.cos(a) * r), y + Math.round(Math.sin(a) * r), 0, Math.round(Math.cos(a) * r), y + Math.round(Math.sin(a) * r), 2, p.trim.block); if (i % 3 === 0) for (const z of [0, 2]) c.line(0, y, z, Math.round(Math.cos(a) * r), y + Math.round(Math.sin(a) * r), z, p.accent.block) } c.box(0, y, -1, 0, y, 3, p.trim.block); for (const z of [-1, 3]) c.box(0, 0, z, 0, y, z, p.base.block).set(0, y + 1, z, 'lantern'); break }
    case 'parkour': { let seed = 7; const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n }; let [x, y, z] = [0, 0, 0]; for (let i = 0; i < 26; i++) { c.box(x, y, z, x + 1, y, z + 1, colors[i % 6]!); if (i % 6 === 0) c.set(x, y + 1, z, 'lantern'); x = Math.max(-r, Math.min(r, x + (rnd(3) - 1) * 3)); z += 2 + rnd(2); if (i % 2) y++ } c.box(x - 1, y, z, x + 2, y, z + 3, 'gold_block').set(x - 1, y + 1, z + 3, 'lantern'); break }
    case 'spiral': { const h = k.n('h', 16, 6); c.cylinder(0, 0, r, 1, h, p.wall.block); for (let i = 0; i < h * 2; i++) { const a = i * 0.36; for (let q = 1; q <= r - 1; q++) c.set(Math.round(Math.cos(a) * q), Math.floor(i / 2), r + Math.round(Math.sin(a) * q), i % 2 ? p.floor.block : slab(p.floor.shapes ? p.floor : M.stone!)) } c.cylinder(0, h, r, r, 1, solid(p.floor)).cylinder(0, h + 1, r, r, 1, p.trim.rail, true).cylinder(0, h + 1, r, 0, 1, 'lantern'); break }
    case 'tent': { const cz = r + 2; c.cylinder(0, 0, cz, r, 4, p.wall.block, true).cone(0, 4, cz, r + 1, r, p.wall.block); for (const key of [...c.cells.keys()]) { const [x, , z] = unpack(key); const a = Math.round((Math.atan2(z - cz, x) / Math.PI) * 8 + 16); if (a % 2) c.cells.set(key, p.accent.block) } c.box(0, r + 4, cz, 0, r + 7, cz, 'iron_bars').box(1, r + 6, cz, 3, r + 7, cz, 'yellow_concrete').box(-1, 0, cz - r - 1, 1, 2, cz - r + 1, null).cylinder(0, 0, cz, 4, 1, 'red_concrete').cylinder(0, 0, cz, 3, 1, 'yellow_concrete').set(0, 1, cz, 'lantern'); break }
    case 'target': for (let q = r; q >= 0; q--) for (const [a, b] of c.disc(q)) c.set(a, r + 1 + b, 0, q % 2 ? p.accent.block : p.wall.block); for (const q of [-Math.round(r / 2), Math.round(r / 2)]) c.box(q, 0, 1, q, r, 1, 'oak_log[axis=y]').line(q, r, 1, q, 0, 4, 'oak_fence'); c.put(-r - 1, 0, 0, solid(p.base)).put(-r - 1, 1, 0, 'lantern'); break
  }
}

/** Round containers, and the towers of power stations. */
export function tanks(k: Kit): void {
  const { c, p } = k
  const [n, r, h] = [k.raw('n', 2), k.n('r', 3, 1), k.n('h', 9, 3)]
  const kind = k.word('kind', 'silo')
  const gap = 2 * r + 3
  for (let i = 0; i < n; i++) {
    const x = Math.round((i - (n - 1) / 2) * gap)
    if (kind === 'cooling') { for (let y = 0; y < h; y++) { const t = y / h; const q = r * (1 - 0.35 * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.62)); for (const [a, b] of c.disc(q)) if (Math.hypot(a, b) > q - 1.4) c.set(x + a, y, r + 1 + b, y > h - 3 ? p.accent.block : p.wall.block) } continue }
    if (kind === 'ball') { c.sphere(x, r + 3, r + 1, r, p.wall.block); for (const [a, b] of c.disc(r)) if (Math.abs(a) === Math.round(r * 0.6) && Math.abs(b) === Math.round(r * 0.6)) c.box(x + a, 0, r + 1 + b, x + a, r + 2, r + 1 + b, p.trim.block); c.cylinder(x, r + 3, r + 1, r, 1, p.accent.block, true); continue }
    const up = kind === 'water' ? Math.round(h * 1.1) : 0
    if (up) { for (const a of [-1, 1]) for (const b of [-1, 1]) c.box(x + a * (r - 1), 0, r + 1 + b * (r - 1), x + a * (r - 1), up - 1, r + 1 + b * (r - 1), log(p.trim)); c.cylinder(x, up - 1, r + 1, r + 1, 1, solid(p.floor)); for (let y = 3; y < up - 1; y += 4) c.ring(x - r + 1, y, 2, x + r - 1, 2 * r, log(p.trim, 'x')) }
    c.cylinder(x, up, r + 1, r, h, p.wall.block, true).cylinder(x, up, r + 1, r, 1, p.wall.block)
    for (let y = 3; y < h; y += 4) c.cylinder(x, up + y, r + 1, r, 1, p.accent.block, true)
    if (kind === 'flat' ) c.cylinder(x, up + h, r + 1, r, 1, solid(p.roof)); else if (kind === 'water') c.cone(x, up + h, r + 1, r + 0.6, r + 1, p.roof.block); else c.sphere(x, up + h, r + 1, r, p.roof.block, true, 0)
    if (kind === 'stack') c.cylinder(x, up + h, r + 1, Math.max(1, r - 1), h, p.accent.block, true).set(x, up + h, r + 1, 'campfire')
    if (!up) c.box(x, 0, 0, x, h - 1, 0, 'ladder[facing=south]')
    if (i) { const y = up + Math.round(h * 0.6); c.box(x - gap + r + 1, y, r + 1, x - r - 1, y, r + 1, 'iron_block') }
  }
  const e = Math.round(((n - 1) / 2) * gap) + r + 2
  for (const q of [-e, e]) c.put(q, 0, 0, solid(p.base)).put(q, 1, 0, 'lantern')
}

// ───────────────────────────── Made of other entries ─────────────────────────────

/** of=house@-12:0,well@0:6 with a square of paths between them. */
export function group(k: Kit): void {
  const { c, p } = k
  for (const item of k.word('of', '').split(',')) {
    const [id = '', place = '0:0'] = item.split('@')
    const [x = 0, z = 0] = place.split(':').map(Number)
    stamp(c, k.other(id), Math.round(x * k.s), 0, Math.round(z * k.s), true)
  }
  const [W, D] = [k.n('w', 0, 0), k.n('d', 0, 0)]
  if (W) {
    for (let z = -3; z <= D; z++) for (const x of [-1, 0, 1]) c.put(x, 0, z, slab(p.base.shapes ? p.base : M.stone!))
    if (k.is('edge', 'wall')) { c.ring(-W, 0, -4, W, D + 4, p.wall.block).ring(-W, 1, -4, W, D + 4, p.wall.block).ring(-W, 2, -4, W, D + 4, slab(p.trim)).box(-2, 0, -4, 2, 2, -4, null) }
    else if (k.is('edge', 'fence')) c.ring(-W, 0, -4, W, D + 4, `${woodOf(p)}_fence`).box(-2, 0, -4, 2, 0, -4, null)
    for (const q of [-3, 3]) c.put(q, 0, -5, solid(p.base)).put(q, 1, -5, 'lantern')
  }
}
/** A floating island with something on it. */
export function island(k: Kit): void {
  const { c, p } = k
  const r = k.n('r', 12, 6)
  const y = k.raw('y', 16)
  const on = k.other(k.word('of', 'cottage'))
  const cz = r + 1
  drawParts(c, [`island 0 ${y} ${cz} ${r} ${p.base.name}`], p)
  const depth = [...on.cells.keys()].reduce((m, key) => Math.max(m, unpack(key)[2]), 0)
  stamp(c, on, 0, y + 1, cz - Math.round(depth / 2), true)
  for (const [x, z] of [[-Math.round(r * 0.7), cz - 3], [Math.round(r * 0.7), cz + 3]] as const) if (!c.has(x, y + 1, z)) c.tree(x, y + 1, z, 'oak', 4)
  if (k.is('with', 'fall')) drawParts(c, [`waterfall -1 ${y} 1 3 ${p.base.name}`], p)
  // A way up.
  c.box(r - 2, 0, cz, r - 2, y, cz, 'oak_log[axis=y]').box(r - 2, 0, cz - 1, r - 2, y, cz - 1, 'ladder[facing=south]').set(r - 2, y + 1, cz - 2, null)
}
const OLD: Record<string, State> = { stone_bricks: 'mossy_stone_bricks', cobblestone: 'mossy_cobblestone', bricks: 'mossy_cobblestone', smooth_sandstone: 'sandstone', smooth_quartz: 'quartz_bricks' }
/** What time has left of another entry. */
export function ruin(k: Kit): void {
  const { c } = k
  const whole = k.other(k.word('of', 'cottage'))
  const lost = k.raw('lost', 40) / 100
  let top = 1
  for (const key of whole.cells.keys()) top = Math.max(top, unpack(key)[1])
  for (const [key, s] of whole.cells) {
    const [x, y, z] = unpack(key)
    const noise = (Math.sin(x * 0.45 + 1) + Math.cos(z * 0.38) + Math.sin((x + z) * 0.21)) / 3
    if (y > top * (1 - lost) * (0.75 + noise * 0.6) && y > 1) continue
    if (/(_door|glass|_pane|carpet|_bed|water|campfire|banner)/.test(s)) continue
    const n = (x * 73856093 + y * 19349663 + z * 83492791) >>> 0
    // Moss and holes come in patches, as they do; single stones would also take ten times the commands.
    const patch = Math.sin(x * 0.7 + y * 0.9) + Math.cos(z * 0.6 - y * 0.5)
    if (y > 2 && patch > 1.72) continue
    c.set(x, y, z, patch < -0.6 ? (OLD[idOf(s)] ?? s) : s)
    if (y < 3 && n % 23 === 0) c.put(x, y + 1, z, leaf('oak'))
  }
}
