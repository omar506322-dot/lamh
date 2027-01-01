/**
 * The part language: one short line for each part of a build, "roof gable -4 5 0 9 7 red". It is what the model writes for
 * anything that has no ready design, so it is small, forgiving about order, and every mistake is explained in one line.
 */
import { findMaterial, log, opposite, slab, stageOf, stairs, state, isSolid, MATERIALS, type Material, type Side, type State } from './blocks'
import { Canvas, STEP } from './canvas'
import { glyph } from './letters'

export const ROLES = ['wall', 'trim', 'roof', 'floor', 'base', 'accent'] as const
export type Role = (typeof ROLES)[number]
export type Palette = Record<Role, Material>
export const DEFAULT_PALETTE: Palette = { wall: MATERIALS.oak!, trim: MATERIALS.dark_oak!, roof: MATERIALS.spruce!, floor: MATERIALS.spruce!, base: MATERIALS.stone!, accent: MATERIALS.stone! }

/** kind: the numbers it takes in order, how many of them are needed, and its options. */
const SHAPES = {
  box: { n: 'x y z w h d', need: 6, words: 'hollow frame walls' },
  walls: { n: 'x y z w h d', need: 6, words: '' },
  floor: { n: 'x y z w d', need: 5, words: '' },
  roof: { n: 'x y z w d', need: 5, words: 'gable hip pyramid flat dome x z' },
  cylinder: { n: 'x y z r h', need: 5, words: 'hollow' },
  cone: { n: 'x y z r h', need: 5, words: '' },
  sphere: { n: 'x y z r', need: 4, words: 'hollow solid' },
  dome: { n: 'x y z r', need: 4, words: '' },
  line: { n: 'x y z x2 y2 z2 thick', need: 6, words: '' },
  arch: { n: 'x y z w h d', need: 5, words: 'side' },
  stairs: { n: 'x y z w steps', need: 5, words: 'side' },
  windows: { n: 'x y z count gap w h', need: 4, words: 'side' },
  door: { n: 'x y z', need: 3, words: 'side' },
  tree: { n: 'x y z h', need: 3, words: '' },
  lantern: { n: 'x y z', need: 3, words: '' },
  path: { n: 'x z x2 z2 w', need: 4, words: '' },
  water: { n: 'x y z w d', need: 5, words: 'plain' },
  waterfall: { n: 'x y z w', need: 3, words: 'side' },
  island: { n: 'x y z r', need: 4, words: '' },
  crenels: { n: 'x y z w d', need: 5, words: '' },
  text: { n: 'x y z size', need: 3, words: '' },
  clear: { n: 'x y z w h d', need: 6, words: '' }
} as const
export type Kind = keyof typeof SHAPES
export interface Part { kind: Kind; n: number[]; material: Material | null; words: string[]; side: Side; text?: string }

const SIDE_WORDS: Record<string, Side> = { front: 'south', back: 'north', left: 'west', right: 'east', south: 'south', north: 'north', west: 'west', east: 'east' }
const SAME_KIND: Record<string, Kind> = { wall: 'walls', window: 'windows', ball: 'sphere', tower: 'cylinder', platform: 'floor', beam: 'line', stair: 'stairs', letters: 'text', word: 'text', pool: 'water', battlements: 'crenels', carve: 'clear', air: 'clear', cube: 'box', lamp: 'lantern', ladder: 'line' }
const TREES = new Set(['oak', 'birch', 'spruce', 'cherry', 'dark_oak', 'jungle', 'acacia'])

