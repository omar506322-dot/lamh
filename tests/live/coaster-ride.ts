/** Follows the rails of a drawn coaster as a cart would, and says what would stop it. */
import { idOf, propsOf } from '../../src/main/minecraft/blocks'
import { pack, STEP, unpack, type Cells } from '../../src/main/minecraft/canvas'

type At = [x: number, y: number, z: number]
export interface Ride { rails: number; length: number; top: number; turns: number; faults: string[] }
const BACK = { north: 'south', south: 'north', east: 'west', west: 'east' } as const
type Side = keyof typeof BACK

export function ride(cells: Cells): Ride {
  const faults: string[] = []
  const rails = [...cells].filter(([, s]) => /^(powered_)?rail$/.test(idOf(s)))
  const shape = (at: At): string => propsOf(cells.get(pack(...at))!).shape!
  const isRail = (at: At): boolean => /^(powered_)?rail$/.test(idOf(cells.get(pack(...at)) ?? 'air'))
  /** Where the two ends of a rail lead. */
  const ends = (at: At): { side: Side; up: number }[] => {
    const words = shape(at).split('_')
    if (words[0] === 'ascending') { const side = words[1] as Side; return [{ side, up: 1 }, { side: BACK[side], up: 0 }] }
    return (words as Side[]).map((side) => ({ side, up: 0 }))
  }
  // The station is at the front, on the ground, and its track runs to the right.
  const front = rails.map(([k]) => unpack(k) as At).filter(([, y]) => y === 1).sort((a, b) => a[2] - b[2] || a[0] - b[0])
  const start = front[0]!
  let at = start
  let out = ends(at).find((e) => e.side === 'east')!
  // Blocks a tick, as in the game: a rail with power pushes, a slope takes or gives, all else slows down.
  let speed = 0.1
  let [length, top, turns] = [0, 0, 0]
  const seen = new Set<number>()
  do {
    seen.add(pack(...at))
    length++
    top = Math.max(top, at[1])
    for (let h = 1; h <= 2; h++) { const s = cells.get(pack(at[0], at[1] + h, at[2])); if (s) faults.push(`${s} over the rail at ${at}`) }
    const power = cells.get(pack(...at))!.includes('powered=true')
    if (power && cells.get(pack(at[0], at[1] - 1, at[2])) !== 'redstone_block') faults.push(`no power at ${at}`)
    const climbs = shape(at).startsWith('ascending')
    const ticks = 1 / Math.max(speed, 0.02)
    speed = speed * 0.997 ** ticks + (power ? 0.06 * ticks : 0) + (climbs ? (out.up ? -1 : 1) * 0.0078 * ticks : 0)
    if (speed <= 0.02) { faults.push(`the cart stops at ${at}`); break }
    speed = Math.min(0.4, speed)
    const [dx, dz] = STEP[out.side]
    const next = ([0, -1] as const).map((d): At => [at[0] + dx, at[1] + out.up + d, at[2] + dz]).find(isRail)
    if (!next) { faults.push(`the track ends at ${at}`); break }
    const two = ends(next)
    const came = two.find((e) => e.side === BACK[out.side] && next[1] + e.up === at[1] + out.up)
    if (!came) { faults.push(`${shape(at)} at ${at} does not meet ${shape(next)} at ${next}`); break }
    const on = two.find((e) => e !== came)!
    if (on.side !== out.side) turns++
    at = next
    out = on
  } while (pack(...at) !== pack(...start) && length < 5000)
  if (!faults.length && seen.size !== rails.length) faults.push(`${rails.length - seen.size} rails are never reached`)
  // The game joins rails that stand side by side, at most one step apart: only neighbours on the way may do so.
  for (const [k] of rails) {
    const [x, y, z] = unpack(k)
    let near = 0
    for (const [dx, dz] of Object.values(STEP)) for (const d of [-1, 0, 1]) if (isRail([x + dx, y + d, z + dz])) near++
    if (near !== 2) faults.push(`${near} rails beside ${[x, y, z]}`)
  }
  return { rails: rails.length, length, top, turns, faults }
}
