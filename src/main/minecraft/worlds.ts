/** The user's saved worlds: which there are, when they were played and how. Read only. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { fold } from '../host/text'

export type Mode = 'survival' | 'creative' | 'adventure' | 'spectator' | 'hardcore'
export interface SavedWorld { dir: string; name: string; played: number; mode?: Mode; cheats?: boolean; version?: string }
const MODES: Mode[] = ['survival', 'creative', 'adventure', 'spectator']

type Tag = string | number | bigint | Tag[] | { [key: string]: Tag } | null
/** Minecraft's own file format; long number lists are skipped. */
export function readNbt(data: Buffer): Tag {
  let at = 0
  const size = (n: number): number => { const from = at; at += n; if (at > data.length || n < 0) throw new Error('the file ends too early'); return from }
  const text = (): string => { const n = data.readUInt16BE(size(2)); const from = size(n); return data.toString('utf8', from, from + n) }
  const value = (type: number, depth: number): Tag => {
    if (depth > 64) throw new Error('nested too deeply')
    switch (type) {
      case 1: return data.readInt8(size(1))
      case 2: return data.readInt16BE(size(2))
      case 3: return data.readInt32BE(size(4))
      case 4: return data.readBigInt64BE(size(8))
      case 5: return data.readFloatBE(size(4))
      case 6: return data.readDoubleBE(size(8))
      case 7: case 11: case 12: size(data.readInt32BE(size(4)) * (type === 7 ? 1 : type === 11 ? 4 : 8)); return null
      case 8: return text()
      case 9: { const of = data.readInt8(size(1)); return Array.from({ length: Math.min(1_000_000, Math.max(0, data.readInt32BE(size(4)))) }, () => value(of, depth + 1)) }
      case 10: {
        const out: { [key: string]: Tag } = {}
        for (let t = data.readInt8(size(1)); t !== 0; t = data.readInt8(size(1))) { const name = text(); out[name] = value(t, depth + 1) }
        return out
      }
      default: throw new Error(`unknown tag ${type}`)
    }
  }
  const type = data.readInt8(size(1))
  text()
  return value(type, 0)
}

const field = (tag: Tag | undefined, name: string): Tag | undefined => (tag && typeof tag === 'object' && !Array.isArray(tag) ? tag[name] : undefined)

function open(dir: string): SavedWorld | null {
  try {
    const data = field(readNbt(gunzipSync(readFileSync(join(dir, 'level.dat')))), 'Data')
    const name = field(data, 'LevelName')
    if (typeof name !== 'string') return null
    const mode = field(data, 'GameType')
    const cheats = field(data, 'allowCommands')
    const version = field(field(data, 'Version'), 'Name')
    const hard = field(data, 'hardcore') === 1 || field(field(data, 'difficulty_settings'), 'hardcore') === 1
    return {
      dir, name, played: Number(field(data, 'LastPlayed') ?? 0),
      ...(typeof mode === 'number' && MODES[mode] && { mode: hard ? 'hardcore' as const : MODES[mode] }), ...(typeof cheats === 'number' && { cheats: cheats === 1 }), ...(typeof version === 'string' && { version })
    }
  } catch { return null }
}
/** Newest first, the order the game lists them in. */
export function javaWorlds(gameDir: string): SavedWorld[] {
  const root = join(gameDir, 'saves')
  try { return readdirSync(root).flatMap((n) => open(join(root, n)) ?? []).sort((a, b) => b.played - a.played) } catch { return [] }
}
export function bedrockWorlds(roots: string[]): SavedWorld[] {
  return roots.flatMap((root) => {
    try {
      return readdirSync(root).flatMap((n) => {
        try { return [{ dir: join(root, n), name: readFileSync(join(root, n, 'levelname.txt'), 'utf8').trim(), played: statSync(join(root, n, 'level.dat')).mtimeMs }] } catch { return [] }
      })
    } catch { return [] }
  }).sort((a, b) => b.played - a.played)
}
/** The world that was meant: the exact name, else the only sensible one that contains it. Of several with one name the newest. */
export function pickWorld(worlds: SavedWorld[], name?: string): SavedWorld | undefined {
  if (!name) return worlds[0]
  const want = fold(name)
  return worlds.find((w) => fold(w.name) === want) ?? worlds.find((w) => fold(w.name).includes(want))
}
/** The game takes this file when it opens a world, so its time tells which one is open. */
export const openedAt = (dir: string): number => { try { return statSync(join(dir, 'session.lock')).mtimeMs } catch { return 0 } }
