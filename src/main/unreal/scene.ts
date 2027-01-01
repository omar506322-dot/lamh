/** What LAMH asks the open Unreal editor to do: data for its own fixed batch, never code. */
import batch from './scene.py?raw'

export type Shape = 'cube' | 'sphere' | 'cylinder' | 'cone'
export type Finish = 'matte' | 'glossy' | 'metal' | 'glass' | 'glow'
/** Metres, as the viewer sees them: [right, forward, up]; `at` is the middle of the part. */
export interface Part { shape: Shape; at: [number, number, number]; size: [number, number, number]; color: string; finish: Finish; name?: string; turn?: number }
export interface SceneObject { name: string; at: [number, number, number]; turn?: number; kind?: 'light' | 'camera' | 'player_start'; color?: string; parts: Part[] }
export interface Where { beside?: string; side?: 'left' | 'right' | 'front' | 'behind' | 'on'; move?: [number, number, number] }
export interface Told { name: string; at: [number, number, number]; size: [number, number, number]; own?: boolean }

/** The editor works with light, not with what a colour picker shows. */
export const linear = (hex: string): [number, number, number] => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return Math.round((c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * 1e5) / 1e5 }) as [number, number, number]

export interface Paint { name: string; color: [number, number, number]; finish: Finish }
export const paintOf = (color: string, finish: Finish): Paint => ({ name: `${color.slice(1).toLowerCase()}_${finish}`, color: linear(color), finish })

/** Each colour becomes one material, and a part says which. */
export function painted(objects: SceneObject[]): { materials: Paint[]; objects: object[] } {
  const index = new Map<string, number>()
  const materials: Paint[] = []
  const use = (p: Part): number => {
    const paint = paintOf(p.color, p.finish)
    let i = index.get(paint.name)
    if (i === undefined) { i = materials.push(paint) - 1; index.set(paint.name, i) }
    return i
  }
  return { materials, objects: objects.map(({ color, ...o }) => ({ ...o, ...(color && { color: linear(color) }), parts: o.parts.map(({ color: _c, finish: _f, ...p }) => ({ ...p, material: use({ color: _c, finish: _f, ...p }) })) })) }
}

/** How much room the whole thing takes: [right, forward, up], and how far its front is from the point it is placed by. */
export function extentOf(objects: SceneObject[]): { size: [number, number, number]; front: number } {
  const lo = [Infinity, Infinity]
  const hi = [-Infinity, -Infinity, 0]
  for (const o of objects) for (const p of o.parts.length ? o.parts : [{ at: [0, 0, 0], size: [0.5, 0.5, 0.5] }]) for (let i = 0; i < 3; i++) {
    const [at, half] = [o.at[i]! + p.at[i]!, p.size[i]! / 2]
    if (i < 2) lo[i] = Math.min(lo[i]!, at - half)
    hi[i] = Math.max(hi[i]!, at + half)
  }
  return { size: [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]!], front: lo[1]! }
}

/** JSON inside a JSON string is also a valid Python string. */
export const scriptFor = (data: object): string => `${batch}\nDATA = json.loads(${JSON.stringify(JSON.stringify(data))})\n`
