import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ToolContext, ToolResult, VoiceEvent, WindowInfo } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { isLauncher, startButton } from '../../src/main/minecraft/launcher'
import { find, type Line } from '../../src/main/minecraft/sight'
import { javaWorlds, pickWorld } from '../../src/main/minecraft/worlds'
import { labelsOf, screenOf, valueOf } from '../../src/main/minecraft/menus'
import { createMinecraftTools } from '../../src/main/tools/minecraft'
import { standInMenus, type MenuStandInOptions } from '../live/minecraft-menus-standin'

const folders: string[] = []
const disposers: (() => void)[] = []
afterEach(() => { for (const d of disposers.splice(0)) d(); for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true }) })

function rig(options: Partial<MenuStandInOptions> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lamh-mc-'))
  folders.push(dir)
  const game = standInMenus({ dir, ...options })
  const bus = createBus(() => undefined)
  const said: string[] = []
  bus.on('voice', (e: VoiceEvent) => { if (e.type === 'assistant_text') said.push(e.text) })
  const { tools, dispose } = createMinecraftTools({ host: game.host, bus, tick: 0.004, places: { appData: join(dir, 'none'), home: join(dir, 'none'), launchOptions: async (pid) => (pid === 4242 ? { gameDir: dir, version: options.version ?? '26.4', game: 'yes' } : {}) } })
  disposers.push(dispose)
  const tool = (n: string) => tools.find((t) => t.name === n)!
  const ctx: ToolContext = { taskId: 't', stepId: 's', epoch: 1, signal: new AbortController().signal, log: () => undefined }
  return {
    ...game, said, dir,
    assess: (n: string, a: object = {}) => tool(n).assess?.(tool(n).input.parse(a)) ?? null,
    run: (n: string, a: object = {}, c: Partial<ToolContext> = {}): Promise<ToolResult> => tool(n).run(tool(n).input.parse(a), { ...ctx, ...c })
  }
}
const old = (r: ReturnType<typeof rig>, n: string, hours: number, version = '26.4', mode = 0): void => r.save(n, { name: n.replace(/ \(\d+\)$/, ''), mode, cheats: false, played: Date.now() - hours * 3_600_000, version })

describe('a new world', () => {
  it.each([{ version: '26.4' }, { version: '1.20.1' }, { version: '1.19.2', old: true }])('creative and flat, from the title: %o', async (o) => {
    const r = rig(o)
    old(r, 'My House', 5, o.version)
    const before = r.level('My House')
    const result = await r.run('minecraft.world', { action: 'create', mode: 'creative', type: 'flat' })
    expect(result).toMatchObject({ ok: true, verified: true, data: { mode: 'creative', cheats: true } })
    expect(r.made).toEqual([{ folder: 'New World', flat: true, mode: 'Creative' }])
    expect(r.state.at).toBe('world')
    expect(r.level('My House').equals(before)).toBe(true)
  })
  it('without any saved world the page opens at once; a name is written instead of the old one', async () => {
    const r = rig()
    const result = await r.run('minecraft.world', { action: 'create', name: 'قصر الأحلام' })
    expect(result).toMatchObject({ ok: true, verified: true, data: { world: 'قصر الأحلام', mode: 'survival' } })
    expect(r.made[0]).toMatchObject({ folder: 'قصر الأحلام', mode: 'Survival', flat: false })
  })
  it('survival with commands', async () => {
    const r = rig()
    expect(await r.run('minecraft.world', { action: 'create', cheats: true })).toMatchObject({ ok: true, verified: true, data: { cheats: true, mode: 'survival' } })
  })
  it('from inside another world: the game saves that one first', async () => {
    const r = rig()
    old(r, 'First', 3)
    await r.run('minecraft.world', { action: 'open' })
    expect(r.state.open).toBe('First')
    expect(await r.run('minecraft.world', { action: 'create', mode: 'creative' })).toMatchObject({ ok: true, verified: true })
    expect(r.state.pressed).toContain('Save and Quit to Title')
    expect(r.state.open).toBe('New World')
  })
  it('from a menu somewhere else, with the game behind another window', async () => {
    const r = rig({ at: 'options' })
    r.state.front = false
    expect(await r.run('minecraft.world', { action: 'create', mode: 'creative' })).toMatchObject({ ok: true, verified: true })
  })
  it('in an Arabic game', async () => {
    const words: Record<string, string> = { Singleplayer: 'لاعب منفرد', Multiplayer: 'لعب جماعي', 'Create New World': 'إنشاء عالم جديد', 'Play Selected World': 'العب العالم المحدد', 'Select World': 'اختر عالما', 'Game Mode': 'طور اللعب', Creative: 'إبداعي', Survival: 'البقاء', Hardcore: 'متشدد', 'Allow Commands': 'السماح بالأوامر', ON: 'مفعل', OFF: 'معطل', 'World Type': 'نوع العالم', Superflat: 'مسطح للغاية', Default: 'افتراضي' }
    const keys: Record<string, string> = { Singleplayer: 'menu.singleplayer', Multiplayer: 'menu.multiplayer', 'Create New World': 'selectWorld.create', 'Play Selected World': 'selectWorld.select', 'Select World': 'selectWorld.title', 'Game Mode': 'selectWorld.gameMode', Creative: 'selectWorld.gameMode.creative', Survival: 'selectWorld.gameMode.survival', Hardcore: 'selectWorld.gameMode.hardcore', 'Allow Commands': 'selectWorld.allowCommands.new', ON: 'options.on', OFF: 'options.off', 'World Type': 'selectWorld.mapType', Superflat: 'generator.minecraft.flat', Default: 'generator.minecraft.normal' }
    const label = labelsOf(Object.fromEntries(Object.entries(keys).map(([en, k]) => [k, words[en]!])))
    const line = (text: string, y = 0): Line => ({ text, bounds: { x: 100, y, width: 300, height: 30 } })
    expect(screenOf([line('لاعب منفرد'), line('لعب جماعي', 60)], label)).toBe('title')
    expect(screenOf([line('اختر عالما'), line('العب العالم المحدد', 90)], label)).toBe('worlds')
    expect(valueOf([line('طور اللعب: ابداعي')], label('selectWorld.gameMode'), { survival: label('selectWorld.gameMode.survival'), creative: label('selectWorld.gameMode.creative') })?.value).toBe('creative')
  })
  it('stops within a step when the user says so', async () => {
    const r = rig()
    const stop = new AbortController()
    stop.abort()
    await expect(r.run('minecraft.world', { action: 'create' }, { signal: stop.signal }).then((x) => { if (!x.ok) throw new Error(x.error) })).rejects.toBeTruthy()
    expect(r.made).toEqual([])
  })
})

