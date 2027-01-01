/** Shapes one can walk into or through: houses and shops, towers, castles, temples, bridges, grounds for sport. */
import { archway, battlements, furnish, leaf, M, odd, onion, roofOn, sign, slab, solid, stairs, stamp, state, woodOf, log, ROOFS, WINDOWS, type Kit, type Material, type Roof, type State, type Window } from './kit'

const listOf = (k: Kit, key: string): string[] => k.word(key, '').split(',').filter(Boolean)
const fenceOf = (k: Kit): State => `${woodOf(k.p)}_fence`

// ───────────────────────────── A building of any kind ─────────────────────────────

export function building(k: Kit): void {
  const { c, p, tall, look } = k
  const [W, D] = [odd(k.n('w', 11), 7), odd(k.n('d', 9), 7)]
  const hw = (W - 1) / 2
  const H = Math.max(3, Math.round(k.raw('h', 4) * tall))
  const F = k.floors
  const extras = new Set([...listOf(k, 'with'), ...(look.extras ?? [])])
  const has = (name: string): boolean => extras.has(name)
  const kept = k.is('keep', 'roof')
  const roof = (!kept && look.roof) || (ROOFS.includes(k.word('roof', 'gable') as Roof) ? (k.word('roof', 'gable') as Roof) : 'gable')
  const window = (!k.is('keep', 'window') && look.window) || (WINDOWS.includes(k.word('win', 'pane') as Window) ? (k.word('win', 'pane') as Window) : 'pane')
  const posts = look.posts ?? !k.is('posts', 'no')
  const up = has('stilts') ? 4 : 0
  const inside = listOf(k, 'in')
  const pane = look.glass ?? k.word('glass', 'glass_pane')
  const full = pane.endsWith('_pane') ? (pane === 'glass_pane' ? 'glass' : pane.replace('_pane', '')) : pane
  const wall = solid(p.wall)

  if (up) for (let x = -hw; x <= hw; x += Math.max(2, Math.floor(hw / 2))) for (let z = 0; z < D; z += Math.max(2, Math.floor((D - 1) / 3))) c.box(x, 0, z, x, up - 1, z, log(p.trim))
  // A raised floor with a step all around.
  c.box(-hw, up, 0, hw, up, D - 1, solid(p.base)).box(-hw + 1, up, 1, hw - 1, up, D - 2, solid(p.floor))
  if (!up) c.skirt(-hw - 1, 0, -1, hw + 1, D, p.base, 'bottom')
  const at = (f: number): number => up + 1 + f * (H + 1)
  const bay = window === 'band' ? 5 : window === 'wide' ? 5 : window === 'tall' ? 3 : 3
  const opening = (fixed: number, a: number, y: number, side: 'x' | 'z', out: number): void => {
    const set = (b: number, h: number, s: State): void => void (side === 'x' ? c.set(b, h, fixed, s) : c.set(fixed, h, b, s))
    const sill = (b: number, h: number, s: State): void => void (side === 'x' ? c.put(b, h, fixed + out, s) : c.put(fixed + out, h, b, s))
    const top = y + H - 1
    switch (window) {
      case 'none': return
      case 'slit': set(a, y + 1, 'iron_bars'); return
      case 'pane': for (let h = y + 1; h <= Math.min(top - 1, y + 2); h++) set(a, h, pane); if (H < 4) set(a, y + 1, pane); sill(a, y, leaf('oak')); return
      case 'wide': for (const q of [-1, 0, 1]) for (let h = y + 1; h < top; h++) set(a + q, h, full); return
      case 'tall': for (let h = y; h < top; h++) set(a, h, pane); return
      case 'arch': for (let h = y + 1; h < top; h++) set(a, h, pane); set(a, top, p.trim.block); for (const q of [-1, 1]) set(a + q, top, p.trim.block); return
      case 'band': for (const q of [-2, -1, 0, 1, 2]) for (let h = y + 1; h <= top - 1; h++) set(a + q, h, full)
    }
  }
  for (let f = 0; f < F; f++) {
    const y = at(f)
    c.walls(-hw, y, 0, hw, y + H - 1, D - 1, p.wall.block)
    c.box(-hw, y + H, 0, hw, y + H, D - 1, solid(p.floor)).ring(-hw, y + H, 0, hw, D - 1, p.trim.block)
    const spots = (half: number): number[] => { const out: number[] = []; const reach = half - (bay === 5 ? 3 : 2); for (let a = bay === 5 ? 0 : bay === 3 ? 0 : 2; a <= reach; a += bay) out.push(...(a ? [-a, a] : [0])); return out }
    for (const a of spots(hw)) { if (f || a) opening(0, a, y, 'x', -1); if (Math.abs(a) < hw - 1) opening(D - 1, a, y, 'x', 1) }
    const mid = (D - 1) / 2
    for (const a of spots(mid)) { opening(-hw, mid + a, y, 'z', -1); opening(hw, mid + a, y, 'z', 1) }
    if (posts) {
      for (const x of [-hw, hw]) for (const z of [0, D - 1]) c.box(x, y, z, x, y + H - 1, z, log(p.trim))
      if (bay === 3 && hw > 5) for (const x of [-hw, hw]) c.box(x, y, mid, x, y + H - 1, mid, log(p.trim))
    }
    // The ladder stands in a back corner, always with a whole wall behind it.
    const climb = (x: number, z: number): boolean => F > 1 && x === -hw + 1 && z === D - 2
    if (F > 1) { c.box(-hw + 1, y, D - 1, -hw + 1, y + H - 1, D - 1, wall); for (let h = y; h < y + H + (f < F - 1 ? 1 : 0); h++) c.set(-hw + 1, h, D - 2, 'ladder[facing=south]') }
    furnish(k, f === 0 ? inside : inside.length ? [has('homely') || inside.includes('beds') ? 'beds' : inside[f % inside.length]!, 'books'] : ['beds', 'chests'], y, -hw + 1, 1, hw - 1, D - 2, climb)
    c.put(0, y + H - 1, Math.round(D / 2), 'lantern[hanging=true]')
  }
  // The way in, and steps when the floor is raised.
  const y = at(0)
  if (k.is('door', 'arch')) archway(c, 0, y, 0, 0, 1, Math.min(H, 4), p.trim)
  else if (k.is('door', 'gate')) { c.box(-1, y, 0, 1, y + Math.min(2, H - 1), 0, null).box(-2, y, 0, -2, y + 3, 0, p.trim.block).box(2, y, 0, 2, y + 3, 0, p.trim.block) }
  else if (k.is('door', 'glass')) { c.box(-2, y, 0, 2, y + Math.min(2, H - 1), 0, full).box(0, y, 0, 0, y + 1, 0, null).door(0, y, 0, 'north', woodOf(p)) }
  else { c.box(-1, y, 0, 1, y + 2, 0, p.wall.block).box(0, y, 0, 0, y + 1, 0, null).door(0, y, 0, 'north', woodOf(p)); if (posts) for (const x of [-1, 1]) c.box(x, y, 0, x, y + 2, 0, p.trim.block); if (H > 2) c.set(0, y + 2, 0, p.trim.block) }
  for (let i = 0; i <= up; i++) c.box(-1, up - i, -1 - i, 1, up - i, -1 - i, stairs(p.base, 'north'))
  if (up) for (let i = 0; i <= up; i++) for (let h = 0; h < up - i; h++) c.box(-1, h, -1 - i, 1, h, -1 - i, solid(p.base))

  const top = roofOn(k, roof, -hw, at(F) - 1, 0, hw, D - 1)
  const eaves = at(F) - 1
  ornaments(k, has, hw, D, H, at, up, eaves, top, roof)
}

