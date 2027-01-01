/** Types commands into the chat of the game and hears what the game answers. */
import type { HostClient, Rect, ToolContext, WindowInfo } from '@shared/contracts'
import { fold } from '../host/text'
import type { Dialect } from './compile'
import { followLog, type Answer, type LogFollower, type Sentences } from './log'

/** A sentence for the user: the reason why it cannot go on. */
export class Trouble extends Error {
  constructor(message: string, readonly reason: 'menu' | 'silent' | 'cheats' | 'window' | 'other' = 'other') { super(message) }
}
export type Expect = 'fill' | 'numbers' | 'any'

export interface Console {
  dialect: Dialect
  /** Whether the game tells what a command did. */
  confirms: boolean
  /** Writes a command; it is not sent yet, so the answer to the one before can still arrive. */
  begin(command: string, ctx: ToolContext): Promise<void>
  /** Sends what begin() wrote. */
  send(ctx: ToolContext): Promise<void>
  /** The answer to the command sent last. null: the game said nothing. */
  hear(expect: Expect, ctx: ToolContext): Promise<Answer | null>
  /** Whether this stands on the screen now, where the game does not answer otherwise. */
  reads?(what: RegExp, ctx: ToolContext): Promise<boolean>
  /** Brings the game back to where a command can be written: in front, and no menu open. */
  settle?(ctx: ToolContext): Promise<void>
}
export async function say(console: Console, command: string, expect: Expect, ctx: ToolContext): Promise<Answer | null> {
  await console.begin(command, ctx)
  await console.send(ctx)
  return console.hear(expect, ctx)
}
/** One command and its answer. Lost letters look like an unknown command, so that is asked again, more slowly each time. */
export async function ask(console: Console, command: string, expect: Expect, ctx: ToolContext): Promise<Answer | null> {
  let answer = await say(console, command, expect, ctx)
  for (let i = 0; i < 3 && console.confirms && (!answer || answer.kind === 'unknownCommand'); i++) {
    // Silence means that the chat was not open: a menu, or the user's own keys between ours.
    if (!answer) await console.settle?.(ctx)
    answer = await say(console, command, expect, ctx)
  }
  return answer
}

export const pause = (ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve, reject) => {
  if (signal.aborted) return reject(new DOMException('stopped', 'AbortError'))
  if (ms <= 0) return void setImmediate(resolve)
  const stop = (): void => { clearTimeout(t); reject(new DOMException('stopped', 'AbortError')) }
  const t = setTimeout(() => { signal.removeEventListener('abort', stop); resolve() }, ms)
  signal.addEventListener('abort', stop, { once: true })
})

/**
 * Somebody clicked beside the window: after a moment it comes back to the front and the work goes on. false when Windows
 * refuses, when the window is gone, or when the user keeps going elsewhere: then they want to be somewhere else.
 */
export function createReturn(host: HostClient, window: WindowInfo, rest = 400) {
  const returns: number[] = []
  const front = async (ctx: ToolContext): Promise<boolean> => (await host.call('windows.active', {}, { signal: ctx.signal })).window?.pid === window.pid
  /** 'there' when nothing had to be done. */
  return async (ctx: ToolContext): Promise<'there' | 'back' | null> => {
    if (await front(ctx)) return 'there'
    while (returns.length && Date.now() - returns[0]! > 60_000) returns.shift()
    if (returns.length >= 6) return null
    returns.push(Date.now())
    for (let i = 1; i <= 3; i++) {
      await pause(rest * i, ctx.signal)
      if (await front(ctx)) return 'back'
      const there = await host.call('windows.focus', { epoch: ctx.epoch, windowId: window.windowId }, { signal: ctx.signal }).then((r) => r.focused, () => false)
      if (ctx.signal.aborted) throw new DOMException('stopped', 'AbortError')
      if (there) { await pause(rest, ctx.signal); return 'back' }
    }
    return null
  }
}

/** The lower part of the window, where the chat line is. */
const foot = (r: Rect): Rect => ({ x: r.x, y: Math.round(r.y + r.height * 0.86), width: r.width, height: Math.round(r.height * 0.14) })

/** Milliseconds. The chat opens on the game's next tick (50) and the frame after it; what is typed earlier is lost. */
export interface Pace { opening: number; poll: number; answer: number; /** Between commands that need no typing, so that the building can be watched. */ show: number; /** The same for Bedrock, which looks at the keyboard once per frame. */ echoing?: number; /** Before the game is brought back to the front. */ back?: number }
export const PACE: Pace = { opening: 60, echoing: 110, poll: 10, answer: 2500, show: 45 }

export interface ChatOptions { host: HostClient; pace?: Pace; window: WindowInfo; commandKey: string; chatKey: string; /** The letter of the key that opens the chat lands in the chat: "ف" on an Arabic keyboard. */ echoes?: boolean; menu: string[]; paused: string[] }

