/** Walks through the menus of the game as a player does: reads what is on the screen, presses, and looks what came of it. */
import type { Rect, ToolContext } from '@shared/contracts'
import type { ToolArgs } from '@shared/tool-catalog'
import { fold, quote } from '../host/text'
import { pause, Trouble } from './hands'
import { find, plain, type Found, type Line, type Sight } from './sight'
import { openedAt, pickWorld, type Mode, type SavedWorld } from './worlds'

export type WorldArgs = ToolArgs<'minecraft.world'>
export type Screen = 'title' | 'worlds' | 'create' | 'paused' | 'dead' | 'welcome' | 'question' | 'loading' | 'menu' | 'none'
export type Language = Record<string, string> | null

const ENGLISH: Record<string, string[]> = {
  'menu.singleplayer': ['Singleplayer'], 'menu.multiplayer': ['Multiplayer'], 'menu.quit': ['Quit Game'],
  'menu.returnToGame': ['Back to Game'], 'menu.returnToMenu': ['Save and Quit to Title', 'Save & Quit to Title'], 'menu.disconnect': ['Disconnect'],
  'selectWorld.title': ['Select World'], 'selectWorld.select': ['Play Selected World'], 'selectWorld.create': ['Create New World'], 'selectWorld.recreate': ['Re-Create'],
  'selectWorld.enterName': ['World Name'], 'selectWorld.gameMode': ['Game Mode'], 'selectWorld.gameMode.survival': ['Survival'], 'selectWorld.gameMode.creative': ['Creative'], 'selectWorld.gameMode.hardcore': ['Hardcore'],
  'selectWorld.allowCommands': ['Allow Cheats'], 'selectWorld.allowCommands.new': ['Allow Commands'], 'selectWorld.mapType': ['World Type'], 'selectWorld.moreWorldOptions': ['More World Options...'],
  'generator.minecraft.normal': ['Default'], 'generator.minecraft.flat': ['Superflat'], 'createWorld.tab.world.title': ['World'],
  'options.on': ['ON'], 'options.off': ['OFF'], 'gui.done': ['Done'], 'gui.back': ['Back'], 'gui.cancel': ['Cancel'], 'gui.continue': ['Continue'], 'gui.proceed': ['Proceed'], 'gui.yes': ['Yes'],
  'deathScreen.respawn': ['Respawn'], 'deathScreen.titleScreen': ['Title Screen'],
  'menu.savingLevel': ['Saving world'], 'multiplayer.downloadingTerrain': ['Loading terrain...'], 'selectWorld.loading_list': ['Loading World List'], 'upgradeWorld.title': ['Upgrading World Files'],
  'selectWorld.backupJoinConfirmButton': ['Create Backup and Load'], 'selectWorld.backupJoinSkipButton': ["I Know What I'm Doing!"], 'selectWorld.upgrade_and_play': ['Upgrade and Play'],
  'selectWorld.incompatible.title': ['Incompatible version'], 'selectWorld.futureworld.error.title': ['An error occurred!'], 'selectWorld.unable_to_load': ['Unable to load worlds'],
  'selectWorld.warning.experimental.title': ['Warning! These settings are using experimental features'], 'datapackFailure.safeMode': ['Safe Mode']
}
const QUESTIONS = ['selectWorld.backupJoinConfirmButton', 'selectWorld.backupJoinSkipButton', 'selectWorld.upgrade_and_play', 'selectWorld.incompatible.title', 'selectWorld.futureworld.error.title', 'selectWorld.unable_to_load', 'selectWorld.warning.experimental.title', 'datapackFailure.safeMode', 'gui.proceed']
const WAITING = ['menu.savingLevel', 'multiplayer.downloadingTerrain', 'selectWorld.loading_list', 'upgradeWorld.title']

export const labelsOf = (language: Language) => (...keys: string[]): string[] => keys.flatMap((k) => [...(language?.[k] ? [language[k]!.split('\n')[0]!] : []), ...(ENGLISH[k] ?? [])])
export type Labels = ReturnType<typeof labelsOf>