describe('a saved world', () => {
  it('opens the last one, of several with the same name the newest', async () => {
    const r = rig()
    old(r, 'New World', 30); old(r, 'New World (1)', 2); old(r, 'New World (2)', 9)
    expect(await r.run('minecraft.world', { action: 'open' })).toMatchObject({ ok: true, verified: true })
    expect(r.state.open).toBe('New World (1)')
  })
  it('opens one by name although it is far down the list', async () => {
    const r = rig()
    for (let i = 0; i < 9; i++) old(r, `Test ${'abcdefghi'[i]}`, i + 1)
    old(r, 'Castle', 200)
    expect(await r.run('minecraft.world', { action: 'open', name: 'castle' })).toMatchObject({ ok: true, verified: true, data: { world: 'Castle' } })
    expect(r.state.open).toBe('Castle')
  })
  it('names the worlds there are when none fits, and presses nothing', async () => {
    const r = rig()
    old(r, 'Castle', 2)
    const result = await r.run('minecraft.world', { action: 'open', name: 'زبدة' })
    expect(result.ok).toBe(false)
    expect(result.summary).toContain('Castle')
    expect(r.state.pressed).toEqual([])
  })
  it('asks before a world of an older version is converted', async () => {
    const r = rig()
    old(r, 'Old One', 2, '1.20.1')
    await r.run('minecraft.status')
    expect(r.assess('minecraft.world', { action: 'open' })).toMatchObject({ risk: 'sensitive' })
    expect(r.assess('minecraft.world', { action: 'create' })).toBeNull()
  })
  it('never answers a warning of the game', async () => {
    const r = rig({ question: 'Worlds using Experimental Settings are not supported' })
    old(r, 'Odd', 1)
    const result = await r.run('minecraft.world', { action: 'open' })
    expect(result).toMatchObject({ ok: false, error: 'menu' })
    expect(r.state.at).toBe('question')
  })
  it('leaves to the title, and says so when it is there already', async () => {
    const r = rig()
    old(r, 'Castle', 2)
    await r.run('minecraft.world', { action: 'open' })
    expect(await r.run('minecraft.world', { action: 'leave' })).toMatchObject({ ok: true, verified: true })
    expect(r.state.at).toBe('title')
    expect(await r.run('minecraft.world', { action: 'leave' })).toMatchObject({ ok: true, verified: true })
  })
  it('reads level.dat', () => {
    const r = rig()
    old(r, 'A', 2, '26.3', 1); old(r, 'بيت الشجرة', 1)
    const worlds = javaWorlds(r.dir)
    expect(worlds.map((w) => w.name)).toEqual(['بيت الشجرة', 'A'])
    expect(worlds[1]).toMatchObject({ mode: 'creative', cheats: false, version: '26.3' })
    expect(pickWorld(worlds, 'الشجره')?.name).toBe('بيت الشجرة')
  })
})