function ornaments(k: Kit, has: (name: string) => boolean, hw: number, D: number, H: number, at: (f: number) => number, up: number, eaves: number, top: number, roof: Roof): void {
  const { c, p } = k
  const y = at(0)
  const flat = roof === 'flat' || roof === 'garden' || roof === 'crenel'
  const fence = fenceOf(k)
  const board = k.word('sign', '')
  const second = k.word('second', '') ? (M[k.word('second', '')] ?? p.roof) : p.roof
  if (has('porch')) {
    for (const x of [-3, 3]) c.box(x, up, -3, x, y + 2, -3, fence).set(x, up, -3, solid(p.base))
    c.box(-3, up, -3, 3, up, -1, solid(p.base)).box(-4, y + 3, -4, 4, y + 3, -4, stairs(p.roof, 'north')).box(-4, y + 3, -3, 4, y + 3, -1, p.roof.block)
    for (let i = 0; i <= up; i++) c.box(-1, up - i, -4 - i, 1, up - i, -4 - i, stairs(p.base, 'north'))
    for (const x of [-2, 2]) c.set(x, y + 2, -3, 'lantern[hanging=true]')
  }
  if (has('awning')) {
    for (let x = -hw; x <= hw; x++) { const m = (x + 99) % 2 ? p.accent : M.white_wool!; c.set(x, y + 3, -1, m.block); c.set(x, y + 2, -2, m.shapes ? slab(m, 'top') : m.block) }
    for (const x of [-hw, hw]) c.box(x, 1, -2, x, y + 1, -2, fence).put(x, 0, -2, solid(p.base))
  }
  if (board) {
    const sy = has('awning') || has('porch') ? y + 4 : y + H
    for (const x of [-3, 3]) c.box(x, sy, 0, x, sy + 1, 0, solid(p.trim))
    sign(c, board, 0, sy, has('porch') && !has('awning') ? -1 : -1, p.trim, p.accent, second)
  }
  if (has('chimney')) { const z = Math.round(D * 0.65); c.box(hw + 1, 0, z, hw + 1, Math.max(top, eaves + 3), z, solid(p.base)).set(hw + 1, Math.max(top, eaves + 3) + 1, z, 'campfire') }
  if (has('columns')) { const n = Math.max(1, Math.floor(hw / 3)); for (let i = 0; i <= n; i++) for (const q of [-1, 1]) { const x = q * (2 + Math.round((i * (hw - 2)) / n)); c.box(x, 0, -3, x, at(0) + H - 1, -3, log(p.trim)) } c.box(-hw - 1, 0, -4, hw + 1, 0, -1, solid(p.base)).box(-hw - 1, 0, -5, hw + 1, 0, -5, stairs(p.base, 'north')).box(-hw - 1, y + H, -4, hw + 1, y + H, -1, p.trim.block); for (let i = 0; i <= Math.ceil(hw / 2); i++) c.box(-hw - 1 + i * 2, y + H + 1 + i, -3, hw + 1 - i * 2, y + H + 1 + i, -3, p.wall.block) }
  if (has('balcony') && k.floors > 1) { const b = at(1); c.box(-2, b - 1, -2, 2, b - 1, -1, solid(p.floor)).box(-2, b, -2, 2, b, -2, p.trim.rail).set(-2, b, -1, p.trim.rail).set(2, b, -1, p.trim.rail).box(0, b, 0, 0, b + 1, 0, null).door(0, b, 0, 'north', woodOf(p)) }
  if (has('clock')) { const q = eaves + 1; c.box(-3, q, 0, 3, q + 5, 2, p.wall.block).box(-2, q, -1, 2, q + 4, -1, M.white_concrete!.block); for (const [x, h] of [[0, 2], [0, 3], [1, 2]] as const) c.set(x, q + h, -1, 'black_concrete'); roofOn(k, 'hip', -3, q + 6, 0, 3, 2) }
  if (has('tower') || has('twin')) for (const x of has('twin') ? [-hw, hw] : [hw]) { const h = top + 4; c.box(x - 2, 0, -1, x + 2, h, 3, p.wall.block).box(x - 1, 1, 0, x + 1, h - 1, 2, null); for (let q = y + 1; q < h - 2; q += 4) c.box(x, q, -1, x, q + 1, -1, 'glass_pane'); c.box(x - 2, 0, -1, x + 2, 0, 3, solid(p.base)); roofOn(k, roof === 'flat' || roof === 'crenel' ? 'crenel' : roof === 'onion' || roof === 'dome' ? 'onion' : 'spire', x - 2, h + 1, -1, x + 2, 3) }
  if (has('spire')) { const q = flat ? eaves + 1 : top; for (let i = 0; i < 8; i++) c.box(-Math.max(0, 1 - Math.floor(i / 3)), q + i, 1, Math.max(0, 1 - Math.floor(i / 3)), q + i, 1 + Math.max(0, 2 - Math.floor(i / 2)), p.accent.block) }
  const roofMark = flat ? eaves + 1 : top
  if (has('flag')) { const x = flat ? -hw + 1 : 0; const z = flat ? 1 : Math.round((D - 1) / 2); const b = flat ? eaves + 1 : top; c.box(x, b, z, x, b + 7, z, 'iron_bars').box(x + 1, b + 5, z, x + 4, b + 5, z, p.accent.block).box(x + 1, b + 6, z, x + 4, b + 6, z, M.white_wool!.block).box(x + 1, b + 7, z, x + 4, b + 7, z, second.block) }
  if (has('cross')) { const b = roofMark; c.box(0, b, 0, 0, b + 5, 0, p.accent.block).box(-2, b + 3, 0, 2, b + 3, 0, p.accent.block) }
  if (has('crescent')) { const b = top; for (const [x, h] of [[0, 1], [-1, 2], [-1, 3], [0, 4], [0, 0]] as const) c.set(x, b + h, Math.round((D - 1) / 2), 'gold_block') }
  if (has('bell')) { const b = roofMark; for (const x of [-1, 1]) c.box(x, b, 1, x, b + 2, 1, fence); c.box(-1, b + 3, 1, 1, b + 3, 1, solid(p.trim)).set(0, b + 2, 1, 'bell[attachment=ceiling,facing=north]') }
  if (has('antenna')) { const [x, z] = [hw - 2, D - 3]; const b = flat ? eaves + 1 : top; c.box(x, b, z, x, b + 9, z, 'iron_bars').box(x - 1, b + 6, z, x + 1, b + 6, z, 'iron_bars').set(x, b + 10, z, 'redstone_block') }
  if (has('dish')) { const b = flat ? eaves + 1 : top; c.box(0, b, D - 4, 0, b + 1, D - 4, 'iron_block'); for (const [x, h] of c.disc(3)) c.set(x, b + 5 + h, D - 4 - (Math.hypot(x, h) > 2 ? 2 : 1), 'white_concrete'); c.set(0, b + 3, D - 4, 'iron_block').set(0, b + 2, D - 4, 'iron_block').set(0, b + 5, D - 6, 'iron_bars') }
  if (has('helipad') && flat) { const z = Math.round((D - 1) / 2); c.box(-3, eaves + 1, z - 3, 3, eaves + 1, z + 3, 'gray_concrete'); for (const q of [-2, -1, 0, 1, 2]) c.set(-1, eaves + 1, z + q, 'white_concrete').set(1, eaves + 1, z + q, 'white_concrete'); c.set(0, eaves + 1, z, 'white_concrete') }
  if (has('ac') && flat) for (const [x, z] of [[-hw + 2, D - 4], [hw - 3, 2]] as const) c.box(x, eaves + 1, z, x + 1, eaves + 1, z + 1, 'iron_block').box(x, eaves + 2, z, x + 1, eaves + 2, z + 1, slab(M.stone!))
  if (has('solar')) { if (flat) for (let x = -hw + 2; x < hw - 1; x += 3) c.box(x, eaves + 1, 2, x + 1, eaves + 1, D - 3, 'daylight_detector') }
  if (has('smokestack')) for (const q of [0, 4]) { const [x, z] = [-hw + 2 + q, D - 3]; c.box(x, eaves + 1, z, x + 1, Math.max(top, eaves) + 7, z + 1, 'bricks').set(x, Math.max(top, eaves) + 8, z, 'campfire') }
  if (has('silo')) { const x = -hw - 5; c.cylinder(x, 0, 4, 2.6, 9, p.trim.block, true).cylinder(x, 4, 4, 2.6, 1, p.accent.block, true).sphere(x, 9, 4, 2.6, p.roof.block, true, 0) }
  if (has('garage')) { const x = hw + 1; c.box(x, 0, 1, x + 6, 0, 7, solid(p.base)).walls(x, 1, 1, x + 6, 4, 7, p.wall.block).box(x + 1, 1, 1, x + 5, 3, 1, 'light_gray_concrete').box(x, 5, 1, x + 6, 5, 7, p.roof.block).set(x + 3, 4, 4, 'lantern[hanging=true]'); for (const h of [2]) c.box(x + 1, h, 1, x + 5, h, 1, 'gray_concrete') }
  if (has('wings')) for (const q of [-1, 1]) { const [a, b] = [q * (hw + 1), q * (hw + 7)]; const [x1, x2] = [Math.min(a, b), Math.max(a, b)]; c.box(x1, 0, 2, x2, 0, D - 3, solid(p.base)).walls(x1, 1, 2, x2, H, D - 3, p.wall.block); for (let x = x1 + 2; x < x2; x += 2) for (const z of [2, D - 3]) c.box(x, 2, z, x, 3, z, 'glass_pane'); c.set((x1 + x2) / 2, H, Math.round(D / 2), 'lantern[hanging=true]'); roofOn(k, roof === 'dome' || roof === 'onion' || roof === 'steep' ? 'hip' : roof, x1, H + 1, 2, x2, D - 3) }
  if (has('wheel')) { const x = -hw - 2; const r = 4; for (const [a, b] of c.disc(r, true)) c.set(x, r + a, Math.round(D / 2) + b, p.accent.block); c.box(x, 1, Math.round(D / 2), x, r * 2 - 1, Math.round(D / 2), log(p.trim)).box(x, r, Math.round(D / 2) - r + 1, x, r, Math.round(D / 2) + r - 1, log(p.trim, 'z')).set(x + 1, r, Math.round(D / 2), log(p.trim, 'x')) }
  if (has('sails')) sails(k, 0, Math.max(top - 1, eaves), -2, Math.max(6, Math.round(hw + 3)))
  if (has('tables')) for (const x of [-hw + 1, hw - 1]) for (const z of [-5]) c.box(x, 0, z, x, 2, z, fence).box(x - 1, 3, z - 1, x + 1, 3, z + 1, slab(p.accent.shapes ? p.accent : M.red_wool!.shapes ? p.accent : p.roof)).put(x - 1, 0, z, stairs(p.floor, 'west')).put(x + 1, 0, z, stairs(p.floor, 'east'))
  if (has('fence')) { const [x, z1, z2] = [hw + 4, -6, D + 3]; c.ring(-x, 0, z1, x, z2, p.trim.wood ? `${p.trim.wood}_fence` : p.trim.rail).box(-1, 0, z1, 1, 0, z1, null); for (const q of [-2, 2]) c.box(q, 0, z1, q, 1, z1, solid(p.base)).set(q, 2, z1, 'lantern') }
  if (has('garden')) for (let x = -hw; x <= hw; x++) if (Math.abs(x) > 2) { if (x % 3) c.put(x, 0, -2, ['poppy', 'dandelion', 'cornflower', 'allium'][Math.abs(x) % 4]!); else c.put(x, 0, -2, leaf('azalea')) }
  if (has('hedge')) for (const q of [-1, 1]) c.box(q * (hw + 2), 0, 0, q * (hw + 2), 1, D - 1, leaf('oak'))
  if (has('trees')) for (const q of [-1, 1]) c.tree(q * (hw + 5), 0, 1, k.word('tree', 'oak'), 5)
  if (has('lamps')) for (const q of [-1, 1]) c.box(q * 3, 0, -4, q * 3, 2, -4, fence).set(q * 3, 3, -4, 'lantern')
  if (has('dock')) { c.box(-2, 0, -12, 2, 0, -2, solid(p.floor)); for (let z = -12; z <= -2; z += 3) for (const x of [-2, 2]) c.set(x, 1, z, fence); c.set(-2, 2, -12, 'lantern') }
  if (has('path')) for (let z = -9; z <= -2; z++) for (const x of [-1, 0, 1]) c.put(x, 0, z, slab(p.base.shapes ? p.base : M.stone!))
  if (has('snow')) { for (const [key, s] of [...c.cells]) { const [x, h, z] = [(key % 1024) - 512, Math.floor(key / 1048576) - 64, (Math.floor(key / 1024) % 1024) - 512]; if (h > eaves && /(_planks|_concrete|_wool|_block|bricks|stone|tiles)$/.test(s) && !c.has(x, h + 1, z)) c.set(x, h + 1, z, 'snow[layers=1]') } }
  if (has('webs')) for (const [x, z] of [[-hw + 1, 1], [hw - 1, 1]] as const) c.put(x, y + H - 1, z, 'cobweb')
  if (has('moat')) { const [x, z1, z2] = [hw + 3, -4, D + 2]; c.ring(-x, 0, z1, x, z2, solid(p.base)).ring(-x - 2, 0, z1 - 2, x + 2, z2 + 2, solid(p.base)).ring(-x - 1, 0, z1 - 1, x + 1, z2 + 1, 'water').box(-1, 0, z1 - 2, 1, 0, z1, solid(p.floor)) }
}
export function sails(k: Kit, x: number, y: number, z: number, r: number): void {
  const { c, p } = k
  c.set(x, y, z + 1, log(p.trim, 'z')).set(x, y, z, p.accent.block)
  for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) for (let i = 1; i <= r; i++) {
    const [a, b] = [x + dx * i, y + dy * i]
    c.set(a, b, z, `${woodOf(p)}_planks`)
    if (i > 1) c.set(a + 1, b, z, 'white_wool')
  }
}

