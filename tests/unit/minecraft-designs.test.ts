import { describe, expect, it } from 'vitest'
import { findMaterial, forVersion, idOf, MATERIALS, readVersion, toBedrock, turned, type Version } from '../../src/main/minecraft/blocks'
import { boundsOf, pack, STEP, unpack, unsupported, type Cells } from '../../src/main/minecraft/canvas'
import { compile, compileChange, write, type Dialect, type Fill } from '../../src/main/minecraft/compile'
import { DESIGNS, draw, paletteOf, type Plan } from '../../src/main/minecraft/designs'
import { drawParts, DEFAULT_PALETTE, readPart, ROLES } from '../../src/main/minecraft/parts'
import { Canvas } from '../../src/main/minecraft/canvas'
import { reach, rooms } from '../live/minecraft-checks'
import { bedrockFault, javaFault, StandInWorld } from '../live/minecraft-standin'

const cellsOf = (p: Partial<Plan> & { design: Plan['design'] }): Cells => { const plan: Plan = { scale: 1, tall: 1, materials: {}, ...p }; return draw(plan, paletteOf(plan, findMaterial)).cells }
const VERSIONS: Version[] = [[1, 20, 1], [26, 4, 0]]
const variants = DESIGNS.flatMap((design) => [{ design }, { design, scale: 0.7 }, { design, scale: 1.5, tall: 1.4, floors: 3 }] as (Partial<Plan> & { design: Plan['design'] })[])