/** Which menu a picture shows. "none" is the world itself, or a picture without writing. */
export function screenOf(lines: Line[], label: Labels): Screen {
  const has = (...keys: string[]): boolean => find(lines, label(...keys)).length > 0
  // A button, unlike a word in a tooltip, stands on a line of its own.
  const button = (...keys: string[]): boolean => find(lines, label(...keys), false).length > 0
  if (QUESTIONS.some((k) => has(k))) return 'question'
  if (has('menu.returnToGame', 'menu.returnToMenu')) return 'paused'
  if (has('deathScreen.respawn', 'deathScreen.titleScreen')) return 'dead'
  if (has('selectWorld.select')) return 'worlds'
  if (has('selectWorld.gameMode', 'selectWorld.mapType', 'selectWorld.enterName')) return 'create'
  if (button('menu.singleplayer') || (has('menu.singleplayer') && has('menu.multiplayer', 'menu.quit'))) return 'title'
  if (has('selectWorld.title')) return 'worlds'
  if (WAITING.some((k) => has(k))) return 'loading'
  if (button('gui.continue')) return 'welcome'
  if (button('gui.done', 'gui.back', 'gui.cancel')) return 'menu'
  return 'none'
}

/** "Game Mode: Creative" → which of the values it shows; the reader may put the value on a line of its own. */
export function valueOf<V extends string>(lines: Line[], name: string[], values: Record<V, string[]>): { button: Found; value: V | null } | null {
  const button = find(lines, name).at(-1)
  if (!button) return null
  const beside = lines.filter((l) => l !== button.line && Math.abs(l.bounds.y + l.bounds.height / 2 - button.at.y - button.at.height / 2) < button.at.height * 0.6 && Math.abs(l.bounds.x - button.at.x - button.at.width) < button.at.height * 4)
  const text = [button.rest || button.line.text, ...beside.map((l) => l.text)]
  const spoken = text.flatMap((t) => [t, ...t.split(/[:：]/), ...t.split(' ')]).map(plain).filter(Boolean)
  for (const value of Object.keys(values) as V[]) if (values[value].some((v) => spoken.includes(plain(v)))) return { button, value }
  for (const value of Object.keys(values) as V[]) if (values[value].some((v) => plain(v).length > 4 && text.some((t) => plain(t).endsWith(plain(v))))) return { button, value }
  return { button, value: null }
}

export interface MenuOptions {
  sight: Sight
  label: Labels
  worlds(): SavedWorld[]
  /** Whether a world is open, from what the game writes down. */
  place(): 'own' | 'server' | 'none'
  /** Scales every wait; tests do not wait. */
  tick?: number
}
export interface Entered { name: string; mode?: Mode; cheats?: boolean; checked: boolean }

const MODE_KEYS = { survival: 'selectWorld.gameMode.survival', creative: 'selectWorld.gameMode.creative', hardcore: 'selectWorld.gameMode.hardcore' } as const
export const MODE_NAMES: Record<Mode, string> = { survival: 'نجاة', creative: 'إبداعي', hardcore: 'هاردكور', adventure: 'مغامرة', spectator: 'متفرج' }

