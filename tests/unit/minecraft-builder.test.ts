import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bus, LiveIntent, ToolContext, ToolResult, VoiceEvent } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { findMaterial, forVersion, toBedrock } from '../../src/main/minecraft/blocks'
import { drawWish, wishFrom, type BuildArgs } from '../../src/main/minecraft/builder'
import { type Cells } from '../../src/main/minecraft/canvas'
import { draw, paletteOf, type Plan } from '../../src/main/minecraft/designs'
import type { GamePlaces } from '../../src/main/minecraft/game'
import { followLog, loadLanguage, readWorld, sentencesFrom } from '../../src/main/minecraft/log'
import { createMinecraftTools, judge } from '../../src/main/tools/minecraft'
import { bedrockConnects, StandInWorld, standInHost, type StandInOptions } from '../live/minecraft-standin'

const folders: string[] = []
const disposers: (() => void)[] = []
afterEach(() => { for (const d of disposers.splice(0)) d(); for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true }) })

interface Rig { world: StandInWorld; bus: Bus; game: ReturnType<typeof standInHost>; run(tool: string, args?: object, ctx?: Partial<ToolContext>): Promise<ToolResult>; assess(tool: string, args?: object): unknown; said: string[]; clock: { ahead: number } }
function rig(options: Partial<StandInOptions> & { world?: StandInWorld } = {}): Rig {
  const dir = mkdtempSync(join(tmpdir(), 'lamh-mc-'))
  folders.push(dir)
  const world = options.world ?? new StandInWorld('26.4')
  const game = standInHost({ dir, world, ...options })
  const bus = createBus(() => undefined)
  const said: string[] = []
  const clock = { ahead: 0 }
  bus.on('voice', (e: VoiceEvent) => { if (e.type === 'assistant_text') said.push(e.text) })
  const places: GamePlaces = { appData: join(dir, 'none'), home: join(dir, 'none'), launchOptions: async (pid) => (pid === 4242 ? { gameDir: dir, version: world.version } : {}) }
  const { tools, dispose } = createMinecraftTools({ host: game.host, bus, places, now: () => Date.now() + clock.ahead, pace: { opening: 0, poll: 0, answer: 60, show: 0, back: 1 } })
  disposers.push(dispose)
  const tool = (name: string) => tools.find((t) => t.name === name)!
  return {
    world, bus, game, said, clock,
    assess: (name, args = {}) => tool(name).assess?.(tool(name).input.parse(args)) ?? null,
    run: (name, args = {}, ctx = {}) => tool(name).run(tool(name).input.parse(args), { taskId: 't', stepId: 's', epoch: 1, signal: new AbortController().signal, log: () => undefined, ...ctx })
  }
}
const cellsOf = (p: Partial<Plan> & { design: Plan['design'] }): Cells => { const plan: Plan = { scale: 1, tall: 1, materials: {}, ...p }; return draw(plan, paletteOf(plan, findMaterial)).cells }
const standing = (w: StandInWorld, keep = /^air$/): string[] => [...w.blocks.values()].filter((v) => !keep.test(v)).sort()
/** The same blocks in the same number: where they stand and how they are turned is checked with the compiler. */
const kinds = (list: string[]): string[] => list.map((s) => s.replace(/\[.*/, '')).sort()

describe('building in a running game', () => {
  it.each(['1.20.1', '26.4'])('%s: a cottage in front of the player, every command confirmed', async (version) => {
    const r = rig({ world: new StandInWorld(version) })
    const result = await r.run('minecraft.build', { design: 'cottage' })
    expect(result).toMatchObject({ ok: true, verified: true })
    const cells = cellsOf({ design: 'cottage' })
    expect(kinds(standing(r.world))).toEqual(kinds([...cells.values()].map((s) => forVersion(s, version === '26.4' ? [26, 4, 0] : [1, 20, 1]))))
    expect(r.world.public).toEqual([])
    expect(r.world.markers).toBe(0)
    // The player looks north from z = 0.5: nothing stands behind or on them.
    const zs = [...r.world.blocks.keys()].map((k) => Number(k.split(' ')[2]))
    expect(Math.max(...zs)).toBeLessThan(0)
    expect(r.world.commands.every((c) => c.length <= 255)).toBe(true)
  })

  it('starts lower when the ground is lower, and stands on feet where it falls away', async () => {
    const world = new StandInWorld('26.4')
    world.ground = (x) => (x > 3 ? 60 : 62)
    const r = rig({ world })
    expect(await r.run('minecraft.build', { design: 'cottage' })).toMatchObject({ ok: true, verified: true })
    const ys = [...world.blocks.keys()].map((k) => Number(k.split(' ')[1]))
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(59)
    expect(Math.min(...ys)).toBeLessThan(62)
  })

  it('a second build stands beside the first, not inside it', async () => {
    const r = rig()
    await r.run('minecraft.build', { design: 'cottage' })
    const before = r.world.blocks.size
    expect(await r.run('minecraft.build', { design: 'lighthouse' })).toMatchObject({ ok: true, verified: true, data: { blocked: 0 } })
    expect(r.world.blocks.size).toBeGreaterThan(before + 200)
  })

  it('a hill in the way: the player is put on top of it, looking at the place; otherwise nobody is moved', async () => {
    const hill = new StandInWorld('26.4')
    hill.ground = (_x, z) => (z === -2 || z === -1 ? 70 : 64)
    const r = rig({ world: hill })
    expect(await r.run('minecraft.build', { design: 'cottage' })).toMatchObject({ ok: true, verified: true })
    expect(hill.commands.filter((c) => c.startsWith('tp '))).toEqual([expect.stringMatching(/^tp @s -?\d+\.5 70 -?\d+\.5 facing -?\d+ \d+ -\d+$/)])
    expect(hill.markers).toBe(0)
    expect(r.said.join()).toContain('تلة')
    const flat = rig()
    await flat.run('minecraft.build', { design: 'cottage' })
    expect(flat.world.commands.some((c) => c.startsWith('tp '))).toBe(false)
  })

  it('letters lost while the chat opens never reach the other players, and the command is written again', async () => {
    const r = rig({ opensAfterMs: 1 })
    r.game.state.loseNext = 2
    const result = await r.run('minecraft.build', { design: 'fountain' })
    expect(result).toMatchObject({ ok: true, verified: true })
    expect(kinds(standing(r.world))).toEqual(kinds([...cellsOf({ design: 'fountain' }).values()]))
    expect(r.world.public).toEqual([])
  }, 15_000)
  it('an answer that never came is asked for again and counted once', async () => {
    const r = rig({ onSent: (_c, n) => { if (n === 20) r.game.state.silent = 1 } })
    const result = await r.run('minecraft.build', { design: 'fountain' })
    expect(result).toMatchObject({ ok: true })
    expect(kinds(standing(r.world))).toEqual(kinds([...cellsOf({ design: 'fountain' }).values()]))
  }, 15_000)

  it('the user clicks into another window again and again: the game comes back and the building is finished', async () => {
    const r = rig({ onSent: (_c, n) => { if (n === 12 || n === 25 || n === 40) r.game.state.front = false } })
    expect(await r.run('minecraft.build', { design: 'cottage' })).toMatchObject({ ok: true, verified: true })
    expect(kinds(standing(r.world))).toEqual(kinds([...cellsOf({ design: 'cottage' }).values()]))
    expect(r.world.public).toEqual([])
  }, 15_000)
  it('the game falls silent for several commands: it is looked after and the building is finished', async () => {
    const r = rig({ onSent: (_c, n) => { if (n === 20) r.game.state.silent = 2 } })
    expect(await r.run('minecraft.build', { design: 'fountain' })).toMatchObject({ ok: true })
    expect(kinds(standing(r.world))).toEqual(kinds([...cellsOf({ design: 'fountain' }).values()]))
  }, 15_000)

  it('cheats off: says how to turn them on, then goes on where it was', async () => {
    const world = new StandInWorld('26.4')
    world.cheats = false
    const r = rig({ world })
    const refused = await r.run('minecraft.build', { design: 'fountain' })
    expect(refused).toMatchObject({ ok: false, error: 'cheats' })
    expect(refused.summary).toContain('Allow Cheats')
    expect(world.blocks.size).toBe(0)
    world.cheats = true
    expect(await r.run('minecraft.build', { resume: true })).toMatchObject({ ok: true, verified: true })
    expect(kinds(standing(world))).toEqual(kinds([...cellsOf({ design: 'fountain' }).values()]))
  })

  it('stops within one command and finishes the rest when asked', async () => {
    const stop = new AbortController()
    let atStop = 0
    const r = rig({ onSent: (_c, n) => { if (n === 30) { atStop = n; r.game.state.halted = true; stop.abort() } } })
    await expect(r.run('minecraft.build', { design: 'cottage' }, { signal: stop.signal }).then((x) => { if (!x.ok) throw new Error(x.error) })).rejects.toBeTruthy()
    expect(r.world.commands.length - atStop).toBeLessThanOrEqual(1)
    r.game.state.halted = false
    r.game.state.epoch = 2
    expect(await r.run('minecraft.build', { resume: true }, { epoch: 2 })).toMatchObject({ ok: true, verified: true })
    expect(kinds(standing(r.world))).toEqual(kinds([...cellsOf({ design: 'cottage' }).values()]))
  })

  it('stopped at any command, undoing leaves the world as it was, or asks first', async () => {
    let sure = 0
    for (const at of [3, 6, 9, 12, 16, 21, 30, 44, 60, 85]) {
      const world = new StandInWorld('26.4')
      world.ground = (x) => (x > 3 ? 60 : 62)
      // A cellar of the user, of the stone the footing is made of.
      for (let x = 4; x < 8; x++) for (let z = -14; z < -4; z++) world.blocks.set(`${x} 59 ${z}`, 'cobblestone')
      const before = new Map(world.blocks)
      const stop = new AbortController()
      const r = rig({ world, onSent: (_c, n) => { if (n === at) stop.abort() } })
      await expect(r.run('minecraft.build', { design: 'cottage', base: 'cobblestone' }, { signal: stop.signal }), String(at)).rejects.toThrow()
      const asked = r.assess('minecraft.undo', { whole: true })
      const undone = await r.run('minecraft.undo', { whole: true })
      if (undone.error !== 'no build') expect(undone, String(at)).toMatchObject({ ok: true })
      const left = new Map([...world.blocks].filter(([, v]) => v !== 'air'))
      if (!asked) { sure++; expect(left, String(at)).toEqual(before) }
      // Agreed to or not, nothing of the building stays and nothing of another kind is touched.
      expect([...left].filter(([k]) => !before.has(k)), String(at)).toEqual([])
    }
    expect(sure).toBeGreaterThan(0)
  }, 20_000)
  it('on flat ground nothing is asked and nothing stays, wherever it was stopped', async () => {
    for (const at of [8, 15, 30, 55, 80]) {
      const world = new StandInWorld('26.4')
      const stop = new AbortController()
      const r = rig({ world, onSent: (_c, n) => { if (n === at) stop.abort() } })
      await expect(r.run('minecraft.build', { design: 'cottage' }, { signal: stop.signal })).rejects.toThrow()
      expect(r.assess('minecraft.undo', { whole: true })).toBeNull()
      await r.run('minecraft.undo', { whole: true })
      expect(standing(world), String(at)).toEqual([])
    }
  }, 20_000)

  it('a red roof said in the middle of the work goes into the work', async () => {
    const r = rig({ onSent: (_c, n) => {
      if (n === 40) r.bus.emit('intent', { kind: 'action', key: 'u2:minecraft.change#1', tool: 'minecraft.change', args: { roof: 'red' }, confidence: 1, complete: true, stable: true, utteranceId: 'u2', text: '' } satisfies LiveIntent)
    } })
    expect(await r.run('minecraft.build', { design: 'cottage' })).toMatchObject({ ok: true, verified: true })
    const want = kinds([...cellsOf({ design: 'cottage', materials: { roof: 'red' } }).values()])
    expect(kinds(standing(r.world))).toEqual(want)
    // The step the orchestrator still had in its queue is already done.
    const sent = r.world.commands.length
    expect(await r.run('minecraft.change', { roof: 'red' })).toMatchObject({ ok: true, verified: true })
    expect(r.world.commands.length).toBe(sent)
  })

  it('changes only the difference afterwards, takes one step back, then the whole build', async () => {
    const r = rig()
    await r.run('minecraft.build', { design: 'cottage' })
    const first = r.world.commands.length
    expect(await r.run('minecraft.change', { roof: 'أحمر' })).toMatchObject({ ok: true, verified: true })
    expect(r.world.commands.length - first).toBeLessThan(60)
    expect(kinds(standing(r.world))).toEqual(kinds([...cellsOf({ design: 'cottage', materials: { roof: 'red' } }).values()]))
    expect(await r.run('minecraft.change', { scale: 1.4, addFloors: 1 })).toMatchObject({ ok: true, verified: true })
    expect(await r.run('minecraft.undo')).toMatchObject({ ok: true, verified: true })
    expect(kinds(standing(r.world))).toEqual(kinds([...cellsOf({ design: 'cottage', materials: { roof: 'red' } }).values()]))
    expect(await r.run('minecraft.undo', { whole: true })).toMatchObject({ ok: true, verified: true })
    expect(standing(r.world)).toEqual([])
    expect(await r.run('minecraft.undo')).toMatchObject({ ok: false })
  })

  it('a relative change that was interrupted is finished once, not applied twice', async () => {
    const r = rig()
    await r.run('minecraft.build', { design: 'fountain' })
    const stop = new AbortController()
    const at = r.world.commands.length
    r.game.on.sent = () => { if (r.world.commands.length > at + 6) { r.game.state.halted = true; stop.abort() } }
    await r.run('minecraft.change', { scale: 1.4 }, { signal: stop.signal }).catch(() => undefined)
    r.game.on.sent = undefined
    r.game.state.halted = false
    expect(await r.run('minecraft.change', { scale: 1.4 })).toMatchObject({ ok: true, verified: true })
    expect(kinds(standing(r.world))).toEqual(kinds([...cellsOf({ design: 'fountain', scale: 1.4 }).values()]))
  })

  it('leaves what the user has built, says so, and asks before undoing there', async () => {
    const world = new StandInWorld('26.4')
    for (let x = -4; x < 5; x++) for (let y = 64; y < 68; y++) world.blocks.set(`${x} ${y} -12`, 'gold_block')
    const r = rig({ world })
    const result = await r.run('minecraft.build', { design: 'cottage' })
    expect(result.ok).toBe(true)
    expect(result.summary).toContain('لأن مكانها مشغول، ولم ألمس')
    expect(standing(world).filter((v) => v === 'gold_block').length).toBe(36)
    expect(r.assess('minecraft.undo')).toMatchObject({ risk: 'sensitive' })
    await r.run('minecraft.undo', { whole: true })
    expect(standing(world)).toEqual(Array(36).fill('gold_block'))
  })

  it('a block this game does not know is replaced by a plain one; a world with a small limit gets smaller commands', async () => {
    const world = new StandInWorld('26.4')
    world.missing.add('mangrove_fence').add('dark_oak_stairs')
    world.limit = 40
    const r = rig({ world })
    expect(await r.run('minecraft.build', { design: 'cottage' })).toMatchObject({ ok: true, verified: true })
    expect(standing(world).length).toBe(cellsOf({ design: 'cottage' }).size)
    expect(standing(world).some((s) => s.startsWith('stone_brick_stairs'))).toBe(true)
  })

  it('comes to the front by itself, but does not write into menus or other programs', async () => {
    const r = rig()
    r.game.state.front = false
    expect(await r.run('minecraft.build', { design: 'fountain' })).toMatchObject({ ok: true })
    const menu = rig({ screen: () => ['Singleplayer', 'Multiplayer', 'Options...', 'Quit Game'] })
    expect(await menu.run('minecraft.build', { design: 'fountain' })).toMatchObject({ ok: false, error: 'menu' })
    expect(menu.world.commands).toEqual([])
  })

  it('knows the running game whatever its title says', async () => {
    const r = rig({ title: 'Minecraft* Forge 26.3' })
    const status = await r.run('minecraft.status')
    expect(status).toMatchObject({ ok: true, data: { running: true, edition: 'java', place: 'own' } })
    const pack = rig({ title: 'Better MC [BMC6]' })
    expect(await pack.run('minecraft.status')).toMatchObject({ data: { running: true, edition: 'java' } })
  })

  it('asks before writing on a server that is not the user\'s own', async () => {
    const r = rig()
    await r.run('minecraft.status')
    r.game.write('[18:01:00] [Server thread/INFO]: Stopping singleplayer server as player logged out')
    r.game.write('[18:01:00] [Render thread/INFO]: Connecting to play.example.net, 25565')
    r.clock.ahead = 5000
    expect(r.assess('minecraft.build', { design: 'house' })).toMatchObject({ risk: 'sensitive' })
    expect(await r.run('minecraft.build', { design: 'fountain' })).toMatchObject({ ok: true })
  })
})

describe('other commands', () => {
  it('judges by what a command does, however it is wrapped', () => {
    const cases: Record<string, 'free' | 'ask' | 'refuse'> = {
      'time set day': 'free', 'weather clear': 'free', '/gamemode creative': 'free', 'give @s minecraft:diamond 3': 'free', 'tp ~ ~10 ~': 'free',
      'kill @e': 'ask', 'fill 0 0 0 9 9 9 tnt': 'ask', 'give @s tnt': 'ask', 'execute as @a run kill @s': 'ask', 'execute at @s run time set day': 'free', 'setblock ~ ~ ~ stone': 'ask',
      'op someone': 'refuse', 'execute as @a run execute at @s run op me': 'refuse', 'minecraft:stop': 'refuse', 'whitelist off': 'refuse', 'time set day\nop me': 'refuse', 'publish': 'refuse'
    }
    for (const [command, verdict] of Object.entries(cases)) expect(judge(command).verdict, command).toBe(verdict)
  })
  it('runs one and reports the answer of the game', async () => {
    const r = rig()
    expect(await r.run('minecraft.command', { command: '/time set day', purpose: 'جعلت الوقت نهاراً' })).toMatchObject({ ok: true, verified: true, summary: 'جعلت الوقت نهاراً.' })
    expect(await r.run('minecraft.command', { command: 'op me' })).toMatchObject({ ok: false, error: 'refused' })
    expect(r.world.commands.filter((c) => /op/.test(c))).toEqual([])
  })
})

describe('Bedrock', () => {
  const bedrock = (o: { encryptionOnly?: boolean; accepts?: boolean } = {}): Rig => {
    const world = new StandInWorld('bedrock', true)
    const r = rig({ world, title: 'Minecraft', onSent: (c) => {
      const address = /^connect (\S+)$/.exec(c)?.[1]
      if (address && o.accepts !== false) { expect(address).toMatch(/^127\.0\.0\.1:\d+\/[0-9a-f]{24}$/); void bedrockConnects(address, world, o).then((s) => disposers.push(() => s.destroy())) }
    } })
    return r
  }
  it.each([{}, { encryptionOnly: true }])('builds through the connection the game opened, and knows the result of every command %o', async (o) => {
    const r = bedrock(o)
    const result = await r.run('minecraft.build', { design: 'fountain' })
    expect(result).toMatchObject({ ok: true, verified: true })
    expect(kinds(standing(r.world))).toEqual(kinds([...cellsOf({ design: 'fountain' }).values()].map(toBedrock)))
    expect(r.said.join(' ')).toContain('من جهازك نفسه')
    expect(await r.run('minecraft.undo', { whole: true })).toMatchObject({ ok: true, verified: true })
    expect(standing(r.world)).toEqual([])
  }, 20_000)
  it('a roller coaster with its rails, and another one in its place', async () => {
    const r = bedrock()
    const drawn = (kind: string): string[] => kinds([...drawWish(wishFrom({ kind } as BuildArgs)).cells.values()].map(toBedrock))
    expect(await r.run('minecraft.build', { kind: 'kids_coaster' })).toMatchObject({ ok: true, verified: true })
    expect(kinds(standing(r.world))).toEqual(drawn('kids_coaster'))
    expect(await r.run('minecraft.change', { style: 'another' })).toMatchObject({ ok: true, verified: true })
    expect(kinds(standing(r.world))).toEqual(drawn('rocket_coaster'))
  }, 30_000)
  it('cheats off is said in words', async () => {
    const r = bedrock()
    r.world.cheats = false
    const result = await r.run('minecraft.build', { design: 'fountain' })
    expect(result).toMatchObject({ ok: false, error: 'cheats' })
    expect(result.summary).toContain('Cheats')
  })
  it('nobody else gets in: a wrong path or a web page is turned away', async () => {
    const r = bedrock()
    let address = ''
    r.game.on.sent = (c) => { address = /^connect (\S+)$/.exec(c)?.[1] ?? address; if (address) void bedrockConnects(address, r.world).then((s) => disposers.push(() => s.destroy())) }
    await r.run('minecraft.build', { design: 'fountain' })
    await expect(bedrockConnects(address.replace(/\/.*/, '/other'), r.world)).rejects.toBeTruthy()
  }, 20_000)
})

describe('what the game writes down', () => {
  const file = (text: string): string => { const dir = mkdtempSync(join(tmpdir(), 'lamh-mc-')); folders.push(dir); const f = join(dir, 'latest.log'); writeFileSync(f, text); return f }
  it('knows the world that is open now, and that none is open any more', () => {
    const own = '[21:00:00] [main/INFO]: ModLauncher running: args [--username, Someone, --version, Forge 26.3, --gameDir, x]\r\n[21:01:00] [Server thread/INFO]: Starting integrated minecraft server version 26.3\r\n'
    expect(readWorld(file(own))).toMatchObject({ place: 'own', version: '26.3' })
    expect(readWorld(file(`${own}[21:03:00] [Server thread/INFO]: Stopping singleplayer server as player logged out\r\n`)).place).toBe('none')
    expect(readWorld(file(`${own}[21:05:00] [Render thread/INFO]: Connecting to mc.example.net, 25565\r\n`))).toMatchObject({ place: 'server', server: 'mc.example.net' })
  })
  it('understands answers in the language the game runs in', () => {
    const assets = mkdtempSync(join(tmpdir(), 'lamh-mc-'))
    folders.push(assets)
    const hash = 'ab'.padEnd(40, '0')
    mkdirSync(join(assets, 'indexes')); mkdirSync(join(assets, 'objects', 'ab'), { recursive: true })
    writeFileSync(join(assets, 'indexes', '30.json'), JSON.stringify({ objects: { 'minecraft/lang/ar_sa.json': { hash } } }))
    writeFileSync(join(assets, 'objects', 'ab', hash), JSON.stringify({ 'commands.fill.success': 'تم ملء %s قالبا (قوالب) بنجاح', 'commands.fill.failed': 'لم يتم ملء أي قوالب', 'argument.block.id.invalid': "نوع القالب غير معروف '%s'", 'command.unknown.command': 'أمر غير معروف' }))
    const s = sentencesFrom(loadLanguage([assets], 'ar_sa'))
    expect(s.classify('تم ملء 42 قالبا (قوالب) بنجاح')).toMatchObject({ kind: 'filled', count: 42 })
    expect(s.classify('?? ??? 42 ????? (?????) ?????')).toMatchObject({ kind: 'filled', count: 42 })
    expect(s.classify("نوع القالب غير معروف 'minecraft:cherry_log'")).toMatchObject({ kind: 'badBlock', id: 'cherry_log' })
    expect(s.classify('أمر غير معروف')).toMatchObject({ kind: 'unknownCommand' })
    expect(s.classify('Successfully filled 7 block(s)')).toMatchObject({ kind: 'filled', count: 7 })
  })
  it('hands out only whole new lines, and starts again with a new game', () => {
    const f = file('[1] [Render thread/INFO]: [System] [CHAT] old\n')
    const log = followLog(f)
    writeFileSync(f, '[1] [Render thread/INFO]: [System] [CHAT] old\n[2] [Render thread/INFO]: [CHAT] new\n[3] [Render thread/INFO]: [CHAT] ha')
    expect(log.next()).toEqual(['new'])
    writeFileSync(f, '[1] [Render thread/INFO]: [CHAT] again\n')
    expect(log.next()).toEqual(['again'])
  })
})
