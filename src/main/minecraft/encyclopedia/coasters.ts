/**
 * Roller coasters that can be ridden: a closed track of real rails, powered where the cart needs it. One line of the
 * encyclopedia gives the way seen from above and the heights along it; loops and screws stand around the track, because a
 * cart of the game cannot hang upside down.
 */
import { log, solid, slab, state, stamp, woodOf, M, type Kit, type Side, type State } from './kit'

interface Cell { x: number; z: number; y: number; straight: boolean }
const STATION = 9
/** Room over the rails for somebody who sits in a cart. */
const HEAD = 3

/** The way along the corners `x:z,…`, which returns to its first point. Corners are cut, as a cart runs smoothly over a diagonal of curves; `most` is how far. */
function wayAlong(text: string, s: number, most: number): Cell[] {
  const corners = text.split(',').map((w) => w.split(':').map((n) => Math.round(Number(n) * s)) as [number, number])
  const line: [number, number][] = []
  const cuts: number[] = []
  corners.forEach(([x, z], i) => {
    const [x2, z2] = corners[(i + 1) % corners.length]!
    const [dx, dz] = [Math.sign(x2 - x), Math.sign(z2 - z)]
    const long = Math.max(Math.abs(x2 - x), Math.abs(z2 - z))
    const [x0, z0] = corners[(i - 1 + corners.length) % corners.length]!
    cuts[line.length] = Math.max(1, Math.min(most, Math.floor(Math.min(long, Math.abs(x - x0) + Math.abs(z - z0)) / 2)))
    for (let k = 0; k < long; k++) line.push([x + dx * k, z + dz * k])
  })
  const n = line.length
  const step = (i: number): [number, number] => { const [a, b] = [line[(i + n) % n]!, line[(i + 1) % n]!]; return [b[0] - a[0], b[1] - a[1]] }
  const out: [number, number][] = [...line]
  for (let i = 0; i < n; i++) {
    const [a, b] = [step(i - 1), step(i)]
    if (a[0] === b[0] && a[1] === b[1]) continue
    const cut = cuts[i]!
    let [x, z] = line[(i - cut + n) % n]!
    for (let k = 1; k < 2 * cut; k++) { const d = k % 2 ? a : b; x += d[0]; z += d[1]; out[(i - cut + k + n) % n] = [x, z] }
  }
  return out.map(([x, z], i) => {
    const [px, pz] = out[(i - 1 + n) % n]!
    const [nx, nz] = out[(i + 1) % n]!
    return { x, z, y: 0, straight: px === nx || pz === nz }
  })
}

/** Heights one after the other, `12` or `12:20` to stay there for 20 blocks. The track is always down again in time for the station. */
function raise(way: Cell[], text: string, s: number, tall: number): void {
  const wanted = text.split(',').map((w) => w.split(':').map(Number)).map(([y = 0, hold = 2]) => ({ y: Math.round(y * s * tall), hold: Math.max(2, Math.round(hold * s)) }))
  const n = way.length
  // How many steps down are still possible from here on.
  const left = new Array<number>(n + 1).fill(0)
  for (let i = n - 2; i >= 0; i--) left[i] = left[i + 1]! + (way[i + 1]!.straight ? 1 : 0)
  let [t, hold, last] = [0, STATION, 0]
  for (let i = 0; i + 1 < n; i++) {
    const y = way[i]!.y
    const late = y >= left[i]! - 2
    const next = late ? undefined : wanted[t]
    let go = !late && hold > 0 ? 0 : Math.sign((next?.y ?? 0) - y)
    // A rail climbs only where it is straight, and a valley needs a flat bottom.
    if (go > 0 && (!way[i]!.straight || last < 0)) go = 0
    if (go < 0 && !way[i + 1]!.straight) go = 0
    way[i + 1]!.y = y + go
    last = go
    if (hold > 0) hold--
    else if (next && y + go === next.y) { hold = next.hold; t++ }
  }
}

/** Away from the player is north, as everywhere in the drawings. */
const SIDE = (dx: number, dz: number): Side => (dx > 0 ? 'east' : dx < 0 ? 'west' : dz > 0 ? 'north' : 'south')
function shapeOf(before: Cell, here: Cell, after: Cell): string {
  const [a, b] = [SIDE(before.x - here.x, before.z - here.z), SIDE(after.x - here.x, after.z - here.z)]
  if (after.y > here.y) return `ascending_${b}`
  if (before.y > here.y) return `ascending_${a}`
  const along = (s: Side): boolean => s === 'east' || s === 'west'
  if (along(a) && along(b)) return 'east_west'
  if (!along(a) && !along(b)) return 'north_south'
  return along(a) ? `${b}_${a}` : `${a}_${b}`
}

