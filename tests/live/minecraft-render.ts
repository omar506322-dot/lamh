/** Draws a build as a small isometric picture, so that a design can be looked at without the game. node-only, no window. */
import { deflateSync } from 'node:zlib'
import { idOf, MATERIALS, propsOf } from '../../src/main/minecraft/blocks'
import { boundsOf, unpack, type Cells } from '../../src/main/minecraft/canvas'

const EXTRA: Record<string, string> = {
  water: '#3f76e4', grass_block: '#7cb04a', dirt: '#866043', stone: '#7d7d7d', lantern: '#ffcf70', sea_lantern: '#d8f0e8', glowstone: '#f5d88a', glass_pane: '#bfe0ea', glass: '#c8e6ee', iron_bars: '#8a8d8d', iron_chain: '#3a4050', campfire: '#ff9a30', crafting_table: '#8a6238', barrel: '#8a6a3c', bookshelf: '#8a6a45', hay_block: '#c2a020', farmland: '#5a3a20',
  wheat: '#c8b050', carrots: '#4c9030', potatoes: '#5aa040', ladder: '#8a6a40', poppy: '#d02020', dandelion: '#f0d020', cornflower: '#4060d0', oxeye_daisy: '#e8e8e0', allium: '#b070d8', azure_bluet: '#dfe8e0', red_tulip: '#c02820', pink_tulip: '#e8a0c0', moss_block: '#5a7030', jack_o_lantern: '#e08a20', end_rod: '#f0e8e0', lightning_rod: '#c8784a', oak_leaves: '#4a8a28', birch_leaves: '#6a9848', spruce_leaves: '#3a6040', jungle_leaves: '#3fa020', cherry_leaves: '#eeb4cc', azalea_leaves: '#5a7a30', flowering_azalea_leaves: '#8a7060', red_bed: '#b02020'
}
const LOGS: Record<string, string> = { oak: '#6d5532', spruce: '#3a2510', birch: '#d8d7d0', jungle: '#554419', acacia: '#676157', dark_oak: '#3c2e1a', mangrove: '#54432a', cherry: '#36202c', bamboo: '#7f8d34' }
const DYE = Object.fromEntries(Object.values(MATERIALS).filter((m) => m.name.endsWith('_concrete')).map((m) => [m.name.replace('_concrete', ''), m.color]))
function colorOf(s: string): string {
  const id = idOf(s)
  if (EXTRA[id]) return EXTRA[id]
  const dye = /^(\w+?)_(concrete|wool|carpet|stained_glass|stained_glass_pane)(_|$)/.exec(id)
  if (dye && DYE[dye[1]!]) return DYE[dye[1]!]!
  const trunk = /^(?:stripped_)?(\w+?)_(log|block)$/.exec(id)
  if (trunk && LOGS[trunk[1]!]) return LOGS[trunk[1]!]!
  for (const m of Object.values(MATERIALS)) if (idOf(m.block) === id || m.rail === id || (m.shapes && id.startsWith(`${m.shapes}_`)) || (m.wood && id.startsWith(`${m.wood}_`))) return m.color
  return '#ff00ff'
}
type Cube = [x1: number, y1: number, z1: number, x2: number, y2: number, z2: number]
function shapeOf(s: string): Cube[] {
  const id = idOf(s)
  const p = propsOf(s)
  if (/_slab$/.test(id)) return [p.type === 'top' ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1]]
  if (/_stairs$/.test(id)) {
    const base: Cube = p.half === 'top' ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1]
    const [lo, hi] = p.half === 'top' ? [0, 0.5] : [0.5, 1]
    const back: Record<string, Cube> = { north: [0, lo, 0.5, 1, hi, 1], south: [0, lo, 0, 1, hi, 0.5], east: [0.5, lo, 0, 1, hi, 1], west: [0, lo, 0, 0.5, hi, 1] }
    return p.half === 'top' ? [back[p.facing!]!, base] : [base, back[p.facing!]!]
  }
  if (/(_fence|_wall|_pane|iron_bars|chain|_rod|ladder)$/.test(id)) return [/chain|rod/.test(id) ? [0.4, 0, 0.4, 0.6, 1, 0.6] : [0.3, 0, 0.3, 0.7, 1, 0.7]]
  if (/_carpet$/.test(id)) return [[0, 0, 0, 1, 0.08, 1]]
  if (/_trapdoor$/.test(id)) return [p.open === 'true' ? (p.facing === 'south' || p.facing === 'north' ? [0, 0, p.facing === 'south' ? 0.8 : 0, 1, 1, p.facing === 'south' ? 1 : 0.2] : [p.facing === 'west' ? 0.8 : 0, 0, 0, p.facing === 'west' ? 1 : 0.2, 1, 1]) : [0, p.half === 'top' ? 0.8 : 0, 0, 1, p.half === 'top' ? 1 : 0.2, 1]]
  if (/_door$/.test(id)) return [p.facing === 'north' || p.facing === 'south' ? [0, 0, 0, 1, 1, 0.2] : [0, 0, 0, 0.2, 1, 1]]
  if (/^lantern/.test(id)) return [[0.3, 0, 0.3, 0.7, 0.6, 0.7]]
  if (/^(poppy|dandelion|cornflower|oxeye_daisy|allium|azure_bluet|red_tulip|pink_tulip)$/.test(id)) return [[0.35, 0, 0.35, 0.65, 0.6, 0.65]]
  if (/^(wheat|carrots|potatoes)$/.test(id)) return [[0.1, 0, 0.1, 0.9, 0.8, 0.9]]
  if (id === 'campfire' || /_bed$/.test(id)) return [[0, 0, 0, 1, 0.5, 1]]
  return [[0, 0, 0, 1, 1, 1]]
}

