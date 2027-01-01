/** Pure rules that turn "make the legs black" into changed arguments or follow-up tool calls. */
export interface Call { tool: string; args: Record<string, unknown> }
import { isObject } from '../common'

type Args = Record<string, unknown>

const LOOK = ['color', 'material', 'roughness'] as const
const lookOf = (patch: Args): Args => Object.fromEntries(LOOK.filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]]))
const isEmpty = (o: object): boolean => Object.keys(o).length === 0

/** Where each creation tool keeps the look of a part. '' means directly in its arguments. */
const SLOTS: Record<string, Record<string, string[]>> = {
  'blender.create_table': { all: ['top', 'legs'], top: ['top'], legs: ['legs'], accent: ['legs'] },
  'blender.create_furniture': { all: ['main'], top: ['main'], legs: ['accent'], accent: ['accent'] },
  'blender.add_object': { all: [''], top: [''] },
  'blender.make': { all: [''], top: [''] }
}
export const createsObject = (tool: string): boolean => Object.hasOwn(SLOTS, tool)

/** Blender changes that blender.undo takes back. Nothing else has an undo tool. */
export const undoCall = (tool: string): Call | null =>
  tool === 'minecraft.build' || tool === 'minecraft.change' ? { tool: 'minecraft.undo', args: {} } :
  tool === 'polyboard.add' || tool === 'polyboard.remove' ? { tool: 'polyboard.undo', args: {} } :
  ['unreal.add', 'unreal.build', 'unreal.rebuild', 'unreal.change', 'unreal.remove', 'unreal.light', 'unreal.import'].includes(tool) ? { tool: 'unreal.undo', args: {} } :
  createsObject(tool) || ['blender.set_look', 'blender.transform', 'blender.remove', 'blender.lighting', 'blender.camera'].includes(tool) ? { tool: 'blender.undo', args: {} } : null

const scaleSize = (size: unknown, by: unknown): unknown =>
  Array.isArray(size) && typeof by === 'number' ? size.map((v) => Number((Number(v) * by).toFixed(4))) : null

/** New arguments for a step that has not started, or null when the change cannot be expressed there. */
export function mergeAmendment(tool: string, args: Args, target: string, patch: Args): Args | null {
  if (target === 'args') return { ...args, ...patch }
  if (target === 'lighting') return tool === 'blender.lighting' ? { ...args, ...patch } : null
  const slots = SLOTS[tool]?.[target]
  if (!slots) return null
  const look = lookOf(patch)
  if (Object.keys(patch).length !== Object.keys(look).length) {
    const size = target === 'all' && isEmpty(look) && Object.keys(patch).join() === 'scale' ? scaleSize(args.size, patch.scale) : null
    return size ? { ...args, size } : null
  }
  const next = { ...args }
  for (const slot of slots) {
    if (slot === '') Object.assign(next, look)
    else next[slot] = { ...(isObject(args[slot]) ? args[slot] : {}), ...look }
  }
  return next
}

/** In amendments "all" is the object being worked on, which the Blender tools call "last"; their "all" is the whole scene. */
const toolTarget = (target: string): string => (target === 'all' ? 'last' : target)

/** Tool calls that apply an amendment to something that already exists. */
export function followUps(target: string, patch: Args): Call[] {
  if (target === 'lighting') return [{ tool: 'blender.lighting', args: { ...patch } }]
  const calls: Call[] = []
  const look = lookOf(patch)
  if (!isEmpty(look)) calls.push({ tool: 'blender.set_look', args: { target: toolTarget(target), ...look } })
  const motion = Object.fromEntries(['move', 'rotate', 'scale'].filter((k) => patch[k] !== undefined).map((k) => [k, patch[k]]))
  if (!isEmpty(motion)) calls.push({ tool: 'blender.transform', args: { target: toolTarget(target), ...motion } })
  return calls
}

/** The recogniser changed its mind about the arguments of a step that already ran: the calls that correct the outcome. */
export function correctRun(tool: string, args: Args, patch: Args): Call[] {
  // "ابنِ قلعة… بسقف أزرق": the castle that stands is changed, not joined by a second one.
  if (tool === 'unreal.build') return 'design' in patch || 'beside' in patch || 'side' in patch ? [{ tool: 'unreal.undo', args: {} }, { tool, args: { ...args, ...patch } }] : [{ tool: 'unreal.rebuild', args: patch }]
  if (tool === 'polyboard.add' || tool === 'polyboard.remove') return [{ tool: 'polyboard.undo', args: {} }, { tool, args: { ...args, ...patch } }]
  const slots = SLOTS[tool]
  if (!slots) return [{ tool, args: { ...args, ...patch } }]
  const direct = slots.all!.includes('')
  const parts: Record<string, string> = tool === 'blender.create_furniture' ? { main: 'top', accent: 'accent' } : { top: 'top', legs: 'legs' }
  const cosmetic = Object.entries(patch).every(([k, v]) => (direct ? (LOOK as readonly string[]).includes(k) : k in parts && isObject(v)))
  if (cosmetic) {
    const looks = Object.values(patch)
    // "…طاولة" and a moment later "خشب": one change to the whole object, which is also one step to undo.
    const whole = looks.length === Object.keys(parts).length && looks.every((v) => JSON.stringify(v) === JSON.stringify(looks[0]))
    return direct || whole ? [{ tool: 'blender.set_look', args: { target: 'last', ...(direct ? patch : (looks[0] as Args)) } }]
      : Object.entries(patch).map(([k, v]) => ({ tool: 'blender.set_look', args: { target: parts[k]!, ...(v as Args) } }))
  }
  // A different shape or kind cannot be repainted into place.
  return [{ tool: 'blender.undo', args: {} }, { tool, args: { ...args, ...patch } }]
}
