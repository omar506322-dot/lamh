/** Builds, changes and takes away: finds the place in front of the player, sends the commands and believes only the game's answers. */
import { dress, topicNamed } from './topics'
import type { Bus, HostClient, LiveIntent, ToolContext, ToolResult, WindowInfo } from '@shared/contracts'
import type { ToolArgs } from '@shared/tool-catalog'
import { blockIn, clearPlants, compile, compileChange, footing, toWorld, write, type Dialect, type Fill, type Site } from './compile'
import { atLeast, findMaterial, idOf, isPlant, plainer, readVersion, type State } from './blocks'
import { boundsOf, Canvas, pack, type Box, type Cells } from './canvas'
import { CHEATS_BEDROCK, connectBedrock, createGameLink, createLinkConsole, createTypedConsole } from './bedrock'
import { draw, floorsOf, paletteOf, type Design, type Plan } from './designs'
import { DEFAULT_PALETTE, drawParts, type Palette, type Role } from './parts'
import { book, coasterLike, drawKind, entryNamed, entryOf, findEntries, floorsIn, named, nextStyle, styleMaterials, styleNamed } from './encyclopedia'
import { bedrockRoots, createEyes, javaFiles, languageOf, openJava, type Edition, type GamePlaces, type JavaGame } from './game'
import { ask, createChat, createJavaConsole, PACE, pause, say, Trouble, type Console, type Pace } from './hands'
import { isLauncher, startGame } from './launcher'
import { readWorld, type Answer, type WorldState } from './log'
import { createBedrockMenus, createMenus, labelsOf, MODE_NAMES, screenOf, type Entered, type Screen, type WorldArgs } from './menus'
import { createSight } from './sight'
import { bedrockWorlds, javaWorlds, pickWorld } from './worlds'
import { done, failure } from '../common'
import { quote } from '../host/text'
import { dirname } from 'node:path'

export type BuildArgs = ToolArgs<'minecraft.build'>
export type ChangeArgs = ToolArgs<'minecraft.change'>

// ───────────────────────────── What is wanted ─────────────────────────────

/** Everything a build is made from; drawing it again with one thing different gives the change. */
export interface Wish { plan?: Plan; parts: string[]; scale: number; tall: number; materials: Partial<Record<Role, string>> }
const SIZES = { small: 0.7, medium: 1, large: 1.5, huge: 2.1 } as const
const ROLE_OF = { walls: 'wall', roof: 'roof', trim: 'trim', floor: 'floor', base: 'base', accent: 'accent' } as const
const materialsIn = (a: Partial<Record<keyof typeof ROLE_OF, string>>): Partial<Record<Role, string>> =>
  Object.fromEntries(Object.entries(ROLE_OF).flatMap(([arg, role]) => (a[arg as keyof typeof ROLE_OF] ? [[role, a[arg as keyof typeof ROLE_OF]!]] : [])))

/** "احذف كل شي بنيته" has to reach them all. */
const MOST_REMEMBERED = 60
const DESIGN_FLOORS = 8
const MOST_FLOORS = 40

const buildOf = ({ kind, about, style, size, floors, text, walls, roof, trim, floor, base, accent }: ChangeArgs): BuildArgs => ({ kind, about, style: style === 'another' ? undefined : style, size, floors, text, walls, roof, trim, floor, base, accent })
export function wishFrom(a: BuildArgs): Wish {
  const scale = SIZES[a.size ?? 'medium']
  const materials = materialsIn(a)
  // "ابنِ قلعة … يابانية" begins as a design and becomes an entry of the encyclopedia while it is said, so the entry counts.
  let kind = a.kind ? entryNamed(book(), a.kind)?.id : undefined
  let design: Design | undefined = kind ? undefined : a.design ?? (a.art ? 'pixel_art' : undefined)
  // A tower of twenty storeys is a skyscraper; the ready designs end at eight.
  if (a.floors && a.floors > DESIGN_FLOORS && (design === 'tower' || design === 'house')) [design, kind] = [undefined, 'skyscraper']
  const floors = a.floors && Math.min(a.floors, design ? DESIGN_FLOORS : MOST_FLOORS)
  const style = a.style ? styleIn(a.style, undefined) : undefined
  const ready = design || kind
  const wish: Wish = {
    ...(ready && { plan: { ...(design && { design }), ...(kind && { kind }), ...(style && { style }), scale, tall: 1, materials, ...(floors && { floors }), ...(a.art && { art: a.art }), ...(a.text && { text: a.text }), ...(topicNamed(a.about) && { about: topicNamed(a.about)!.id }) } }),
    parts: a.parts ?? [], scale: ready ? 1 : scale, tall: 1, materials
  }
  return a.blocks && wish.plan ? measured(wish, wish.plan, a.blocks) : wish
}
/** "طوله عشرة بلوكات": drawn until it measures that. What lies flat is measured along the ground. */
function measured(w: Wish, plan: Plan, blocks: number): Wish {
  let best = w
  let off = Infinity
  let scale = 1
  for (let i = 0; i < 5; i++) {
    const wish = { ...w, plan: { ...plan, scale } }
    const b = boundsOf(drawWish(wish).cells.keys())
    if (!b) return w
    const [high, long] = [b.y2 + 1, Math.max(b.x2 - b.x1, b.z2 - b.z1) + 1]
    const has = high * 2 < long ? long : high
    if (Math.abs(has - blocks) < off) [best, off] = [wish, Math.abs(has - blocks)]
    if (!off) break
    scale = Math.min(6, Math.max(0.3, (scale * blocks) / has))
  }
  return best
}
const clamp = (v: number): number => Math.min(3, Math.max(0.5, v))
const styleIn = (said: string, now: string | undefined): string | undefined => (said === 'another' ? nextStyle(now) : styleNamed(book(), said)?.id)
const storeysOf = (plan: Plan): number => { const e = plan.design ? null : entryOf(plan); return e ? plan.floors ?? floorsIn(e) : floorsOf(plan) }
export function changed(w: Wish, a: ChangeArgs): Wish {
  const ride = a.style && w.plan && entryOf(w.plan)?.form === 'coaster' ? coasterLike(a.style, w.plan.kind) : null
  if (ride) { const { style: _, ...rest } = a; const { style: _old, ...plan } = w.plan!; return changed({ ...w, plan: { ...plan, kind: ride.id, materials: {} }, materials: {} }, rest) }
  // "خليه محل قمح": another building in the same place, with its own materials.
  if (w.plan && (a.kind || a.about)) {
    const { kind, about, ...rest } = a
    const { design: _d, kind: _k, floors: _f, about: old, ...plan } = w.plan
    const next = kind ? wishFrom({ kind }).plan : undefined
    const now = topicNamed(about)?.id ?? (kind ? undefined : old)
    return changed({ ...w, ...(next && { materials: {} }), plan: { ...(next ? { ...plan, materials: {}, ...(next.kind && { kind: next.kind }) } : w.plan), ...(now && { about: now }) } }, rest)
  }
  const style = a.style && w.plan ? styleIn(a.style, w.plan.style) : undefined
  // A new style brings its own materials; only what is asked for together with it stays.
  const materials = { ...(style ? {} : w.materials), ...materialsIn(a) }
  const by = a.scale ?? 1
  const tall = a.taller ?? 1
  const parts = [...w.parts, ...(a.add ?? [])]
  if (!w.plan) return { ...w, parts, materials, scale: clamp(w.scale * by * (a.size ? SIZES[a.size] / w.scale : 1)), tall: clamp(w.tall * tall) }
  const plan: Plan = { ...w.plan, scale: clamp((a.size ? SIZES[a.size] : w.plan.scale) * by), tall: clamp(w.plan.tall * tall), materials }
  if (style) plan.style = style
  const most = plan.design ? DESIGN_FLOORS : MOST_FLOORS
  if (a.floors) plan.floors = Math.min(most, a.floors)
  else if (a.addFloors) plan.floors = Math.max(1, Math.min(most, storeysOf(plan) + a.addFloors))
  if (a.text) plan.text = a.text
  return { ...w, plan, parts, materials }
}
/** A kind or a style that is not in the encyclopedia, with what comes closest to it. */
function unheardOf(a: { kind?: string | undefined; design?: string | undefined; style?: string | undefined }, now?: Plan): { said: string; near: string } | null {
  if (a.kind && !a.design && !entryNamed(book(), a.kind)) {
    const near = findEntries(book(), a.kind, 8)
    return { said: near.length ? `لا أعرف بناءً بهذا الاسم. الأقرب إليه: ${near.slice(0, 3).map((e) => e.ar).join('، ')}.` : 'لا أعرف بناءً بهذا الاسم.', near: near.length ? `no such kind; use one of: ${near.map((e) => e.id).join(', ')}, or write parts` : 'no such kind; write parts' }
  }
  if (a.style && a.style !== 'another' && !styleNamed(book(), a.style) && !(now && entryOf(now)?.form === 'coaster' && coasterLike(a.style))) return { said: 'لا أعرف ستايلاً بهذا الاسم.', near: `no such style; use one of: ${[...book().styles.keys()].join(', ')}` }
  return null
}
export function drawWish(w: Wish): { cells: Cells; errors: string[]; palette: Palette } {
  const entry = w.plan && entryOf(w.plan)
  const topic = entry ? null : topicNamed(w.plan?.about)
  const kind = entry && drawKind(w.plan!, entry, named(w.materials, findMaterial))
  const palette = kind ? kind.palette : w.plan ? paletteOf({ ...w.plan, materials: { ...topic?.materials, ...styleMaterials(w.plan), ...w.materials } }, findMaterial) : { ...DEFAULT_PALETTE, ...named(w.materials, findMaterial) }
  const canvas = kind ? kind.canvas : w.plan ? draw(w.plan, palette) : new Canvas()
  if (topic) dress(canvas, topic, palette, true, findMaterial)
  const errors = drawParts(canvas, w.parts, palette, w.scale, w.tall)
  for (const said of Object.values(w.materials)) if (!findMaterial(said)) errors.push(`unknown material "${said}"`)
  return { cells: canvas.cells, errors, palette }
}