export function coaster(k: Kit): void {
  const { c, p } = k
  const way = wayAlong(k.word('path', '-8:3,20:3,20:33,-20:33,-20:3'), k.s, k.n('cut', 3))
  // Where the track crosses itself, the upper one needs its height.
  const crosses = new Set(way.map((w) => `${w.x}:${w.z}`)).size < way.length
  raise(way, k.word('hills', '14,3,9,2,6,1'), k.s, crosses ? Math.max(1, k.tall) : k.tall)
  const n = way.length
  const at = (i: number): Cell => way[(i + n) % n]!
  const key = (x: number, z: number): number => x * 4096 + z
  const over = new Map<number, number[]>()
  for (const w of way) { const q = over.get(key(w.x, w.z)); if (q) q.push(w.y); else over.set(key(w.x, w.z), [w.y]) }
  /** The track and the room above it, where nothing else may stand. */
  const taken = (x: number, y: number, z: number): boolean => !!over.get(key(x, z))?.some((h) => y >= h && y <= h + 1 + HEAD)
  const put = (x: number, y: number, z: number, s: State): void => { if (y >= 0 && !taken(x, y, z)) c.put(x, y, z, s) }
  const has = (word: string): boolean => k.is('with', word)

  // What the ride is about stands inside the track; the track cuts its way through it.
  for (const word of k.word('of', '').split(',').filter(Boolean)) {
    const [id = '', place = '0:0', size = '1'] = word.split('@')
    const [x = 0, z = 0] = place.split(':').map(Number)
    stamp(c, k.other(id, { s: Math.min(k.s, 1.4) * Number(size) }), Math.round(x * k.s), 0, Math.round(z * k.s), true)
  }
  // Tunnels: everything around the track, then the inside taken out again.
  const shell = has('glass') ? 'glass' : solid(p.roof)
  const inTunnel = (i: number): boolean => i > STATION + 6 && i < n - 8 && [0.3, 0.62].some((f) => i / n > f && i / n < f + 0.1)
  if (has('tunnel')) way.forEach((w, i) => { if (inTunnel(i)) c.box(w.x - 2, Math.max(0, w.y - 1), w.z - 2, w.x + 2, w.y + HEAD + 2, w.z + 2, shell) })
  for (const w of way) c.box(w.x - 1, w.y + 1, w.z - 1, w.x + 1, w.y + HEAD + 1, w.z + 1, null)

  // What carries it.
  const post = has('lattice') ? log(p.trim) : p.trim.block
  const beam = has('lattice') ? `${woodOf(p)}_fence` : ''
  way.forEach((w, i) => {
    if (w.y < 2) return
    const free = (): boolean => { for (let y = 0; y < w.y; y++) if (taken(w.x, y, w.z)) return false; return true }
    if (i % (beam ? 4 : 6) === 0 && free()) {
      for (let y = 0; y < w.y; y++) put(w.x, y, w.z, post)
      if (!beam && w.y > 9) for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) put(w.x + dx, 0, w.z + dz, solid(p.base))
    } else if (beam) for (let y = w.y - 3; y > 0; y -= 4) put(w.x, y, w.z, beam)
  })

  // Rings beside the flat stretches, screws around them.
  const flats: [from: number, to: number][] = []
  for (let i = STATION + 2; i < n - 4; i++) {
    if (!at(i).straight) continue
    let j = i
    while (j + 1 < n - 2 && at(j + 1).straight && at(j + 1).y === at(i).y) j++
    if (j - i >= 8) flats.push([i, j])
    i = j
  }
  const best = flats.sort((a, b) => b[1] - b[0] - a[1] + a[0])
  let used = 0
  const spots = (many: number): number[] => {
    const out: number[] = []
    for (const [a, b] of best.slice(used)) { if (out.length >= many) break; used++; const fit = Math.min(many - out.length, Math.max(1, Math.floor((b - a) / 10))); for (let q = 0; q < fit; q++) out.push(Math.round(a + ((b - a) * (q + 0.5)) / fit)) }
    return out
  }
  const across = (i: number): [along: [number, number], side: [number, number]] => { const [a, b] = [at(i), at(i + 1)]; const d: [number, number] = [b.x - a.x, b.z - a.z]; return [d, [-d[1], d[0]]] }
  for (const i of spots(k.raw('loops', 0))) {
    const r = k.n('ring', 6, 4)
    const w = at(i)
    const [d, s] = across(i)
    // It leaves the track on one side and comes back on the other.
    for (let g = 0; g < 360; g += 3) { const t = (g * Math.PI) / 180; const u = Math.round(Math.sin(t) * r); const off = g < 180 ? 1 : -1; for (const q of g < 150 || g > 210 ? [off, off * 2] : [-1, 0, 1]) put(w.x + d[0] * u + s[0] * q, w.y + Math.round((1 - Math.cos(t)) * r), w.z + d[1] * u + s[1] * q, p.accent.block) }
    for (const q of [-3, 3]) { const [x, z] = [w.x + s[0] * q, w.z + s[1] * q]; for (let y = 0; y <= w.y + 2 * r; y++) put(x, y, z, p.trim.block); for (let e = Math.sign(q); Math.abs(e) < 3; e += Math.sign(q)) put(w.x + s[0] * e, w.y + 2 * r, w.z + s[1] * e, p.trim.block) }
  }
  for (const i of spots(k.raw('screws', 0))) {
    const w = at(i)
    const [d, s] = across(i)
    for (let g = -360; g <= 360; g += 8) { const t = (g * Math.PI) / 180; const u = Math.round(g / 72); const [a, b] = [Math.round(Math.sin(t) * 4), Math.round(-Math.cos(t) * 4) + 2]; for (const e of [0, 1]) put(w.x + d[0] * (u + e) + s[0] * a, Math.max(0, w.y + b), w.z + d[1] * (u + e) + s[1] * a, p.accent.block) }
    for (const u of [-5, 0, 5]) for (let y = 0; y < w.y - 1; y++) put(w.x + d[0] * u, y, w.z + d[1] * u, p.trim.block)
  }
  if (has('splash')) { const [a, b] = best.at(used) ?? best[0] ?? [n - 8, n - 4]; for (let i = a; i <= b; i++) { const w = at(i); const [, s] = across(i); if (w.y > 2) continue; for (let q = -4; q <= 4; q++) c.put(w.x + s[0] * q, 0, w.z + s[1] * q, Math.abs(q) === 4 || i === a || i === b ? solid(p.base) : q || w.y ? 'water' : solid(p.base)) } }
  if (has('arches')) way.forEach((w, i) => { if (i % 14 !== 7 || !w.straight || i < STATION + 4) return; const [, s] = across(i); for (const q of [-2, 2]) for (let y = 0; y <= w.y + HEAD + 2; y++) put(w.x + s[0] * q, y, w.z + s[1] * q, p.trim.block); for (let q = -2; q <= 2; q++) put(w.x + s[0] * q, w.y + HEAD + 2, w.z + s[1] * q, (q + 2) % 2 ? p.accent.block : p.trim.block) })
  if (has('lights')) way.forEach((w, i) => { if (i % 9 === 4 && w.straight && i > STATION) { const [, s] = across(i); put(w.x + s[0], w.y, w.z + s[1], 'sea_lantern') } })

  // The track itself. The colour of a striped one changes every four blocks.
  const stripes = has('rainbow') ? ['red_concrete', 'orange_concrete', 'yellow_concrete', 'lime_concrete', 'light_blue_concrete', 'purple_concrete'] : has('striped') ? [p.accent.block, p.wall.block] : [p.accent.block]
  way.forEach((w, i) => {
    const [before, after] = [at(i - 1), at(i + 1)]
    const shape = shapeOf(before, w, after)
    // A climb needs every third rail, a flat one every eighth; the station starts the cart.
    const power = w.straight && (i < 3 || i % (shape.startsWith('ascending') ? 3 : 8) === 0)
    c.set(w.x, w.y, w.z, power ? 'redstone_block' : stripes[Math.floor(i / 4) % stripes.length]!)
    c.set(w.x, w.y + 1, w.z, state(power ? 'powered_rail' : 'rail', { shape, ...(power && { powered: true }) }))
  })

  // The station, at the front, where the track begins.
  const [a, b] = [at(0).x - 1, at(STATION - 1).x]
  const z = at(0).z
  c.box(a, 0, z - 3, b, 0, z - 1, solid(p.floor)).box(a, 1, z - 1, b, 1, z - 1, slab(p.floor.shapes ? p.floor : M.stone!))
  for (const x of [a, b]) { c.box(x, 1, z - 3, x, 5, z - 3, p.trim.block).box(x, 0, z + 2, x, 5, z + 2, p.trim.block) }
  for (let y = 0; y < 3; y++) c.box(a - 1 + y, 6 + y, z - 4 + y, b + 1 - y, 6 + y, z + 3 - y, p.roof.block)
  const mid = Math.round((a + b) / 2)
  c.box(mid - 1, 9, z - 1, mid + 1, 9, z, p.accent.block).set(a, 1, z - 2, 'lantern').set(b, 1, z - 2, 'lantern')
  for (const x of [a + 2, b - 2]) c.set(x, 5, z, 'lantern[hanging=true]')
  const head = k.word('head', '')
  if (head) stamp(c, k.other(head, { s: 0.5 * k.s }), mid, 9, z - 2, true)
  for (const w of way) c.box(w.x, w.y + 2, w.z, w.x, w.y + HEAD, w.z, null)
}