// ───────────────────────────── Towers ─────────────────────────────

export function tower(k: Kit): void {
  const { c, p, tall } = k
  const r = k.n('r', 4, 2)
  const H = Math.max(4, Math.round(k.raw('h', 5) * tall))
  const F = k.floors
  const square = k.is('shape', 'square')
  const cz = r + 1
  const body = (y: number, h: number, q: number, m: State): void => void (square ? c.walls(-q, y, cz - q, q, y + h - 1, cz + q, m) : c.cylinder(0, y, cz, q, h, m, true))
  const plate = (y: number, q: number, m: State): void => void (square ? c.box(-q, y, cz - q, q, y, cz + q, m) : c.cylinder(0, y, cz, q, 1, m))
  const lean = k.raw('taper', 0)
  const top = F * H
  plate(0, r + 1, solid(p.base))
  const at = (f: number): number => Math.max(2, r - Math.floor(f * lean))
  for (let f = 0; f < F; f++) {
    const [y, q] = [1 + f * H, at(f)]
    body(y, H, q, k.is('stripes', 'yes') && f % 2 ? p.accent.block : p.wall.block)
    plate(y + H - 1, q, solid(p.floor))
    if (f < F - 1 || !k.is('top', 'cone')) body(y + H - 1, 1, q, p.trim.block)
    if (square) for (const a of [-q, q]) for (const b of [-q, q]) c.box(a, y, cz + b, a, y + H - 1, cz + b, log(p.trim))
    for (const [x, z] of [[0, cz - q], [0, cz + q], [-q, cz], [q, cz]] as const) if (f || z !== cz - q) c.box(x, y + 1, z, x, y + Math.min(2, H - 3), z, k.is('win', 'slit') ? 'iron_bars' : 'glass_pane')
    // A ladder on the back wall, beside the window.
    if (q > 1) { for (let h = y; h < y + H; h++) c.set(1, h, cz + q, c.get(1, h, cz + q) ? solid(p.wall) : solid(p.wall)).set(1, h, cz + q - 1, 'ladder[facing=south]'); c.set(-1, y + H - 2, cz, 'lantern[hanging=true]').set(-1, y + H - 1, cz, solid(p.floor)) }
  }
  c.box(0, 1, cz - r, 0, 2, cz - r, null).door(0, 1, cz - r, 'north', woodOf(p)).set(0, 0, cz - r - 1, solid(p.base)).put(0, 0, cz - r - 2, stairs(p.base, 'north'))
  const q = at(F - 1)
  const y = top + 1
  const ledge = (w: number, m: State): void => plate(y, w, m)
  switch (k.word('top', 'cone')) {
    case 'cone': ledge(q + 1, p.trim.block); if (square) roofOn(k, 'spire', -q, y + 1, cz - q, q, cz + q); else c.cone(0, y + 1, cz, q + 1.6, Math.round(q * 2.4) + 2, p.roof.block); break
    case 'battle': ledge(q + 1, solid(p.trim)); body(y + 1, 1, q + 1, p.wall.block); for (const [dx, dz] of square ? edge(q + 1) : c.disc(q + 1, true)) if ((dx + dz + 400) % 2 === 0) c.set(dx, y + 2, cz + dz, p.wall.block); c.set(0, y + 1, cz, 'lantern'); break
    case 'dome': ledge(q + 1, p.trim.block); c.sphere(0, y + 1, cz, q, p.roof.block, true, 0).box(0, y + 2 + q, cz, 0, y + 4 + q, cz, p.accent.block); break
    case 'onion': ledge(q + 1, p.trim.block); onion(c, 0, y + 1, cz, Math.max(2, q), p.roof, p); break
    case 'lamp': ledge(q + 2, solid(p.trim)); for (const [dx, dz] of square ? edge(q + 2) : c.disc(q + 2, true)) c.set(dx, y + 1, cz + dz, p.trim.rail); body(y + 1, 3, Math.max(1, q - 1), 'glass'); c.box(0, y + 1, cz, 0, y + 3, cz, 'glowstone'); if (square) c.box(-q, y + 4, cz - q, q, y + 4, cz + q, solid(p.roof)); else c.cone(0, y + 4, cz, q + 0.6, q + 2, p.roof.block); break
    case 'clock': { const e = Math.max(3, q + 1); c.box(-e, y, cz - e, e, y + 7, cz + e, p.wall.block).box(-e + 1, y + 1, cz - e + 1, e - 1, y + 6, cz + e - 1, null).ring(-e, y, cz - e, e, cz + e, p.trim.block); for (const z of [cz - e, cz + e]) { c.box(-2, y + 1, z, 2, y + 5, z, 'white_concrete').box(0, y + 3, z, 0, y + 5, z, 'black_concrete').set(1, y + 3, z, 'black_concrete') } c.set(0, y + 1, cz, 'lantern'); roofOn(k, 'spire', -e, y + 8, cz - e, e, cz + e); break }
    case 'globe': ledge(q + 1, p.trim.block); c.sphere(0, y + q + 3, cz, q + 2.5, p.roof.block).sphere(0, y + q + 3, cz, 1, 'glowstone', false); for (const [dx, dz] of c.disc(q + 4, true)) c.set(dx, y + q + 3, cz + dz, p.accent.block); for (let i = 0; i < 9; i++) c.set(0, y + 2 * q + 5 + i, cz, i > 6 ? 'redstone_block' : 'iron_bars'); break
    case 'hut': c.box(-q - 2, y, cz - q - 2, q + 2, y, cz + q + 2, solid(p.floor)).walls(-q - 1, y + 1, cz - q - 1, q + 1, y + 1, cz + q + 1, p.trim.rail); for (const a of [-q - 1, q + 1]) for (const b of [-q - 1, q + 1]) c.box(a, y + 1, cz + b, a, y + 3, cz + b, log(p.trim)); roofOn(k, 'hip', -q - 1, y + 4, cz - q - 1, q + 1, cz + q + 1); c.set(0, y + 3, cz, 'lantern[hanging=true]'); break
    case 'bell': for (const a of [-q, q]) for (const b of [-q, q]) c.box(a, y, cz + b, a, y + 4, cz + b, solid(p.trim)); ledge(q, solid(p.floor)); roofOn(k, 'hip', -q, y + 5, cz - q, q, cz + q); c.set(0, y + 4, cz, 'bell[attachment=ceiling,facing=north]').set(1, y + 4, cz, 'lantern[hanging=true]'); break
    default: ledge(q + 1, solid(p.roof)); body(y + 1, 1, q + 1, p.trim.rail); c.set(0, y + 1, cz, 'lantern')
  }
  for (const name of listOf(k, 'with')) {
    if (name === 'vines') for (let h = 2; h < top; h += 3) c.set(-r + 1, h, cz - r + 1, leaf('oak'))
    if (name === 'base') { c.cylinder(0, 0, cz, r + 4, 1, solid(p.base)); for (const [dx, dz] of c.disc(r + 4, true)) if ((dx * 3 + dz + 300) % 4 === 0) c.put(dx, 1, cz + dz, leaf('oak')); c.box(0, 1, cz - r - 4, 0, 1, cz - r - 1, null) }
    if (name === 'stairs') for (let i = 0; i < top; i++) { const a = i * 0.45; const [x, z] = [Math.round(Math.cos(a) * (r + 1.4)), Math.round(Math.sin(a) * (r + 1.4))]; if (!(Math.abs(x) < 2 && z < 0 && i < 5)) c.put(x, 1 + i, cz + z, solid(p.trim)) }
  }
}
const edge = (q: number): [number, number][] => { const out: [number, number][] = []; for (let a = -q; a <= q; a++) for (let b = -q; b <= q; b++) if (Math.abs(a) === q || Math.abs(b) === q) out.push([a, b]); return out }

