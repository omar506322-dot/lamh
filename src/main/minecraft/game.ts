/** Which Minecraft is running, where its files are and what it can do. Nothing here changes anything. */
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { WindowInfo } from '@shared/contracts'
import { readVersion, type Version } from './blocks'
import { loadLanguage, readWorld, sentencesFrom, type Sentences, type WorldState } from './log'

export type Edition = 'java' | 'bedrock'

const isJava = (w: WindowInfo): boolean => /^(javaw?|java-runtime-\w+)$/i.test(w.processName)

/** Recognises the game by its process. A modpack may write anything into the title, and launchers are Java programs too. */
export function createEyes(places: GamePlaces) {
  const asked = new Map<number, Promise<boolean>>()
  const games = new Set<number>()
  const others = new Set<number>()
  const editionOf = (w: WindowInfo): Edition | null => {
    if (/^minecraft\.windows$/i.test(w.processName)) return 'bedrock'
    if (!isJava(w) || others.has(w.pid)) return null
    return games.has(w.pid) || (/\b(minecraft|lunar client|badlion|feather)\b/i.test(w.title) && !/launcher|لانشر/i.test(w.title)) ? 'java' : null
  }
  /** Asks Windows what a Java program is, once for each process. */
  const check = (w: WindowInfo): Promise<unknown> => {
    if (!isJava(w) || editionOf(w) || others.has(w.pid)) return Promise.resolve()
    let answer = asked.get(w.pid)
    if (!answer) asked.set(w.pid, answer = places.launchOptions(w.pid).then((o) => { const game = !!(o.game || o.gameDir); (game ? games : others).add(w.pid); return game }, () => { asked.delete(w.pid); return false }))
    return answer
  }
  return {
    editionOf,
    check,
    /** The game in front; otherwise the one used last (windows come in that order). */
    async find(windows: WindowInfo[]): Promise<WindowInfo | null> {
      await Promise.all(windows.map(check))
      return windows.find((w) => w.active && editionOf(w)) ?? windows.find((w) => editionOf(w)) ?? null
    }
  }
}
export type Eyes = ReturnType<typeof createEyes>

export interface JavaFiles { dir: string; log: string; assets: string[]; version?: string }
export interface JavaGame extends JavaFiles { sentences: Sentences; language: Record<string, string> | null; commandKey: string; chatKey: string; world: WorldState; number: Version }

export interface GamePlaces {
  appData: string
  home: string
  /** Only the game folder, asset folder, library path and version of a process: its command line also holds the login token. */
  launchOptions(pid: number): Promise<{ gameDir?: string; assetsDir?: string; version?: string; natives?: string; /** The program is the game itself, not a launcher. */ game?: string }>
}

const SCRIPT = `
$c = (Get-CimInstance Win32_Process -Filter "ProcessId=$env:LAMH_PID").CommandLine
function Pick($p) { if ($c -match $p) { if ($matches[1]) { $matches[1] } else { $matches[2] } } else { '' } }
[Console]::OutputEncoding = [Text.Encoding]::UTF8
ConvertTo-Json -Compress @{
  gameDir = Pick '--gameDir[ =]+(?:"([^"]+)"|(\\S+))'
  assetsDir = Pick '--assetsDir[ =]+(?:"([^"]+)"|(\\S+))'
  version = Pick '--version[ =]+(?:"([^"]+)"|(\\S+))'
  natives = Pick '"?-Djava\\.library\\.path=(?:([^"]+)"|(\\S+))'
  game = if ($c -match '--(assetsDir|accessToken)|net\\.minecraft\\.|org\\.(prismlauncher|multimc)\\.EntryPoint') { 'yes' } else { '' }
}`
export const gamePlaces = (): GamePlaces => ({
  appData: process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'),
  home: homedir(),
  launchOptions: (pid) => new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { env: { ...process.env, LAMH_PID: String(pid) }, timeout: 8000, windowsHide: true }, (error, out) => {
      if (error) return resolve({})
      try { resolve(Object.fromEntries(Object.entries(JSON.parse(out) as Record<string, string>).filter(([, v]) => v))) } catch { resolve({}) }
    })
  })
})

const logOf = (dir: string): string => join(dir, 'logs', 'latest.log')
const changed = (file: string): number => { try { return statSync(file).mtimeMs } catch { return 0 } }