export function render(cells: Cells, o: { unit?: number; from?: 'left' | 'right' | 'back'; ground?: boolean } = {}): Buffer {
  const b = boundsOf(cells.keys())!
  const margin = 3
  const span = b.x2 - b.x1 + b.z2 - b.z1 + 2 * margin
  const unit = o.unit ?? Math.max(4, Math.min(16, Math.floor(1100 / span)))
  const flip = o.from === 'right' ? -1 : 1
  // Seen from the front left (or right), above: x and z both run away from the eye.
  const px = (x: number, z: number): number => ((flip * x) - (o.from === 'back' ? -z : z)) * unit * 0.866
  const py = (x: number, y: number, z: number): number => -(y * unit) - ((flip * x) + (o.from === 'back' ? -z : z)) * unit * 0.5
  const corners = [b.x1 - margin, b.x2 + margin + 1].flatMap((x) => [b.z1 - margin, b.z2 + margin + 1].map((z) => [x, z] as const))
  const minX = Math.min(...corners.map(([x, z]) => px(x, z)))
  const maxX = Math.max(...corners.map(([x, z]) => px(x, z)))
  const minY = Math.min(...corners.map(([x, z]) => py(x, b.y2 + 2, z)))
  const maxY = Math.max(...corners.map(([x, z]) => py(x, Math.min(0, b.y1), z)))
  const [W, H] = [Math.ceil(maxX - minX) + 8, Math.ceil(maxY - minY) + 8]
  const img = new Uint8Array(W * H * 3)
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) img.set([176 - y / H * 20, 208 - y / H * 10, 236], (y * W + x) * 3)
  const poly = (pts: [number, number][], rgb: number[], alpha: number): void => {
    const ys = pts.map((q) => q[1])
    for (let y = Math.max(0, Math.ceil(Math.min(...ys))); y <= Math.min(H - 1, Math.floor(Math.max(...ys))); y++) {
      let [l, r] = [Infinity, -Infinity]
      pts.forEach((a, i) => { const c = pts[(i + 1) % pts.length]!; if ((a[1] <= y && c[1] >= y) || (c[1] <= y && a[1] >= y)) { const t = a[1] === c[1] ? 0 : (y - a[1]) / (c[1] - a[1]); const x = a[0] + t * (c[0] - a[0]); l = Math.min(l, x); r = Math.max(r, x); if (a[1] === c[1]) { l = Math.min(l, c[0]); r = Math.max(r, c[0]) } } })
      for (let x = Math.max(0, Math.ceil(l)); x <= Math.min(W - 1, Math.floor(r)); x++) for (let k = 0; k < 3; k++) { const at = (y * W + x) * 3 + k; img[at] = img[at]! * (1 - alpha) + rgb[k]! * alpha }
    }
  }
  const P = (x: number, y: number, z: number): [number, number] => [px(x, z) - minX + 4, py(x, y, z) - minY + 4]
  const list = [...cells].map(([k, s]) => ({ at: unpack(k), s }))
  if (o.ground !== false) for (let x = b.x1 - margin; x <= b.x2 + margin; x++) for (let z = b.z1 - margin; z <= b.z2 + margin; z++) if (b.y1 >= 0) list.push({ at: [x, -1, z], s: 'grass_block' })
  const depth = (at: readonly number[]): number => flip * at[0]! + (o.from === 'back' ? -at[2]! : at[2]!) - at[1]!
  list.sort((a, q) => depth(q.at) - depth(a.at))
  const full = new Set(list.filter((l) => shapeOf(l.s)[0]!.join() === '0,0,0,1,1,1' && !/glass|water|leaves/.test(l.s)).map((l) => l.at.join()))
  for (const { at: [x, y, z], s } of list) {
    const hex = colorOf(s)
    const base = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
    const noise = 1 + (((x * 73 + y * 179 + z * 283) % 13 + 13) % 13 - 6) * 0.008
    const alpha = /glass|water/.test(s) ? 0.6 : 1
    const glow = /lantern|glowstone|campfire|end_rod/.test(s)
    const shade = (f: number): number[] => base.map((v) => Math.min(255, v * (glow ? 1.1 : f) * noise))
    const [nx, nz] = [flip, o.from === 'back' ? -1 : 1]
    if (full.has([x, y + 1, z].join()) && full.has([x - nx, y, z].join()) && full.has([x, y, z - nz].join())) continue
    for (const [x1, y1, z1, x2, y2, z2] of shapeOf(s)) {
      const fx = nx > 0 ? x + x1 : x + x2
      const fz = nz > 0 ? z + z1 : z + z2
      poly([P(fx, y + y1, z + z1), P(fx, y + y2, z + z1), P(fx, y + y2, z + z2), P(fx, y + y1, z + z2)], shade(0.62), alpha)
      poly([P(x + x1, y + y1, fz), P(x + x2, y + y1, fz), P(x + x2, y + y2, fz), P(x + x1, y + y2, fz)], shade(0.82), alpha)
      poly([P(x + x1, y + y2, z + z1), P(x + x2, y + y2, z + z1), P(x + x2, y + y2, z + z2), P(x + x1, y + y2, z + z2)], shade(1.08), alpha)
    }
  }
  return png(W, H, img)
}

function png(w: number, h: number, rgb: Uint8Array): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
  const crc = (b: Buffer): number => { let c = 0xffffffff; for (const v of b) c = table[(c ^ v) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
  const chunk = (type: string, body: Buffer): Buffer => { const t = Buffer.concat([Buffer.from(type), body]); const n = Buffer.alloc(4); n.writeUInt32BE(body.length); const e = Buffer.alloc(4); e.writeUInt32BE(crc(t)); return Buffer.concat([n, t, e]) }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8)
  const raw = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}