export function skyscraper(k: Kit): void {
  const { c, p, tall, look } = k
  const [W, D] = [odd(k.n('w', 15), 9), odd(k.n('d', 15), 9)]
  const H = Math.round(k.raw('h', 4) * Math.min(1.5, tall))
  const F = Math.min(40, k.floors)
  const pattern = k.word('face', 'grid')
  const glass = look.glass ?? k.word('glass', 'light_blue_stained_glass')
  const pane = glass.endsWith('_pane') ? glass.replace('_pane', '') : glass
  const steps = k.raw('steps', 0)
  const twist = k.is('twist', 'yes')
  const mid = (D - 1) / 2
  const draw = (ox: number, floors: number): number => {
    const half = (f: number): [number, number] => { const cut = steps ? Math.floor((f / floors) * (steps + 1)) * 2 : 0; return [Math.max(3, (W - 1) / 2 - cut), Math.max(3, mid - cut)] }
    for (let f = 0; f < floors; f++) {
      const [a, b] = half(f)
      const y = 1 + f * H
      const round = k.is('shape', 'round')
      const shift = twist ? Math.round(Math.sin(f / 4) * 3) : 0
      const x0 = ox + shift
      if (round) {
        c.cylinder(x0, y, mid, a, H - 1, pane, true).cylinder(x0, y + H - 1, mid, a, 1, p.trim.block)
        for (const [dx, dz] of c.disc(a, true)) if ((dx * 5 + dz * 3 + 300) % 7 === 0) c.box(x0 + dx, y, mid + dz, x0 + dx, y + H - 2, mid + dz, p.wall.block)
      } else {
        c.walls(x0 - a, y, mid - b, x0 + a, y + H - 2, mid + b, pane).box(x0 - a, y + H - 1, mid - b, x0 + a, y + H - 1, mid + b, solid(p.floor)).ring(x0 - a, y + H - 1, mid - b, x0 + a, mid + b, pattern === 'vertical' ? pane : p.trim.block)
        const step = pattern === 'bands' ? 99 : pattern === 'vertical' ? 2 : 4
        for (let q = 0; q <= Math.max(a, b); q += step) for (const e of q ? [-q, q] : [0]) {
          const hi = pattern === 'vertical' ? y + H - 1 : y + H - 2
          if (Math.abs(e) <= a) for (const z of [mid - b, mid + b]) c.box(x0 + e, y, z, x0 + e, hi, z, p.wall.block)
          if (Math.abs(e) <= b) for (const x of [x0 - a, x0 + a]) c.box(x, y, mid + e, x, hi, mid + e, p.wall.block)
        }
        for (const x of [x0 - a, x0 + a]) for (const z of [mid - b, mid + b]) c.box(x, y, z, x, y + H - 1, z, p.wall.block)
      }
      if (f % 2 === 0) c.set(x0, y + H - 2, mid, 'lantern[hanging=true]').set(x0, y + H - 1, mid, solid(p.floor))
    }
    const [a, b] = half(floors - 1)
    const y = 1 + floors * H
    const x0 = ox + (twist ? Math.round(Math.sin((floors - 1) / 4) * 3) : 0)
    const lid = (m: State): void => void (k.is('shape', 'round') ? c.cylinder(x0, y - 1, mid, a, 1, m) : c.box(x0 - a, y - 1, mid - b, x0 + a, y - 1, mid + b, m))
    lid(solid(p.roof))
    switch (k.word('crown', 'flat')) {
      case 'spire': { let h = y; for (let q = Math.min(a, b) - 1; q > 0; q--, h += 2) c.box(x0 - q, h, mid - q, x0 + q, h + 1, mid + q, p.wall.block); c.box(x0, h, mid, x0, h + 12, mid, 'iron_bars').set(x0, h + 13, mid, 'redstone_block'); return h + 13 }
      case 'slant': for (let q = -b; q <= b; q++) c.box(x0 - a, y, mid + q, x0 + a, y + Math.round((q + b) * 0.7), mid + q, q === b || (q + b) % 2 ? pane : p.wall.block); return y + Math.round(2 * b * 0.7)
      case 'dome': c.sphere(x0, y, mid, Math.min(a, b) - 1, p.accent.block, true, 0); return y + b
      case 'point': { let h = y; for (let q = Math.min(a, b); q >= 0; q--, h += 2) c.walls(x0 - q, h, mid - q, x0 + q, h + 1, mid + q, q % 2 ? pane : p.wall.block); return h }
      case 'garden': c.ring(x0 - a, y, mid - b, x0 + a, mid + b, p.trim.rail).box(x0 - a + 1, y - 1, mid - b + 1, x0 + a - 1, y - 1, mid + b - 1, 'grass_block'); for (const q of [-2, 2]) c.tree(x0 + q, y, mid + q, 'oak', 4); return y + 5
      case 'pad': c.cylinder(x0, y, mid, Math.min(a, b), 1, 'gray_concrete'); for (const q of [-2, -1, 0, 1, 2]) c.set(x0 - 1, y, mid + q, 'white_concrete').set(x0 + 1, y, mid + q, 'white_concrete'); c.set(x0, y, mid, 'white_concrete'); return y
      case 'frame': c.ring(x0 - a, y, mid - b, x0 + a, mid + b, p.wall.block); for (const x of [x0 - a, x0 + a]) c.box(x, y, mid - 2, x, y + 8, mid + 2, p.wall.block).box(x, y + 3, mid - 1, x, y + 7, mid + 1, null); c.box(x0 - a, y + 8, mid - 2, x0 + a, y + 8, mid + 2, p.wall.block); return y + 8
      case 'pool': c.ring(x0 - a, y, mid - b, x0 + a, mid + b, pane).box(x0 - a + 2, y - 1, mid - b + 2, x0 + a - 2, y - 1, mid + b - 2, 'water').box(x0 - a + 1, y - 2, mid - b + 1, x0 + a - 1, y - 2, mid + b - 1, p.trim.block); return y
      default: c.ring(x0 - a, y, mid - b, x0 + a, mid + b, p.wall.block).box(x0 - 2, y, mid - 1, x0 + 1, y + 1, mid + 1, 'light_gray_concrete').box(x0 + a - 2, y, mid, x0 + a - 2, y + 5, mid, 'iron_bars'); return y + 5
    }
  }
  const twins = k.is('twin', 'yes')
  const gap = (W - 1) / 2 + 3
  const all = twins ? [-gap, gap] : [0]
  c.box(all[0]! - (W - 1) / 2 - 2, 0, -2, all.at(-1)! + (W - 1) / 2 + 2, 0, D + 1, solid(p.base))
  all.forEach((x, i) => draw(x, i ? Math.max(3, F - k.raw('less', 0)) : F))
  if (twins) { const y = 1 + Math.floor(F / 2) * H; c.box(-gap + (W - 1) / 2, y + 3, mid - 1, gap - (W - 1) / 2, y + 3, mid + 1, solid(p.trim)).box(-gap + (W - 1) / 2, y, mid - 1, gap - (W - 1) / 2, y, mid + 1, solid(p.trim)); for (const z of [mid - 1, mid + 1]) c.box(-gap + (W + 1) / 2, y + 1, z, gap - (W + 1) / 2, y + 2, z, pane) }
  for (const x of all) { c.box(x - 1, 1, 0, x + 1, 2, 0, null).box(x - 3, 3, -2, x + 3, 3, -1, p.trim.block); for (const q of [-3, 3]) c.box(x + q, 1, -2, x + q, 2, -2, 'iron_bars'); c.set(x, 2, -1, 'lantern[hanging=true]') }
}

// ───────────────────────────── Columns, naves, walls ─────────────────────────────

export function temple(k: Kit): void {
  const { c, p, tall } = k
  const [W, D] = [odd(k.n('w', 15), 9), odd(k.n('d', 21), 9)]
  const H = Math.max(4, Math.round(k.raw('h', 7) * tall))
  const hw = (W - 1) / 2
  const steps = k.raw('steps', 3)
  for (let i = 0; i < steps; i++) { const q = steps - i; c.box(-hw - q, i, -q, hw + q, i, D - 1 + q, p.base.block); if (p.base.shapes) c.skirt(-hw - q, i, -q, hw + q, D - 1 + q, p.base, 'bottom') }
  const y = steps
  c.box(-hw, y - 1, 0, hw, y - 1, D - 1, solid(p.floor))
  const gap = Math.max(2, k.raw('gap', 3))
  const line = (len: number): number[] => { const n = Math.max(1, Math.round(len / gap)); return Array.from({ length: n + 1 }, (_, i) => Math.round((i * len) / n)) }
  const column = (x: number, z: number): void => void c.box(x, y, z, x, y + H - 1, z, log(p.trim)).set(x, y + H - 1, z, p.trim.block)
  for (const a of line(W - 1)) for (const z of [0, D - 1]) column(-hw + a, z)
  for (const a of line(D - 1)) for (const x of [-hw, hw]) column(x, a)
  // The middle stays open to walk through.
  c.box(0, y, 0, 0, y + H - 2, 0, null)
  if (!k.is('open', 'yes')) { const q = 3; c.walls(-hw + q, y, q, hw - q, y + H - 1, D - 1 - q, p.wall.block); archway(c, 0, y, q, q, 1, Math.min(5, H - 1), p.trim); c.set(0, y, D - 2 - q, p.accent.block).set(0, y + 1, D - 2 - q, 'lantern') }
  c.box(-hw, y + H, 0, hw, y + H, D - 1, p.wall.block).skirt(-hw - 1, y + H, -1, hw + 1, D, p.trim, 'top')
  const roof = (k.look.roof === 'pagoda' ? 'pagoda' : k.word('roof', 'gable')) as Roof
  roofOn(k, ROOFS.includes(roof) ? roof : 'gable', -hw, y + H + 1, 0, hw, D - 1)
  if (k.is('with', 'statues')) for (const q of [-1, 1]) c.box(q * (hw + steps + 2), 0, -2, q * (hw + steps + 2), 0, -2, p.base.block).box(q * (hw + steps + 2), 1, -2, q * (hw + steps + 2), 3, -2, p.accent.block)
  for (const q of [-2, 2]) c.put(q, y, -0 + 1, 'lantern')
  if (k.is('fire', 'yes')) c.box(-1, y, Math.round(D / 2), 1, y, Math.round(D / 2), p.accent.block).set(0, y + 1, Math.round(D / 2), 'campfire')
}

export function church(k: Kit): void {
  const { c, p, tall } = k
  const W = odd(k.n('w', 11), 9)
  const L = k.n('l', 21, 13)
  const H = Math.max(6, Math.round(k.raw('h', 9) * tall))
  const hw = (W - 1) / 2
  const towers = k.word('tower', 'one')
  const win = k.word('glass', 'light_blue_stained_glass_pane')
  c.box(-hw, 0, 0, hw, 0, L, solid(p.base)).box(-hw + 1, 0, 1, hw - 1, 0, L - 1, solid(p.floor)).skirt(-hw - 1, 0, -1, hw + 1, L + 1, p.base, 'bottom')
  c.walls(-hw, 1, 0, hw, H, L, p.wall.block)
  for (let z = 3; z < L - 1; z += 4) for (const x of [-hw, hw]) { c.box(x, 3, z, x, H - 2, z, win).box(x + Math.sign(x), 1, z + 2, x + Math.sign(x), H - 3, z + 2, p.trim.block).set(x + Math.sign(x), H - 2, z + 2, stairs(p.trim, x < 0 ? 'east' : 'west')) }
  roofOn(k, k.look.roof === 'flat' || k.look.roof === 'pagoda' ? k.look.roof : (k.word('roof', 'steep') as Roof), -hw, H + 1, 0, hw, L)
  if (k.is('transept', 'yes')) { const z = Math.round(L * 0.6); c.box(-hw - 5, 0, z - 3, hw + 5, 0, z + 3, solid(p.base)).walls(-hw - 5, 1, z - 3, hw + 5, H - 1, z + 3, p.wall.block).box(-hw + 1, 1, z - 2, hw - 1, H - 1, z + 2, null).box(-hw, 1, z - 2, -hw, H - 2, z + 2, null).box(hw, 1, z - 2, hw, H - 2, z + 2, null); for (const x of [-hw - 5, hw + 5]) c.box(x, 3, z, x, H - 3, z, win); roofOn(k, 'side', -hw - 5, H, z - 3, -hw - 1, z + 3); roofOn(k, 'side', hw + 1, H, z - 3, hw + 5, z + 3) }
  // Inside: benches, an aisle and an altar.
  for (let z = 4; z < L - 5; z += 2) for (let x = -hw + 2; x <= hw - 2; x++) if (Math.abs(x) > 1) c.put(x, 1, z, stairs(M.spruce!, 'south'))
  c.box(-1, 1, 2, 1, 1, L - 5, `${/red|gold/.test(p.accent.name) ? 'red' : 'light_blue'}_carpet`).box(-2, 1, L - 3, 2, 1, L - 2, solid(p.trim)).set(0, 2, L - 2, p.accent.block).set(-2, 2, L - 2, 'lantern').set(2, 2, L - 2, 'lantern')
  for (let z = 5; z < L - 2; z += 6) c.set(0, H, z, 'iron_chain[axis=y]').set(0, H - 1, z, 'lantern[hanging=true]').put(0, H + 1, z, solid(p.floor))
  const rose = (z: number, y: number): void => { for (const [x, h] of c.disc(2)) c.set(x, y + h, z, Math.hypot(x, h) > 1.5 ? p.trim.block : win) }
  const mark = (x: number, y: number, z: number): void => {
    const kind = k.word('mark', 'cross')
    if (kind === 'cross') c.box(x, y, z, x, y + 4, z, p.accent.block).box(x - 1, y + 3, z, x + 1, y + 3, z, p.accent.block)
    else if (kind === 'star') c.set(x, y, z, p.accent.block).box(x - 1, y + 2, z, x + 1, y + 2, z, p.accent.block).box(x, y + 1, z, x, y + 3, z, p.accent.block)
    else c.box(x, y, z, x, y + 1, z, p.accent.block)
  }
  const rise = (x: number, z: number, h: number, q: number): void => {
    c.walls(x - q, 0, z - q, x + q, h, z + q, p.wall.block)
    for (const a of [-q, q]) for (const b of [-q, q]) c.box(x + a, 0, z + b, x + a, h, z + b, p.trim.block)
    for (let y = 5; y < h - 5; y += 5) c.box(x, y, z - q, x, y + 2, z - q, win)
    for (const [dx, dz] of [[0, -q], [0, q], [-q, 0], [q, 0]] as const) c.box(x + dx, h - 3, z + dz, x + dx, h - 1, z + dz, null)
    c.set(x, h, z, 'bell[attachment=ceiling,facing=north]')
    const kind = k.word('top', 'spire')
    const top = kind === 'onion' ? (c.box(x - q, h + 1, z - q, x + q, h + 1, z + q, solid(p.trim)), onion(c, x, h + 2, z, q + 1, p.roof, p)) : kind === 'flat' ? (roofOn(k, 'crenel', x - q, h + 1, z - q, x + q, z + q)) : roofOn(k, 'spire', x - q, h + 1, z - q, x + q, z + q)
    mark(x, top + 1, z)
  }
  if (towers === 'one') rise(0, -2, H + k.raw('rise', 12), 3)
  if (towers === 'two') for (const q of [-1, 1]) rise(q * (hw - 1), -1, H + k.raw('rise', 12), 3)
  if (towers === 'center') { const z = Math.round(L * 0.6); const r = hw - 1; c.cylinder(0, H + 2, z, r, 4, p.wall.block, true).sphere(0, H + 6, z, r, p.roof.block, true, 0); mark(0, H + 7 + r, z) }
  if (towers === 'five') { for (const [x, z, h] of [[-hw + 1, 2, 5], [hw - 1, 2, 5], [-hw + 1, L - 2, 5], [hw - 1, L - 2, 5], [0, Math.round(L / 2), 10]] as const) { c.cylinder(x, H + 2, z, 2, h, p.wall.block, true); onion(c, x, H + 2 + h, z, h > 5 ? 4 : 3, h > 5 ? p.accent : p.roof, p) } }
  const door = towers === 'one' ? -5 : 0
  c.box(-1, 1, door, 1, 3, door === -5 ? 0 : 0, null).box(-1, 1, door, 1, 3, door, p.trim.block).box(0, 1, door, 0, 2, door, null).door(0, 1, door, 'north', 'dark_oak').set(0, 0, door, solid(p.base)).box(-1, 0, door - 1, 1, 0, door - 1, stairs(p.base, 'north'))
  if (door) c.box(-1, 0, -4, 1, 0, -1, solid(p.floor)).box(-1, 1, 1, 1, 3, 1, null).box(-1, 1, 0, 1, 3, 1, null)
  if (towers !== 'one') rose(0, Math.min(H - 1, 7))
}

