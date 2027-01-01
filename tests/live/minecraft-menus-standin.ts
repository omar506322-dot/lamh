/**
 * The menus of Java Edition as a picture that can be read and pressed: buttons stand where 1.20.1 and 26.x draw them, values go
 * round as in the game, worlds are saved as level.dat, and latest.log says what the real one says. A launcher can stand in front.
 */
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import type { HostClient, Rect, WindowInfo } from '../../src/shared/contracts'

const name = (s: string): Buffer => { const b = Buffer.from(s); const n = Buffer.alloc(2); n.writeUInt16BE(b.length); return Buffer.concat([n, b]) }
const tag = (type: number, key: string, value: Buffer): Buffer => Buffer.concat([Buffer.from([type]), name(key), value])
const int = (v: number): Buffer => { const b = Buffer.alloc(4); b.writeInt32BE(v); return b }
const long = (v: number): Buffer => { const b = Buffer.alloc(8); b.writeBigInt64BE(BigInt(v)); return b }
export function levelDat(w: { name: string; mode: number; cheats: boolean; played: number; version: string }): Buffer {
  const data = Buffer.concat([tag(8, 'LevelName', name(w.name)), tag(3, 'GameType', int(w.mode)), tag(1, 'allowCommands', Buffer.from([w.cheats ? 1 : 0])), tag(4, 'LastPlayed', long(w.played)), tag(12, 'Seeds', Buffer.concat([int(2), long(1), long(2)])), tag(10, 'Version', Buffer.concat([tag(8, 'Name', name(w.version)), Buffer.from([0])])), Buffer.from([0])])
  return gzipSync(Buffer.concat([tag(10, '', tag(10, 'Data', data)), Buffer.from([0])]))
}

type At = 'launcher' | 'starting' | 'title' | 'worlds' | 'create' | 'world' | 'pause' | 'question' | 'loading' | 'options'
interface Button { text: string; at: Rect; press?(): void }
export interface MenuStandInOptions { dir: string; version?: string; /** The page for a new world before 1.19.4 had no tabs. */ old?: boolean; label?: (english: string) => string; at?: At; launcher?: string[]; title?: string; question?: string }