export function createMenus({ sight, label, worlds, place, tick = 1 }: MenuOptions) {
  const wait = (ms: number, ctx: ToolContext): Promise<void> => pause(ms * tick, ctx.signal)
  const see = async (ctx: ToolContext): Promise<{ lines: Line[]; screen: Screen }> => { const lines = await sight.read(ctx); return { lines, screen: screenOf(lines, label) } }

  /** Looks again until the picture shows what was expected; null after about `ms`. */
  async function until<T>(ms: number, ctx: ToolContext, test: (seen: { lines: Line[]; screen: Screen }) => T | null | undefined | false): Promise<T | null> {
    for (let spent = 0; ; spent += 350) {
      const got = test(await see(ctx))
      if (got) return got
      if (spent >= ms) return null
      await wait(350, ctx)
    }
  }
  async function press(ctx: ToolContext, what: string, ...keys: string[]): Promise<void> {
    const found = await sight.look(ctx, label(...keys))
    if (!found) throw new Trouble(`لم أجد زر ${quote(what)} في قائمة ماينكرافت، فلم أضغط شيئاً آخر.`, 'menu')
    await sight.click(found.at, ctx)
  }
  const asks = (lines: Line[]): Trouble => {
    const title = lines.map((l) => l.text.trim()).find((t) => t.length > 8) ?? ''
    return new Trouble(`تطرح ماينكرافت سؤالاً عن العالم${title ? ` (${quote(title)})` : ''}، وقد يغيّره الجواب تغييراً لا رجعة فيه. اختر أنت، فأنا لم أضغط شيئاً.`, 'menu')
  }

  /** From wherever the game is to its first menu. An open world is saved by the game on the way. */
  async function toTitle(ctx: ToolContext): Promise<void> {
    let still = 0
    for (let i = 0; i < 60; i++) {
      const { screen } = await see(ctx)
      if (screen === 'title') return
      if (screen === 'paused') { await press(ctx, 'Save and Quit to Title', 'menu.returnToMenu', 'menu.disconnect'); await wait(900, ctx); continue }
      if (screen === 'dead') { await press(ctx, 'Title Screen', 'deathScreen.titleScreen'); await wait(1200, ctx); continue }
      if (screen === 'welcome') { await press(ctx, 'Continue', 'gui.continue'); await wait(700, ctx); continue }
      // Escape is "no" to every question and closes every menu; in a world it opens the menu that leads out.
      if (screen === 'worlds' || screen === 'create' || screen === 'menu' || screen === 'question' || (screen === 'none' && place() !== 'none' && still++ % 4 === 0)) {
        await sight.press(['escape'], ctx)
        await wait(600, ctx)
        continue
      }
      await wait(1500, ctx)
    }
    throw new Trouble('لم أستطع الوصول إلى القائمة الرئيسية في ماينكرافت. عد إليها ثم أعد الطلب.', 'menu')
  }

  /** Waits until the game itself says that a world is open. */
  async function inside(ctx: ToolContext, open: () => boolean): Promise<void> {
    for (let i = 0; i < 400; i++) {
      if (open()) {
        await until(60_000, ctx, ({ screen }) => screen === 'none')
        return
      }
      if (i % 4 === 3) {
        const { lines, screen } = await see(ctx)
        if (screen === 'question') throw asks(lines)
      }
      await wait(400, ctx)
    }
    throw new Trouble('طال تحميل العالم ولم يُفتح. اقرأ ما هو مكتوب على الشاشة.', 'silent')
  }

  /** Presses a button that goes round its values until it shows the wanted one. */
  async function choose<V extends string>(ctx: ToolContext, what: string, name: string[], values: Record<V, string[]>, want: V): Promise<void> {
    for (let i = 0; i < 10; i++) {
      let shown = valueOf(await sight.read(ctx), name, values)
      if (!shown) {
        const found = await sight.look(ctx, name)
        if (!found) throw new Trouble(`لم أجد خيار ${quote(what)} في صفحة العالم الجديد، فتوقفت قبل أن أنشئه خطأً.`, 'menu')
        shown = { button: found, value: null }
      }
      if (shown.value === want) return
      await sight.click(shown.button.at, ctx)
      await wait(300, ctx)
    }
    throw new Trouble(`لم أستطع اختيار ${quote(values[want][0] ?? want)}، فتوقفت قبل أن أنشئ عالماً خاطئاً.`, 'menu')
  }

  async function create(args: WorldArgs, ctx: ToolContext): Promise<Entered> {
    await toTitle(ctx)
    await press(ctx, 'Singleplayer', 'menu.singleplayer')
    // Without any saved world the game goes straight to the new one.
    const first = await until(20_000, ctx, ({ screen, lines }) => (screen === 'question' ? { screen, lines } : screen === 'worlds' || screen === 'create' ? { screen, lines } : null))
    if (!first) throw new Trouble('ضغطت Singleplayer ولم تُفتح قائمة العوالم.', 'silent')
    if (first.screen === 'question') throw asks(first.lines)
    if (first.screen === 'worlds') {
      await press(ctx, 'Create New World', 'selectWorld.create')
      if (!(await until(20_000, ctx, ({ screen }) => screen === 'create'))) throw new Trouble('ضغطت Create New World ولم تُفتح الصفحة.', 'silent')
    }
    if (args.name) {
      const lines = await sight.read(ctx)
      const title = find(lines, label('selectWorld.enterName')).at(-1)
      if (!title) throw new Trouble('لم أجد خانة اسم العالم، فتوقفت.', 'menu')
      const box = lines.filter((l) => l.bounds.y > title.at.y + title.at.height * 0.5 && l.bounds.y < title.at.y + title.at.height * 4 && Math.abs(l.bounds.x - title.at.x) < title.at.height * 12).sort((a, b) => a.bounds.y - b.bounds.y)[0]
      await sight.click(box?.bounds ?? { ...title.at, y: title.at.y + title.at.height * 1.9 }, ctx)
      await sight.press(['ctrl', 'a'], ctx)
      await sight.type(args.name, ctx)
      await wait(200, ctx)
    }
    const mode = args.mode ?? 'survival'
    await choose(ctx, 'Game Mode', label('selectWorld.gameMode'), { survival: label(MODE_KEYS.survival), creative: label(MODE_KEYS.creative), hardcore: label(MODE_KEYS.hardcore) }, mode)
    // The game itself switches commands on for a creative world.
    const cheats = args.cheats ?? (mode === 'creative' ? true : undefined)
    if (cheats !== undefined && mode !== 'hardcore') await choose(ctx, 'Allow Commands', label('selectWorld.allowCommands.new', 'selectWorld.allowCommands'), { on: label('options.on'), off: label('options.off') }, cheats ? 'on' : 'off')
    if (args.type) {
      const older = find(await sight.read(ctx), label('selectWorld.moreWorldOptions'))[0]
      if (older) await sight.click(older.at, ctx)
      else await sight.press(['ctrl', '2'], ctx)
      const type = (seen: { lines: Line[] }): boolean => find(seen.lines, label('selectWorld.mapType')).length > 0
      if (!(await until(2500, ctx, type)) && !older) {
        await press(ctx, 'World', 'createWorld.tab.world.title')
        await until(2500, ctx, type)
      }
      await choose(ctx, 'World Type', label('selectWorld.mapType'), { default: label('generator.minecraft.normal'), flat: label('generator.minecraft.flat') }, args.type)
      if (older) { await press(ctx, 'Done', 'gui.done'); await wait(400, ctx) }
    }
    const before = new Set(worlds().map((w) => w.dir))
    // Older versions repeat these words as the title of the page; the button is the lowest.
    const go = find(await sight.read(ctx), label('selectWorld.create')).sort((a, b) => b.at.y - a.at.y)[0] ?? (await sight.look(ctx, label('selectWorld.create')))
    if (!go) throw new Trouble('لم أجد زر Create New World في آخر الصفحة.', 'menu')
    await sight.click(go.at, ctx)
    const made = (): SavedWorld | undefined => worlds().find((w) => !before.has(w.dir))
    await inside(ctx, () => place() === 'own' && !!made())
    const world = made()!
    return { name: world.name, ...(world.mode && { mode: world.mode }), ...(world.cheats !== undefined && { cheats: world.cheats }), checked: world.mode === mode && (cheats === undefined || mode === 'hardcore' || world.cheats === cheats) && (!args.name || fold(world.name) === fold(args.name)) }
  }

  async function open(name: string | undefined, ctx: ToolContext): Promise<Entered> {
    const all = worlds()
    const world = pickWorld(all, name)
    if (!world) throw new Trouble(all.length ? `لم أجد عالماً باسم ${quote(name ?? '')}. لديك: ${[...new Set(all.map((w) => w.name))].slice(0, 5).map((n) => quote(n)).join('، ')}.` : 'لا يوجد لديك عالم محفوظ. قل: أنشئ عالماً جديداً.', 'other')
    await toTitle(ctx)
    await press(ctx, 'Singleplayer', 'menu.singleplayer')
    const list = await until(20_000, ctx, ({ screen, lines }) => (screen === 'worlds' || screen === 'question' ? { screen, lines } : null))
    if (!list) throw new Trouble('ضغطت Singleplayer ولم تُفتح قائمة العوالم.', 'silent')
    if (list.screen === 'question') throw asks(list.lines)
    // The search box has the keyboard when the list opens.
    if (world !== all[0]) { await sight.type(world.name, ctx); await wait(900, ctx) }
    const row = await until(8000, ctx, ({ lines }) => {
      const foot = find(lines, label('selectWorld.select')).at(-1)?.at.y ?? Infinity
      const rows = find(lines.filter((l) => l.bounds.y < foot), [world.name], false).sort((a, b) => a.at.y - b.at.y)
      // What was typed into the search box stands above the list and reads the same.
      return world !== all[0] ? rows[1] ?? null : rows[0]
    })
    if (!row) throw new Trouble(`لم أجد العالم ${quote(world.name)} في القائمة، فلم أفتح غيره.`, 'menu')
    const start = Date.now()
    await sight.click(row.at, ctx)
    await wait(350, ctx)
    await press(ctx, 'Play Selected World', 'selectWorld.select')
    await inside(ctx, () => place() === 'own')
    return { name: world.name, ...(world.mode && { mode: world.mode }), ...(world.cheats !== undefined && { cheats: world.cheats }), checked: openedAt(world.dir) >= start - 2000 }
  }

  return { see, toTitle, create, open }
}
export type Menus = ReturnType<typeof createMenus>