/** What a style's roof becomes on a castle's towers. */
const TOWER_TOPS: Partial<Record<Roof, string>> = { pagoda: 'pagoda', onion: 'onion', dome: 'onion', steep: 'cone', gable: 'cone', spire: 'cone', crenel: 'battle', flat: 'battle' }
export function fort(k: Kit): void {
  const { c, p, tall, look } = k
  const R = k.n('r', 15, 9)
  const H = Math.max(4, Math.round(k.raw('h', 7) * tall))
  const D = 2 * R
  const t = k.n('t', 3, 2)
  const square = k.is('shape', 'square')
  const tops = k.word('top', 'cone')
  // The style gives the towers their hats: pointed in the north, domes in the east, battlements where roofs are flat.
  const roof = (look.roof && TOWER_TOPS[look.roof]) || tops
  const one = (x: number, z: number, q: number, h: number): void => {
    if (square || roof === 'pagoda') {
      c.walls(x - q, 0, z - q, x + q, h, z + q, p.wall.block).box(x - q, 0, z - q, x + q, 1, z + q, solid(p.base)).box(x - q, h, z - q, x + q, h, z + q, solid(p.floor))
      for (let y = 4; y < h - 1; y += 4) for (const [dx, dz] of [[0, -q], [0, q], [-q, 0], [q, 0]] as const) c.box(x + dx, y, z + dz, x + dx, y + 1, z + dz, 'iron_bars')
      roofOn(k, roof === 'pagoda' ? 'pagoda' : roof === 'battle' ? 'crenel' : roof === 'flat' ? 'flat' : roof === 'hip' ? 'hip' : 'spire', x - q, h + 1, z - q, x + q, z + q)
      if (roof === 'battle' || roof === 'flat') c.set(x, h + 2, z, 'lantern')
      return
    }
    c.cylinder(x, 0, z, q, h, p.wall.block, true).cylinder(x, 0, z, q + 0.6, 2, solid(p.base), true).cylinder(x, h, z, q + 1, 1, solid(p.trim))
    for (let y = 4; y < h - 1; y += 4) for (const [dx, dz] of [[0, -q], [0, q], [-q, 0], [q, 0]] as const) c.box(x + dx, y, z + dz, x + dx, y + 1, z + dz, 'iron_bars')
    if (roof === 'battle') { c.cylinder(x, h + 1, z, q + 1, 1, p.wall.block, true); for (const [dx, dz] of c.disc(q + 1, true)) if ((dx + dz + 200) % 2 === 0) c.set(x + dx, h + 2, z + dz, p.wall.block); c.set(x, h + 1, z, 'lantern') }
    else if (roof === 'onion' || roof === 'dome') onion(c, x, h + 1, z, q, p.roof, p)
    else { c.cone(x, h + 1, z, q + 1.5, q * 2 + 3, p.roof.block); c.box(x, h + q * 2 + 4, z, x, h + q * 2 + 6, z, 'iron_bars').box(x + 1, h + q * 2 + 6, z, x + 2, h + q * 2 + 6, z, p.accent.block) }
  }
  // Curtain with a walk.
  c.walls(-R, 0, 0, R, H, D, p.wall.block).walls(-R, 0, 0, R, 1, D, solid(p.base)).walls(-R + 1, 0, 1, R - 1, H - 1, D - 1, p.wall.block).ring(-R, H, 0, R, D, p.trim.block)
  battlements(c, -R, H + 1, 0, R, D, p.wall.block)
  const corners = k.raw('towers', 4)
  const spots: [number, number][] = [[-R, 0], [R, 0], [-R, D], [R, D], ...(corners >= 6 ? [[-R, R], [R, R]] as [number, number][] : []), ...(corners >= 8 ? [[0, D], [-Math.round(R / 2), 0], [Math.round(R / 2), 0]] as [number, number][] : [])]
  for (const [x, z] of corners === 2 ? spots.slice(0, 2) : spots) one(x, z, t, H + 5)
  // Gate.
  c.box(-4, 0, -2, 4, H + 3, 3, p.wall.block).box(-4, 0, -2, 4, 1, -2, solid(p.base)); battlements(c, -4, H + 4, -2, 4, 3, p.wall.block)
  archway(c, 0, 0, -2, 3, 1, 5, p.trim.shapes ? p.trim : p.base)
  c.set(0, 4, -2, 'iron_bars').set(-2, 3, -3, 'lantern').set(2, 3, -3, 'lantern')
  for (const q of [-2, 2]) c.set(q, 2, -3, stairs(p.trim, 'north', 'top'))
  for (const q of [-3, 3]) c.box(q, H - 3, -3, q, H + 1, -3, p.accent.block)
  const keep = k.word('keep', 'square')
  const z0 = R + 2
  const q = Math.max(4, Math.round(R * 0.38))
  const h = H + k.raw('rise', 7)
  if (keep === 'round') one(0, z0 + q - 2, q, h + 3)
  else if (keep !== 'none') {
    c.walls(-q, 0, z0, q, h, z0 + 2 * q - 2, p.wall.block).box(-q, 0, z0, q, 0, z0 + 2 * q - 2, solid(p.floor)).box(-q, h, z0, q, h, z0 + 2 * q - 2, solid(p.floor))
    for (let y = 4; y < h - 2; y += 4) for (const a of [-q + 2, q - 2]) c.box(a, y, z0, a, y + 1, z0, 'glass_pane').box(a, y, z0 + 2 * q - 2, a, y + 1, z0 + 2 * q - 2, 'glass_pane')
    c.box(0, 1, z0, 0, 2, z0, null).door(0, 1, z0, 'north', 'dark_oak').put(0, 0, z0 - 1, stairs(p.base, 'north')).set(0, h - 1, z0 + q, 'lantern[hanging=true]')
    for (const a of [-q, q]) for (const b of [z0, z0 + 2 * q - 2]) c.box(a, 0, b, a, h + 1, b, p.trim.block)
    roofOn(k, (roof === 'pagoda' ? 'pagoda' : roof === 'onion' ? 'dome' : keep === 'crenel' || roof === 'battle' ? 'crenel' : 'hip') as Roof, -q, h + 1, z0, q, z0 + 2 * q - 2)
    if (keep === 'twin') for (const a of [-q, q]) one(a, z0, 2, h + 4)
  }
  if (k.is('with', 'moat')) { const e = R + t + 3; c.ring(-e, 0, -t - 5, e, D + t + 3, solid(p.base)).ring(-e - 3, 0, -t - 8, e + 3, D + t + 6, solid(p.base)).ring(-e - 1, 0, -t - 6, e + 1, D + t + 4, 'water').ring(-e - 2, 0, -t - 7, e + 2, D + t + 5, 'water').box(-2, 0, -t - 8, 2, 0, -3, solid(p.floor)) }
  for (const q2 of [-1, 1]) c.put(q2 * Math.round(R / 2), 0, 6, 'hay_block[axis=y]').box(q2 * 4, 0, 7, q2 * 4, 2, 7, 'oak_fence').set(q2 * 4, 3, 7, 'lantern')
}

