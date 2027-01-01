/** One colour for every block, for pictures of a build and for building the same design outside the game. */
import { idOf, MATERIALS } from './blocks'

const EXTRA: Record<string, string> = {
  water: '#3f76e4', grass_block: '#7cb04a', dirt: '#866043', stone: '#7d7d7d', lantern: '#ffcf70', sea_lantern: '#d8f0e8', glowstone: '#f5d88a', glass_pane: '#bfe0ea', glass: '#c8e6ee', iron_bars: '#8a8d8d', rail: '#9a8a78', powered_rail: '#b08a3c', iron_chain: '#3a4050', campfire: '#ff9a30', crafting_table: '#8a6238', barrel: '#8a6a3c', bookshelf: '#8a6a45', hay_block: '#c2a020', farmland: '#5a3a20',
  wheat: '#c8b050', carrots: '#4c9030', potatoes: '#5aa040', ladder: '#8a6a40', poppy: '#d02020', dandelion: '#f0d020', cornflower: '#4060d0', oxeye_daisy: '#e8e8e0', allium: '#b070d8', azure_bluet: '#dfe8e0', red_tulip: '#c02820', pink_tulip: '#e8a0c0', moss_block: '#5a7030', jack_o_lantern: '#e08a20', end_rod: '#f0e8e0', lightning_rod: '#c8784a', oak_leaves: '#4a8a28', birch_leaves: '#6a9848', spruce_leaves: '#3a6040', jungle_leaves: '#3fa020', cherry_leaves: '#eeb4cc', azalea_leaves: '#5a7a30', flowering_azalea_leaves: '#8a7060', red_bed: '#b02020', white_bed: '#e0e4e4', brown_bed: '#724728', green_bed: '#5e7c16', lime_bed: '#80c71f', light_blue_bed: '#3ab3da', yellow_bed: '#fed83d', orange_bed: '#f9801d', cyan_bed: '#169c9c', blue_bed: '#3c44aa', black_bed: '#1d1d21', pink_bed: '#f38baa', purple_bed: '#8932b8', quartz_block: '#ece6df', smooth_stone: '#9e9e9e', blackstone: '#2a252b', mangrove_leaves: '#4f8a2c', acacia_leaves: '#5f8f30', dark_oak_leaves: '#3c7a22', mushroom_stem: '#cbc4b9', redstone_block: '#b01a05', mossy_cobblestone: '#6e775e', quartz_bricks: '#eae5dd', sandstone: '#d8cb9b', andesite: '#888888', packed_ice: '#8db4fa', cobweb: '#e4e9ea', snow: '#f9fefe', pumpkin: '#c67618', melon: '#718f1c', podzol: '#5b3f18', coarse_dirt: '#77553b', gravel: '#837f7e', daylight_detector: '#827462', bell: '#fdeb6e', cauldron: '#4a494a', lily_pad: '#208030', composter: '#70461f', note_block: '#583a28', jukebox: '#5d4030', smoker: '#55534f', furnace: '#6e6e6e', blast_furnace: '#504f50', anvil: '#444444', smithing_table: '#393b46', grindstone: '#8b8b8b', chiseled_stone_bricks: '#777677', chiseled_deepslate: '#363636', coal_block: '#101010', copper_block: '#c06b4f'
}
const LOGS: Record<string, string> = { oak: '#6d5532', spruce: '#3a2510', birch: '#d8d7d0', jungle: '#554419', acacia: '#676157', dark_oak: '#3c2e1a', mangrove: '#54432a', cherry: '#36202c', bamboo: '#7f8d34' }
const DYE = Object.fromEntries(Object.values(MATERIALS).filter((m) => m.name.endsWith('_concrete')).map((m) => [m.name.replace('_concrete', ''), m.color]))
export function colorOf(s: string): string {
  const id = idOf(s)
  if (EXTRA[id]) return EXTRA[id]
  const dye = /^(\w+?)_(concrete|wool|carpet|stained_glass|stained_glass_pane)(_|$)/.exec(id)
  if (dye && DYE[dye[1]!]) return DYE[dye[1]!]!
  const trunk = /^(?:stripped_)?(\w+?)_(log|block)$/.exec(id)
  if (trunk && LOGS[trunk[1]!]) return LOGS[trunk[1]!]!
  for (const m of Object.values(MATERIALS)) if (idOf(m.block) === id || m.rail === id || (m.shapes && id.startsWith(`${m.shapes}_`)) || (m.wood && id.startsWith(`${m.wood}_`))) return m.color
  return '#ff00ff'
}