// ───────────────────────────── What stands ─────────────────────────────

export interface Build {
  wish: Wish
  /** Earlier wishes, for undoing one change at a time. */
  past: Wish[]
  world: string
  dimension?: string
  site?: Site
  placed: Cells
  /** Below the ground line; empty when the ground was flat. */
  footing: Fill[]
  /** Blocks that were not set because something of the user's stands there. */
  blocked: number
  complete: boolean
  prepared: boolean
  /** The change that is being made; asked for again after a stop, it is finished instead of made twice. */
  making?: string
}
interface Outcome { commands: number; blocks: number; blocked: number; failed: number; confirmed: boolean }

interface BuilderOptions { host: HostClient; bus: Bus; places: GamePlaces; now?: () => number; pace?: Pace; /** Scales the waits in menus; tests do not wait. */ tick?: number; tell(text: string): void }

const CHEATS_JAVA = 'لم تقبل ماينكرافت الأمر، أي أن الغش (Cheats) معطّل في هذا العالم. اضغط Esc، ثم Open to LAN، وفعّل Allow Cheats (أو Allow Commands)، واضغط Start LAN World. وبعدها قل: أكمل البناء.'
const NO_GAME = 'ماينكرافت غير مفتوحة. قل: افتح ماينكرافت، وادخل إلى عالمك، وسأبني لك.'
const LAUNCHER_ONLY = 'المشغّل مفتوح، لكن اللعبة نفسها لم تبدأ بعد. قل: ادخل اللعبة.'
const SHOWN: Record<Screen, string> = { title: 'على القائمة الرئيسية', worlds: 'على قائمة العوالم', create: 'على صفحة عالم جديد', paused: 'وقائمة الإيقاف مفتوحة', dead: 'واللاعب ميت وينتظر Respawn', welcome: 'على صفحة الترحيب', question: 'وتطرح سؤالاً', loading: 'وهي قيد التحميل', menu: 'وفيها قائمة مفتوحة', none: '' }
/** How long a modded game may need from the button to its window, and from the window to its first menu. */
const START_MS = 300_000
const MAX_COMMANDS = 3000

const blocksOf = (n: number): string => (n === 1 ? 'مكعباً واحداً' : n === 2 ? 'مكعبين' : n % 100 >= 3 && n % 100 <= 10 ? `${n} مكعبات` : n % 100 >= 11 ? `${n} مكعباً` : `${n} مكعب`)

interface GoArgs { to: 'open' | 'build' | 'surface' | 'up' | 'down' | 'forward' | 'back' | 'left' | 'right'; blocks?: number | undefined }
interface Session { window: WindowInfo; edition: Edition; console: Console; world: string; java?: JavaGame }