export function dome(k: Kit): void {
  const { c, p } = k
  const r = k.n('r', 7, 4)
  const h = Math.round(k.raw('h', 0) * k.tall)
  const cz = r + 1
  const shell = k.is('shell', 'glass') ? 'glass' : p.roof.block
  c.cylinder(0, 0, cz, r + 1, 1, solid(p.base)).cylinder(0, 0, cz, r - 1, 1, solid(p.floor))
  if (h) { c.cylinder(0, 1, cz, r, h, p.wall.block, true).cylinder(0, h, cz, r + 1, 1, p.trim.block, true); for (const [x, z] of c.disc(r, true)) if ((x * 3 + z * 5 + 600) % 4 === 0 && h > 3) c.box(x, 2, cz + z, x, h - 1, cz + z, 'glass_pane') }
  c.sphere(0, 1 + h, cz, r, shell, true, 0)
  // Ribs hold a glass or panelled shell.
  if (k.is('ribs', 'yes')) for (const k2 of [...c.cells.keys()]) { const y = Math.floor(k2 / 1048576) - 64; const [x, z] = [(k2 % 1024) - 512, (Math.floor(k2 / 1024) % 1024) - 512 - cz]; if (y > h && (x === 0 || z === 0 || Math.abs(x) === Math.abs(z) || (y - h) % 3 === 0)) c.set(x, y, z + cz, p.trim.block) }
  c.box(-1, 1, cz - r - 1, 1, 3, cz - r + 1, null).box(-1, 3, cz - r, 1, 3, cz - r, p.trim.block).box(-1, 1, cz - r, -1, 2, cz - r, p.trim.block).box(1, 1, cz - r, 1, 2, cz - r, p.trim.block)
  c.box(-1, 0, cz - r - 2, 1, 0, cz - r - 2, stairs(p.base, 'north'))
  furnish(k, listOf(k, 'in'), 1, -Math.floor(r * 0.6), cz - r + 2, Math.floor(r * 0.6), cz + Math.floor(r * 0.6), () => false)
  c.put(0, h + r, cz, 'lantern[hanging=true]')
  const more = listOf(k, 'with')
  if (more.includes('slit')) { c.box(0, h + 2, cz - r - 1, 0, h + r, cz - 1, null); c.line(0, h + 3, cz, 0, h + r + 1, cz - r - 1, 'iron_block').line(1, h + 3, cz, 1, h + r + 1, cz - r - 1, 'iron_block'); c.box(0, 1, cz, 1, h + 3, cz, 'iron_block') }
  if (more.includes('tunnel')) { for (const x of [-2, 2]) c.box(x, 1, cz - r - 4, x, 2, cz - r, p.roof.block); c.box(-2, 3, cz - r - 4, 2, 3, cz - r, p.roof.block).box(-2, 0, cz - r - 4, 2, 0, cz - r, solid(p.floor)).box(-1, 1, cz - r - 4, 1, 2, cz - r + 1, null) }
  if (more.includes('tip')) c.box(0, h + r + 2, cz, 0, h + r + 4, cz, p.accent.block)
  if (more.includes('minarets')) for (const q of [-1, 1]) { const x = q * (r + 4); c.cylinder(x, 0, 2, 1.6, h + r + 5, p.wall.block).cylinder(x, h + r + 2, 2, 2.5, 1, p.trim.block); onion(c, x, h + r + 5, 2, 2, p.accent, p) }
  if (more.includes('grass')) for (const k2 of [...c.cells.keys()]) { const y = Math.floor(k2 / 1048576) - 64; if (y > h + 1 && !c.cells.has(k2 + 1048576) && ((k2 % 1024) * 7) % 11 === 0) c.cells.set(k2 + 1048576, 'poppy') }
}

/** Round houses with a roof to a point: huts, yurts, tents. */
export function hut(k: Kit): void {
  const { c, p, tall } = k
  const r = k.n('r', 4, 3)
  const h = Math.round(k.raw('h', 3) * tall)
  const cz = r + 1
  const up = k.raw('up', 0)
  if (up) for (const [x, z] of c.disc(r - 1, true)) if ((x + z + 100) % 3 === 0) c.box(x, 0, cz + z, x, up, cz + z, log(p.trim))
  c.cylinder(0, up, cz, r + (up ? 1 : 0), 1, solid(p.floor))
  if (h) c.cylinder(0, up + 1, cz, r, h, p.wall.block, true)
  if (h > 1) for (const [x, z] of [[-r, cz], [r, cz], [0, cz + r]] as const) c.set(x, up + 2, z, 'glass_pane')
  const peak = k.n('peak', r + 1)
  c.cone(0, up + 1 + h, cz, r + (h ? 1 : 0.3), peak, p.roof.block)
  if (k.is('poles', 'yes')) for (const [dx, dz] of [[-1, 0], [1, 0], [0, 1]] as const) c.line(0, up + h + peak, cz, dx * 2, up + h + peak + 2, cz + dz * 2, 'oak_fence')
  if (k.is('bands', 'yes')) for (const [x, z] of c.disc(r + 0.3, true)) c.set(x, up + 1, cz + z, p.accent.block)
  c.box(0, up + 1, cz - r - 1, 0, up + 2, cz - r + 1, null)
  if (h) c.set(0, up + 3, cz - r, p.trim.block).put(-1, up + 1, cz - r, p.trim.block).put(1, up + 1, cz - r, p.trim.block)
  if (up) c.box(0, 0, cz - r - 2, 0, up, cz - r - 2, solid(p.trim)).box(0, 0, cz - r - 3, 0, up, cz - r - 3, 'ladder[facing=south]')
  c.set(0, up + 1, cz, 'campfire')
  furnish(k, listOf(k, 'in'), up + 1, -r + 2, cz - r + 2, r - 2, cz + r - 2, (x, z) => !x && z === cz)
}

export function pyramid(k: Kit): void {
  const { c, p, tall } = k
  const R = k.n('r', 13, 6)
  const step = Math.max(1, k.raw('step', 1))
  const rise = Math.max(1, Math.round(k.raw('rise', 1) * tall))
  const top = k.raw('flat', 0)
  let y = 0
  let n = 0
  for (let q = R; q >= top; q -= step, n++) {
    for (let i = 0; i < rise; i++, y++) c.box(-q, y, R - q, q, y, R + q, n % 4 === 3 && k.is('bands', 'yes') ? p.trim.block : p.wall.block)
    if (rise > 1 && p.trim.shapes) c.ring(-q, y - 1, R - q, q, R + q, p.trim.block)
  }
  // Only the shell is needed; the inside is a chamber.
  const in1 = Math.max(2, R - 5)
  for (let h = 1; h < Math.min(6, Math.round(y / 2)); h++) c.box(-Math.min(4, in1), h, R - 3, Math.min(4, in1), h, R + 3, null)
  c.box(0, 1, 0, 0, 2, R - 3, null).set(0, Math.min(5, Math.round(y / 2) - 1), R, 'lantern[hanging=true]').set(0, 1, R + 2, p.accent.block)
  c.box(-1, 1, 0, -1, 3, 1, p.trim.block).box(1, 1, 0, 1, 3, 1, p.trim.block).box(-1, 3, 0, 1, 3, 1, p.trim.block).put(0, 0, -1, stairs(p.trim, 'north'))
  if (k.is('stair', 'yes')) for (let i = 0; i < y; i++) { const q = R - Math.floor(i / rise) * step; for (let x = -1; x <= 1; x++) c.set(x, i, R - q - 1, stairs(p.trim, 'north')) }
  const cap = k.word('top', 'none')
  if (cap === 'gold') c.box(-1, y - 2, R - 1, 1, y - 2, R + 1, 'gold_block').set(0, y - 1, R, 'gold_block')
  if (cap === 'temple') { const q = Math.max(2, top); c.walls(-q, y, R - q, q, y + 3, R + q, p.wall.block).box(-q, y + 4, R - q, q, y + 4, R + q, p.trim.block).box(0, y, R - q, 0, y + 1, R - q, null).set(0, y + 3, R, 'lantern[hanging=true]').ring(-q, y + 5, R - q, q, R + q, slab(p.trim)) }
  if (cap === 'glass') for (let i = 0; i < 4; i++) c.ring(-3 + i, y + i, R - 3 + i, 3 - i, R + 3 - i, 'glass')
  for (const q of [-3, 3]) c.box(q, 0, -3, q, 1, -3, p.trim.block).set(q, 2, -3, 'lantern')
}

export function gate(k: Kit): void {
  const { c, p, tall } = k
  const W = odd(k.n('w', 11), 5)
  const H = Math.max(4, Math.round(k.n('h', 9) * tall))
  const D = k.n('d', 3, 1)
  const hw = (W - 1) / 2
  const light = (): void => { for (const q of [-hw - 1, hw + 1]) c.put(q, 0, -1, solid(p.base)).put(q, 1, -1, 'lantern') }
  switch (k.word('kind', 'triumph')) {
    case 'torii':
      for (const x of [-hw + 1, hw - 1]) c.box(x, 0, 0, x, H, 0, p.wall.block).ring(x - 1, 0, -1, x + 1, 1, p.base.block)
      c.box(-hw, H - 2, 0, hw, H - 2, 0, p.wall.block).box(-hw - 1, H + 1, 0, hw + 1, H + 1, 0, p.roof.block).box(-hw - 2, H + 2, 0, hw + 2, H + 2, 0, slab(p.roof)).box(-hw - 1, H, 0, hw + 1, H, 0, p.wall.block).box(0, H - 1, 0, 0, H - 1, 0, p.accent.block)
      for (const q of [-hw + 3, hw - 3]) c.set(q, H - 3, 0, 'lantern[hanging=true]')
      break
    case 'moon': { const r = Math.min(hw - 1, Math.floor(H / 2)); c.box(-hw, 0, 0, hw, H, D - 1, p.wall.block); for (const [x, y] of c.disc(r - 1)) c.box(x, r + y, 0, x, r + y, D - 1, null); c.box(-hw - 1, H + 1, -1, hw + 1, H + 1, D, slab(p.roof)).box(-hw, H + 1, 0, hw, H + 1, D - 1, p.roof.block); light(); break }
    case 'portal': { const q = Math.max(2, hw - 1); c.box(-q, 0, 0, q, H, 0, p.wall.block).box(-q + 1, 1, 0, q - 1, H - 1, 0, p.accent.block.includes('glass') ? p.accent.block : 'purple_stained_glass'); for (const x of [-q - 2, q + 2]) c.box(x, 0, 0, x, 3, 0, p.trim.block).set(x, 4, 0, 'lantern'); c.box(-q - 2, 0, -2, q + 2, 0, 2, solid(p.base)).box(-q, 0, 0, q, 0, 0, p.wall.block); break }
    case 'curve': { for (let i = 0; i <= 60; i++) { const a = (i / 60) * Math.PI; const t = Math.max(0, Math.round(1.6 - Math.sin(a))); c.box(Math.round(-Math.cos(a) * hw) - t, Math.round(Math.sin(a) * H), -t, Math.round(-Math.cos(a) * hw) + t, Math.round(Math.sin(a) * H), t, p.wall.block) } light(); break }
    case 'city': for (const x of [-hw, hw]) { c.box(x - 2, 0, 0, x + 2, H + 3, D, p.wall.block).box(x - 2, 0, 0, x + 2, 1, D, solid(p.base)); roofOn(k, (k.look.roof === 'pagoda' ? 'pagoda' : k.word('roof', 'crenel')) as Roof, x - 2, H + 4, 0, x + 2, D) } c.box(-hw + 3, 0, 1, hw - 3, H, D - 1, p.wall.block).box(-hw + 3, H + 1, 0, hw - 3, H + 1, D, p.trim.block); battlements(c, -hw + 3, H + 2, 0, hw - 3, D, p.wall.block); archway(c, 0, 0, 0, D, Math.max(1, hw - 5), H - 2, p.trim); light(); break
    case 'simple': for (const x of [-hw, hw]) c.box(x, 0, 0, x, H, D - 1, p.wall.block).set(x, H + 1, 0, 'lantern'); c.box(-hw, H - 1, 0, hw, H - 1, D - 1, p.trim.block).box(-hw + 1, H - 2, 0, -hw + 1, H - 2, D - 1, stairs(p.trim, 'west', 'top')).box(hw - 1, H - 2, 0, hw - 1, H - 2, D - 1, stairs(p.trim, 'east', 'top')); break
    default: {
      c.box(-hw, 0, 0, hw, H, D, p.wall.block).box(-hw, 0, 0, hw, 0, D, solid(p.base))
      const open = Math.max(1, Math.floor(hw * 0.35))
      archway(c, 0, 0, 0, D, open, Math.round(H * 0.7), p.trim)
      if (hw > 6) for (const q of [-1, 1]) archway(c, q * Math.round((open + hw) / 2 + 0.5), 0, 0, D, 1, Math.round(H * 0.45), p.trim)
      c.skirt(-hw - 1, H, -1, hw + 1, D + 1, p.trim, 'top').box(-hw, H + 1, 0, hw, H + 2, D, p.wall.block).ring(-hw, H + 3, 0, hw, D, slab(p.trim)).box(-2, H + 3, 1, 2, H + 4, Math.max(1, D - 1), p.accent.block)
      for (const x of [-hw, -open - 1, open + 1, hw]) c.box(x, 0, -1, x, H - 1, -1, p.trim.block)
      light()
    }
  }
}