export function standInMenus({ dir, version = '26.4', old = false, label = (s) => s, at = 'title', launcher = ['TLauncher', 'Enter the game', 'Settings'], title = `Minecraft* Forge ${version}`, question }: MenuStandInOptions) {
  mkdirSync(join(dir, 'logs'), { recursive: true })
  mkdirSync(join(dir, 'saves'), { recursive: true })
  const log = join(dir, 'logs', 'latest.log')
  const write = (line: string): void => appendFileSync(log, `[18:00:00] ${line}\r\n`)
  writeFileSync(log, `[18:00:00] [main/INFO]: ModLauncher running: args [--version, ${version}, --gameDir, x]\r\n`)
  const s = { at, mode: 0, cheats: false, cheatsSet: false, flat: false, name: 'New World', tab: 'game' as 'game' | 'world' | 'more', focus: 'none' as 'none' | 'name' | 'search', all: false, search: '', selected: '', open: '', pressed: [] as string[], front: true, epoch: 1, startsAfter: 3, hidden: false, typed: [] as string[] }
  const save = (folder: string, w: Parameters<typeof levelDat>[0]): void => { mkdirSync(join(dir, 'saves', folder), { recursive: true }); writeFileSync(join(dir, 'saves', folder, 'level.dat'), levelDat(w)); names.set(folder, { name: w.name, played: w.played }) }
  const names = new Map<string, { name: string; played: number }>()
  const enter = (folder: string): void => {
    s.open = folder
    s.at = 'loading'
    writeFileSync(join(dir, 'saves', folder, 'session.lock'), '\u2603')
    write(`[Server thread/INFO]: Starting integrated minecraft server version ${version}`)
    setTimeout(() => { write('[Server thread/INFO]: Player joined the game'); s.at = 'world' }, 5)
  }
  const leave = (): void => { if (s.open) write('[Server thread/INFO]: Stopping singleplayer server as player logged out'); s.open = ''; s.at = 'title' }
  const MODES = ['Survival', 'Hardcore', 'Creative']
  const create = (): void => {
    let folder = s.name
    for (let i = 1; names.has(folder); i++) folder = `${s.name} (${i})`
    save(folder, { name: s.name, mode: s.mode === 2 ? 1 : 0, cheats: s.cheatsSet ? s.cheats : s.mode === 2, played: Date.now(), version })
    made.push({ folder, flat: s.flat, mode: MODES[s.mode]! })
    enter(folder)
  }
  const made: { folder: string; flat: boolean; mode: string }[] = []

  // Full HD at GUI scale 3: 640 × 360 units.
  const [W, H, K] = [640, 360, 3]
  const button = (text: string, x: number, y: number, w: number, press?: () => void): Button => ({ text: label(text), at: { x: x * K, y: y * K, width: w * K, height: 20 * K }, ...(press && { press }) })
  const pair = (a: string, b: string): string => `${label(a)}: ${label(b)}`
  const buttons = (): Button[] => {
    const c = W / 2
    switch (s.at) {
      case 'launcher': return s.hidden ? [] : launcher.map((t, i) => ({ text: t, at: { x: 700, y: 300 + i * 90, width: t.includes('game') || t === 'PLAY' ? 260 : 90, height: 40 }, press: () => { if (/game|play|لعب/i.test(t)) { s.hidden = true; s.at = 'starting' } } }))
      case 'title': return [button('Singleplayer', c - 100, 138, 200, () => { if (names.size) { s.at = 'worlds'; s.search = ''; s.focus = 'search' } else page() }), button('Multiplayer', c - 100, 162, 200), button('Minecraft Realms', c - 100, 186, 200), button('Options...', c - 100, 222, 98, () => { s.at = 'options' }), button('Quit Game', c + 2, 222, 98, () => { throw new Error('the game was closed') })]
      case 'worlds': return [
        button('Select World', c - 40, 8, 80), ...(s.search ? [button(s.search, c - 100, 22, 200)] : []),
        ...[...names].filter(([, w]) => !s.search || w.name.toLowerCase().includes(s.search.toLowerCase())).sort((a, b) => b[1].played - a[1].played).slice(0, 5).flatMap(([folder, w], i) => [{ ...button(w.name, c - 100, 62 + i * 36, 60, () => { s.selected = folder }), text: w.name }, { ...button('', c - 100, 72 + i * 36, 160), text: `${folder} (12/31/26, 6:58 PM)` }]),
        button('Play Selected World', c - 154, H - 52, 150, () => { if (s.selected) { if (question) s.at = 'question'; else enter(s.selected) } }), button('Create New World', c + 4, H - 52, 150, page),
        button('Edit', c - 154, H - 28, 72, () => { throw new Error('a saved world was opened for editing') }), button('Delete', c - 76, H - 28, 72, () => { throw new Error('a saved world was deleted') }), button('Re-Create', c + 4, H - 28, 72), button('Back', c + 82, H - 28, 72, () => { s.at = 'title' })
      ]
      case 'create': {
        const foot = [button('Create New World', c - 154, H - 28, 150, create), button('Cancel', c + 4, H - 28, 150, () => { s.at = 'title' })]
        const mode = button('', c - 105, 105, 210, () => { s.mode = (s.mode + 1) % 3 })
        const cheats = button('', c - 105, 161, 210, () => { s.cheats = !(s.cheatsSet ? s.cheats : s.mode === 2); s.cheatsSet = true })
        const values = [{ ...mode, text: pair('Game Mode', MODES[s.mode]!) }, { ...button('', c - 105, 133, 210), text: pair('Difficulty', 'Normal') }, { ...cheats, text: pair(old ? 'Allow Cheats' : 'Allow Commands', (s.cheatsSet ? s.cheats : s.mode === 2) ? 'ON' : 'OFF') }]
        const type = { ...button('', c - 155, 60, 150, () => { s.flat = !s.flat }), text: pair('World Type', s.flat ? 'Superflat' : 'Default') }
        const named = [button('World Name', c - 104, 50, 60), { ...button('', c - 104, 64, 208, () => { s.focus = 'name' }), text: s.name }]
        if (old) return s.tab === 'more' ? [button('Create New World', c - 40, 10, 80), type, button('Done', c - 75, 200, 150, () => { s.tab = 'game' })] : [button('Create New World', c - 40, 10, 80), ...named, ...values, button('More World Options...', c - 75, 200, 150, () => { s.tab = 'more' }), ...foot]
        const tabs = [button('Game', c - 200, 2, 130, () => { s.tab = 'game' }), button('World', c - 65, 2, 130, () => { s.tab = 'world' }), button('More', c + 70, 2, 130)]
        return s.tab === 'world' ? [...tabs, type, button('Generate Structures', c - 155, 100, 150), ...foot] : [...tabs, ...named, ...values, ...foot]
      }
      case 'pause': return [button('Game Menu', c - 40, 40, 80), button('Back to Game', c - 100, 70, 204, () => { s.at = 'world' }), button('Advancements', c - 100, 94, 98), button('Options...', c - 100, 142, 98), button(s.open ? 'Save and Quit to Title' : 'Disconnect', c - 100, 166, 204, leave)]
      case 'question': return [button(question ?? '', c - 150, 60, 300), button("I Know What I'm Doing!", c - 75, 180, 150, () => { throw new Error('a warning was waved through') }), button('Cancel', c - 75, 220, 150, () => { s.at = 'worlds' })]
      case 'loading': return [button('Loading terrain...', c - 50, 150, 100)]
      case 'options': return [button('Options', c - 30, 10, 60), button('Done', c - 100, H - 28, 200, () => { s.at = 'title' })]
      default: return []
    }
  }
  function page(): void { Object.assign(s, { at: 'create', mode: 0, cheats: false, cheatsSet: false, flat: false, name: 'New World', tab: 'game', focus: 'none' }) }

  const bounds = { x: 0, y: 0, width: W * K, height: H * K }
  const other: WindowInfo = { windowId: 'n', title: 'Notes', processName: 'notepad', pid: 1, bounds, active: false, minimized: false }
  const windows = (): WindowInfo[] => {
    const launching = s.at === 'launcher' || s.at === 'starting'
    const main: WindowInfo = launching ? { windowId: 'l', title: 'TLauncher 2.9391', processName: 'javaw', pid: 77, bounds, active: s.front, minimized: false } : { windowId: 'g', title, processName: 'javaw', pid: 4242, bounds, active: s.front, minimized: false }
    return [...(s.at === 'starting' && s.hidden ? [] : [main]), { ...other, active: !s.front }]
  }
  const host = {
    connected: true,
    onNotification: () => () => undefined,
    async call(method: string, params: Record<string, unknown>, o?: { signal?: AbortSignal }): Promise<unknown> {
      if (o?.signal?.aborted) throw new DOMException('stopped', 'AbortError')
      switch (method) {
        case 'windows.list': if (s.at === 'starting' && --s.startsAfter <= 0) { s.at = 'title'; s.front = true } return { windows: windows() }
        case 'windows.active': return { window: windows().find((w) => w.active) ?? null }
        case 'windows.focus': s.front = true; return { focused: true }
        case 'screen.ocr': {
          const region = params.region as Rect | undefined
          return { lines: buttons().filter((b) => b.text && (!region || (b.at.x >= region.x && b.at.y >= region.y && b.at.x + b.at.width <= region.x + region.width && b.at.y + b.at.height <= region.y + region.height))).map((b) => ({ text: b.text, bounds: b.at, language: 'en' })) }
        }
        case 'input.click': {
          const [x, y] = [params.x as number, params.y as number]
          const b = buttons().find((q) => x >= q.at.x && x <= q.at.x + q.at.width && y >= q.at.y && y <= q.at.y + q.at.height)
          s.pressed.push(b?.text ?? `nothing at ${x},${y}`)
          b?.press?.()
          return { ok: true }
        }
        case 'input.hotkey': {
          const keys = (params.keys as string[]).join('+')
          if (keys === 'escape') { if (s.at === 'world') s.at = 'pause'; else if (s.at === 'pause') s.at = 'world'; else if (s.at === 'worlds' || s.at === 'options' || s.at === 'create') s.at = 'title'; else if (s.at === 'question') s.at = 'worlds' }
          else if (keys === 'ctrl+a') s.all = true
          else if (keys === 'ctrl+2' && s.at === 'create' && !old) s.tab = 'world'
          return { ok: true }
        }
        case 'input.type': {
          const text = params.text as string
          s.typed.push(text)
          if (s.at === 'create' && s.focus === 'name') { s.name = s.all ? text : s.name + text; s.all = false } else if (s.at === 'worlds') s.search += text
          return { typed: text.length }
        }
      }
      throw new Error(`the stand-in has no ${method}`)
    }
  } as unknown as HostClient
  return { host, state: s, save, made, log, write, folders: () => readdirSync(join(dir, 'saves')), level: (f: string) => readFileSync(join(dir, 'saves', f, 'level.dat')) }
}