// ───────────────────────────── Bedrock ─────────────────────────────

const BEDROCK = {
  play: ['Play'], make: ['Create New World', 'Create New'], create: ['Create'], creative: ['Creative'], survival: ['Survival'],
  advanced: ['Advanced'], flat: ['Flat World'], flatSet: ['Flat world preset'], name: ['World Name'], cheats: ['Cheats'], go: ['Create anyway', 'Continue', 'Proceed'], close: ['Close'],
  leave: ['Save & Quit', 'Save and Quit', 'Leave without saving'], resume: ['Resume Game'], title: ['Marketplace', 'Dressing Room']
}
/** The page of a new world has two columns; reading one of them takes half as long as reading the window. */
type Part = 'left' | 'right'

/** Bedrock writes nothing down, so all that is known afterwards is that the menus are gone. */
export function createBedrockMenus({ sight, worlds, tick = 1 }: Pick<MenuOptions, 'sight' | 'worlds' | 'tick'>) {
  const wait = (ms: number, ctx: ToolContext): Promise<void> => pause(ms * tick, ctx.signal)
  const area = (part?: Part): Rect | undefined => {
    if (!part) return undefined
    const { x, y, width, height } = sight.window.bounds
    const split = Math.round(width * 0.333)
    return part === 'left' ? { x, y, width: split, height } : { x: x + split, y, width: width - split, height }
  }
  const shown = async (labels: string[], ctx: ToolContext, tries = 1, part?: Part): Promise<Found | undefined> => {
    for (let i = 0; ; i++) {
      const found = find(await sight.read(ctx, area(part)), labels, labels.some((l) => l.includes(' ')))
      if (found.length) return found.at(-1)
      if (i + 1 >= tries) return undefined
      await wait(250, ctx)
    }
  }
  const missing = (labels: string[]): Trouble => new Trouble(`لم أجد زر ${quote(labels[0]!)} في قائمة ماينكرافت، فلم أضغط شيئاً آخر.`, 'menu')
  /** Presses, and looks whether the game went where the button leads; a game that is just waking up misses the first press. */
  const press = async (labels: string[], ctx: ToolContext, o: { part?: Part; leads?: string[]; to?: Part } = {}): Promise<void> => {
    for (let i = 0; i < 3; i++) {
      const found = await shown(labels, ctx, i ? 1 : 16, o.part)
      if (!found) { if (i && o.leads && (await shown(o.leads, ctx, 12, o.to))) return; throw missing(labels) }
      await sight.click(found.at, ctx)
      await wait(300, ctx)
      if (!o.leads || (await shown(o.leads, ctx, 5, o.to))) return
    }
    throw missing(o.leads ?? labels)
  }
  async function toTitle(ctx: ToolContext): Promise<void> {
    for (let i = 0; i < 30; i++) {
      const lines = await sight.read(ctx)
      if (find(lines, BEDROCK.title).length && find(lines, BEDROCK.play, false).length) return
      const leave = find(lines, BEDROCK.leave)[0]
      if (leave) await sight.click(leave.at, ctx)
      else await sight.press(['escape'], ctx)
      await wait(1000, ctx)
    }
    throw new Trouble('لم أستطع الوصول إلى القائمة الرئيسية في ماينكرافت. عد إليها ثم أعد الطلب.', 'menu')
  }
  /** The switch of a setting stands at the right end of its row. */
  const flip = async (labels: string[], ctx: ToolContext): Promise<void> => {
    const row = await shown(labels, ctx, 4, 'right')
    if (!row) throw missing(labels)
    const { x, width } = sight.window.bounds
    await sight.click({ x: Math.round(x + width * 0.925), y: row.at.y, width: Math.round(width * 0.04), height: row.at.height * 2 }, ctx)
    await wait(400, ctx)
  }
  const inside = async (ctx: ToolContext): Promise<void> => {
    for (let i = 0, clear = 0; i < 120; i++) {
      const lines = await sight.read(ctx)
      const menu = [BEDROCK.play, BEDROCK.create, BEDROCK.resume, BEDROCK.make, ['Loading', 'Generating World', 'Building terrain', 'Locating server']].some((l) => find(lines, l, l.some((x) => x.includes(' '))).length)
      clear = menu ? 0 : clear + 1
      if (clear >= 4) return
      await wait(700, ctx)
    }
    throw new Trouble('لم يُفتح العالم حتى الآن. اقرأ ما هو مكتوب على الشاشة.', 'silent')
  }
  return {
    toTitle,
    async create(args: WorldArgs, ctx: ToolContext): Promise<Entered> {
      if (args.mode === 'hardcore') throw new Trouble('في نسخة بيدروك، اختر الهاردكور بنفسك من صفحة العالم الجديد.', 'other')
      await toTitle(ctx)
      await press(BEDROCK.play, ctx, { leads: BEDROCK.make })
      // Between the two there is a page of ready worlds with the same words.
      for (let i = 0; i < 3 && !(await shown(BEDROCK.name, ctx, 1, 'right')); i++) { await press(BEDROCK.make, ctx); await wait(400, ctx) }
      const title = await shown(BEDROCK.name, ctx, 8, 'right')
      if (!title) throw missing(BEDROCK.name)
      let named = false
      if (args.name) {
        await sight.click({ ...title.at, y: title.at.y + title.at.height * 2 }, ctx)
        await wait(150, ctx)
        await sight.press(['ctrl', 'a'], ctx)
        await sight.type(args.name, ctx)
        await wait(150, ctx)
        named = (await shown([args.name], ctx, 2, 'right')) !== undefined
      }
      const mode = args.mode ?? 'survival'
      await press(BEDROCK[mode], ctx, { part: 'right' })
      if (args.type === 'flat') {
        await press(BEDROCK.advanced, ctx, { part: 'left', leads: BEDROCK.flat, to: 'right' })
        for (let i = 0; i < 3 && !(await shown(BEDROCK.flatSet, ctx, 2, 'right')); i++) await flip(BEDROCK.flat, ctx)
      }
      // A creative world earns no achievements anyway, and without cheats the game takes no commands: nothing could be built.
      if (mode === 'creative') {
        const { x, y, width, height } = sight.window.bounds
        await sight.scroll(x + width * 0.16, y + height * 0.8, 10, ctx)
        await wait(350, ctx)
        await press(BEDROCK.cheats, ctx, { part: 'left', leads: BEDROCK.cheats, to: 'right' })
        await flip(BEDROCK.cheats, ctx)
      }
      await press(BEDROCK.create, ctx, { part: 'left' })
      // "You can't earn achievements": asked for a creative or flat world.
      const anyway = await shown(BEDROCK.go, ctx, 2)
      if (anyway) await sight.click(anyway.at, ctx)
      await inside(ctx)
      return { name: named ? args.name! : 'My World', checked: false }
    },
    async open(name: string | undefined, ctx: ToolContext): Promise<Entered> {
      const world = pickWorld(worlds(), name)
      if (!world) throw new Trouble(name ? `لم أجد عالماً باسم ${quote(name)}.` : 'لم أجد عوالم محفوظة لهذه النسخة.', 'other')
      await toTitle(ctx)
      await press(BEDROCK.play, ctx)
      await press([world.name], ctx)
      await inside(ctx)
      return { name: world.name, checked: false }
    }
  }
}