export function bridge(k: Kit): void {
  const { c, p } = k
  const L = k.n('l', 20, 10)
  const w = k.n('w', 2, 1)
  const h = Math.max(2, Math.round(k.raw('h', 5) * k.tall))
  const rail = p.trim.wood ? `${p.trim.wood}_fence` : p.trim.rail
  const deck = solid(p.floor)
  const plank = (x: number, y: number): void => { c.box(x, y, 0, x, y, 2 * w, deck).set(x, y, 0, p.trim.block).set(x, y, 2 * w, p.trim.block).set(x, y + 1, 0, rail).set(x, y + 1, 2 * w, rail) }
  const lamps = (y: (x: number) => number): void => { for (let x = -L + 3; x <= L - 3; x += 7) for (const z of [0, 2 * w]) c.set(x, y(x) + 2, z, 'lantern') }
  const ramp = (y: number): void => { for (const q of [-1, 1]) for (let i = 1; i <= y; i++) { const x = q * (L + i); c.box(x, 0, 0, x, y - i, 2 * w, solid(p.base)).box(x, y - i + 0, 1, x, y - i, 2 * w - 1, deck).set(x, y - i + 1, 0, rail).set(x, y - i + 1, 2 * w, rail) } }
  switch (k.word('kind', 'arch')) {
    case 'suspension': case 'cable': {
      for (let x = -L; x <= L; x++) plank(x, h)
      const T = Math.round(L * 0.55)
      const top = h + Math.round(L * 0.55)
      for (const x of [-T, T]) for (const z of [0, 2 * w]) c.box(x, 0, z, x, top, z, p.wall.block)
      for (const x of [-T, T]) c.box(x, top, 0, x, top, 2 * w, p.wall.block).box(x, h + 5, 0, x, h + 5, 2 * w, p.wall.block)
      for (const z of [0, 2 * w]) for (let x = -L; x <= L; x++) {
        const y = k.is('kind', 'cable') ? top - Math.round((Math.abs(Math.abs(x) - T) / (L - T + 4)) * (top - h)) : Math.abs(x) <= T ? h + 2 + Math.round(((x / T) ** 2) * (top - h - 2)) : top - Math.round(((Math.abs(x) - T) / (L - T)) * (top - h - 1))
        if (y > h + 1) { c.set(x, y, z, p.accent.block); if (x % 3 === 0) c.box(x, h + 2, z, x, y - 1, z, 'iron_bars') }
      }
      ramp(h)
      for (const x of [-T, T]) for (const z of [0, 2 * w]) c.set(x, top + 1, z, 'lantern')
      break
    }
    case 'rope': {
      const y = (x: number): number => h + Math.round((x / L) ** 2 * 3)
      for (let x = -L; x <= L; x++) { c.box(x, y(x), 1, x, y(x), 2 * w - 1 || 1, x % 4 === 2 ? log(p.trim) : deck); for (const z of [0, Math.max(2, 2 * w)]) c.set(x, y(x), z, deck).set(x, y(x) + 1, z, rail) }
      for (const x of [-L - 1, L + 1]) { c.box(x, 0, 0, x, h + 3, Math.max(2, 2 * w), solid(p.base)); for (const z of [0, Math.max(2, 2 * w)]) c.box(x, h + 4, z, x, h + 6, z, log(p.trim)).set(x, h + 7, z, 'lantern') }
      break
    }
    case 'covered': for (let x = -L; x <= L; x++) { plank(x, h); if (x % 4 === 0) for (const z of [0, 2 * w]) c.box(x, h + 1, z, x, h + 4, z, log(p.trim)); if (x % 8 === 0) for (const z of [0, 2 * w]) c.box(x, 0, z, x, h - 1, z, solid(p.base)) } roofOn(k, k.look.roof === 'pagoda' ? 'pagoda' : 'side', -L, h + 5, 0, L, 2 * w); for (let x = -L + 4; x < L; x += 8) c.set(x, h + 4, w, 'lantern[hanging=true]'); ramp(h); break
    case 'truss': for (let x = -L; x <= L; x++) { plank(x, h); for (const z of [0, 2 * w]) { c.set(x, h + 6, z, p.accent.block); const q = ((x + L) % 10) - 5; c.set(x, h + 1 + Math.abs(q), z, p.accent.block); if ((x + L) % 10 === 0) c.box(x, h + 1, z, x, h + 6, z, p.accent.block) } if ((x + L) % 10 === 0) c.box(x, h + 6, 0, x, h + 6, 2 * w, p.accent.block); if ((x + L) % 20 === 0) c.box(x, 0, 1, x, h - 1, 2 * w - 1, solid(p.base)) } ramp(h); lamps(() => h + 5); break
    case 'draw': { for (const q of [-1, 1]) { const x = q * 7; c.box(x - 2, 0, -2, x + 2, h + 9, 2 * w + 2, p.wall.block).box(x - 2, h + 1, 1, x + 2, h + 4, 2 * w - 1, null).box(x - 2, h, 1, x + 2, h, 2 * w - 1, deck); roofOn(k, 'spire', x - 2, h + 10, -2, x + 2, 2 * w + 2); for (let i = 0; i < 5; i++) c.box(q * (4 - Math.min(4, i)), h + i, 1, q * (4 - Math.min(4, i)), h + i, 2 * w - 1, deck) } for (let x = 10; x <= L; x++) { plank(x, h); plank(-x, h) } ramp(h); c.box(-5, h + 9, w, 5, h + 9, w, p.trim.block).set(0, h + 8, w, 'lantern[hanging=true]'); break }
    case 'viaduct': { const T = h + 4; for (let x = -L; x <= L; x++) { c.box(x, T, 0, x, T, 2 * w, p.wall.block).set(x, T + 1, 0, p.wall.block).set(x, T + 1, 2 * w, p.wall.block); const q = Math.abs(((x + L + 4) % 8) - 4); const arch = T - 1 - (q < 3 ? 0 : q === 3 ? 1 : T); c.box(x, Math.max(0, arch), 0, x, T - 1, 2 * w, q === 4 ? p.base.block : p.wall.block) } if (k.is('with', 'water')) c.box(-L + 1, T + 1, 1, L - 1, T + 1, 2 * w - 1, 'water').set(-L, T + 1, w, p.wall.block).set(L, T + 1, w, p.wall.block).box(-L, T + 1, 0, -L, T + 1, 2 * w, p.wall.block).box(L, T + 1, 0, L, T + 1, 2 * w, p.wall.block); for (let x = -L; x <= L; x += 8) c.set(x, T + 2, 0, 'lantern'); break }
    case 'flat': for (let x = -L; x <= L; x++) { plank(x, h); if (x % 5 === 0) for (const z of [0, 2 * w]) c.box(x, 0, z, x, h - 1, z, log(p.trim)) } ramp(h); lamps(() => h); break
    default: {
      const y = (x: number): number => Math.round(h * (1 - (x / L) ** 2))
      for (let x = -L; x <= L; x++) { c.box(x, Math.max(0, y(x) - 2), 0, x, y(x), 2 * w, p.wall.block); c.box(x, y(x), 1, x, y(x), 2 * w - 1, deck).set(x, y(x) + 1, 0, rail).set(x, y(x) + 1, 2 * w, rail) }
      lamps(y)
    }
  }
}

