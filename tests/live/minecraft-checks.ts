/** What a good building must have, checked on the blocks themselves: a way in, a roof over the rooms, nothing hanging in the air. */
import { idOf } from '../../src/main/minecraft/blocks'
import { boundsOf, pack, STEP, unpack, unsupported, type Cells } from '../../src/main/minecraft/canvas'

/** Every place one can walk to from the front, one step up or down at a time. Doors open. */
export function reach(cells: Cells): Set<number> {
  const b = boundsOf(cells.keys())!
  const free = (x: number, y: number, z: number): boolean => { const s = cells.get(pack(x, y, z)); return s === undefined || /_door|_carpet|_fence_gate|torch|poppy|dandelion|tulip|allium|cornflower|daisy|bluet|_slab\[type=bottom|^ladder/.test(s) }
  const floor = (x: number, y: number, z: number): boolean => { const s = cells.get(pack(x, y - 1, z)); return y === 0 ? s === undefined || !/water/.test(s) : (s !== undefined && !/water|_door|_carpet|torch/.test(s)) || /^ladder/.test(cells.get(pack(x, y, z)) ?? '') }
  const seen = new Set<number>()
  const todo: [number, number, number][] = [[Math.round((b.x1 + b.x2) / 2), 0, b.z1 - 1], [0, 0, b.z1 - 1]]
  while (todo.length) {
    const [x, y, z] = todo.pop()!
    const k = pack(x, y, z)
    if (seen.has(k) || x < b.x1 - 2 || x > b.x2 + 2 || z < b.z1 - 2 || z > b.z2 + 2 || !free(x, y, z) || !free(x, y + 1, z) || !floor(x, y, z)) continue
    seen.add(k)
    for (const [dx, dz] of Object.values(STEP)) for (const dy of [0, 1, -1]) todo.push([x + dx, y + dy, z + dz])
  }
  return seen
}

/** The room behind the door, and the places in it that have no roof. null: there is no door. */
export function rooms(cells: Cells): { open: string[]; seen: Set<number> } | null {
  const door = [...cells].find(([, s]) => /_door\[.*half=lower/.test(s))
  if (!door) return null
  const [x0, y0, z0] = unpack(door[0])
  // Every place inside, found by spreading from behind the door without passing a wall, has something above it.
  const seen = new Set<number>()
  const todo: [number, number][] = [[x0, z0 + 1]]
  const open: string[] = []
  while (todo.length && seen.size < 3000) {
    const [x, z] = todo.pop()!
    if (seen.has(pack(x, y0, z))) continue
    const here = cells.get(pack(x, y0, z))
    const head = cells.get(pack(x, y0 + 1, z))
    if (here && head) continue
    seen.add(pack(x, y0, z))
    let covered = false
    for (let y = y0 + 2; y < y0 + 60; y++) if (cells.has(pack(x, y, z))) { covered = true; break }
    if (!covered) open.push(`${x},${z}`)
    for (const [dx, dz] of Object.values(STEP)) if (z + dz > z0) todo.push([x + dx, z + dz])
  }
  return { open, seen }
}

export interface Need {
  /** Least and most blocks along each side; the widest of width and depth counts as width. */
  width?: [number, number]
  height?: [number, number]
  /** Least number of blocks whose id matches. */
  blocks?: Record<string, number>
  /** May stand in the air. */
  floating?: boolean
  /** Has a room: a door that can be reached, and a closed roof. */
  room?: boolean
}
/** Everything that is wrong with a building; empty when it is what was asked for. */
export function faults(cells: Cells, need: Need): string[] {
  const out: string[] = []
  if (!cells.size) return ['nothing was drawn']
  const b = boundsOf(cells.keys())!
  const [w, h] = [Math.max(b.x2 - b.x1, b.z2 - b.z1) + 1, b.y2 - b.y1 + 1]
  if (need.width && (w < need.width[0] || w > need.width[1])) out.push(`width ${w}, wanted ${need.width.join('-')}`)
  if (need.height && (h < need.height[0] || h > need.height[1])) out.push(`height ${h}, wanted ${need.height.join('-')}`)
  const ids = [...cells.values()].map(idOf)
  for (const [pattern, least] of Object.entries(need.blocks ?? {})) { const n = ids.filter((id) => new RegExp(pattern).test(id)).length; if (n < least) out.push(`${n} of ${pattern}, wanted ${least}`) }
  if (new Set(ids).size < 2) out.push('one single material')
  const loose = unsupported(cells)
  if (loose.length) out.push(`${loose.length} blocks hang loose, first ${loose[0]![3]}`)
  if (!need.floating) { const n = adrift(cells); if (n) out.push(`${n} blocks float in the air`) }
  if (need.room) {
    const doors = [...cells].filter(([, s]) => /_door\[.*half=lower/.test(s))
    const walked = reach(cells)
    if (!doors.some(([k]) => walked.has(k))) out.push(doors.length ? 'the door cannot be reached' : 'no door')
    else { const open = rooms(cells)!.open.length; if (open) out.push(`the roof has ${open} holes`) }
  }
  return out
}
/** Blocks that no chain of neighbours joins to the ground. */
function adrift(cells: Cells): number {
  const todo = [...cells.keys()].filter((k) => unpack(k)[1] <= 0)
  const seen = new Set(todo)
  while (todo.length) {
    const [x, y, z] = unpack(todo.pop()!)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) { const k = pack(x + dx, y + dy, z + dz); if (cells.has(k) && !seen.has(k)) { seen.add(k); todo.push(k) } }
  }
  return cells.size - seen.size
}