export function readPart(line: string, palette: Palette): Part | string {
  const text = /["'«“](.+?)["'»”]/.exec(line)?.[1]
  const tokens = line.replace(/["'«“].*["'»”]/, ' ').toLowerCase().replace(/minecraft:/g, '').replace(/[(),;:=[\]{}]/g, ' ').split(/\s+/).filter(Boolean)
  const head = tokens.shift() ?? ''
  const kind = (head in SHAPES ? head : SAME_KIND[head]) as Kind | undefined
  if (!kind) return `"${line.slice(0, 60)}": unknown part "${head}". Parts: ${Object.keys(SHAPES).join(', ')}`
  const spec = SHAPES[kind]
  const names = spec.n.split(' ')
  const options = spec.words.split(' ')
  const n: number[] = []
  const words: string[] = []
  let material: Material | null = null
  let side: Side = 'south'
  for (const t of tokens) {
    const value = /^[a-z0-9]*?(-?\d+(?:\.\d+)?)$/.exec(t)
    if (/^-?\d/.test(t) && value) { n.push(Number(t)); continue }
    if (t in SIDE_WORDS && options.includes('side')) { side = SIDE_WORDS[t]!; continue }
    if (options.includes(t)) { words.push(t); continue }
    if ((ROLES as readonly string[]).includes(t)) { material = palette[t as Role]; continue }
    if (kind === 'tree' && TREES.has(t)) { words.push(t); continue }
    const found = findMaterial(t)
    if (found) { material = found; continue }
    if (names.includes(t) || t in SIDE_WORDS || /^(solid|of|the|a|in|with|to|height|width|depth|material|big|small)$/.test(t)) continue
    return `"${line.slice(0, 60)}": unknown word "${t}"`
  }
  if (n.length > names.length) return `"${line.slice(0, 60)}": too many numbers, ${kind} takes ${spec.n}`
  if (n.length < spec.need) return `"${line.slice(0, 60)}": ${kind} needs ${spec.n}`
  if (n.some((v) => Math.abs(v) > 200)) return `"${line.slice(0, 60)}": numbers up to 200 only`
  if (kind === 'text') {
    if (!text) return `"${line.slice(0, 60)}": text needs the words in quotes`
    if (/[\u0600-\u06ff]/.test(text)) return `"${line.slice(0, 60)}": only Latin letters and digits can be written with blocks`
  }
  return { kind, n, material, words, side, ...(text && { text }) }
}

export function drawPart(c: Canvas, part: Part, palette: Palette): void {
  const { n, words, side } = part
  const m = part.material
  const [x, y, z] = part.kind === 'path' ? [0, 0, 0] : ([n[0]!, n[1]!, n[2]!] as const)
  const [w = 1, h = 1, d = 1] = n.slice(3)
  switch (part.kind) {
    case 'box': {
      const s = m ?? palette.wall
      const to = [x + w - 1, y + h - 1, z + d - 1] as const
      if (words.includes('frame')) c.frame(x, y, z, ...to, s)
      else if (words.includes('walls')) c.walls(x, y, z, ...to, s.block)
      else if (words.includes('hollow')) c.hollow(x, y, z, ...to, s.block).box(x + 1, y + 1, z + 1, to[0] - 1, to[1] - 1, to[2] - 1, null)
      else c.box(x, y, z, ...to, s.block)
      break
    }
    case 'walls': c.walls(x, y, z, x + w - 1, y + h - 1, z + d - 1, (m ?? palette.wall).block); break
    case 'floor': c.box(x, y, z, x + w - 1, y, z + h - 1, (m ?? palette.floor).block); break
    case 'roof': {
      const [x2, z2, r] = [x + w - 1, z + h - 1, m ?? palette.roof]
      if (words.includes('flat')) c.box(x, y, z, x2, y, z2, r.block).ring(x, y + 1, z, x2, z2, slab(r))
      else if (words.includes('dome')) c.sphere(x + (w - 1) / 2, y, z + (h - 1) / 2, Math.min(w, h) / 2, r.block, true, 0)
      else if (words.includes('hip') || words.includes('pyramid')) c.hip(x, y, z, x2, z2, r)
      else c.gable(x, y, z, x2, z2, r, { along: words.includes('x') ? 'x' : words.includes('z') || w <= h ? 'z' : 'x', gable: palette.wall.block })
      break
    }
    case 'cylinder': c.cylinder(x, y, z, w, h, (m ?? palette.wall).block, words.includes('hollow')); break
    case 'cone': c.cone(x, y, z, w, h, (m ?? palette.roof).block); break
    case 'sphere': c.sphere(x, y, z, w, (m ?? palette.wall).block, !words.includes('solid')); break
    case 'dome': c.sphere(x, y, z, w, (m ?? palette.roof).block, true, 0); break
    case 'line': c.line(x, y, z, n[3]!, n[4]!, n[5]!, (m ?? palette.trim).block, n[6] ?? 1); break
    case 'arch': {
      const s = m ?? palette.trim
      const across = side === 'east' || side === 'west'
      const at = (a: number, yy: number, b: number, v: State | null): void => void (across ? c.set(x + b, yy, z + a, v) : c.set(x + a, yy, z + b, v))
      const [near, far]: [Side, Side] = across ? ['north', 'south'] : ['east', 'west']
      for (let b = 0; b < Math.max(1, d); b++) {
        for (let yy = y; yy < y + h; yy++) for (let a = 0; a < w; a++) at(a, yy, b, a === 0 || a === w - 1 || yy === y + h - 1 ? s.block : null)
        if (w > 3 && h > 2) { at(1, y + h - 2, b, stairs(s, opposite(near), 'top')); at(w - 2, y + h - 2, b, stairs(s, opposite(far), 'top')) }
      }
      break
    }
    case 'stairs': {
      // They climb away from the named side: "front" is walked up from the front.
      const up = opposite(side)
      const [dx, dz] = STEP[up]
      const s = m ?? palette.floor
      for (let i = 0; i < h; i++) for (let k = 0; k < w; k++) {
        const [sx, sz] = dx ? [x + dx * i, z + k] : [x + k, z + dz * i]
        c.set(sx, y + i, sz, stairs(s, up))
        if (i) c.box(sx, y, sz, sx, y + i - 1, sz, s.block)
      }
      break
    }
    case 'windows': {
      const [count, gap = 3, ww = 1, hh = 2] = n.slice(3) as [number, number?, number?, number?]
      const [dx, dz] = side === 'south' || side === 'north' ? [1, 0] : [0, 1]
      const glass = m ? (m.name === 'glass' ? 'glass_pane' : m.name.endsWith('_concrete') ? `${m.name.replace('_concrete', '')}_stained_glass_pane` : m.block) : 'glass_pane'
      for (let i = 0; i < Math.min(count, 60); i++) for (let k = 0; k < ww; k++) for (let v = 0; v < hh; v++) c.set(x + dx * (i * (ww + gap) + k), y + v, z + dz * (i * (ww + gap) + k), glass)
      break
    }
    case 'door': c.box(x, y, z, x, y + 1, z, null).door(x, y, z, opposite(side), m?.wood ?? palette.trim.wood ?? 'oak'); break
    case 'tree': c.tree(x, y, z, words.find((t) => TREES.has(t)) ?? 'oak', Math.max(3, n[3] ?? 5)); break
    case 'lantern': c.lantern(x, y, z); break
    case 'path': {
      const [x1, z1, x2, z2, wide = 3] = n as [number, number, number, number, number?]
      const half = Math.floor((wide - 1) / 2)
      const steps = Math.max(Math.abs(x2 - x1), Math.abs(z2 - z1), 1)
      const s = m ?? palette.accent
      for (let i = 0; i <= steps; i++) for (let k = 0; k < wide; k++) {
        const [px, pz] = [Math.round(x1 + ((x2 - x1) * i) / steps), Math.round(z1 + ((z2 - z1) * i) / steps)]
        if (Math.abs(x2 - x1) > Math.abs(z2 - z1)) c.put(px, 0, pz - half + k, slab(s))
        else c.put(px - half + k, 0, pz, slab(s))
      }
      break
    }
    case 'water':
      // "plain" is only the water, for a basin that is already drawn.
      if (words.includes('plain')) { c.box(x, y, z, x + w - 1, y, z + h - 1, 'water'); break }
      c.box(x - 1, y, z - 1, x + w, y, z + h, (m ?? palette.accent).block).ring(x - 1, y + 1, z - 1, x + w, z + h, (m ?? palette.accent).block).box(x, y + 1, z, x + w - 1, y + 1, z + h - 1, 'water'); break
    case 'waterfall': {
      // Only its sources are placed, held from behind and from both sides; the game lets the water fall.
      const [dx, dz] = STEP[side]
      const s = (m ?? palette.base).block
      const wide = Math.max(1, w)
      for (let k = -1; k <= wide; k++) {
        const [px, pz] = dx ? [x, z + k] : [x + k, z]
        c.set(px - dx, y, pz - dz, s).set(px, y - 1, pz, s).set(px, y, pz, k < 0 || k === wide ? s : 'water')
      }
      break
    }
    case 'island': {
      const r = Math.max(2, w)
      for (let k = 0; k <= Math.ceil(r * 0.9); k++) {
        const here = r * (1 - (k / (r * 0.95)) ** 1.4)
        if (here < 0) break
        const s = k === 0 ? 'grass_block' : k < 3 ? 'dirt' : (m ?? MATERIALS.stone!).name === 'stone' ? 'stone' : m!.block
        for (const [dx, dz] of c.disc(here)) if (k === 0 || (dx * 13 + dz * 7 + k * 5) % 11 || Math.hypot(dx, dz) < here - 1) c.set(x + dx, y - k, z + dz, s)
      }
      break
    }
    case 'crenels': {
      const s = (m ?? palette.wall).block
      const [x2, z2] = [x + w - 1, z + h - 1]
      for (let a = x; a <= x2; a++) if ((a - x) % 2 === 0) c.set(a, y, z, s).set(a, y, z2, s)
      for (let b = z; b <= z2; b++) if ((b - z) % 2 === 0) c.set(x, y, b, s).set(x2, y, b, s)
      break
    }
    case 'text': writeText(c, part.text ?? '', x, y, z, Math.max(1, Math.min(4, Math.round(n[3] ?? 1))), (m ?? palette.accent).block); break
    case 'clear': c.box(x, y, z, x + w - 1, y + h - 1, z + d - 1, null); break
  }
}

/** Letters five blocks wide and seven high, centred on x. Returns the width. */
export function writeText(c: Canvas, text: string, x: number, y: number, z: number, size: number, s: State): number {
  const rows = [...text.toUpperCase().slice(0, 24)].map(glyph)
  const width = rows.reduce((sum, g) => sum + g[0]!.length + 1, -1) * size
  let at = x - Math.floor(width / 2)
  for (const g of rows) {
    g.forEach((row, r) => [...row].forEach((dot, k) => { if (dot === '#') c.box(at + k * size, y + (6 - r) * size, z, at + (k + 1) * size - 1, y + (7 - r) * size - 1, z, s) }))
    at += (g[0]!.length + 1) * size
  }
  return width
}

/** "Bigger" and "taller" for parts that are only numbers. Counts, gaps and thicknesses stay. */
export function scaled(part: Part, by: number, tall: number): Part {
  const names = SHAPES[part.kind].n.split(' ')
  return { ...part, n: part.n.map((v, i) => {
    const name = names[i]!
    if (name === 'count' || name === 'gap' || name === 'thick') return v
    const factor = by * (name === 'y' || name === 'y2' || name === 'steps' || (name === 'h' && part.kind !== 'windows') ? tall : 1)
    // A wall that starts on the floor must still start there, so places round alike and measures never vanish.
    return /^[xyz]/.test(name) ? Math.round(v * factor) : Math.max(1, Math.round(v * factor))
  }) }
}

/** Draws every line that can be read and explains the others. */
export function drawParts(c: Canvas, lines: readonly string[], palette: Palette, by = 1, tall = 1): string[] {
  const errors: string[] = []
  const parts: Part[] = []
  for (const line of lines.flatMap((l) => l.split(/\n|;/)).map((l) => l.trim()).filter(Boolean)) {
    const part = readPart(line, palette)
    if (typeof part === 'string') errors.push(part)
    else parts.push(by === 1 && tall === 1 ? part : scaled(part, by, tall))
  }
  // Openings and small things last, whatever order they were written in: a wall drawn later must not close a window.
  const late = (p: Part): number => (p.kind === 'windows' || p.kind === 'door' || p.kind === 'lantern' ? 1 : 0)
  for (const p of [...parts].sort((a, b) => late(a) - late(b))) drawPart(c, p, palette)
  repair(c)
  return errors
}

/** A lantern in the air gets its post, a door its threshold; nothing a model wrote may fall off or float by a block. */
export function repair(c: Canvas): void {
  for (const [k, s] of [...c.cells]) {
    if (stageOf(s) !== 1) continue
    const x = (k % 1024) - 512
    const y = Math.floor(k / 1024 / 1024) - 64
    const z = (Math.floor(k / 1024) % 1024) - 512
    if (s.startsWith('lantern')) {
      const above = c.get(x, y + 1, z)
      const below = c.get(x, y - 1, z)
      if (above && !below && y > 0) c.set(x, y, z, 'lantern[hanging=true]')
      else if (y <= 0 || (below && stageOf(below) === 0)) c.set(x, y, z, 'lantern')
      else {
        let g = y - 1
        while (g >= 0 && !c.has(x, g, z)) g--
        let up = y + 1
        while (up < y + 6 && !c.has(x, up, z)) up++
        if (up < y + 6) { for (let q = y + 1; q < up; q++) c.set(x, q, z, 'iron_chain[axis=y]'); c.set(x, y, z, 'lantern[hanging=true]') }
        else if (y - g <= 5) c.box(x, g + 1, z, x, y - 1, z, 'oak_fence').set(x, y, z, 'lantern')
        else c.set(x, y, z, 'glowstone')
      }
    } else if (/_door\[.*half=lower/.test(s) && y > 0) {
      const below = c.get(x, y - 1, z)
      if (!below || !isSolid(below)) c.set(x, y - 1, z, 'stone_bricks')
    }
  }
}
