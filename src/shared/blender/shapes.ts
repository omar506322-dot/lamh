/** The parts a model is made of, in metres: x to the right, y to the back, z up. */
export type Vec3 = [number, number, number]
export type Material = 'wood' | 'metal' | 'gold' | 'glass' | 'plastic' | 'marble' | 'fabric' | 'leather' | 'concrete' | 'emission'
/** What a colour said for the whole thing changes: `main`. `detail` keeps its own, like the tea in a cup. */
type Role = 'main' | 'accent' | 'detail'

export interface Part {
  kind: 'cube' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'lathe' | 'tube' | 'prism' | 'text'
  name: string
  role?: Role
  location?: Vec3
  size?: Vec3
  rotation?: Vec3
  color?: string
  material?: Material
  roughness?: number
  /** lathe: [radius, height] from the bottom up. */
  profile?: [number, number][]
  wall?: number
  /** tube */
  path?: Vec3[]
  radius?: number | number[]
  closed?: boolean
  flat?: number
  /** prism: an outline in x and y, with its thickness along z. */
  outline?: [number, number][]
  height?: number
  taper?: number
  /** Rounded like a cushion instead of flat. */
  puff?: boolean
  /** A soft curve through the points. */
  smooth?: boolean
  round?: number
  /** Copies in a circle around the upright axis. */
  around?: number
  /** A second one on the other side, left and right. */
  mirror?: boolean
  text?: string
}
type More = Partial<Omit<Part, 'kind' | 'name'>>

export const box = (name: string, size: Vec3, location: Vec3, more: More = {}): Part => ({ kind: 'cube', name, size, location, ...more })
export const ball = (name: string, size: number | Vec3, location: Vec3, more: More = {}): Part => ({ kind: 'sphere', name, size: typeof size === 'number' ? [size, size, size] : size, location, ...more })
/** Standing; `location` is its middle. */
export const rod = (name: string, width: number, length: number, location: Vec3, more: More = {}): Part => ({ kind: 'cylinder', name, size: [width, width, length], location, ...more })
export const turned = (name: string, profile: [number, number][], more: More = {}): Part => ({ kind: 'lathe', name, profile, ...more })
/** A ring with this cross-section: a rim, a stripe, a tyre. It is open in the middle. */
export const band = (name: string, section: [number, number][], more: More = {}): Part => ({ kind: 'lathe', name, profile: [...section, section[0]!], ...more })
export const pipe = (name: string, path: Vec3[], radius: number | number[], more: More = {}): Part => ({ kind: 'tube', name, path, radius, ...more })
export const plate = (name: string, outline: [number, number][], height: number, more: More = {}): Part => ({ kind: 'prism', name, outline, height, ...more })
export const ring = (name: string, size: Vec3, location: Vec3, more: More = {}): Part => ({ kind: 'torus', name, size, location, ...more })

/** An outline stands up and looks to the front: its x stays, its y becomes the height. */
export const UPRIGHT: Vec3 = [90, 0, 0]
/** An outline seen from the side: its x runs to the back, its y becomes the height. */
export const SIDEWAYS: Vec3 = [90, 0, 90]
/** A cylinder that lies from left to right, like an axle. */
export const ACROSS: Vec3 = [0, 90, 0]
/** A cylinder that lies from front to back. */
export const ALONG: Vec3 = [90, 0, 0]

export const circle = (r: number, n = 48, x = 0, y = 0): [number, number][] => Array.from({ length: n }, (_, i) => [x + r * Math.cos((2 * Math.PI * i) / n), y + r * Math.sin((2 * Math.PI * i) / n)])
export const star = (outer: number, inner: number, points = 5): [number, number][] =>
  Array.from({ length: points * 2 }, (_, i) => { const a = Math.PI / 2 + (Math.PI * i) / points; const r = i % 2 ? inner : outer; return [r * Math.cos(a), r * Math.sin(a)] })
/** A point on a circle around the upright axis. */
export const polar = (r: number, degrees: number, z: number): Vec3 => [r * Math.cos((degrees * Math.PI) / 180), r * Math.sin((degrees * Math.PI) / 180), z]
/** Numbers that look accidental and are the same every time. */
export function scatter(seed: number): () => number {
  let s = seed
  return () => { s = (s * 16807) % 2147483647; return s / 2147483647 }
}