/** Seats around a field. */
export function stadium(k: Kit): void {
  const { c, p } = k
  const [rx, rz] = [k.n('rx', 16, 8), k.n('rz', 11, 7)]
  const rows = k.raw('rows', 6)
  const field = k.word('field', 'football')
  const half = k.is('half', 'yes')
  const cz = rz + rows + 1
  const inside = (x: number, z: number, e: number): boolean => k.is('shape', 'rect') ? Math.abs(x) <= rx + e && Math.abs(z) <= rz + e : (x / (rx + e)) ** 2 + (z / (rz + e)) ** 2 <= 1
  const ground: Record<string, State> = { football: 'green_concrete', baseball: 'green_concrete', basket: 'orange_terracotta', tennis: 'blue_concrete', ice: 'packed_ice', sand: 'smooth_sandstone', track: 'red_terracotta', stage: 'smooth_stone', race: 'gray_concrete', volley: 'smooth_sandstone' }
  for (let x = -rx - rows; x <= rx + rows; x++) for (let z = -rz - rows; z <= rz + rows; z++) {
    if (inside(x, z, 0)) { c.set(x, 0, cz + z, ground[field] ?? 'green_concrete'); continue }
    if (half && z < 0) continue
    for (let e = 1; e <= rows; e++) if (inside(x, z, e)) {
      // The way in from the front.
      if (Math.abs(x) < 2 && z < 0) { c.set(x, 0, cz + z, solid(p.floor)); break }
      const colour = e % 2 ? p.accent.block : p.trim.block
      if (k.is('arches', 'yes') && e === rows) { const a = Math.round(Math.atan2(z / rz, x / rx) * 14); for (let y = 0; y <= rows + 3; y++) if (!(a % 2 === 0 && (y % 5 === 1 || y % 5 === 2 || y % 5 === 3))) c.set(x, y, cz + z, p.wall.block); break }
      c.box(x, 0, cz + z, x, e - 1, cz + z, p.wall.block).set(x, e, cz + z, e === rows ? p.wall.block : colour)
      if (e === rows) c.set(x, e + 1, cz + z, p.trim.rail)
      break
    }
  }
  const line = 'white_concrete'
  const put = (x1: number, z1: number, x2: number, z2: number, s: State = line): void => void c.box(x1, 0, cz + z1, x2, 0, cz + z2, s)
  const [a, b] = k.is('shape', 'rect') ? [rx - 1, rz - 1] : [Math.round(rx * 0.72), Math.round(rz * 0.62)]
  if (/football|basket|tennis|ice|volley/.test(field)) { put(-a, -b, a, -b); put(-a, b, a, b); put(-a, -b, -a, b); put(a, -b, a, b); put(0, -b, 0, b) }
  if (/football|basket|ice/.test(field)) for (const [x, z] of c.disc(3, true)) c.set(x, 0, cz + z, line)
  if (/football|ice/.test(field)) for (const x of [-a, a]) { for (const z of [-2, 2]) c.box(x, 1, cz + z, x, 2, cz + z, 'iron_bars'); c.box(x, 3, cz - 2, x, 3, cz + 2, line) }
  if (field === 'basket') for (const q of [-1, 1]) c.box(q * (a + 1), 1, cz, q * (a + 1), 4, cz, 'iron_block').box(q * a, 4, cz - 1, q * a, 5, cz + 1, line).set(q * (a - 1), 4, cz, 'iron_bars')
  if (/tennis|volley/.test(field)) c.box(0, 1, cz - b, 0, field === 'volley' ? 3 : 1, cz + b, 'iron_bars')
  if (field === 'baseball') { for (let i = 0; i < 7; i++) c.set(-i, 0, cz - b + i, 'orange_terracotta').set(i, 0, cz - b + i, 'orange_terracotta').set(-7 + i, 0, cz - b + 7 + i, 'orange_terracotta').set(7 - i, 0, cz - b + 7 + i, 'orange_terracotta') }
  if (/track|race/.test(field)) for (const q of [0.95, 0.72, 0.5]) for (let x = -rx; x <= rx; x++) for (let z = -rz; z <= rz; z++) { const v = Math.sqrt((x / rx) ** 2 + (z / rz) ** 2); if (Math.abs(v - q) < 0.035) c.set(x, 0, cz + z, line); if (v < 0.48) c.set(x, 0, cz + z, 'green_concrete') }
  if (field === 'stage') { c.box(-6, 1, cz - 5, 6, 1, cz - 1, solid(p.floor)).box(-6, 2, cz - 5, -6, 7, cz - 5, p.trim.block).box(6, 2, cz - 5, 6, 7, cz - 5, p.trim.block).box(-6, 8, cz - 5, 6, 8, cz - 2, p.roof.block); for (const x of [-4, 0, 4]) c.set(x, 7, cz - 4, 'lantern[hanging=true]') }
  for (const [x, z] of [[-rx - rows + 2, -rz - 2], [rx + rows - 2, -rz - 2], [-rx - rows + 2, rz + 2], [rx + rows - 2, rz + 2]] as const) if (!(half && z < 0)) c.box(x, 0, cz + z, x, rows + 8, cz + z, 'iron_bars').box(x - 1, rows + 9, cz + z, x + 1, rows + 9, cz + z, 'sea_lantern').set(x, rows + 10, cz + z, 'glowstone')
}

export function wall(k: Kit): void {
  const { c, p, tall } = k
  const L = k.n('l', 14, 6)
  const H = Math.max(1, Math.round(k.raw('h', 4) * tall))
  const t = k.raw('t', 1)
  const kind = k.word('kind', 'stone')
  for (let x = -L; x <= L; x++) {
    const post = (x + L) % 7 === 0 || x === L
    if (kind === 'fence') { c.box(x, 0, 0, x, 0, 0, post ? log(p.trim) : p.trim.rail); if (post) c.box(x, 0, 0, x, H, 0, log(p.trim)).set(x, H + 1, 0, 'lantern'); else for (let y = 1; y < H; y++) c.set(x, y, 0, p.trim.rail) }
    else if (kind === 'palisade') c.box(x, 0, 0, x, H + ((x + 50) % 2), 0, log(p.wall)).set(x, 0, 1, solid(p.base))
    else if (kind === 'hedge') c.box(x, 0, 0, x, H, t, leaf(k.word('leaf', 'oak')))
    else if (kind === 'bars') c.box(x, 0, 0, x, 0, 0, solid(p.base)).box(x, 1, 0, x, H, 0, post ? p.wall.block : 'iron_bars')
    else if (kind === 'glass') c.box(x, 0, 0, x, 0, 0, solid(p.base)).box(x, 1, 0, x, H, 0, post ? p.wall.block : 'glass')
    else { c.box(x, 0, 0, x, 0, t, solid(p.base)).box(x, 1, 0, x, H, t, post ? p.trim.block : p.wall.block); if (kind === 'great' ) { c.box(x, H + 1, 0, x, H + 1, 0, x % 2 ? p.wall.block : slab(p.wall)).set(x, H + 1, t, x % 2 ? p.wall.block : slab(p.wall)) } else c.box(x, H + 1, 0, x, H + 1, t, slab(p.trim)) }
  }
  if (kind === 'great') for (const x of [-L, 0, L]) { c.box(x - 3, 0, -1, x + 3, H + 4, t + 1, p.wall.block).box(x - 2, 1, 0, x + 2, H + 3, t, null); battlements(c, x - 3, H + 5, -1, x + 3, t + 1, p.wall.block); c.box(x, H + 1, -1, x, H + 2, -1, null).set(x, 1, 0, 'lantern') }
  const g = k.raw('gate', 1)
  if (g) { c.box(-g, 0, -1, g, H, t + 1, null); for (const q of [-1, 1]) c.box(q * (g + 1), 0, -0, q * (g + 1), H + 1, t, p.trim.block === p.wall.block ? p.base.block : p.trim.block).set(q * (g + 1), H + 2, 0, 'lantern') }
  else for (let x = -L; x <= L; x += 7) c.put(x, H + 2, 0, 'lantern')
}

/** Towers of beams: they get thinner towards the top. */
export function mast(k: Kit): void {
  const { c, p, tall } = k
  const R = k.n('r', 7, 2)
  const H = Math.round(k.n('h', 40, 10) * tall)
  const kind = k.word('kind', 'eiffel')
  const curve = k.raw('curve', 2)
  const cz = R
  const at = (y: number): number => Math.max(0, Math.round(R * (1 - y / H) ** curve))
  const s = p.wall.block
  for (let y = 0; y <= H; y++) {
    const q = at(y)
    const t = q > 5 ? 1 : 0
    for (const a of [-1, 1]) for (const b of [-1, 1]) c.box(a * q, y, cz + b * q, a * (q - t), y, cz + b * (q - t), s)
    if (q > 1) { const i = y % (2 * q); const e = (i <= q ? i : 2 * q - i) * 2 - q; if (q > 1 && y > 2) for (const z of [cz - q, cz + q]) c.set(e, y, z, 'iron_bars').set(-e, y, z, 'iron_bars') }
    if (q > 1) for (const x of [-q, q]) if (y > 2 && y % 4 === 0) c.box(x, y, cz - q, x, y, cz + q, 'iron_bars')
  }
  if (kind === 'eiffel') for (const f of [0.16, 0.36]) { const y = Math.round(H * f); const q = at(y) + 1; c.box(-q, y, cz - q, q, y, cz + q, s).ring(-q, y + 1, cz - q, q, cz + q, 'iron_bars'); c.set(0, y - 1, cz, 'lantern[hanging=true]') }
  if (kind === 'eiffel') { const y = Math.round(H * 0.16); for (let i = -at(0) + 2; i <= at(0) - 2; i++) for (const z of [cz - at(y), cz + at(y)]) c.put(i, y - 1 - Math.round((i / at(0)) ** 2 * 3), z, s) }
  c.box(0, H, cz, 0, H + 3, cz, p.accent.block)
  if (kind === 'radio') { for (const f of [0.55, 0.75, 0.9]) { const y = Math.round(H * f); for (const [x, h] of c.disc(1.5)) c.set(x + 2, y + h, cz - 1, 'white_concrete') } c.set(0, H + 4, cz, 'redstone_block') }
  if (kind === 'pylon') for (const f of [0.6, 0.78, 0.94]) { const y = Math.round(H * f); const w = Math.round(R * 1.4); c.box(-w, y, cz, w, y, cz, s); for (const x of [-w, w]) c.box(x, y - 2, cz, x, y - 1, cz, 'iron_bars') }
  if (kind === 'derrick') { c.box(-R - 2, 0, 0 - 2, R + 2, 0, 2 * R + 2, solid(p.base)).box(0, 1, cz, 0, H, cz, 'iron_bars').cylinder(R + 5, 0, 2, 2, 4, p.accent.block) }
  if (kind === 'launch') { stamp(c, k.other(k.word('of', 'rocket')), -R - 9, 0, 0, true); c.box(-R - 7, Math.round(H * 0.6), cz, -R, Math.round(H * 0.6), cz, s) }
  if (kind === 'look') { const y = H; c.box(-3, y, cz - 3, 3, y, cz + 3, solid(p.floor)).ring(-3, y + 1, cz - 3, 3, cz + 3, 'iron_bars').box(0, y + 1, cz, 0, y + 3, cz, null).set(0, y + 1, cz, 'lantern') }
  if (kind === 'crane') { const w = H; c.box(-Math.round(w * 0.35), H, cz, Math.round(w * 0.9), H, cz, s).box(-Math.round(w * 0.35), H + 2, cz, Math.round(w * 0.5), H + 2, cz, 'iron_bars').box(-Math.round(w * 0.35), H - 2, cz - 1, -Math.round(w * 0.25), H - 1, cz + 1, 'gray_concrete').box(1, H - 2, cz, 3, H - 1, cz, 'light_blue_stained_glass').box(Math.round(w * 0.7), H - 9, cz, Math.round(w * 0.7), H - 1, cz, 'iron_chain[axis=y]').box(Math.round(w * 0.7) - 1, H - 11, cz - 1, Math.round(w * 0.7) + 1, H - 10, cz + 1, p.accent.block) }
  for (const q of [-1, 1]) c.put(q * (R + 1), 0, -1, solid(p.base)).put(q * (R + 1), 1, -1, 'lantern')
}
export type { Material, State }