describe('ready designs', () => {
  it.each(variants)('$design scale $scale floors $floors: only real blocks, nothing hanging in the air', (v) => {
    const cells = cellsOf(v)
    expect(cells.size).toBeGreaterThan(80)
    expect(unsupported(cells).slice(0, 5)).toEqual([])
    const states = new Set(cells.values())
    const faults = [...states].flatMap((s) => [0, 1, 2, 3].flatMap((t) => [
      ...VERSIONS.map((ver) => javaFault(turned(forVersion(s, ver), t), ver.join('.').replace(/\.0$/, ''))),
      bedrockFault(toBedrock(turned(s, t)))
    ])).filter(Boolean)
    expect([...new Set(faults)]).toEqual([])
    // Lit, and never of one material only.
    expect([...states].some((s) => /lantern|glowstone|campfire/.test(s))).toBe(true)
    expect(new Set([...states].map(idOf)).size).toBeGreaterThanOrEqual(4)
  })

  it.each([{ design: 'house' }, { design: 'cottage' }, { design: 'castle' }, { design: 'tower' }, { design: 'pagoda' }, { design: 'mosque' }, { design: 'lighthouse' }, { design: 'pyramid' }] as const)('$design can be entered from the path in front of it', ({ design }) => {
    for (const scale of [0.7, 1, 1.5]) {
      const cells = cellsOf({ design, scale })
      const walked = reach(cells)
      const doors = [...cells].filter(([, s]) => /_door\[.*half=lower/.test(s)).map(([k]) => k)
      if (design === 'pyramid') { const b = boundsOf(cells.keys())!; expect(walked.has(pack(0, 1, Math.round(b.z2 / 2) - 2)), `${design} ${scale}`).toBe(true); continue }
      expect(doors.length).toBeGreaterThan(0)
      expect(doors.some((k) => walked.has(k)), `${design} ${scale}`).toBe(true)
      // And there is a room behind it.
      const door = doors.find((k) => walked.has(k))!
      const [x, y, z] = unpack(door)
      expect(walked.has(pack(x, y, z + 1)) || walked.has(pack(x + 1, y, z)) || walked.has(pack(x - 1, y, z)), `${design} ${scale} behind the door`).toBe(true)
    }
  })

  it.each(['house', 'cottage', 'pagoda', 'mosque'] as const)('%s has a closed roof over its rooms', (design) => {
    for (const scale of [0.7, 1, 1.5]) {
      const cells = cellsOf({ design, scale })
      const { open, seen } = rooms(cells)!
      expect(open, `${design} ${scale}`).toEqual([])
      expect(seen.size).toBeGreaterThan(8)
    }
  })

  it('follows the materials that were asked for', () => {
    const cells = cellsOf({ design: 'cottage', materials: { roof: 'أحمر', wall: 'حجر' } })
    const ids = [...cells.values()].map(idOf)
    expect(ids.filter((i) => i.startsWith('red_concrete')).length).toBeGreaterThan(60)
    expect(ids).toContain('stone_bricks')
    expect(ids).not.toContain('dark_oak_stairs')
  })
  it('grows with size, height and floors', () => {
    const height = (p: Partial<Plan>): number => boundsOf(cellsOf({ design: 'cottage', ...p }).keys())!.y2
    expect(height({ floors: 2 })).toBeGreaterThan(height({}) + 3)
    expect(height({ tall: 1.6 })).toBeGreaterThan(height({}))
    expect(boundsOf(cellsOf({ design: 'castle', scale: 1.5 }).keys())!.x2).toBeGreaterThan(boundsOf(cellsOf({ design: 'castle' }).keys())!.x2 + 4)
  })
  it('knows every material in every version and in Bedrock', () => {
    const faults = Object.values(MATERIALS).flatMap((m) => {
      const states = [m.block, m.rail, ...(m.shapes ? [`${m.shapes}_stairs[facing=east,half=top]`, `${m.shapes}_slab[type=top]`] : []), ...(m.log ? [`${m.log}[axis=x]`] : []), ...(m.wood ? [`${m.wood}_door[facing=north,half=upper,hinge=left]`, `${m.wood}_trapdoor[facing=west,open=true]`, `${m.wood}_fence_gate[facing=north]`] : [])]
      return states.flatMap((s) => [...VERSIONS.map((v) => javaFault(forVersion(s, v), v.join('.').replace(/\.0$/, ''))), bedrockFault(toBedrock(s))])
    }).filter(Boolean)
    expect(faults).toEqual([])
  })
  it('reads versions the way launchers write them', () => {
    expect(readVersion('Minecraft* Forge 1.20.1 - Singleplayer')).toEqual([1, 20, 1])
    expect(readVersion('Forge 26.3')).toEqual([26, 3, 0])
    expect(readVersion('26.4-forge-67.0.7')).toEqual([26, 4, 0])
    expect(readVersion('fabric-loader-0.17.2-1.21.11')).toEqual([1, 21, 11])
    expect(readVersion('Minecraft')).toBeNull()
  })
})

// ───────────────────────────── Commands ─────────────────────────────

const java = (version: Version): Dialect => ({ edition: 'java', version, swaps: new Map() })
const bedrock: Dialect = { edition: 'bedrock', version: [1, 21, 0], swaps: new Map() }
const site = { x: 100, y: 64, z: -40, turns: 0 }
function play(world: StandInWorld, fills: Fill[], d: Dialect, at = site): void {
  for (const f of fills) {
    const command = write(f, at, d)
    expect(command.length).toBeLessThan(256)
    const r = world.run(command)
    if (r.count !== f.count) throw new Error(`${command}: ${r.text}, expected ${f.count}`)
  }
}
const standing = (world: StandInWorld): number => [...world.blocks.values()].filter((v) => v !== 'air').length

describe('compiler', () => {
  it.each(DESIGNS)('%s: the commands build exactly the drawing, in both editions and all directions', (design) => {
    const cells = cellsOf({ design })
    const fills = compile(cells)
    expect(fills.length).toBeLessThan(520)
    for (const [world, d] of [[new StandInWorld('1.20.1'), java([1, 20, 1])], [new StandInWorld('26.4'), java([26, 4, 0])], [new StandInWorld('bedrock', true), bedrock]] as const) {
      play(world, fills, d)
      expect(standing(world)).toBe(cells.size)
      for (const [k, s] of cells) { const [x, y, z] = unpack(k); const want = d.edition === 'java' ? forVersion(s, d.version) : toBedrock(s); expect(world.at(100 + x, 64 + y, -40 - z)).toBe(want) }
    }
    const east = new StandInWorld('26.4')
    play(east, fills, java([26, 4, 0]), { ...site, turns: 1 })
    for (const [k, s] of cells) { const [x, y, z] = unpack(k); expect(east.at(100 + z, 64 + y, -40 + x)).toBe(turned(s, 1)) }
  })

  it('changes only the difference, and taking everything away leaves nothing', () => {
    const steps = [cellsOf({ design: 'cottage' }), cellsOf({ design: 'cottage', materials: { roof: 'red' } }), cellsOf({ design: 'cottage', materials: { roof: 'red' }, scale: 1.4 }), cellsOf({ design: 'castle', scale: 0.7 }), new Map() as Cells]
    const world = new StandInWorld('26.4')
    let from: Cells = new Map()
    steps.forEach((to, i) => {
      const fills = compileChange(from, to)
      play(world, fills, java([26, 4, 0]))
      expect(standing(world)).toBe(to.size)
      if (i === 1) { expect(fills.length).toBeLessThan(45); expect(fills.every((f) => f.over)).toBe(true) }
      from = to
    })
  })

  it('never touches what the user has built', () => {
    const world = new StandInWorld('26.4')
    for (let x = 95; x < 105; x++) for (let y = 64; y < 70; y++) world.blocks.set(`${x} ${y} -45`, 'gold_block')
    const cells = cellsOf({ design: 'cottage' })
    for (const f of compile(cells)) world.run(write(f, site, java([26, 4, 0])))
    expect([...world.blocks.values()].filter((v) => v === 'gold_block').length).toBe(60)
    for (const f of compileChange(cells, new Map())) world.run(write(f, site, java([26, 4, 0])))
    expect([...world.blocks.values()].filter((v) => v === 'gold_block').length).toBe(60)
    expect(standing(world)).toBe(60)
  })
})

// ───────────────────────────── Parts ─────────────────────────────

const read = (line: string): ReturnType<typeof readPart> => readPart(line, DEFAULT_PALETTE)
describe('part language', () => {
  it('reads a line in any order, with roles, colours, ids and hex', () => {
    expect(read('box -4 0 0 9 5 7 oak walls')).toMatchObject({ kind: 'box', n: [-4, 0, 0, 9, 5, 7], words: ['walls'], material: { name: 'oak' } })
    expect(read('Roof(gable, -4, 5, 0, 9, 7, red)')).toMatchObject({ kind: 'roof', words: ['gable'], material: { name: 'red_concrete' } })
    expect(read('sphere 0 10 5 4 light_blue')).toMatchObject({ material: { name: 'light_blue_concrete' } })
    expect(read('box 0 0 0 1 1 1 minecraft:stone_bricks')).toMatchObject({ material: { name: 'stone' } })
    expect(read('box 0 0 0 1 1 1 #ffd700')).toMatchObject({ material: { block: expect.any(String) } })
    expect(read('door 2 1 0 left')).toMatchObject({ side: 'west' })
    expect(read('text 0 5 0 1 "HELLO" gold')).toMatchObject({ text: 'HELLO', material: { name: 'gold' } })
  })
  it('says in one line what is wrong', () => {
    expect(read('dragon 1 2 3')).toMatch(/unknown part "dragon"/)
    expect(read('box 1 2 3')).toMatch(/needs x y z w h d/)
    expect(read('box 0 0 0 2 2 2 cheese')).toMatch(/unknown word "cheese"/)
    expect(read('box 0 0 0 900 2 2')).toMatch(/up to 200/)
    expect(read('text 0 5 0 "سلام"')).toMatch(/Latin/)
  })
  it('finds a material for the words people use', () => {
    const cases: Record<string, string> = { خشب: 'oak', حجر: 'stone', 'الحجر': 'stone', أحمر: 'red_concrete', ازرق: 'blue_concrete', ذهب: 'gold', زجاج: 'glass', 'dark oak': 'dark_oak', bricks: 'brick', رخام: 'quartz', oak_planks: 'oak', '#c1121f': 'red_concrete' }
    for (const [said, name] of Object.entries(cases)) expect(findMaterial(said)?.name, said).toBe(name)
    expect(findMaterial('بطيخ')).toBeNull()
  })
  it('repairs what would fall: lanterns, doors; and windows survive a wall written after them', () => {
    const c = new Canvas()
    const errors = drawParts(c, ['windows -2 2 0 2 3 1 1 front', 'lantern 0 4 6', 'door 0 3 0', 'walls -5 0 0 11 6 9 oak', 'roof hip -5 6 0 11 9 red'], DEFAULT_PALETTE)
    expect(errors).toEqual([])
    expect(unsupported(c.cells)).toEqual([])
    expect([...c.cells.values()].filter((s) => s === 'glass_pane').length).toBe(2)
  })
  it('every kind of part gives valid blocks for all roles', () => {
    const lines = ['box 0 0 0 5 5 5 frame trim', 'box 0 0 0 5 5 5 hollow', 'walls 0 0 0 5 4 5', 'floor 0 0 0 5 5', 'roof 0 5 0 7 7 gable', 'roof 0 5 0 7 7 hip', 'roof 0 5 0 7 7 flat', 'roof 0 5 0 7 7 dome', 'cylinder 0 0 5 3 6 hollow', 'cone 0 6 5 4 6', 'sphere 0 9 0 4', 'dome 0 5 0 5', 'line 0 0 0 9 9 9 2', 'arch 0 0 0 5 6 2', 'stairs 0 0 0 3 5 left', 'windows 0 1 0 3 2 1 2 left', 'door 0 1 0', 'tree 5 0 5 cherry', 'lantern 0 1 0', 'path 0 -9 0 0 3', 'water 0 0 0 5 5', 'waterfall 0 9 0 3', 'island 0 20 0 9', 'crenels 0 5 0 9 9', 'text 0 1 0 1 "HI 24!"']
    for (const role of ROLES) for (const line of lines) {
      const c = new Canvas()
      expect(drawParts(c, [`${line} ${/^(tree|lantern|door)/.test(line) ? '' : role}`], DEFAULT_PALETTE)).toEqual([])
      expect(c.cells.size, line).toBeGreaterThan(0)
      expect([...c.cells.values()].flatMap((s) => [javaFault(forVersion(s, [1, 20, 1]), '1.20.1'), javaFault(s, '26.4'), bedrockFault(toBedrock(s))]).filter(Boolean), line).toEqual([])
      expect(unsupported(c.cells), line).toEqual([])
    }
  })
})
