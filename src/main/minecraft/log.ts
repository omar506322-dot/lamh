/** What the Java game says: its own sentences (in the language it runs in) and latest.log, read as it grows. Read only. */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'

export type Answer =
  | { kind: 'filled'; count: number; text: string }
  /** The command was right, and there was nothing to do. */
  | { kind: 'none'; text: string }
  | { kind: 'numbers'; values: number[]; text: string }
  | { kind: 'badBlock'; id: string; text: string }
  /** Commands are switched off for this player, or the first letters of the command were lost. */
  | { kind: 'unknownCommand'; text: string }
  | { kind: 'unloaded' | 'outside' | 'tooBig' | 'refused'; text: string }
  | { kind: 'ok'; text: string }

/** Older and newer wordings; the language file of the running game comes on top. */
const ENGLISH: Record<string, string[]> = {
  filled: ['Successfully filled %s block(s)', 'Successfully filled %s blocks'],
  none: ['No blocks were filled', 'Could not set the block', 'No entity was found'],
  tooBig: ['Too many blocks in the specified area (maximum %s, specified %s)', 'Too many blocks in the specified area (maximum %s, but specified %s)'],
  badBlock: ["Unknown block type '%s'", "Block %s does not have property '%s'", "Block %s does not accept '%s' for %s property"],
  unloaded: ['That position is not loaded'],
  outside: ['That position is out of this world!'],
  unknownCommand: ['Unknown or incomplete command, see below for error', 'Unknown or incomplete command. See below for error', 'Unknown command', 'Unknown command or insufficient permissions'],
  refused: ['Incorrect argument for command', 'An unexpected error occurred trying to execute that command', 'Expected whitespace to end one argument, but found trailing data', 'Player not found', "Unknown item '%s'"]
}
const KEYS: Record<string, string[]> = {
  filled: ['commands.fill.success'],
  none: ['commands.fill.failed', 'commands.setblock.failed', 'argument.entity.notfound.entity'],
  tooBig: ['commands.fill.toobig'],
  badBlock: ['argument.block.id.invalid', 'argument.block.property.unknown', 'argument.block.property.invalid'],
  unloaded: ['argument.pos.unloaded'],
  outside: ['argument.pos.outofworld'],
  unknownCommand: ['command.unknown.command', 'commands.help.failed'],
  refused: ['command.unknown.argument', 'command.failed', 'command.expected.separator', 'argument.entity.notfound.player', 'argument.item.id.invalid']
}
/** Labels that are on the screen only while a menu is open; "back" ones close it. */
const MENU_KEYS = ['menu.returnToGame', 'menu.game', 'menu.paused', 'menu.singleplayer', 'menu.quit', 'container.inventory', 'container.crafting', 'gui.done', 'gui.back', 'deathScreen.title', 'deathScreen.respawn']
const MENU_ENGLISH = ['Back to Game', 'Game Menu', 'Game Paused', 'Singleplayer', 'Quit Game', 'Inventory', 'Crafting', 'Done', 'Back', 'You Died!', 'You died!', 'Respawn']

export interface Sentences {
  classify(chat: string): Answer
  menu: string[]
  paused: string[]
}