/** The folder the running game writes to: a launcher may keep every pack in a folder of its own. */
export async function javaFiles(pid: number, places: GamePlaces): Promise<JavaFiles | null> {
  const told = await places.launchOptions(pid)
  const standard = join(places.appData, '.minecraft')
  const assets = [told.assetsDir, join(standard, 'assets'), join(places.appData, 'PrismLauncher', 'assets')].filter((d): d is string => !!d)
  const found = (dir: string): JavaFiles => ({ dir, log: logOf(dir), assets, ...(told.version && { version: told.version }) })
  // Prism and its relatives hand the options over later; their library path lies beside the instance.
  const beside = told.natives ? [join(told.natives, '..', '.minecraft'), join(told.natives, '..', 'minecraft')] : []
  for (const dir of [told.gameDir, ...beside]) if (dir && existsSync(logOf(dir))) return found(dir)
  const packs = [
    join(places.appData, 'PrismLauncher', 'instances'), join(places.appData, 'ModrinthApp', 'profiles'), join(places.appData, '.tlauncher', 'legacy', 'Minecraft', 'game', 'home'), join(places.home, 'curseforge', 'minecraft', 'Instances')
  ].flatMap((root) => { try { return readdirSync(root).flatMap((name) => [join(root, name), join(root, name, '.minecraft'), join(root, name, 'minecraft')]) } catch { return [] } })
  const best = [standard, ...packs].filter((dir) => existsSync(logOf(dir))).sort((a, b) => changed(logOf(b)) - changed(logOf(a)))[0]
  return best ? found(best) : null
}

/** "key.keyboard.slash" → the name NexoraHost knows; null when the key was taken away or is a mouse button. */
export function hostKey(option: string | undefined, fallback: string): string | null {
  if (option === undefined) return fallback
  const name = /^key\.keyboard\.(.+)$/.exec(option)?.[1]
  if (!name || name === 'unknown') return null
  const special: Record<string, string> = { slash: '/', period: '.', comma: ',', semicolon: ';', apostrophe: "'", minus: '-', equal: '=', 'grave.accent': '`', backslash: '\\', enter: 'enter', tab: 'tab', space: 'space' }
  return special[name] ?? (/^([a-z0-9]|f\d{1,2})$/.test(name) ? name : null)
}

function readOptions(dir: string): Map<string, string> {
  const options = new Map<string, string>()
  try {
    for (const line of readFileSync(join(dir, 'options.txt'), 'utf8').split(/\r?\n/)) { const at = line.indexOf(':'); if (at > 0) options.set(line.slice(0, at), line.slice(at + 1)) }
  } catch { /* a game that never saved its options has the usual keys */ }
  return options
}
export const languageOf = (files: JavaFiles): Record<string, string> | null => loadLanguage(files.assets, readOptions(files.dir).get('lang') ?? 'en_us')

/** Where Bedrock keeps its worlds: the older store version, then the one since 2025 with a folder for each account. */
export function bedrockRoots(places: GamePlaces): string[] {
  const users = join(places.appData, 'Minecraft Bedrock', 'Users')
  const names = (() => { try { return readdirSync(users) } catch { return [] } })()
  return [join(places.home, 'AppData', 'Local', 'Packages', 'Microsoft.MinecraftUWP_8wekyb3d8bbwe', 'LocalState', 'games', 'com.mojang', 'minecraftWorlds'), ...names.map((n) => join(users, n, 'games', 'com.mojang', 'minecraftWorlds'))]
}

export function openJava(files: JavaFiles, title: string): JavaGame | string {
  const options = readOptions(files.dir)
  const world = readWorld(files.log)
  const version = readVersion(world.version ?? '') ?? readVersion(title) ?? readVersion(files.version ?? '')
  if (!version) return 'لم أستطع معرفة إصدار ماينكرافت المفتوح.'
  const command = hostKey(options.get('key_key.command'), '/')
  const chat = hostKey(options.get('key_key.chat'), 't')
  if (!command && !chat) return 'زر الدردشة محذوف من إعدادات ماينكرافت. أعده من Controls وسأكمل.'
  const language = loadLanguage(files.assets, options.get('lang') ?? 'en_us')
  return { ...files, language, sentences: sentencesFrom(language), commandKey: command ?? '', chatKey: chat ?? '', world, number: version }
}
