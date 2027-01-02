/**
 * Blocks and materials. Inside the engine a block is written as Java writes it ("oak_stairs[facing=north,half=top]");
 * this file also knows what an older version has instead, and how Bedrock names the same thing.
 */
import { normalize } from '../nlu/normalize'

export type State = string
export type Side = 'north' | 'east' | 'south' | 'west'
const SIDES: readonly Side[] = ['north', 'east', 'south', 'west']
export const opposite = (s: Side): Side => SIDES[(SIDES.indexOf(s) + 2) % 4]!

export const idOf = (s: State): string => (s.includes('[') ? s.slice(0, s.indexOf('[')) : s)
export function propsOf(s: State): Record<string, string> {
  const at = s.indexOf('[')
  return at < 0 ? {} : Object.fromEntries(s.slice(at + 1, -1).split(',').map((p) => p.split('=') as [string, string]))
}
/** Properties in one fixed order, so equal blocks are equal strings. */
export function state(id: string, props: Record<string, string | number | boolean> = {}): State {
  const list = Object.entries(props).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`)
  return list.length ? `${id}[${list.join(',')}]` : id
}
/** In the order of Bedrock's numbers. */
const RAILS = ['north_south', 'east_west', 'ascending_east', 'ascending_west', 'ascending_north', 'ascending_south', 'south_east', 'south_west', 'north_west', 'north_east']
/** The same block after the whole build was turned clockwise by quarter turns. */
export function turned(s: State, turns: number): State {
  if (!turns || !s.includes('[')) return s
  const p = propsOf(s)
  if (p.facing && SIDES.includes(p.facing as Side)) p.facing = SIDES[(SIDES.indexOf(p.facing as Side) + turns) % 4]!
  if (turns % 2 && p.axis && p.axis !== 'y') p.axis = p.axis === 'x' ? 'z' : 'x'
  if (p.shape && /^(powered_)?rail$/.test(idOf(s))) {
    const sides = p.shape.split('_').map((w) => (SIDES.includes(w as Side) ? SIDES[(SIDES.indexOf(w as Side) + turns) % 4]! : w))
    p.shape = [...RAILS].find((r) => sides.every((w) => r.split('_').includes(w)))!
  }
  if (p.rotation) p.rotation = String((Number(p.rotation) + 4 * turns) % 16)
  return state(idOf(s), p)
}

// ───────────────────────────── Materials ─────────────────────────────

export interface Material {
  name: string
  /** The full block. */
  block: State
  /** Prefix of "_stairs", "_slab": missing when the family has none in any version. */
  shapes?: string
  /** Trunks, for posts and beams. */
  log?: string
  /** Woods only: prefix of "_fence", "_door", "_trapdoor". */
  wood?: string
  /** What stands between posts: a wall or a fence. */
  rail: string
  color: string
  ar: string
}
const wood = (name: string, color: string, ar: string, log = `${name}_log`): Material => ({ name, block: `${name}_planks`, shapes: name, log, wood: name, rail: `${name}_fence`, color, ar })
const stone = (name: string, block: string, shapes: string | undefined, rail: string, color: string, ar: string): Material => ({ name, block, ...(shapes && { shapes }), rail, color, ar })
const DYES: [string, string, string, string][] = [
  // dye, concrete, terracotta, Arabic
  ['white', '#cfd5d6', '#d1b2a1', 'أبيض'], ['light_gray', '#7d7d73', '#876a61', 'رمادي فاتح'], ['gray', '#36393d', '#392a23', 'رمادي'], ['black', '#080a0f', '#251610', 'أسود'],
  ['brown', '#603b1f', '#4d3323', 'بني'], ['red', '#8e2020', '#8f3d2e', 'أحمر'], ['orange', '#e06100', '#a15325', 'برتقالي'], ['yellow', '#f0af15', '#ba8523', 'أصفر'],
  ['lime', '#5ea818', '#677534', 'أخضر فاتح'], ['green', '#495b24', '#4c532a', 'أخضر'], ['cyan', '#157788', '#565b5b', 'تركواز'], ['light_blue', '#2389c6', '#716c89', 'سماوي'],
  ['blue', '#2c2e8f', '#4a3b5b', 'أزرق'], ['purple', '#641f9c', '#764656', 'بنفسجي'], ['magenta', '#a9309f', '#95586c', 'أرجواني'], ['pink', '#d5658e', '#a14e4e', 'زهري']
]
export const MATERIALS: Record<string, Material> = Object.fromEntries([
  wood('oak', '#a2824e', 'بلوط'), wood('spruce', '#725430', 'خشب غامق'), wood('birch', '#c0af79', 'بتولا'), wood('jungle', '#a07350', 'خشب الأدغال'), wood('acacia', '#a85a32', 'أكاسيا'),
  wood('dark_oak', '#422b14', 'بلوط داكن'), wood('mangrove', '#753630', 'مانغروف'), wood('cherry', '#e2b2ac', 'كرز'), wood('pale_oak', '#e3d9d8', 'بلوط باهت'), wood('bamboo', '#c1ad50', 'خيزران', 'bamboo_block'),
  stone('stone', 'stone_bricks', 'stone_brick', 'stone_brick_wall', '#7a797a', 'حجر'),
  stone('cobblestone', 'cobblestone', 'cobblestone', 'cobblestone_wall', '#7f7f7f', 'حجر خشن'),
  stone('mossy', 'mossy_stone_bricks', 'mossy_stone_brick', 'mossy_stone_brick_wall', '#737969', 'حجر قديم'),
  stone('brick', 'bricks', 'brick', 'brick_wall', '#966153', 'طوب'),
  stone('deepslate', 'deepslate_tiles', 'deepslate_tile', 'deepslate_tile_wall', '#363637', 'حجر داكن'),
  stone('blackstone', 'polished_blackstone_bricks', 'polished_blackstone_brick', 'polished_blackstone_brick_wall', '#302a31', 'حجر أسود'),
  stone('sandstone', 'smooth_sandstone', 'smooth_sandstone', 'sandstone_wall', '#dfd6aa', 'حجر رملي'),
  stone('red_sandstone', 'smooth_red_sandstone', 'smooth_red_sandstone', 'red_sandstone_wall', '#b5621f', 'حجر رملي أحمر'),
  stone('hay', 'hay_block[axis=y]', undefined, 'oak_fence', '#a68b0c', 'قش'),
  stone('quartz', 'smooth_quartz', 'smooth_quartz', 'diorite_wall', '#ece6df', 'كوارتز'),
  stone('andesite', 'polished_andesite', 'polished_andesite', 'andesite_wall', '#848685', 'أنديسايت'),
  stone('nether_brick', 'nether_bricks', 'nether_brick', 'nether_brick_fence', '#2c151a', 'طوب داكن'),
  stone('red_nether_brick', 'red_nether_bricks', 'red_nether_brick', 'red_nether_brick_wall', '#450709', 'طوب خمري'),
  stone('prismarine', 'prismarine_bricks', 'prismarine_brick', 'prismarine_wall', '#63ab9e', 'بريزمارين'),
  stone('dark_prismarine', 'dark_prismarine', 'dark_prismarine', 'prismarine_wall', '#335b4b', 'بريزمارين داكن'),
  stone('mud_brick', 'mud_bricks', 'mud_brick', 'mud_brick_wall', '#89674f', 'طين'),
  stone('purpur', 'purpur_block', 'purpur', 'end_stone_brick_wall', '#a97da9', 'بوربور'),
  stone('copper', 'waxed_oxidized_cut_copper', 'waxed_oxidized_cut_copper', 'iron_bars', '#4f997e', 'نحاس'),
  stone('gold', 'gold_block', undefined, 'iron_bars', '#f6d03d', 'ذهب'),
  stone('iron', 'iron_block', undefined, 'iron_bars', '#dcdcdc', 'حديد'),
  stone('diamond', 'diamond_block', undefined, 'iron_bars', '#62ede4', 'ألماس'),
  stone('emerald', 'emerald_block', undefined, 'iron_bars', '#2acb57', 'زمرد'),
  stone('lapis', 'lapis_block', undefined, 'iron_bars', '#1e438c', 'لازورد'),
  stone('snow', 'snow_block', undefined, 'diorite_wall', '#f9fefe', 'ثلج'),
  stone('glass', 'glass', undefined, 'glass_pane', '#b0d6db', 'زجاج'),
  stone('obsidian', 'obsidian', undefined, 'iron_bars', '#0f0b19', 'أوبسيديان'),
  ...DYES.map(([dye, color, , ar]) => stone(`${dye}_concrete`, `${dye}_concrete`, `${dye}_concrete`, 'iron_bars', color, ar)),
  ...DYES.map(([dye, , color, ar]) => stone(`${dye}_terracotta`, `${dye}_terracotta`, undefined, 'brick_wall', color, `فخار ${ar}`)),
  ...DYES.map(([dye, color, , ar]) => stone(`${dye}_wool`, `${dye}_wool`, `${dye}_wool`, 'oak_fence', color, `صوف ${ar}`))
].map((m) => [m.name, m]))

const SAID: [string, string][] = [
  ['oak', 'wood|wooden|planks|خشب|خشبي|خشبية|بلوط'], ['spruce', 'خشب بني|سبروس'], ['birch', 'بتولا|خشب فاتح'], ['dark_oak', 'dark wood|خشب غامق|خشب داكن'], ['cherry', 'كرز|ساكورا|sakura'],
  ['stone', 'stone bricks|حجر|حجري|حجرية|صخر'], ['cobblestone', 'cobble|حجر خشن'], ['brick', 'bricks|طوب|قرميد|آجر'], ['deepslate', 'slate|حجر غامق'], ['blackstone', 'حجر اسود'],
  ['sandstone', 'sand|رمل|رملي|حجر رملي'], ['quartz', 'marble|رخام|كوارتز|مرمر'], ['white_concrete', 'concrete|باطون|اسمنت|خرسانة|cement'], ['iron', 'metal|حديد|معدن|steel'],
  ['gold', 'golden|ذهب|ذهبي|دهب'], ['diamond', 'الماس|دايموند|ماس'], ['emerald', 'زمرد'], ['glass', 'زجاج|قزاز'], ['snow', 'ثلج|تلج'], ['copper', 'نحاس'], ['bamboo', 'بامبو|خيزران'],
  ['mossy', 'moss|حجر قديم'], ['hay', 'قش|تبن|straw'], ['prismarine', 'بريزمارين'], ['obsidian', 'اوبسيديان|سبج'], ['nether_brick', 'nether bricks'], ['mud_brick', 'mud|طين'], ['white_wool', 'wool|صوف|قماش|fabric']
]
/** Material or colour → the words for it, for understanding speech. */
export const MATERIAL_WORDS: [string, string][] = [...SAID.map(([name, words]): [string, string] => [name, `${name.replace(/_/g, ' ')}|${words}`]), ...DYES.map(([dye, , , ar]): [string, string] => [dye, `${ar}|${dye.replace('_', ' ')}`])]
const NAMES = new Map<string, string>()
for (const [name, words] of SAID) for (const w of words.split('|')) NAMES.set(normalize(w), name)
for (const [dye, , , ar] of DYES) { NAMES.set(normalize(ar), `${dye}_concrete`); NAMES.set(dye.replace('_', ' '), `${dye}_concrete`) }

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)) as [number, number, number]
/** Distance as the eye sees it, roughly: hue errors weigh more than brightness. */
function distance(a: string, b: string): number {
  const [r1, g1, b1] = rgb(a)
  const [r2, g2, b2] = rgb(b)
  const m = (r1 + r2) / 2
  return (2 + m / 256) * (r1 - r2) ** 2 + 4 * (g1 - g2) ** 2 + (2 + (255 - m) / 256) * (b1 - b2) ** 2
}
/** The colours a person has a word for go to that dye; the exact average of a texture would say otherwise ("red" is dark). */
const PURE: [string, string][] = [
  ['white', '#f5f5f2'], ['light_gray', '#b0b0ac'], ['gray', '#606060'], ['gray', '#808080'], ['black', '#0f0f10'], ['brown', '#7b4a24'], ['brown', '#3b2314'], ['brown', '#5a3a22'], ['red', '#c1121f'], ['red', '#ff0000'], ['red', '#6a0a11'],
  ['orange', '#f57c00'], ['yellow', '#f2c811'], ['yellow', '#ffff00'], ['lime', '#7cd12f'], ['lime', '#00ff00'], ['green', '#2e8b3d'], ['green', '#194c22'], ['cyan', '#30b8ae'], ['light_blue', '#7ec8f2'], ['blue', '#1d4ed8'], ['blue', '#14213d'], ['blue', '#0000ff'],
  ['purple', '#6a1b9a'], ['magenta', '#c233c2'], ['pink', '#ec7fa9']
]
function nearestDye(hex: string): string {
  let best = 'white'
  let least = Infinity
  for (const [dye, color] of PURE) { const d = distance(hex, color); if (d < least) { least = d; best = dye } }
  return best
}

/** "red", "أحمر", "#c1121f", "oak", "minecraft:oak_planks", "stone_bricks" → a material; null when nothing is meant. */
export function findMaterial(said: string): Material | null {
  const raw = said.trim().toLowerCase().replace(/^minecraft:/, '')
  if (/^#[0-9a-f]{6}$/.test(raw)) {
    if (distance(raw, '#d4af37') < 900) return MATERIALS.gold!
    return MATERIALS[`${nearestDye(raw)}_concrete`]!
  }
  const id = raw.replace(/[ -]+/g, '_').replace(/\[.*$/, '')
  const plain = normalize(raw.replace(/_/g, ' '))
  const direct = MATERIALS[id] ?? MATERIALS[NAMES.get(plain) ?? ''] ?? Object.values(MATERIALS).find((m) => idOf(m.block) === id)
  if (direct) return direct
  // "oak_stairs", "brick_slab", "dark_oak_log": the family is meant.
  const stem = id.replace(/_(stairs|slab|planks|log|wood|fence|wall|block|bricks?|tiles?)$/, '')
  if (stem !== id) return MATERIALS[stem] ?? MATERIALS[NAMES.get(stem.replace(/_/g, ' ')) ?? ''] ?? null
  // "الخشب", "dark red": without the article, then by its last word.
  const bare = plain.replace(/^ال/, '')
  if (NAMES.has(bare)) return MATERIALS[NAMES.get(bare)!]!
  const last = plain.split(' ').at(-1)!
  return last !== plain ? findMaterial(last) : null
}

export const stairs = (m: Material, facing: Side, half: 'bottom' | 'top' = 'bottom'): State =>
  m.shapes ? state(`${m.shapes}_stairs`, half === 'top' ? { facing, half } : { facing }) : m.block
export const slab = (m: Material, type: 'bottom' | 'top' = 'bottom'): State => (m.shapes ? state(`${m.shapes}_slab`, { type }) : m.block)
export const log = (m: Material, axis: 'x' | 'y' | 'z' = 'y'): State => (m.log ? state(m.log, { axis }) : m.block)

// ───────────────────────────── Kinds ─────────────────────────────

/** 0 stands by itself, 1 needs a neighbour (doors, lanterns), 2 flows or grows and comes last. */
export function stageOf(s: State): 0 | 1 | 2 {
  const id = idOf(s)
  if (/^(water|wheat|carrots|potatoes|sugar_cane|lily_pad)$/.test(id) || PLANTS.has(id)) return 2
  if (/(_door|lantern|torch|_carpet|ladder|_bed|_button|candle|chain|_trapdoor|campfire|_fence_gate|lightning_rod|end_rod|^bell$|^snow$|_banner|^rail$|^powered_rail$)$/.test(id) && id !== 'jack_o_lantern' && id !== 'sea_lantern') return 1
  return 0
}
const PLANTS = new Set(['poppy', 'dandelion', 'cornflower', 'allium', 'azure_bluet', 'oxeye_daisy', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip', 'fern', 'short_grass', 'azalea', 'flowering_azalea', 'pink_petals'])
export const isPlant = (id: string): boolean => PLANTS.has(id)
/** Whole cubes one can stand on or hang something from. */
export const isSolid = (s: State): boolean => stageOf(s) === 0 && !/(_slab|_stairs|_fence|_wall|glass|_pane|iron_bars|_leaves)$/.test(idOf(s))

// ───────────────────────────── Versions ─────────────────────────────

export type Version = [major: number, minor: number, patch: number]
export function readVersion(text: string): Version | null {
  const m = /(?<![\d.])(1\.\d{1,2}|2[5-9]\.\d{1,2}|[3-9]\d\.\d{1,2})(?:\.(\d{1,2}))?(?![\d.])/.exec(text)
  if (!m) return null
  const [major, minor] = m[1]!.split('.').map(Number) as [number, number]
  return [major, minor, Number(m[2] ?? 0)]
}
export const atLeast = (v: Version, w: readonly number[]): boolean => {
  for (let i = 0; i < 3; i++) if (v[i]! !== (w[i] ?? 0)) return v[i]! > (w[i] ?? 0)
  return true
}

const SINCE: [RegExp, readonly number[], (id: string) => string][] = [
  [/^(\w+)_(concrete|wool)_(stairs|slab)$/, [26, 3], (id) => id.replace(/_(stairs|slab)$/, '')],
  [/^iron_chain$/, [1, 21, 9], () => 'chain'],
  [/^pale_oak_/, [1, 21, 4], (id) => id.replace('pale_oak', 'birch')],
  [/^short_grass$/, [1, 20, 3], () => 'grass'],
  [/^cherry_leaves$/, [1, 20], () => 'flowering_azalea_leaves'],
  [/^pink_petals$/, [1, 20], () => 'azalea'],
  [/^cherry_/, [1, 20], (id) => id.replace('cherry', 'birch')],
  [/^bamboo_block$/, [1, 20], () => 'stripped_birch_log'],
  [/^bamboo_/, [1, 20], (id) => id.replace('bamboo', 'birch')],
  [/^mangrove_/, [1, 19], (id) => id.replace('mangrove', 'acacia')],
  [/^mud_brick/, [1, 19], (id) => id.replace('mud_brick', 'brick').replace(/^brickss?$/, 'bricks')]
]
/** What an older version of the game has in place of this block. */
export function forVersion(s: State, v: Version): State {
  for (const [test, since, instead] of SINCE) {
    const id = idOf(s)
    if (!test.test(id) || atLeast(v, since)) continue
    const next = instead(id)
    return forVersion(/_(stairs|slab)$/.test(id) && !/_(stairs|slab)$/.test(next) ? next : state(next, propsOf(s)), v)
  }
  return s
}
/** The game refused this id, whatever the version says (a modpack, a snapshot): something plain that every version has. */
export function plainer(s: State): State | null {
  const id = idOf(s)
  const p = propsOf(s)
  const next = id === 'iron_chain' ? 'chain' : id === 'chain' ? 'iron_chain' : id === 'short_grass' ? 'grass' : id === 'grass' ? 'short_grass'
    : /_(concrete|wool)_(stairs|slab)$/.test(id) ? id.replace(/_(stairs|slab)$/, '')
      : /_stairs$/.test(id) ? 'stone_brick_stairs' : /_slab$/.test(id) ? 'stone_brick_slab' : /_wall$/.test(id) ? 'cobblestone_wall' : /_leaves$/.test(id) ? 'oak_leaves'
        : /_planks$/.test(id) ? 'oak_planks' : /_log$/.test(id) ? 'oak_log' : /_fence$/.test(id) ? 'oak_fence' : /_door$/.test(id) ? 'oak_door' : isPlant(id) ? 'dandelion' : stageOf(s) === 0 ? 'stone_bricks' : null
  if (!next || next === id) return null
  return /_(concrete|wool)$/.test(next) || next === 'stone_bricks' || next === 'dandelion' ? next : state(next, p)
}

// ───────────────────────────── Bedrock ─────────────────────────────

const BEDROCK_ID: Record<string, string> = {
  bricks: 'brick_block', terracotta: 'hardened_clay', dirt_path: 'grass_path', snow_block: 'snow', snow: 'snow_layer', nether_bricks: 'nether_brick', red_nether_bricks: 'red_nether_brick', end_stone_bricks: 'end_bricks', oak_door: 'wooden_door', oak_trapdoor: 'trapdoor', oak_fence_gate: 'fence_gate', jack_o_lantern: 'lit_pumpkin',
  powered_rail: 'golden_rail', lily_pad: 'waterlily', cobweb: 'web', note_block: 'noteblock', sugar_cane: 'reeds', wall_torch: 'torch', light_gray_terracotta: 'light_gray_terracotta', stone_stairs: 'normal_stone_stairs', cobblestone_stairs: 'stone_stairs', waxed_copper_block: 'waxed_copper',
  prismarine_brick_stairs: 'prismarine_bricks_stairs', end_stone_brick_stairs: 'end_brick_stairs', magma_block: 'magma', melon: 'melon_block', flowering_azalea_leaves: 'azalea_leaves_flowered'
}
const WEIRDO: Record<string, number> = { east: 0, west: 1, south: 2, north: 3 }
const FACE: Record<string, number> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 }
const COMPASS: Record<string, number> = { south: 0, west: 1, north: 2, east: 3 }

export function toBedrock(s: State): string {
  const id = idOf(s)
  const p = propsOf(s)
  const out: [string, string | number | boolean][] = []
  const name = /_bed$/.test(id) ? 'bed' : BEDROCK_ID[id] ?? id
  if (/_stairs$/.test(id)) out.push(['weirdo_direction', WEIRDO[p.facing!]!], ['upside_down_bit', p.half === 'top'])
  else if (/_slab$/.test(id)) out.push(['minecraft:vertical_half', p.type === 'top' ? 'top' : 'bottom'])
  else if (/_trapdoor$/.test(id)) out.push(['direction', WEIRDO[p.facing ?? 'north']!], ['open_bit', p.open === 'true'], ['upside_down_bit', p.half === 'top'])
  // The door's own compass is a quarter turn off: it kept the numbers of the older "direction" state.
  else if (/_door$/.test(id)) out.push(['minecraft:cardinal_direction', SIDES[(SIDES.indexOf(p.facing as Side) + 1) % 4]!], ['door_hinge_bit', p.hinge === 'right'], ['upper_block_bit', p.half === 'upper'])
  else if (/_bed$/.test(id)) out.push(['direction', COMPASS[p.facing!]!], ['head_piece_bit', p.part === 'head'])
  else if (id === 'wall_torch') out.push(['torch_facing_direction', opposite(p.facing as Side)])
  else if (id === 'ladder') out.push(['facing_direction', FACE[p.facing!]!])
  else if (/^(barrel|end_rod|lightning_rod)$/.test(id)) { if (p.facing) out.push(['facing_direction', FACE[p.facing]!]) }
  else if (id === 'bell' || id === 'grindstone') out.push(['attachment', /ceiling/.test(s) ? 'hanging' : /wall/.test(s) ? 'side' : 'standing'], ['direction', COMPASS[p.facing ?? 'north']!])
  else if (/_leaves$/.test(id)) out.push(['persistent_bit', true])
  else if (/^(powered_)?rail$/.test(id)) { out.push(['rail_direction', RAILS.indexOf(p.shape!)]); if (p.powered) out.push(['rail_data_bit', true]) }
  else if (id === 'farmland') out.push(['moisturized_amount', 7])
  else if (/^(wheat|carrots|potatoes)$/.test(id)) out.push(['growth', Number(p.age ?? 7)])
  else if (p.axis) out.push(['pillar_axis', p.axis])
  else if (p.hanging) out.push(['hanging', p.hanging === 'true'])
  else if (p.facing) out.push(['minecraft:cardinal_direction', p.facing])
  return out.length ? `${name} [${out.map(([k, v]) => `"${k}"=${typeof v === 'string' ? `"${v}"` : v}`).join(',')}]` : name
}