/** The log is written in the codepage of the PC by older games, so a letter that is not Latin may arrive as "?". */
const pattern = (template: string): RegExp =>
  new RegExp(template.split(/%(?:\d+\$)?[sd]/).map((part) => [...part].map((c) => (c.charCodeAt(0) > 126 ? '.' : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')).join('(.*?)') + '\\s*$', 'i')

export function sentencesFrom(language: Record<string, string> | null): Sentences {
  const rules = (['filled', 'tooBig', 'badBlock', 'unloaded', 'outside', 'unknownCommand', 'refused', 'none'] as const).map((kind) => ({
    kind,
    tests: [...KEYS[kind]!.flatMap((k) => (language?.[k] ? [pattern(language[k])] : [])), ...ENGLISH[kind]!.map(pattern)]
  }))
  const label = (key: string): string[] => (language?.[key] ? [language[key]] : [])
  return {
    menu: [...MENU_KEYS.flatMap(label), ...MENU_ENGLISH],
    paused: [...['menu.returnToGame', 'menu.game', 'menu.paused'].flatMap(label), 'Back to Game', 'Game Menu', 'Game Paused'],
    classify(chat) {
      const text = chat.trim()
      for (const { kind, tests } of rules) for (const test of tests) {
        const m = test.exec(text)
        if (!m) continue
        if (kind === 'filled') return { kind, count: Number(/\d+/.exec(m[1] ?? '')?.[0] ?? 0), text }
        if (kind === 'badBlock') return { kind, id: (m[1] ?? '').replace(/^minecraft:/, '').replace(/['"\s]/g, ''), text }
        return { kind, text }
      }
      const list = /\[((?:-?\d+(?:\.\d+)?(?:E-?\d+)?[dfDF]?(?:, )?)+)\]\s*$/.exec(text)
      if (list) return { kind: 'numbers', values: list[1]!.split(', ').map((v) => parseFloat(v)), text }
      return { kind: 'ok', text }
    }
  }
}

/** Every language except English lies in the shared asset store, found through the newest index. */
export function loadLanguage(assetDirs: string[], lang: string): Record<string, string> | null {
  if (/^en_/.test(lang) || !/^[a-z0-9_]{2,16}$/i.test(lang)) return null
  for (const assets of assetDirs) {
    try {
      const dir = join(assets, 'indexes')
      const files = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => join(dir, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
      for (const file of files) {
        const objects = (JSON.parse(readFileSync(file, 'utf8')) as { objects?: Record<string, { hash: string }> }).objects
        const hash = objects?.[`minecraft/lang/${lang.toLowerCase()}.json`]?.hash
        const path = hash && join(assets, 'objects', hash.slice(0, 2), hash)
        if (path && existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>
      }
    } catch { /* another place may have it */ }
  }
  return null
}

const read = (file: string, from: number, to: number): Buffer => {
  const fd = openSync(file, 'r')
  try {
    const b = Buffer.alloc(Math.max(0, to - from))
    return b.subarray(0, readSync(fd, b, 0, b.length, from))
  } finally { closeSync(fd) }
}
const decode = (b: Buffer): string => {
  const text = b.toString('utf8')
  return text.includes('\ufffd') ? b.toString('latin1') : text
}
const CHAT = /\[(?:Render thread|Client thread|main)\/INFO\][^\n]*?\[CHAT\] (.*)$/

/** Hands out the chat lines that were written after it was opened. */
export function followLog(file: string) {
  let at = statSync(file).size
  let rest = Buffer.alloc(0)
  return {
    /** New chat lines since the last call. The second line of an error, which repeats the command, is left out. */
    next(): string[] {
      const size = statSync(file).size
      if (size < at) { at = 0; rest = Buffer.alloc(0) } // the game was started again
      if (size === at) return []
      const chunk = Buffer.concat([rest, read(file, at, size)])
      at = size
      const end = chunk.lastIndexOf(10) + 1
      rest = Buffer.from(chunk.subarray(end))
      return decode(chunk.subarray(0, end)).split(/\r?\n/).flatMap((line) => CHAT.exec(line)?.[1] ?? []).filter((line) => !/<--\[/.test(line))
    }
  }
}
export type LogFollower = ReturnType<typeof followLog>

/** What the last part of the log tells about the world that is open now. */
export interface WorldState {
  /** none: no world was entered since the game started. */
  place: 'own' | 'server' | 'none'
  server?: string
  world?: string
  version?: string
}
export function readWorld(file: string): WorldState {
  const size = statSync(file).size
  const text = decode(read(file, Math.max(0, size - 4_000_000), size))
  let state: WorldState = { place: 'none' }
  let version: string | undefined
  for (const line of text.split(/\r?\n/)) {
    const started = /Starting integrated minecraft server version (\S+)/.exec(line)
    const remote = /Connecting to ([^\s,]+), (\d+)/.exec(line)
    const level = /'ServerLevel\[(.+?)\]'/.exec(line)
    const running = /--version, ([^,\]]+)/.exec(line)
    if (running) version ??= running[1]
    if (started) { state = { place: 'own' }; version = started[1] }
    else if (remote) state = { place: 'server', server: remote[1]! }
    else if (/Stopping (integrated|singleplayer) server|Stopping server/.test(line) && state.place === 'own') state = { place: 'none' }
    else if (level && state.place === 'own') state.world = level[1]!
  }
  return { ...state, ...(version && { version }) }
}