export function createBuilder({ host, bus, places, now = Date.now, pace = PACE, tick = 1, tell }: BuilderOptions) {
  const link = createGameLink()
  let linkRound = 0
  const eyes = createEyes(places)
  const { editionOf } = eyes
  const files = new Map<number, ReturnType<typeof javaFiles>>()
  const chats = new Map<string, ReturnType<typeof createChat>>()
  const builds: Build[] = []
  let game: WindowInfo | null = null

  const filesOf = (pid: number): ReturnType<typeof javaFiles> => {
    let known = files.get(pid)
    if (!known) files.set(pid, known = javaFiles(pid, places).then((f) => { if (!f) files.delete(pid); else logs.set(pid, f.log); return f }))
    return known
  }
  const logs = new Map<number, string>()
  const notice = (w: WindowInfo | null): void => {
    if (!w) return
    if (!editionOf(w)) { void eyes.check(w).then(() => { if (editionOf(w)) notice(w) }); return }
    game = w
    // Asked for now, so that the first word about building does not have to wait for it.
    if (editionOf(w) === 'java') void filesOf(w.pid)
  }
  const unlisten = host.onNotification((n) => { if (n.method === 'event.windowChanged') notice(n.params.window) })
  if (host.connected) host.call('windows.active', {}).then((r) => notice(r.window), () => undefined)

  let seenWorld: { file: string; stamp: number; state: WorldState } | null = null
  /** Synchronous, for assess(): whose world is it? */
  function place(): WorldState | null {
    const file = game && editionOf(game) === 'java' ? logs.get(game.pid) : undefined
    if (!file) return null
    try {
      if (!seenWorld || seenWorld.file !== file || now() - seenWorld.stamp > 1000) seenWorld = { file, stamp: now(), state: readWorld(file) }
      return seenWorld.state
    } catch { return null }
  }
  const foreign = (): string | null => {
    const w = place()
    return w?.place === 'server' && !/^(localhost|127\.|\[?::1)/.test(w.server ?? '') ? w.server ?? 'server' : null
  }

  /** The game in front, ready to be written to. */
  async function enter(ctx: ToolContext, approvedServer: boolean): Promise<Session> {
    const { windows } = await host.call('windows.list', {}, { signal: ctx.signal })
    const window = await eyes.find(windows)
    if (!window) throw new Trouble(windows.some(isLauncher) ? LAUNCHER_ONLY : NO_GAME, 'window')
    const edition = editionOf(window)!
    if (!window.active) {
      if (!(await host.call('windows.focus', { epoch: ctx.epoch, windowId: window.windowId }, { signal: ctx.signal })).focused) throw new Trouble('ماينكرافت مفتوحة، لكن ويندوز لم يسمح لي بإظهارها في المقدمة. اضغط عليها وقل: أكمل البناء.', 'window')
      await pause(350, ctx.signal)
    }
    notice(window)
    if (edition === 'bedrock') {
      const chat = createChatOnce(window, { commandKey: '', chatKey: 't', echoes: true, menu: ['Resume Game', 'Save & Quit', 'Marketplace', 'Play', 'Inventory', 'You Died!'], paused: ['Resume Game', 'Chat'] })
      const dialect: Dialect = { edition, version: [1, 21, 0], swaps: new Map() }
      if (!link.connected) await chat.ready(ctx)
      // Asked once for each run of the game; whoever said no is not asked again with every building.
      if (!link.connected && !declined.has(window.pid)) {
        if (await connectBedrock(link, chat, ctx, tell)) linkRound++
        else { declined.add(window.pid); tell('لم يكتمل الاتصال بماينكرافت، لذلك سأكتب الأوامر في الدردشة ولن أستطيع التأكد من نتيجتها.') }
      }
      return { window, edition, world: `bedrock ${linkRound}`, console: link.connected ? createLinkConsole(link, dialect, pace.show) : createTypedConsole(chat, dialect) }
    }
    const found = await filesOf(window.pid)
    if (!found) throw new Trouble('لم أجد سجل ماينكرافت، ومن دونه لا أستطيع معرفة ما يحدث في اللعبة.')
    const java = openJava(found, window.title)
    if (typeof java === 'string') throw new Trouble(java)
    if (java.world.place === 'none') throw new Trouble('ماينكرافت مفتوحة، لكنك لست داخل عالم. ادخل إلى عالمك وقل: أكمل البناء.', 'menu')
    seenWorld = { file: java.log, stamp: now(), state: java.world }
    if (foreign() && !approvedServer) throw new Trouble(`أنت على خادم (${foreign()}) وليس في عالمك. أحتاج إلى موافقتك قبل كتابة أوامر فيه: أعد الطلب وسأسألك.`)
    if (!atLeast(java.number, [1, 17])) throw new Trouble(`إصدار ماينكرافت ${java.number.join('.')} قديم، وأوامر البناء لدي تبدأ من 1.17.`)
    const chat = createChatOnce(window, { commandKey: java.commandKey, chatKey: java.chatKey, menu: java.sentences.menu, paused: java.sentences.paused })
    await chat.ready(ctx)
    const dialect: Dialect = { edition, version: java.number, swaps: new Map() }
    return { window, edition, java, world: `${java.dir}|${java.world.server ?? java.world.world ?? ''}`, console: createJavaConsole({ chat, dialect, log: java.log, sentences: java.sentences, pace }) }
  }
  const declined = new Set<number>()
  /** Kept per window: it remembers how fast the chat opens, and what was left unsent. */
  function createChatOnce(window: WindowInfo, o: { commandKey: string; chatKey: string; echoes?: boolean; menu: string[]; paused: string[] }): ReturnType<typeof createChat> {
    let chat = chats.get(window.windowId)
    if (!chat) chats.set(window.windowId, chat = createChat({ host, window, pace, ...o }))
    return chat
  }

  const cheats = (s: Session): Trouble => new Trouble(s.edition === 'java' ? CHEATS_JAVA : CHEATS_BEDROCK, 'cheats')
  const heard = (a: Answer | null, s: Session): Answer => {
    if (!a) throw new Trouble('كتبت أمراً في الدردشة ولم يصلني جواب من ماينكرافت. تأكد من أنك داخل العالم ولا توجد قائمة مفتوحة، ثم قل: أكمل البناء.', 'silent')
    if (a.kind === 'unknownCommand') throw cheats(s)
    return a
  }

  // ── Where ──
  async function stand(s: Session, ctx: ToolContext): Promise<{ x: number; y: number; z: number; yaw: number; dimension: string }> {
    if (s.edition === 'bedrock') {
      const reply = await link.command('querytarget @s', ctx.signal)
      const target = (() => { try { return (JSON.parse(reply?.details ?? '[]') as { position?: { x: number; y: number; z: number }; yRot?: number; dimension?: number }[])[0] } catch { return undefined } })()
      if (!target?.position) { if (/cheats/i.test(reply?.statusMessage ?? '')) throw cheats(s); throw new Trouble('لم أستطع معرفة مكانك في ماينكرافت.') }
      const { x, y, z } = target.position
      // The position is that of the eyes, 1.62 above the feet, except in versions that already report the feet.
      return { x, y: Math.abs(((y % 1) + 1) % 1 - 0.62) < 0.03 ? y - 1.62 : y, z, yaw: target.yRot ?? 0, dimension: ['overworld', 'nether', 'the_end'][target.dimension ?? 0] ?? 'overworld' }
    }
    const pos = heard(await ask(s.console, 'data get entity @s Pos', 'numbers', ctx), s)
    const rotation = heard(await ask(s.console, 'data get entity @s Rotation', 'numbers', ctx), s)
    if (pos.kind !== 'numbers' || pos.values.length < 3 || rotation.kind !== 'numbers') throw new Trouble('لم أستطع معرفة مكانك في ماينكرافت.')
    return { x: pos.values[0]!, y: pos.values[1]!, z: pos.values[2]!, yaw: rotation.values[0]!, dimension: await dimension(s, ctx) }
  }
  async function dimension(s: Session, ctx: ToolContext): Promise<string> {
    if (s.edition === 'bedrock') return (await stand(s, ctx)).dimension
    const a = heard(await ask(s.console, 'data get entity @s Dimension', 'any', ctx), s)
    return /"([a-z0-9_.-]+:[a-z0-9_./-]+)"/.exec(a.text)?.[1] ?? 'minecraft:overworld'
  }
  /** The first free height above the ground at a point; null where the game does not tell. */
  async function ground(s: Session, x: number, y: number, z: number, ctx: ToolContext): Promise<number | null> {
    if (s.edition === 'bedrock') {
      let free: number | null = null
      for (let h = y + 1; h > y - 14; h--) {
        const r = await link.command(`testforblock ${x} ${h} ${z} air`, ctx.signal)
        const what = /\bis (.+?) \(/i.exec(r?.statusMessage ?? '')?.[1] ?? ''
        const empty = r?.statusCode === 0 || (/grass|fern|flower|poppy|dandelion|tulip|bush|snow|orchid|daisy|cornflower|allium|bluet/i.test(what) && !/grass block|snow block|path/i.test(what))
        if (empty) free = h
        else if (free !== null) return free
      }
      return free
    }
    if (!atLeast(s.java!.number, [1, 19, 4])) return null
    const a = heard(await ask(s.console, `execute positioned ${x} ${y} ${z} positioned over motion_blocking_no_leaves summon marker run data get entity @s Pos`, 'numbers', ctx), s)
    if (a.kind !== 'numbers') { if (a.kind === 'unloaded') throw new Trouble('لم يُحمَّل المكان أمامك في اللعبة بعد. انتظر لحظة وقل: أكمل البناء.'); return null }
    const [mx, my, mz] = a.values as [number, number, number]
    // The marker was only a pencil: exactly this one goes away again.
    await ask(s.console, `kill @e[type=marker,x=${mx},y=${my},z=${mz},distance=..0.1,limit=1]`, 'any', ctx)
    return Math.floor(my)
  }

  /** In front of the player, turned towards them, far enough to see it grow. */
  async function choose(s: Session, cells: Cells, ctx: ToolContext): Promise<{ site: Site; dimension?: string; flat: boolean }> {
    const b = boundsOf(cells.keys())!
    if (!s.console.confirms) {
      // Nothing can be asked, so the place is marked with an invisible stand and the player is turned towards it.
      await say(s.console, 'kill @e[type=armor_stand,name=lamh]', 'any', ctx)
      for (let i = 0; ; i++) {
        await say(s.console, 'summon armor_stand "lamh" ~ ~ ~', 'any', ctx)
        if (await s.console.reads?.(/summoned/i, ctx) ?? true) break
        if (i === 2) throw new Trouble('لم تقبل ماينكرافت أول أمر، فتوقفت. تأكد من أنك داخل العالم ولا توجد قائمة مفتوحة، ثم قل: أكمل البناء.', 'silent')
      }
      for (const command of ['effect @e[type=armor_stand,name=lamh] invisibility 99999 0 true', 'tp @s ~ ~ ~ 180 0']) await say(s.console, command, 'any', ctx)
      return { site: { x: 0, y: 0, z: -(4 - b.z1), turns: 0, anchor: 'execute at @e[type=armor_stand,name=lamh,c=1] run ' }, flat: true }
    }
    const me = await stand(s, ctx)
    const yaw = (((me.yaw % 360) + 360) % 360)
    const turns = [2, 3, 0, 1][Math.round(yaw / 90) % 4]! // yaw 0 looks south, 90 west, 180 north
    const [mx, mz] = [(b.x1 + b.x2) / 2, (b.z1 + b.z2) / 2]
    const away = Math.min(60, ((b.z2 - b.z1) / 2 + 5) * (1 + 0.42 * Math.abs(Math.sin((yaw * Math.PI) / 90))))
    const at = { x: me.x - Math.sin((yaw * Math.PI) / 180) * away, z: me.z + Math.cos((yaw * Math.PI) / 180) * away }
    // The middle of the build lies on the line of sight; local (0,0) follows from it.
    let [dx, dz] = [mx, -mz]
    for (let i = 0; i < turns; i++) [dx, dz] = [-dz, dx]
    const site: Site = { x: Math.round(at.x - dx), y: Math.floor(me.y + 0.01), z: Math.round(at.z - dz), turns }
    const aside = beside(cells, site, s.world, me.dimension)
    if (aside) { site.x += aside.x; site.z += aside.z; at.x += aside.x; at.z += aside.z }
    const heights: number[] = []
    for (const [px, pz] of [[mx, b.z1 + 3], [b.x1, b.z2], [b.x2, mz]] as const) {
      let [ox, oz] = [px, -pz]
      for (let i = 0; i < turns; i++) [ox, oz] = [-oz, ox]
      const h = await ground(s, Math.round(site.x + ox), site.y, Math.round(site.z + oz), ctx)
      if (h !== null) heights.push(h)
    }
    if (heights.length) site.y = heights.sort((p, q) => p - q)[Math.floor(heights.length / 2)]!
    if (s.edition === 'java' && heights.length && !foreign()) await overlook(s, me, { x: at.x, y: site.y + b.y2 / 3, z: at.z }, away - (b.z2 - b.z1) / 2, ctx)
    return { site, dimension: me.dimension, flat: heights.length > 0 && heights.every((h) => h === heights[0]) }
  }
  /** How far to the side a new build has to go so that it does not grow into one that stands already. */
  function beside(cells: Cells, site: Site, world: string, dimension: string): { x: number; z: number } | null {
    const area = (c: Cells, at: Site): { x1: number; x2: number; z1: number; z2: number } => {
      const b = boundsOf(c.keys())!
      const [p, q] = [toWorld(at, b.x1, 0, b.z1), toWorld(at, b.x2, 0, b.z2)]
      return { x1: Math.min(p[0], q[0]), x2: Math.max(p[0], q[0]), z1: Math.min(p[2], q[2]), z2: Math.max(p[2], q[2]) }
    }
    const others = builds.filter((o) => o.placed.size && o.site && !o.site.anchor && o.world === world && (!o.dimension || o.dimension === dimension)).map((o) => area(o.placed, o.site!))
    const own = area(cells, site)
    const free = (d: number): boolean => others.every((o) => { const [x, z] = site.turns % 2 ? [0, d] : [d, 0]; return own.x1 + x > o.x2 + 2 || own.x2 + x < o.x1 - 2 || own.z1 + z > o.z2 + 2 || own.z2 + z < o.z1 - 2 })
    if (free(0)) return null
    for (let d = 1; d <= 64; d++) for (const way of [d, -d]) if (free(way)) return site.turns % 2 ? { x: 0, z: way } : { x: way, z: 0 }
    return null
  }
  /** A hill between the player and the place would hide everything: then the player is put on top of it, looking at the place. */
  async function overlook(s: Session, me: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }, near: number, ctx: ToolContext): Promise<void> {
    const far = Math.hypot(to.x - me.x, to.z - me.z) || 1
    let top: { x: number; y: number; z: number } | null = null
    for (const part of [0.35, 0.8]) {
      const [x, z] = [Math.floor(me.x + ((to.x - me.x) / far) * near * part), Math.floor(me.z + ((to.z - me.z) / far) * near * part)]
      const y = await ground(s, x, Math.floor(me.y), z, ctx)
      if (y !== null && y > me.y + 1.5 && (!top || y > top.y)) top = { x, y, z }
    }
    if (!top) return
    await ask(s.console, `tp @s ${top.x}.5 ${top.y} ${top.z}.5 facing ${Math.round(to.x)} ${Math.round(to.y)} ${Math.round(to.z)}`, 'any', ctx)
    tell('كانت تلة تحجب المكان، فرفعتك فوقها لترى البناء.')
  }

  /** The nearest plain, as the game itself knows it; null where it cannot tell. */
  async function plains(s: Session, ctx: ToolContext): Promise<{ x: number; z: number } | null> {
    const modern = s.edition === 'bedrock' || atLeast(s.java!.number, [1, 19, 0])
    for (const biome of ['plains', 'desert']) {
      const command = s.edition === 'bedrock' ? `locate biome ${biome}` : modern ? `locate biome minecraft:${biome}` : `locatebiome minecraft:${biome}`
      const text = s.edition === 'bedrock' ? (await link.command(command, ctx.signal))?.statusMessage ?? '' : (await ask(s.console, command, 'any', ctx))?.text ?? ''
      // "… is at [120, ~, -340] (361 blocks away)", and without brackets in Bedrock.
      const at = /(-?\d+)\s*[,،]\s*(?:(?:-?\d+|~|\(y\?\))\s*[,،]\s*)(-?\d+)/.exec(text)
      if (at) return { x: Number(at[1]), z: Number(at[2]) }
    }
    return null
  }
  /** Carries the player there in steps that can be watched, then lets them hover. */
  async function go({ to, blocks }: GoArgs, ctx: ToolContext, approved: boolean): Promise<ToolResult> {
    const s = await enter(ctx, approved)
    const tpOnly = async (command: string): Promise<void> => { const a = await ask(s.console, command, 'any', ctx); if (s.console.confirms) heard(a, s) }
    await tpOnly('gamemode creative')
    const step = blocks ?? (to === 'up' ? 20 : to === 'down' ? 10 : 30)
    const local = { up: `~ ~${step} ~`, down: `~ ~-${step} ~`, forward: `^ ^ ^${step}`, back: `^ ^ ^-${step}`, left: `^${step} ^ ^`, right: `^-${step} ^ ^` }
    if (to in local) {
      await tpOnly(`tp @s ${local[to as keyof typeof local]}`)
      if (to !== 'down') await hover(s, ctx)
      return done(`${{ up: 'ارتفعت بك', down: 'نزلت بك', forward: 'تقدّمت بك', back: 'رجعت بك', left: 'انتقلت بك يساراً', right: 'انتقلت بك يميناً' }[to as keyof typeof local]} ${blocksOf(step)}.`, s.console.confirms)
    }
    if (!s.console.confirms) {
      // Nothing can be asked here: high up everything is open, and the game itself finds the ground again.
      await tpOnly(to === 'surface' ? 'spreadplayers ~ ~ 0 2 @s' : 'tp @s ~ ~45 ~')
      await hover(s, ctx)
      return done(to === 'surface' ? 'أعدتك إلى السطح.' : 'رفعتك عالياً فوق مكان مفتوح.', false)
    }
    const me = await stand(s, ctx)
    const home = to === 'build' ? builds.findLast((b) => b.site && !b.site.anchor && b.world === s.world && b.placed.size) : undefined
    if (to === 'build' && !home) return failure('لا يوجد لي بناء في هذا العالم لآخذك إليه.', 'no build')
    let goal = { x: me.x, z: me.z }
    if (home) goal = { x: home.site!.x, z: home.site!.z + 14 }
    else if (to === 'open') {
      const found = await plains(s, ctx)
      const far = found ? Math.hypot(found.x - me.x, found.z - me.z) : 0
      // Already on it, or nothing known: a good way further on, in the direction the player looks.
      const yaw = (me.yaw * Math.PI) / 180
      goal = found && far > 40 && far < 6000 ? found : { x: me.x - Math.sin(yaw) * 80, z: me.z + Math.cos(yaw) * 80 }
    }
    const up = Math.max(me.y + 12, 110)
    const way = Math.hypot(goal.x - me.x, goal.z - me.z)
    const hops = way < 4 ? 0 : Math.min(6, Math.max(3, Math.ceil(way / 60)))
    for (let i = 1; i <= hops; i++) {
      const part = i / hops
      const [x, z] = [me.x + (goal.x - me.x) * part, me.z + (goal.z - me.z) * part]
      const [ax, az] = [me.x + (goal.x - me.x) * (part + 1), me.z + (goal.z - me.z) * (part + 1)]
      await tpOnly(`tp @s ${Math.round(x)} ${Math.round(up)} ${Math.round(z)} facing ${Math.round(ax)} ${Math.round(up - 30)} ${Math.round(az)}`)
      if (i === 1) await hover(s, ctx)
    }
    const [x, z] = [Math.round(goal.x), Math.round(goal.z)]
    let floor: number | null = null
    // A place that was never visited needs a moment until the game has made it.
    for (let i = 0; i < 6 && floor === null; i++) {
      try { floor = await ground(s, x, Math.floor(s.edition === 'bedrock' ? me.y : up), z, ctx) } catch (e) { if (!(e instanceof Trouble)) throw e }
      if (floor === null) await pause(400 * tick, ctx.signal)
    }
    const height = (floor ?? Math.floor(me.y)) + (to === 'surface' ? 0 : 8)
    await tpOnly(`tp @s ${x} ${height} ${z} facing ${x} ${height - 5} ${z - 20}`)
    if (to !== 'surface') await hover(s, ctx)
    return done(home ? 'وصلت بك إلى البناء.' : to === 'surface' ? 'أعدتك إلى السطح.' : 'طرت بك إلى مكان مفتوح وخالٍ.', true, { x, y: height, z })
  }
  /** Two quick presses of the space bar fly in creative. Where the game tells, it is asked first: twice more would end it. */
  async function hover(s: Session, ctx: ToolContext): Promise<void> {
    if (s.edition === 'java') {
      const a = await ask(s.console, 'data get entity @s abilities.flying', 'any', ctx)
      if (/\b1b\b/.test(a?.text ?? '')) return
    }
    for (let i = 0; i < 2; i++) { await host.call('input.hotkey', { epoch: ctx.epoch, keys: ['space'] }, { signal: ctx.signal }); await pause(70, ctx.signal) }
  }

  // ── The work ──
  let running: { build: Build; key?: string; base: Wish; changes: Map<string, ChangeArgs>; dirty: boolean } | null = null
  /** Steps the orchestrator will still ask for although the running build has already taken them in. */
  const taken = new Map<string, number>()
  const noteOf = (tool: string, args: unknown): string => `${tool} ${JSON.stringify(Object.entries(args as object).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)))}`
  const wasTaken = (tool: string, args: unknown): boolean => {
    const at = taken.get(noteOf(tool, args))
    taken.delete(noteOf(tool, args))
    return at !== undefined && now() - at < 180_000
  }
  /** Which sentence a build came from, so that a corrected sentence corrects the same build. */
  const spoken = new Map<string, { args: BuildArgs; build?: Build }>()

  /** While it builds, "and make the roof red" goes into the work at once instead of waiting for the end. */
  function overhear(i: LiveIntent): void {
    if (i.kind !== 'action' && i.kind !== 'amend') return
    // A correction carries the key of what it corrects, with its number behind it.
    const key = i.key.split('~')[0]!
    const known = spoken.get(key)
    if ((i.kind === 'action' && i.tool === 'minecraft.build') || (i.kind === 'amend' && i.target === 'args' && known)) {
      const args = (i.kind === 'action' ? i.args : { ...known!.args, ...i.patch }) as BuildArgs
      if (!known) { if (spoken.size > 50) spoken.clear(); spoken.set(key, { args }); return }
      if (JSON.stringify(known.args) === JSON.stringify(args)) return
      known.args = args
      if (!known.build) return
      if (running?.build === known.build) { running.base = wishFrom(args); running.dirty = true; taken.set(noteOf('minecraft.build', args), now()) }
      else corrections.set(noteOf('minecraft.build', args), known.build)
      return
    }
    if (i.kind === 'action' && i.tool === 'minecraft.change' && i.complete && running) {
      const before = running.changes.get(i.key)
      if (before && JSON.stringify(before) === JSON.stringify(i.args)) return
      if (before) taken.delete(noteOf('minecraft.change', before))
      running.changes.set(i.key, i.args as ChangeArgs)
      running.dirty = true
      taken.set(noteOf('minecraft.change', i.args), now())
    }
  }
  const corrections = new Map<string, Build>()
  const unhear = bus.on('intent', overhear)

  /** Makes what stands equal to what is wished, one command after the other. */
  async function realise(s: Session, build: Build, key: string | undefined, ctx: ToolContext): Promise<Outcome> {
    const out: Outcome = { commands: 0, blocks: 0, blocked: 0, failed: 0, confirmed: s.console.confirms }
    const d = s.console.dialect
    const job = { build, ...(key !== undefined && { key }), base: build.wish, changes: new Map<string, ChangeArgs>(), dirty: false }
    running = job
    build.complete = false
    let unheard: (() => Promise<void>) | null = null
    try {
      for (;;) {
        job.dirty = false
        build.wish = [...job.changes.values()].reduce(changed, job.base)
        const target = drawWish(build.wish).cells
        // Asked once more only when there is something to change: at the start the player stands where the build will be.
        const away = build.prepared && build.dimension && (await dimension(s, ctx)) !== build.dimension ? `execute in ${build.dimension} run ` : ''
        const queue: { text: string; fill?: Fill; tries: number }[] = []
        // Clearing again would also take the flowers of the build itself.
        if (!build.prepared || ![...build.placed.values()].some((v) => isPlant(idOf(v)))) queue.push(...clearPlants(target, build.site!, d).map((text) => ({ text: away + text, tries: 0 })))
        if (!build.prepared && target.size) {
          queue.push(...build.footing.map((fill) => ({ text: write(fill, build.site!, d), fill, tries: 0 })))
        }
        const plan = build.placed.size ? compileChange(build.placed, target) : compile(target)
        if (plan.length > MAX_COMMANDS) throw new Trouble('هذا البناء أكبر مما تحتمله ماينكرافت دفعة واحدة. اختر حجماً أصغر.')
        // Bedrock hangs the whole door from its lower half and refuses the upper one.
        const given = (f: Fill): boolean => d.edition === 'bedrock' && /_door\[.*half=upper/.test(f.state)
        queue.push(...plan.filter((f) => !given(f)).map((fill) => ({ text: '', fill, tries: 0 })))
        const line = (f: Fill): string => away + write(f, build.site!, d)
        const tried = new Set<State>()
        const novel = new Set<object>()
        let sent: (typeof queue)[number] | null = null
        let silent = false

        const take = (entry: (typeof queue)[number], a: Answer | null): void => {
          const { fill } = entry
          if (!s.console.confirms) { if (fill?.footing) fill.laid = fill.count; else if (fill) settle(build, target, fill); out.blocks += fill?.count ?? 0; return }
          if (!a || a.kind === 'unknownCommand') {
            if (entry.tries++ < 3) { queue.unshift(entry); silent = !a; return }
            heard(a, s)
          }
          if (!fill) return
          const answer = a!
          if (answer.kind === 'filled') {
            if (fill.footing) { fill.laid = (fill.laid ?? 0) + answer.count; return }
            settle(build, target, fill)
            out.blocks += answer.count
            out.blocked += Math.max(0, fill.count - answer.count)
          } else if (answer.kind === 'none') {
            if (fill.footing) return
            // Said twice, the first time was heard by the game and not by us.
            if (entry.tries > 0 || fill.over) settle(build, target, fill)
            else out.blocked += fill.count
          } else if (answer.kind === 'badBlock') {
            const own = blockIn(d, fill.state)
            const next = plainer(own)
            if (next && !d.swaps.has(idOf(own))) { d.swaps.set(idOf(own), next); queue.unshift({ ...entry, tries: 0 }) }
            else if (d.swaps.has(idOf(fill.state)) && entry.tries++ < 2) queue.unshift(entry)
            else out.failed += fill.count
          } else if (answer.kind === 'tooBig') queue.unshift(...halves(fill, target).map((half) => ({ text: '', fill: half, tries: 0 })))
          else if (answer.kind === 'unloaded') throw new Trouble('جزء من المكان بعيد عنك وغير محمّل في اللعبة. اقترب منه وقل: أكمل البناء.')
          else out.failed += fill.count
        }

        const listen = async (): Promise<void> => {
          const entry = sent
          sent = null
          if (!entry) return
          const answer = await s.console.hear('fill', ctx)
          unheard = null
          take(entry, answer)
        }
        while (!job.dirty) {
          const entry = queue[0]
          if (!entry && !sent) break
          // The first command with a new block is sent only when the one before it is known, and heard before the next.
          const id = entry?.fill && idOf(entry.fill.state)
          if (!entry || (id && !tried.has(id) && sent) || (sent?.fill && novel.has(sent))) { await listen(); continue }
          queue.shift()
          // No answer: the chat was not open. Looked at once before the command is written again.
          if (silent) { silent = false; await s.console.settle?.(ctx) }
          if (id && !tried.has(id)) { tried.add(id); novel.add(entry) }
          await s.console.begin(entry.fill ? line(entry.fill) : entry.text, ctx)
          // Written, but not sent before the answer to the last one is in: answers and commands can never be mixed up.
          await listen()
          // Stopped from here on, the game may still carry it out: its answer is read later, so that undoing knows these blocks.
          unheard = async () => {
            const answer = s.console.confirms ? await s.console.hear('fill', { ...ctx, signal: new AbortController().signal }) : null
            if (answer?.kind === 'filled') take(entry, answer)
          }
          await s.console.send(ctx)
          if (!s.console.confirms) unheard = async () => take(entry, null)
          out.commands++
          sent = entry
        }
        await listen()
        if (!job.dirty) for (const f of plan.filter(given)) settle(build, target, f)
        build.prepared = true
        if (!job.dirty) break
      }
      if (job.changes.size) build.past.push(job.base)
      build.complete = out.failed === 0
      return out
    } catch (e) {
      // The answer of the game is read from its log: nothing is typed any more.
      await (unheard as (() => Promise<void>) | null)?.().catch(() => undefined)
      throw e
    } finally {
      build.blocked += out.blocked
      if (running === job) running = null
    }
  }

  /** Every reason to stop is a sentence for the user; a halt goes on to the orchestrator. */
  const honest = async (work: () => Promise<ToolResult>): Promise<ToolResult> => {
    try { return await work() } catch (e) { if (e instanceof Trouble) return failure(e.message, e.reason); throw e }
  }
  const told = (what: string, o: Outcome): ToolResult => {
    const extra = [
      // A flower or a stone in the way is no news; a house of the user is.
      o.blocked > 3 ? `لم أضع ${blocksOf(o.blocked)} لأن مكانها مشغول، ولم ألمس ما فيه.` : '',
      o.failed > 0 ? `لم يقبل إصدار ماينكرافت لديك ${blocksOf(o.failed)}.` : '',
      o.confirmed ? '' : 'كتبت كل الأوامر، لكن هذه النسخة لا تخبرني بالنتيجة، فتأكد بنفسك.'
    ].filter(Boolean).join(' ')
    return done(`${what}${extra ? ` ${extra}` : ''}`, o.confirmed && o.failed === 0, { commands: o.commands, blocks: o.blocks, blocked: o.blocked, failed: o.failed })
  }
  const last = (world?: string): Build | undefined => builds.findLast((b) => !world || b.world === world || b.world === '')

  async function work(build: Build, key: string | undefined, what: string, ctx: ToolContext, approved: boolean): Promise<ToolResult> {
    const s = await enter(ctx, approved)
    if (build.world && build.world !== s.world) return failure('هذا البناء في عالم آخر. عد إلى العالم نفسه وسأعدّله لك.', 'other world')
    build.world = s.world
    if (!build.site) {
      const cells = drawWish(build.wish).cells
      const { site, dimension: where, flat } = await choose(s, cells, ctx)
      build.site = site
      if (where) build.dimension = where
      build.footing = flat ? [] : footing(cells, drawWish(build.wish).palette.base.block)
    }
    return told(what, await realise(s, build, key, ctx))
  }

  // ── Into the game ──
  /** The game that was started and has no window yet. */
  let starting: Promise<WindowInfo | null> | null = null
  let gone = false
  const gameNow = async (): Promise<WindowInfo | null> => eyes.find((await host.call('windows.list', {})).windows)
  const nap = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms * tick).unref())
  /** Goes on after the step has ended: the user may use the mouse while the game loads. */
  function awaitGame(): Promise<WindowInfo | null> {
    return starting ??= (async () => {
      for (let i = 0; i * 1000 < START_MS && !gone; i++) {
        const w = await gameNow().catch(() => null)
        if (w) { notice(w); return w }
        await nap(1000)
      }
      return null
    })().finally(() => { starting = null })
  }
  async function front(window: WindowInfo, ctx: ToolContext): Promise<void> {
    if (window.active && !window.minimized) return
    if (!(await host.call('windows.focus', { epoch: ctx.epoch, windowId: window.windowId }, { signal: ctx.signal })).focused) throw new Trouble(`النافذة ${quote(window.title)} مفتوحة، لكن ويندوز لم يسمح لي بإظهارها في المقدمة. اضغط عليها ثم أعد الطلب.`, 'window')
    await pause(400 * tick, ctx.signal)
  }
  const windowNow = async (id: string, ctx: ToolContext): Promise<WindowInfo | undefined> => (await host.call('windows.list', {}, { signal: ctx.signal })).windows.find((w) => w.windowId === id)

  async function play(ctx: ToolContext): Promise<ToolResult> {
    const { windows } = await host.call('windows.list', {}, { signal: ctx.signal })
    const already = await eyes.find(windows)
    if (already) { await front(already, ctx); notice(already); return done('ماينكرافت مفتوحة أصلاً، وأظهرتها في المقدمة.', true) }
    if (starting) return done('ماينكرافت قيد الفتح، وسأخبرك حين تجهز.', true)
    const launcher = windows.find((w) => w.active && isLauncher(w)) ?? windows.find(isLauncher)
    if (!launcher) return failure('لا أجد مشغّل ماينكرافت مفتوحاً. قل: افتح ماينكرافت، وبعدها سأدخلك إلى اللعبة.', 'no launcher')
    await front(launcher, ctx)
    const { label, running } = await startGame(createSight(host, (await windowNow(launcher.windowId, ctx)) ?? launcher), async () => !!(await gameNow()), ctx, 12_000 * tick)
    void awaitGame().then((w) => { if (!gone) tell(w ? 'فتح ماينكرافت.' : 'ضغطت زر التشغيل، لكن نافذة ماينكرافت لم تظهر حتى الآن. اقرأ ما يعرضه المشغّل.') })
    return done(running ? `ضغطت ${quote(label)} وفُتحت ماينكرافت.` : `ضغطت ${quote(label)}، واللعبة قيد الفتح. سأخبرك حين تجهز.`, running, { pressed: label })
  }

  /** "بدون وحوش" is a command once the world is there. */
  async function calm(args: WorldArgs, made: ToolResult, ctx: ToolContext): Promise<ToolResult> {
    if (!made.ok || args.monsters !== false) return made
    const missing = { ...made, verified: false, summary: `${made.summary} لم أستطع منع الوحوش، فاجعل الصعوبة «سلمي» من الإعدادات.` }
    try {
      const s = await enter(ctx, false)
      const a = await ask(s.console, 'difficulty peaceful', 'any', ctx)
      return a && ['ok', 'filled', 'numbers'].includes(a.kind) ? { ...made, summary: `${made.summary} وجعلته بلا وحوش.` } : missing
    } catch (e) { if (ctx.signal.aborted) throw e; return missing }
  }

  async function world(args: WorldArgs, ctx: ToolContext, approved: boolean): Promise<ToolResult> {
    // Peace is kept by a command, and a world without commands takes none.
    if (args.action === 'create' && args.monsters === false) args = { ...args, cheats: args.cheats ?? true }
    let { windows } = await host.call('windows.list', {}, { signal: ctx.signal })
    let window = await eyes.find(windows)
    if (!window && args.action !== 'leave') {
      // "Make me a new world" said in front of the launcher means the whole way.
      if (!starting && windows.some(isLauncher)) { const r = await play(ctx); if (!r.ok) return r }
      if (starting) {
        const wait = starting
        window = await Promise.race([wait, new Promise<never>((_, reject) => ctx.signal.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError')), { once: true }))])
      } else window = await gameNow()
    }
    if (!window) throw new Trouble(windows.some(isLauncher) ? LAUNCHER_ONLY : NO_GAME, 'window')
    await front(window, ctx)
    window = (await windowNow(window.windowId, ctx)) ?? window
    notice(window)
    const sight = createSight(host, window)
    seenWorld = null
    if (editionOf(window) === 'bedrock') {
      const menus = createBedrockMenus({ sight, worlds: () => bedrockWorlds(bedrockRoots(places)), tick })
      if (args.action === 'leave') { await menus.toTitle(ctx); return done('حفظت العالم وخرجت إلى القائمة الرئيسية.', true) }
      return calm(args, entered(args, args.action === 'create' ? await menus.create(args, ctx) : await menus.open(args.name, ctx)), ctx)
    }
    const files = await filesOf(window.pid)
    if (!files) throw new Trouble('لم أجد ملفات ماينكرافت، ومن دونها لا أستطيع التأكد مما يحدث في اللعبة.')
    const place = (): WorldState['place'] => { try { return readWorld(files.log).place } catch { return 'none' } }
    const menus = createMenus({ sight, label: labelsOf(languageOf(files)), worlds: () => javaWorlds(files.dir), place, tick })
    if (args.action === 'leave') {
      const was = place()
      await menus.toTitle(ctx)
      return done(was === 'none' ? 'أنت على القائمة الرئيسية.' : was === 'own' ? 'حفظت العالم وخرجت إلى القائمة الرئيسية.' : 'خرجت من الخادم إلى القائمة الرئيسية.', place() === 'none' || was === 'server')
    }
    if (args.action === 'create') return calm(args, entered(args, await menus.create(args, ctx)), ctx)
    const converts = api.converts(args)
    if (converts && !approved) throw new Trouble(`${converts}. أحتاج إلى موافقتك أولاً: أعد الطلب وسأسألك.`)
    return entered(args, await menus.open(args.name, ctx))
  }
  function entered(args: WorldArgs, w: Entered): ToolResult {
    seenWorld = null
    const how = [w.mode && `نمط ${MODE_NAMES[w.mode]}`, args.type === 'flat' && 'أرض مسطحة', w.cheats === true && 'الأوامر مفعّلة، فأستطيع البناء لك فيه', w.cheats === false && 'الأوامر (Cheats) مطفية'].filter(Boolean).join('، ')
    const what = args.action === 'create' ? `أنشأت عالماً جديداً ${quote(w.name)} ودخلته` : `فتحت العالم ${quote(w.name)}`
    return done(`${what}${how ? `: ${how}` : ''}.${w.checked ? '' : ' لم أستطع التأكد من إعداداته، فراجعها.'}`, w.checked, { world: w.name, mode: w.mode, cheats: w.cheats })
  }

  async function remove(build: Build, s: Awaited<ReturnType<typeof enter>>, ctx: ToolContext): Promise<ToolResult> {
    if (!build.site) { builds.splice(builds.indexOf(build), 1); return done('لم يكن قد بُني منه شيء.', true) }
    build.past = []
    const ground = build.footing.filter((f) => f.laid).map((f) => ({ ...f, over: idOf(f.state), state: 'air' }))
    build.wish = { parts: [], scale: 1, tall: 1, materials: {} }
    const out = await realise(s, build, undefined, ctx)
    for (const f of ground) await ask(s.console, write(f, build.site, s.console.dialect), 'fill', ctx)
    builds.splice(builds.indexOf(build), 1)
    return told('أزلت البناء. النباتات التي كانت مكانه لا تعود.', out)
  }

  const api = {
    foreign,
    /** Undoing could also have taken blocks of the user that were already there and are of the same kind: said afterwards, never a reason to ask. */
    mixed(build: Build, whole: boolean): string | null {
      if (build.blocked > 0) return 'كانت لك مكعبات في مكان البناء، وما كان منها من النوع نفسه ذهب معه'
      // The game says how many it filled, not which: the rest of a footing is ground, or something the user has buried there.
      return (whole || !build.past.length) && build.footing.some((f) => f.laid && f.laid < f.count) ? 'كان للبناء أساس تحت الأرض، وما كان لك هناك من مكعبات من النوع نفسه ذهب معه' : null
    },

    build: (args: BuildArgs, what: string, ctx: ToolContext, approved: boolean) => honest(async () => {
      const { resume, again, ...rest } = args
      if (wasTaken('minecraft.build', args)) return done(`${what} كما صحّحت.`, last()?.complete === true)
      const entry = [...spoken].findLast(([, v]) => JSON.stringify(v.args) === JSON.stringify(args))
      const old = last()
      const note = noteOf('minecraft.build', args)
      const corrected = corrections.get(note)
      corrections.delete(note)
      if (corrected) {
        corrected.past.push(corrected.wish)
        corrected.wish = wishFrom(args)
        return work(corrected, entry?.[0], what, ctx, approved)
      }
      if (old && !old.complete && (resume || JSON.stringify(old.wish) === JSON.stringify(wishFrom(args)))) return work(old, entry?.[0], resume ? 'أكملت البناء.' : what, ctx, approved)
      if (resume) return failure('لا يوجد بناء ناقص لأكمله.', 'nothing to resume')
      // "ابنيه": what was stopped is finished, what stands is built once more where the player is now.
      if (again && !old) return failure('لم أبنِ شيئاً بعد. قل لي ماذا أبني، مثل: ابنِ لي بيتاً.', 'nothing was built yet: name a kind or a design')
      if (again && !old!.complete) { if (!old!.placed.size) delete old!.site; return work(old!, entry?.[0], what, ctx, approved) }
      const unknown = unheardOf(rest)
      if (unknown) return failure(unknown.said, unknown.near)
      const wish = again ? structuredClone(old!.wish) : wishFrom(rest)
      const { cells, errors } = drawWish(wish)
      if (!cells.size || errors.length > wish.parts.length * 0.3) return failure(cells.size || errors.length ? 'لم أستطع قراءة أجزاء من التصميم، فلم أبدأ.' : 'لم يصلني ما تريد بناءه.', errors.join('\n') || 'give a design or parts')
      const build: Build = { wish, past: [], world: '', placed: new Map(), footing: [], blocked: 0, complete: false, prepared: false }
      builds.push(build)
      if (builds.length > MOST_REMEMBERED) builds.shift()
      if (entry) entry[1].build = build
      const result = await work(build, entry?.[0], what, ctx, approved)
      return errors.length ? { ...result, data: { ...(result.data as object), unread: errors } } : result
    }),

    change: (args: ChangeArgs, what: string, ctx: ToolContext, approved: boolean) => honest(async () => {
      if (wasTaken('minecraft.change', args)) return done(what, last()?.complete === true)
      const build = last()
      // "خليه محل قمح" before anything stands is an order to build it.
      if (!build && args.kind) return api.build(buildOf(args), what.replace(/^عدّلت البناء/, 'بنيت'), ctx, approved)
      if (!build) return failure('لا يوجد بناء لي لأعدّله. قل لي أولاً ماذا أبني.', 'no build')
      const note = noteOf('minecraft.change', args)
      if (!build.complete && build.making === note) return work(build, undefined, what, ctx, approved)
      const unknown = unheardOf(args, build.wish.plan)
      if (unknown) return failure(unknown.said, unknown.near)
      if (args.style && !build.wish.plan) return failure('هذا البناء من أجزاء خاصة وليس له ستايل جاهز. قل لي ما الذي أغيّره فيه.', 'built from parts: change walls, roof, trim, floor, base or accent instead')
      const wish = changed(build.wish, args)
      const { errors } = drawWish(wish)
      if (errors.length) return failure('لم أفهم التعديل، فلم أغيّر شيئاً.', errors.join('\n'))
      if (JSON.stringify(wish) === JSON.stringify(build.wish) && build.complete) return done('هو كذلك أصلاً.', true)
      build.past.push(build.wish)
      build.wish = wish
      build.making = note
      return work(build, undefined, what, ctx, approved)
    }),

    /** Everything that was built in the world the user is in, the newest first. */
    undoAll: (ctx: ToolContext, approved: boolean) => honest(async () => {
      if (!builds.length) return failure('لا أذكر بناءً لي في هذا العالم. أتذكر ما بنيته منذ فتحت لَمْح فقط.', 'no build')
      const s = await enter(ctx, approved)
      const mine = builds.filter((b) => b.world === s.world || !b.site).reverse()
      if (!mine.length) return failure('ما بنيته في عالم آخر. عد إليه وسأزيله لك.', 'other world')
      const notes = new Set<string>()
      let gone = 0
      for (const build of mine) {
        ctx.signal.throwIfAborted()
        const note = api.mixed(build, true)
        const stood = !!build.site
        const out = await remove(build, s, ctx)
        if (!out.ok) return out
        if (stood) gone++
        if (note) notes.add(note)
      }
      const many = gone === 1 ? 'البناء' : gone === 2 ? 'البناءين' : gone <= 10 ? `الأبنية كلها، وعددها ${gone}` : `الأبنية كلها، وعددها ${gone} بناءً`
      return done(gone ? `أزلت ${many}. النباتات التي كانت مكانها لا تعود.${notes.size ? ` ${[...notes].join('، و')}.` : ''}` : 'لم يكن قد بُني شيء.', true, { removed: gone })
    }),

    undo: (whole: boolean, ctx: ToolContext, approved: boolean, kind?: string) => honest(async () => {
      const meant = kind ? entryNamed(book(), kind) : null
      const named = kind ? builds.findLast((b) => b.wish.plan?.kind === (meant?.id ?? kind) || b.wish.plan?.design === kind) : undefined
      const build = named ?? last()
      if (!build) return failure('لا يوجد بناء لي لأتراجع عنه. أتذكر ما بنيته منذ فتحت لَمْح فقط.', 'no build')
      if (meant && !named && meant.id === kind) return failure(`لم أبنِ ${meant.ar}. إن أردت إزالة آخر بناء فقل: احذف البناء.`, 'the last build is something else')
      const note = api.mixed(build, whole)
      const before = whole ? undefined : build.past.pop()
      if (before) { build.wish = before; return work(build, undefined, 'تراجعت عن آخر تعديل.', ctx, approved) }
      if (!build.site) { builds.splice(builds.indexOf(build), 1); return done('لم يكن قد بُني منه شيء.', true) }
      const s = await enter(ctx, approved)
      if (build.world !== s.world) return failure('هذا البناء في عالم آخر. عد إلى العالم نفسه وسأزيله لك.', 'other world')
      const out = await remove(build, s, ctx)
      return out.ok && note ? { ...out, summary: `${out.summary} ${note}.` } : out
    }),

    command: (command: string, what: string, ctx: ToolContext, approved: boolean) => honest(async () => {
      const s = await enter(ctx, approved)
      const a = await ask(s.console, command, 'any', ctx)
      if (!s.console.confirms) return done(`${what} كتبت الأمر، لكن لا أستطيع التأكد من نتيجته.`, false)
      const answer = heard(a, s)
      const fine = ['ok', 'filled', 'numbers'].includes(answer.kind)
      return fine ? done(what, true, { answer: answer.text }) : failure('لم تقبل ماينكرافت هذا الأمر.', answer.text)
    }),

    go: (args: GoArgs, ctx: ToolContext, approved: boolean) => honest(() => go(args, ctx, approved)),
    play: (ctx: ToolContext) => honest(() => play(ctx)),
    world: (args: WorldArgs, ctx: ToolContext, approved: boolean) => honest(() => world(args, ctx, approved)),
    /** A saved world of an older version is rewritten by the game when it is opened: the user has to know that before. */
    converts(args: WorldArgs): string | null {
      const log = game && logs.get(game.pid)
      if (args.action !== 'open' || !log) return null
      try {
        const saved = pickWorld(javaWorlds(dirname(dirname(log))), args.name)
        const [had, has] = [readVersion(saved?.version ?? ''), readVersion(readWorld(log).version ?? '') ?? readVersion(game!.title)]
        return had && has && !atLeast(had, has) ? `العالم ${quote(saved!.name)} محفوظ بإصدار ${saved!.version}، وفتحه بإصدار ${has.join('.')} يحوّله تحويلاً لا رجعة فيه` : null
      } catch { return null }
    },

    async status(ctx: ToolContext): Promise<ToolResult> {
      const { windows } = await host.call('windows.list', {}, { signal: ctx.signal })
      const window = await eyes.find(windows)
      if (!window) {
        const launcher = windows.find(isLauncher)
        if (starting) return done('ماينكرافت قيد الفتح، ولم تظهر نافذتها بعد.', true, { running: false, starting: true })
        return done(launcher ? LAUNCHER_ONLY : 'ماينكرافت غير مفتوحة.', true, { running: false, ...(launcher && { launcher: launcher.title }) })
      }
      notice(window)
      const edition = editionOf(window)!
      const found = edition === 'java' ? await filesOf(window.pid) : null
      const java = found ? openJava(found, window.title) : null
      const at = java && typeof java !== 'string' ? java : null
      const build = last()
      // A minimised game has no picture, and what the log says is enough.
      const screen = window.minimized ? null : await createSight(host, window).read(ctx).then((lines) => screenOf(lines, labelsOf(at?.language ?? null)), () => null)
      const inWorld = at?.world.place === 'own' ? `وأنت داخل عالمك${at.world.world ? ` ${quote(at.world.world)}` : ''}` : at?.world.place === 'server' ? 'وأنت داخل خادم' : ''
      const where = [inWorld, screen ? SHOWN[screen] : ''].filter(Boolean).join('، ') || (edition === 'java' ? 'ولست داخل عالم' : '')
      return done(`ماينكرافت ${edition === 'java' ? 'جافا' : 'بيدروك'} مفتوحة${where ? ` ${where}` : ''}.${build ? (build.complete ? ' وآخر بناء كامل.' : ' وآخر بناء ما زال ناقصاً.') : ''}`, true, {
        running: true, edition, version: at?.number.join('.'), place: at?.world.place, world: at?.world.world, ...(screen && { screen: screen === 'none' ? 'world' : screen }), minimized: window.minimized, builds: builds.length, lastComplete: build?.complete
      })
    },
    dispose(): void { gone = true; unlisten(); unhear(); link.close() }
  }
  return api
}
export type Builder = ReturnType<typeof createBuilder>

/** Notes what one confirmed command has put there or taken away. */
function settle(build: Build, target: Cells, fill: Fill): void {
  each(fill.box, (k) => {
    if (fill.over) {
      if (idOf(build.placed.get(k) ?? '') !== fill.over) return
      if (fill.state === 'air') build.placed.delete(k)
      else build.placed.set(k, fill.state)
    } else if (target.get(k) === fill.state) build.placed.set(k, fill.state)
  })
}
const each = (b: Box, visit: (k: number) => void): void => {
  for (let y = b.y1; y <= b.y2; y++) for (let z = b.z1; z <= b.z2; z++) for (let x = b.x1; x <= b.x2; x++) visit(pack(x, y, z))
}
/** A world may allow fewer blocks for each command than usual. */
function halves(f: Fill, target: Cells): Fill[] {
  const { box: b } = f
  const [wx, wy, wz] = [b.x2 - b.x1, b.y2 - b.y1, b.z2 - b.z1]
  const middle = (a: number, q: number): number => Math.floor((a + q) / 2)
  const [one, two]: [Box, Box] = wx >= wy && wx >= wz ? [{ ...b, x2: middle(b.x1, b.x2) }, { ...b, x1: middle(b.x1, b.x2) + 1 }]
    : wz >= wy ? [{ ...b, z2: middle(b.z1, b.z2) }, { ...b, z1: middle(b.z1, b.z2) + 1 }] : [{ ...b, y2: middle(b.y1, b.y2) }, { ...b, y1: middle(b.y1, b.y2) + 1 }]
  return [one, two].map((box) => { let count = 0; each(box, (k) => { if (target.get(k) === f.state) count++ }); return { ...f, box, count } })
}