describe('from the launcher', () => {
  it('"enter the game" presses the button, comes back at once and tells when the game is there', async () => {
    const r = rig({ at: 'launcher' })
    r.state.startsAfter = 8
    const result = await r.run('minecraft.play')
    expect(result).toMatchObject({ ok: true })
    expect(r.state.pressed).toEqual(['Enter the game'])
    await expect.poll(() => r.said.join()).toContain('فتح ماينكرافت')
    expect(await r.run('minecraft.play')).toMatchObject({ ok: true, verified: true })
    expect(r.state.pressed).toEqual(['Enter the game'])
  })
  it('a new world asked for in front of the launcher goes the whole way', async () => {
    const r = rig({ at: 'launcher' })
    expect(await r.run('minecraft.world', { action: 'create', mode: 'creative', type: 'flat' })).toMatchObject({ ok: true, verified: true })
    expect(r.made).toHaveLength(1)
  })
  it('does not press Install, and says why', async () => {
    const r = rig({ at: 'launcher', launcher: ['TLauncher', 'Install', 'Settings'] })
    const result = await r.run('minecraft.play')
    expect(result.ok).toBe(false)
    expect(result.summary).toContain('Install')
    expect(r.state.pressed).toEqual([])
  })
  it('status tells the launcher from the game, and which menu is shown', async () => {
    const l = rig({ at: 'launcher' })
    expect(await l.run('minecraft.status')).toMatchObject({ data: { running: false, launcher: 'TLauncher 2.9391' } })
    const g = rig()
    expect(await g.run('minecraft.status')).toMatchObject({ data: { running: true, edition: 'java', screen: 'title' } })
    old(g, 'Castle', 1)
    await g.run('minecraft.world', { action: 'open' })
    expect(await g.run('minecraft.status')).toMatchObject({ data: { screen: 'world', place: 'own' } })
  })
  it('knows launchers by program and title, but not a web page about one', () => {
    const w = (processName: string, title: string): WindowInfo => ({ windowId: 'a', title, processName, pid: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, active: true, minimized: false })
    expect([w('javaw', 'TLauncher 2.9391'), w('Minecraft Launcher', ''), w('prismlauncher', 'Prism Launcher 9'), w('Lunar Client', 'Lunar Client'), w('TLauncher', 'x')].every(isLauncher)).toBe(true)
    expect([w('chrome', 'TLauncher - Download'), w('javaw', 'Minecraft 1.20.1'), w('javaw', 'Lunar Client 1.20.4 (v2)'), w('notepad', 'Minecraft Launcher notes')].some(isLauncher)).toBe(false)
  })
  it('takes the big start button, not the small word in a list', () => {
    const line = (text: string, width: number): Line => ({ text, bounds: { x: 0, y: 0, width, height: width / 5 } })
    expect(startButton([line('Play', 30), line('PLAY', 200), line('Playtime', 300)]).start?.at.width).toBe(200)
  })
})

describe('reading labels', () => {
  const line = (text: string): Line => ({ text, bounds: { x: 0, y: 0, width: 400, height: 20 } })
  it('forgives one wrong letter, finds a label inside a joined line, and does not take a different word', () => {
    expect(find([line('Singlepiayer')], ['Singleplayer'])).toHaveLength(1)
    expect(find([line('Play Selected World Create New World')], ['Create New World'])[0]!.at.x).toBeGreaterThan(200)
    expect(find([line('Recreate')], ['Create'])).toHaveLength(0)
    expect(find([line('Back')], ['Pack'])).toHaveLength(0)
  })
  it('reads a value that stands apart from its name', () => {
    const label = labelsOf(null)
    const lines: Line[] = [{ text: 'Game Mode:', bounds: { x: 100, y: 50, width: 100, height: 20 } }, { text: 'Creative', bounds: { x: 210, y: 50, width: 80, height: 20 } }, { text: 'Survival', bounds: { x: 210, y: 300, width: 80, height: 20 } }]
    expect(valueOf(lines, label('selectWorld.gameMode'), { survival: label('selectWorld.gameMode.survival'), creative: label('selectWorld.gameMode.creative') })?.value).toBe('creative')
  })
  it('the words of the real versions are the ones that are looked for', () => {
    for (const v of ['1.20.1', '26.4-forge-67.0.7']) {
      let words: Record<string, string>
      try { words = JSON.parse(readFileSync(join('test-results', 'minecraft', 'lang', `${v}.json`), 'utf8')) as Record<string, string> } catch { continue }
      const label = labelsOf(null)
      for (const key of ['menu.singleplayer', 'menu.returnToMenu', 'selectWorld.select', 'selectWorld.create', 'selectWorld.gameMode', 'selectWorld.gameMode.creative', 'selectWorld.mapType', 'generator.minecraft.flat', 'selectWorld.allowCommands', 'options.on', 'deathScreen.titleScreen']) expect(label(key), key).toContain(words[key])
    }
  })
})
