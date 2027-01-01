/** The designs LAMH builds in Minecraft, as solid shapes for a level: one block is one metre. */
import { idOf, propsOf, type Side, type State } from '../minecraft/blocks'
import { pack, STEP, unpack, type Cells } from '../minecraft/canvas'
import { colorOf } from '../minecraft/colors'
import type { Finish, Part } from './scene'

const THIN = 0.12
type Along = 'x' | 'z'
interface Look { color: string; finish: Finish; kind: 'full' | 'low' | 'high' | 'stairs' | 'panel' | 'leaf' | 'small' | 'flat' | 'post'; along?: Along; facing?: Side; top?: boolean; name: string }

const PLANT = /(poppy|dandelion|cornflower|daisy|allium|bluet|tulip|wheat|carrots|potatoes|short_grass|fern|sugar_cane|lily_pad)$/
const sideways = (f: Side): Along => (f === 'north' || f === 'south' ? 'x' : 'z')

function lookOf(s: State, cells: Cells, k: number): Look | null {
  const id = idOf(s)
  const p = propsOf(s)
  if (id === 'air') return null
  const finish: Finish = id === 'water' || /glass/.test(id) ? 'glass' : /lantern|torch|glowstone|campfire|candle|end_rod/.test(id) ? 'glow' : /^(gold|iron|diamond|emerald|lapis)_block|copper|chain|iron_bars/.test(id) ? 'metal' : 'matte'
  const base = { color: colorOf(s), finish, name: id }
  const facing = (p.facing ?? 'north') as Side
  if (/_slab$/.test(id)) return { ...base, kind: p.type === 'top' ? 'high' : 'low' }
  if (/_stairs$/.test(id)) return { ...base, kind: 'stairs', facing, along: sideways(facing), top: p.half === 'top' }
  if (/_door$/.test(id)) return { ...base, kind: 'leaf', facing, along: sideways(facing) }
  if (/_trapdoor$/.test(id)) return p.open === 'true' ? { ...base, kind: 'leaf', facing, along: sideways(facing) } : { ...base, kind: 'flat', top: p.half === 'top' }
  if (/(_pane|_bars|_fence|_wall|_fence_gate)$/.test(id)) {
    const [x, y, z] = unpack(k)
    const near = (dx: number, dz: number): boolean => { const o = cells.get(pack(x + dx, y, z + dz)); return !!o && !PLANT.test(idOf(o)) && !/lantern|torch/.test(o) }
    const [alongX, alongZ] = [near(1, 0) || near(-1, 0), near(0, 1) || near(0, -1)]
    return !alongX && !alongZ ? { ...base, kind: 'post' } : { ...base, kind: 'panel', along: alongX ? 'x' : 'z' }
  }
  if (/(^lantern|torch|candle|chain|end_rod|lightning_rod|_button|^bell)$/.test(id)) return { ...base, kind: /chain|rod/.test(id) ? 'post' : 'small' }
  if (PLANT.test(id)) return { ...base, kind: 'small' }
  if (/(_carpet|^snow|_pressure_plate)$/.test(id)) return { ...base, kind: 'flat' }
  if (/_bed$/.test(id)) return { ...base, kind: 'low' }
  if (id === 'ladder' || id === 'vine') return { ...base, kind: 'leaf', facing, along: sideways(facing) }
  return { ...base, kind: 'full' }
}

/** Greedy boxes of equal blocks; no box ever covers another block, because here nothing leaves a window free. */
export function partsOf(cells: Cells): Part[] {
  const looks = new Map<number, { key: string; look: Look }>()
  for (const [k, s] of cells) { const look = lookOf(s, cells, k); if (look) looks.set(k, { key: JSON.stringify(look), look }) }
  const order = [...looks.keys()].sort((a, b) => a - b)
  const out: Part[] = []
  for (const seed of order) {
    const here = looks.get(seed)
    if (!here) continue
    const { key, look } = here
    const [x, y, z] = unpack(seed)
    const size = { x: 1, y: 1, z: 1 }
    const grows: ('x' | 'y' | 'z')[] = look.kind === 'full' ? ['x', 'z', 'y'] : look.kind === 'low' || look.kind === 'high' || look.kind === 'flat' ? ['x', 'z'] : look.kind === 'stairs' ? [look.along!] : look.kind === 'post' ? ['y'] : look.kind === 'small' ? [] : [look.along!, 'y']
    // Two ways of growing; the one that swallows more blocks wins.
    const grow = (axes: typeof grows): typeof size => {
      const s = { ...size }
      for (const axis of axes) for (;;) {
        const at = { x, y, z }
        at[axis] += s[axis]
        const span = { ...s, [axis]: 1 }
        let fits = true
        for (let j = 0; fits && j < span.y; j++) for (let l = 0; fits && l < span.z; l++) for (let i = 0; fits && i < span.x; i++) fits = looks.get(pack(at.x + i, at.y + j, at.z + l))?.key === key
        if (!fits) break
        s[axis]++
      }
      return s
    }
    const volume = (s: typeof size): number => s.x * s.y * s.z
    const box = [grow(grows), grow([...grows].reverse())].sort((a, b) => volume(b) - volume(a))[0]!
    for (let j = 0; j < box.y; j++) for (let l = 0; l < box.z; l++) for (let i = 0; i < box.x; i++) looks.delete(pack(x + i, y + j, z + l))
    out.push(...solids(look, [x, y, z], [box.x, box.y, box.z]))
  }
  return out
}

/** Cells to metres: x to the right, z away from the viewer, y up; a part is placed by its middle as [right, forward, up]. */
function solids(l: Look, [x, y, z]: number[], [w, h, d]: number[]): Part[] {
  const part = (cx: number, cz: number, cy: number, sx: number, sz: number, sy: number): Part => ({ shape: 'cube', name: l.name, color: l.color, finish: l.finish, at: [round(cx), round(cz), round(cy)], size: [round(sx), round(sz), round(sy)] })
  const [mx, mz, my] = [x! + (w! - 1) / 2, z! + d! / 2, y! + h! / 2]
  switch (l.kind) {
    case 'full': return [part(mx, mz, my, w!, d!, h!)]
    case 'low': return [part(mx, mz, y! + 0.25, w!, d!, 0.5)]
    case 'high': return [part(mx, mz, y! + 0.75, w!, d!, 0.5)]
    case 'flat': return [part(mx, mz, l.top ? y! + 0.94 : y! + 0.06, w!, d!, THIN)]
    case 'small': return [part(mx, mz, y! + 0.25, 0.3, 0.3, 0.5)]
    case 'post': return [part(mx, mz, my, 0.25, 0.25, h!)]
    case 'panel': return [l.along === 'x' ? part(mx, mz, my, w!, THIN, h!) : part(mx, mz, my, THIN, d!, h!)]
    case 'stairs': {
      const [dx, dz] = STEP[l.facing!]
      const flat = l.top ? y! + 0.75 : y! + 0.25
      const step = l.top ? y! + 0.25 : y! + 0.75
      return [part(mx, mz, flat, w!, d!, 0.5), part(mx + dx / 4, mz + dz / 4, step, dx ? 0.5 : w!, dz ? 0.5 : d!, 0.5)]
    }
    // A door and a shutter hang on the side their block calls its back.
    case 'leaf': {
      const [dx, dz] = STEP[l.facing!]
      return [part(mx - dx * 0.42, mz - dz * 0.42, my, dx ? THIN : w!, dz ? THIN : d!, h!)]
    }
  }
}
const round = (v: number): number => Math.round(v * 1000) / 1000