export function createChat({ host, window, commandKey, chatKey, echoes, menu, paused, pace = PACE }: ChatOptions) {
  const first = (echoes ? pace.echoing : undefined) ?? pace.opening
  const fast = !echoes
  let opening = first
  let written = ''
  const comeBack = createReturn(host, window, pace.back)
  /** true: the game had lost the front and has it again, so its pause menu may be open. */
  const front = async (ctx: ToolContext): Promise<boolean> => {
    const how = await comeBack(ctx)
    if (!how) throw new Trouble('ماينكرافت ليست في المقدمة. عد إليها وقل: أكمل البناء.', 'window')
    return how === 'back'
  }
  const seen = async (ctx: ToolContext, region?: Rect): Promise<string[]> => {
    const { lines } = await host.call('screen.ocr', region ? { region } : { windowId: window.windowId }, { signal: ctx.signal, timeoutMs: 8000 })
    return lines.map((l) => fold(l.text))
  }
  // One short word may be read anywhere in the picture of a world; a menu shows it on a line of its own.
  const shows = (lines: string[], labels: string[]): boolean => labels.map(fold).some((label) => lines.some((line) => line === label || (label.includes(' ') && line.includes(label))))
  const chat = {
    seen,
    /** Makes sure letters would land in the chat: a world in front, no menu, nothing left from a command that was cut off. */
    async ready(ctx: ToolContext): Promise<void> {
      await front(ctx)
      if (written) {
        const start = fold(written).slice(0, 12)
        if ((await seen(ctx, foot(window.bounds))).some((line) => line.includes(start))) { await host.call('input.hotkey', { epoch: ctx.epoch, keys: ['escape'] }, { signal: ctx.signal }); await pause(150, ctx.signal) }
        written = ''
      }
      for (let i = 0; ; i++) {
        const lines = await seen(ctx)
        // Whatever the user has opened meanwhile is closed again; a screen that stays is a place without a world.
        if (i < 2 && (shows(lines, paused) || shows(lines, menu))) { await host.call('input.hotkey', { epoch: ctx.epoch, keys: ['escape'] }, { signal: ctx.signal }); await pause(400, ctx.signal); continue }
        if (shows(lines, menu)) throw new Trouble('توجد قائمة مفتوحة في ماينكرافت. ادخل إلى عالمك وأغلق القائمة، ثم قل: أكمل البناء.', 'menu')
        return
      }
    },
    /** Closes what is open in front of the world. */
    async leave(ctx: ToolContext): Promise<void> { await front(ctx); await host.call('input.hotkey', { epoch: ctx.epoch, keys: ['escape'] }, { signal: ctx.signal }); await pause(500, ctx.signal) },
    slower(): void { opening = Math.min(400, opening + 70) },
    /** A single slow moment does not slow the whole building. */
    faster(): void { opening = Math.max(first, opening - 15) },
    async write(command: string, ctx: ToolContext): Promise<void> {
      if (await front(ctx)) await chat.ready(ctx)
      written = command
      // The command key opens the chat with "/" already in it: if the first letters are lost, nobody else ever reads the rest.
      await host.call('input.hotkey', { epoch: ctx.epoch, keys: [commandKey || chatKey], fast }, { signal: ctx.signal })
      await pause(opening, ctx.signal)
      if (echoes) for (let i = 0; i < 2; i++) await host.call('input.hotkey', { epoch: ctx.epoch, keys: ['backspace'] }, { signal: ctx.signal })
      await host.call('input.type', { epoch: ctx.epoch, text: commandKey ? command : `/${command}`, fast }, { signal: ctx.signal })
    },
    async send(ctx: ToolContext): Promise<void> {
      await front(ctx)
      await host.call('input.hotkey', { epoch: ctx.epoch, keys: ['enter'], fast }, { signal: ctx.signal })
      written = ''
    }
  }
  return chat
}
export type Chat = ReturnType<typeof createChat>

export interface JavaConsoleOptions { chat: Chat; dialect: Dialect; log: string; sentences: Sentences; pace?: Pace }

export function createJavaConsole({ chat, dialect, log, sentences, pace = PACE }: JavaConsoleOptions): Console {
  const follower: LogFollower = followLog(log)
  const fits = (a: Answer, expect: Expect): boolean => expect === 'any' || (a.kind !== 'ok' && (a.kind === 'numbers') === (expect === 'numbers')) || (a.kind !== 'ok' && a.kind !== 'numbers' && a.kind !== 'filled')
  return {
    dialect,
    confirms: true,
    begin: (command, ctx) => chat.write(command, ctx),
    settle: (ctx) => chat.ready(ctx),
    async send(ctx) { follower.next(); await chat.send(ctx) },
    async hear(expect, ctx) {
      for (const until = Date.now() + pace.answer; Date.now() < until; await pause(pace.poll, ctx.signal)) {
        for (const line of follower.next()) {
          // What players write starts with their name; the game itself does not.
          if (/^<[^>]+>/.test(line)) continue
          const answer = sentences.classify(line)
          if (!fits(answer, expect)) continue
          if (answer.kind === 'unknownCommand') chat.slower()
          else chat.faster()
          return answer
        }
      }
      chat.slower()
      return null
    }
  }
}
