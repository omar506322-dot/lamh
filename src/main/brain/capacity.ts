/**
 * How much of the local model this PC can carry right now. The assistant must never be the program that fills the memory:
 * the display driver of a PC whose page file is on a slow disk can hang when that happens.
 */
import { execFile } from 'node:child_process'
import { freemem } from 'node:os'
import type { HostClient, Rect, WindowInfo } from '@shared/contracts'

export interface Room {
  freeRamMb: number
  /** null: not an NVIDIA card, so its memory is unknown. */
  freeVramMb: number | null
  /** A game or a film has the whole screen. */
  game: boolean
  /** Blender is already open, so its share of the video memory is taken. */
  blender: boolean
}
export interface Setup {
  size: 'full' | 'small'
  context: number
  /** Whether it can look at pictures. */
  eyes: boolean
  /** Whether the little helper that guesses the next words has room: a command is then written more than twice as fast. */
  draft: boolean
  /** Video memory the model leaves to the others; llama-server puts fewer layers on the card to respect it. */
  keepVramMb: number
  promptCacheMb: number
  threads: number
  /** Enough room to load it before anyone asked. */
  ahead: boolean
}

/** Measured with Qwen3.5-4B Q4_K_M (2.9 GB) at 12k: 4.1 GB of video memory, of which 0.35 is the picture half. */
const WORK_MB = { full: 850, small: 600 }
const PROCESS_MB = 700
/** What the helper takes on top of its file, measured with the one of 436 MB: 550 in all. */
const DRAFT_WORK_MB = 140
/** Loading reads the whole file; Windows needs this much to stay responsive meanwhile. */
const LEAVE_RAM_MB = { game: 1_500, normal: 1_000, ahead: 2_000 }

export function planFor(room: Room, modelMb: number, eyesMb: number, draftMb = 0): Setup | null {
  const keepVramMb = 512 + (room.blender ? 0 : 1_024) + (room.game ? 1_024 : 0)
  const onCard = Math.max(0, (room.freeVramMb ?? 0) - keepVramMb)
  for (const size of ['full', 'small'] as const) {
    const full = size === 'full'
    const promptCacheMb = full ? 512 : 128
    const need = modelMb + (full ? eyesMb : 0) + WORK_MB[size]
    const share = Math.min(1, onCard / need)
    // Pictures and a long memory are not worth pushing layers off the card for.
    if (full && share < 0.85) continue
    const left = room.freeRamMb - PROCESS_MB - promptCacheMb - need * (1 - share)
    if (left < (room.game ? LEAVE_RAM_MB.game : LEAVE_RAM_MB.normal)) continue
    // The helper may use half of what is kept for a Blender that is not open; never what a game or an open Blender needs.
    const keep = room.blender || room.game ? keepVramMb : keepVramMb - 512
    const draft = full && draftMb > 0 && (room.freeVramMb ?? 0) - keep >= need + draftMb + DRAFT_WORK_MB
    return { size, context: full ? 12_288 : 8_192, eyes: full && eyesMb > 0, draft, keepVramMb: draft ? keep : keepVramMb, promptCacheMb, threads: room.game ? 3 : 6, ahead: full && !room.game && left >= LEAVE_RAM_MB.ahead }
  }
  return null
}

export const freeRamMb = (): number => Math.round(freemem() / 1_048_576)
/** About a tenth of a second. The driver's figure includes what every other program holds. */
export const freeVramMb = (): Promise<number | null> => askCard('memory.free')
export const totalVramMb = (): Promise<number | null> => askCard('memory.total')
const askCard = (what: string): Promise<number | null> =>
  new Promise((done) => {
    execFile('nvidia-smi', [`--query-gpu=${what}`, '--format=csv,noheader,nounits'], { windowsHide: true, timeout: 2_000 }, (error, out) => {
      const mb = Number.parseInt(out, 10)
      done(error || !Number.isFinite(mb) ? null : mb)
    })
  })

const GAME = /^(minecraft\.windows|robloxplayer\w*|fortnite\w*|valorant\w*|gta\w*|cs2|csgo|eldenring|rocketleague|fc\d\d)$/i
export const isGame = (w: WindowInfo, monitors: readonly Rect[]): boolean =>
  GAME.test(w.processName) || (/^javaw?$/i.test(w.processName) && /minecraft/i.test(w.title))
  || (!/^explorer$/i.test(w.processName) && monitors.some((m) => w.bounds.x <= m.x && w.bounds.y <= m.y && w.bounds.x + w.bounds.width >= m.x + m.width && w.bounds.y + w.bounds.height >= m.y + m.height))

/** Follows the window in front. Without the native host nothing is known, and nothing is assumed. */
export function watchGame(host: HostClient | undefined): { playing(): boolean; dispose(): void } {
  if (!host) return { playing: () => false, dispose: () => {} }
  let playing = false
  let monitors: Rect[] = []
  const off = host.onNotification((n) => {
    if (n.method !== 'event.windowChanged') return
    const w = n.params.window
    if (!w || w.pid === process.pid) return
    playing = isGame(w, monitors)
    // Asked once, when the host is certain to be up; the next change of window uses it.
    if (!monitors.length) host.call('host.hello', {}).then((h) => { monitors = h.monitors; playing = isGame(w, monitors) }, () => {})
  })
  return { playing: () => playing, dispose: off }
}
