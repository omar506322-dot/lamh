/**
 * Bedrock says nothing in a log. It can, however, open a connection of its own to a program on the same PC ("/connect"), through
 * which commands are run and answered. The connection is offered on 127.0.0.1 only, under a random address, and the user
 * accepts it inside the game. Without it, commands are typed and nothing is claimed about their result.
 */
import { createCipheriv, createDecipheriv, createECDH, createHash, randomBytes, randomUUID, type Cipheriv, type Decipheriv } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import type { ToolContext } from '@shared/contracts'
import type { Dialect } from './compile'
import type { Chat, Console } from './hands'
import { pause, Trouble } from './hands'
import type { Answer } from './log'

const PROTOCOL = 'com.microsoft.minecraft.wsencrypt'
/** What stands before the 97 bytes of a P-384 point in its standard (SPKI) form. */
const SPKI = Buffer.from('3076301006072a8648ce3d020106052b81040022036200', 'hex')
const LIMIT = 4_000_000

export interface Reply { statusCode?: number; statusMessage?: string; details?: string; publicKey?: string; fillCount?: number }

/** Just enough of a WebSocket server for one game. */
export function createGameLink() {
  const path = `/${randomBytes(12).toString('hex')}`
  let server: Server | null = null
  let socket: Duplex | null = null
  let cipher: Cipheriv | null = null
  let decipher: Decipheriv | null = null
  let encrypted = false
  const waiting = new Map<string, (r: Reply | null) => void>()
  const arrivals = new Set<() => void>()

  const frame = (opcode: number, data: Buffer): Buffer => {
    const head = data.length < 126 ? Buffer.from([0x80 | opcode, data.length]) : data.length < 65536 ? Buffer.from([0x80 | opcode, 126, data.length >> 8, data.length & 255]) : (() => { const h = Buffer.alloc(10); h[0] = 0x80 | opcode; h[1] = 127; h.writeBigUInt64BE(BigInt(data.length), 2); return h })()
    return Buffer.concat([head, data])
  }
  const send = (message: object): void => {
    const text = JSON.stringify(message)
    socket?.write(cipher ? frame(2, cipher.update(text, 'utf8')) : frame(1, Buffer.from(text)))
  }
  const lost = (): void => {
    socket = null; cipher = null; decipher = null; encrypted = false
    for (const done of waiting.values()) done(null)
    waiting.clear()
  }
  const receive = (data: Buffer): void => {
    if (decipher && !encrypted && data[0] !== 0x7b) encrypted = true
    const text = encrypted && decipher ? decipher.update(data).toString('utf8') : data.toString('utf8')
    try {
      const { header, body } = JSON.parse(text) as { header?: { requestId?: string }; body?: Reply }
      const done = header?.requestId && waiting.get(header.requestId)
      if (done) { waiting.delete(header.requestId!); done(body ?? {}) }
    } catch { /* not a message of this protocol */ }
  }
  const accept = (s: Duplex): void => {
    if (socket) { s.destroy(); return }
    socket = s
    let buffer = Buffer.alloc(0)
    let parts: Buffer[] = []
    s.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk])
      if (buffer.length > LIMIT) return void s.destroy()
      while (buffer.length >= 2) {
        const opcode = buffer[0]! & 15
        let length = buffer[1]! & 127
        let at = 2
        if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); at = 4 }
        else if (length === 127) { if (buffer.length < 10) return; length = Number(buffer.readBigUInt64BE(2)); at = 10 }
        // A client always masks what it sends.
        if (!(buffer[1]! & 128) || length > LIMIT) return void s.destroy()
        if (buffer.length < at + 4 + length) return
        const mask = buffer.subarray(at, at + 4)
        const data = Buffer.from(buffer.subarray(at + 4, at + 4 + length))
        for (let i = 0; i < data.length; i++) data[i]! ^= mask[i % 4]!
        const last = (buffer[0]! & 128) !== 0
        buffer = buffer.subarray(at + 4 + length)
        if (opcode === 8) { s.end(frame(8, data.subarray(0, 2))); return }
        if (opcode === 9) s.write(frame(10, data))
        else if (opcode < 3) { parts.push(data); if (last) { receive(Buffer.concat(parts)); parts = [] } }
      }
    })
    s.on('close', () => { if (socket === s) lost() })
    s.on('error', () => s.destroy())
    for (const arrived of arrivals) arrived()
  }

  const request = (messagePurpose: string, body: object, signal: AbortSignal, timeoutMs: number): Promise<Reply | null> => {
    if (!socket) return Promise.resolve(null)
    const requestId = randomUUID()
    return new Promise((resolve, reject) => {
      const finish = (r: Reply | null): void => { clearTimeout(timer); signal.removeEventListener('abort', stop); waiting.delete(requestId); resolve(r) }
      const stop = (): void => { clearTimeout(timer); waiting.delete(requestId); reject(new DOMException('stopped', 'AbortError')) }
      const timer = setTimeout(() => finish(null), timeoutMs)
      if (signal.aborted) return stop()
      signal.addEventListener('abort', stop, { once: true })
      waiting.set(requestId, finish)
      send({ header: { version: 1, requestId, messageType: 'commandRequest', messagePurpose }, body })
    })
  }
  const command = (commandLine: string, signal: AbortSignal, timeoutMs = 5000): Promise<Reply | null> => request('commandRequest', { version: 1, commandLine, origin: { type: 'player' } }, signal, timeoutMs)

  /** Only needed when the game is set to accept nothing else. */
  async function encrypt(signal: AbortSignal): Promise<boolean> {
    const own = createECDH('secp384r1')
    const key = Buffer.concat([SPKI, own.generateKeys()]).toString('base64')
    const salt = randomBytes(16)
    const answer = await command(`enableencryption "${key}" "${salt.toString('base64')}" cfb8`, signal)
    if (!answer?.publicKey) return false
    const secret = createHash('sha256').update(salt).update(own.computeSecret(Buffer.from(answer.publicKey, 'base64').subarray(SPKI.length))).digest()
    cipher = createCipheriv('aes-256-cfb8', secret, secret.subarray(0, 16)).setAutoPadding(false)
    decipher = createDecipheriv('aes-256-cfb8', secret, secret.subarray(0, 16)).setAutoPadding(false)
    return true
  }

  return {
    get connected(): boolean { return socket !== null },
    command,
    encrypt,
    /** The address the game is told to connect to. */
    async listen(): Promise<string> {
      if (!server) {
        const s = createServer((_, res) => { res.writeHead(404).end() })
        s.on('upgrade', (req, raw: Duplex) => {
          const key = req.headers['sec-websocket-key']
          // Web pages always name their origin; the game does not. And nobody else knows the path.
          if (req.url !== path || !key || req.headers.origin) return void raw.destroy()
          const accepted = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
          const offered = String(req.headers['sec-websocket-protocol'] ?? '').split(',').map((p) => p.trim()).includes(PROTOCOL)
          raw.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accepted}\r\n${offered ? `Sec-WebSocket-Protocol: ${PROTOCOL}\r\n` : ''}\r\n`)
          accept(raw)
        })
        await new Promise<void>((resolve, reject) => { s.once('error', reject); s.listen(0, '127.0.0.1', resolve) })
        s.unref()
        server = s
      }
      return `127.0.0.1:${(server.address() as AddressInfo).port}${path}`
    },
    async arrived(ms: number, signal: AbortSignal): Promise<boolean> {
      if (socket) return true
      return new Promise((resolve, reject) => {
        const end = (ok: boolean): void => { clearTimeout(timer); arrivals.delete(here); signal.removeEventListener('abort', stop); resolve(ok) }
        const here = (): void => end(true)
        const stop = (): void => { clearTimeout(timer); arrivals.delete(here); reject(new DOMException('stopped', 'AbortError')) }
        const timer = setTimeout(() => end(false), ms)
        arrivals.add(here)
        signal.addEventListener('abort', stop, { once: true })
      })
    },
    close(): void { socket?.destroy(); lost(); server?.close(); server = null }
  }
}
export type GameLink = ReturnType<typeof createGameLink>

export const CHEATS_BEDROCK = 'خيار الغش معطّل في هذا العالم، ولا تقبل ماينكرافت أوامر البناء من دونه. افتح Game من الإعدادات ثم فعّل Cheats، وبعدها قل: أكمل البناء.'

export function readReply(r: Reply): Answer {
  const text = r.statusMessage ?? ''
  if (/cheats/i.test(text)) return { kind: 'unknownCommand', text }
  if (r.statusCode === 0 || r.statusCode === undefined) {
    const count = r.fillCount ?? Number(/\d+/.exec(text)?.[0] ?? NaN)
    return Number.isFinite(count) && /fill|^\D*\d+ \D*$/i.test(text) ? { kind: 'filled', count, text } : { kind: 'ok', text }
  }
  const bad = /Unexpected "([^"]+)"/i.exec(text)
  if (/syntax/i.test(text)) return { kind: 'badBlock', id: bad?.[1] ?? '', text }
  if (/too many blocks/i.test(text)) return { kind: 'tooBig', text }
  if (/outside|out of (this )?world|not loaded|cannot place/i.test(text)) return { kind: 'unloaded', text }
  if (/unknown command/i.test(text)) return { kind: 'unknownCommand', text }
  return { kind: 'none', text }
}

/** Runs commands through the connection. The pause keeps the building visible: without it a house is there in one blink. */
export function createLinkConsole(link: GameLink, dialect: Dialect, paceMs: number): Console {
  let next = ''
  let sent: Promise<Reply | null> = Promise.resolve(null)
  return {
    dialect,
    confirms: true,
    begin: async (command) => { next = command },
    send: async (ctx) => { sent = link.command(next, ctx.signal); sent.catch(() => undefined) },
    async hear(_, ctx) {
      const reply = await sent
      if (!reply) { if (!link.connected) throw new Trouble('انقطع الاتصال بماينكرافت. قل: أكمل البناء، وسأعيد الاتصال.', 'silent'); return null }
      await pause(paceMs, ctx.signal)
      return readReply(reply)
    }
  }
}

const CLOSING_MS = 450

/** Typing without hearing: every command counts as sent, none as confirmed. */
export function createTypedConsole(chat: Chat, dialect: Dialect): Console {
  let sent = 0
  return {
    dialect,
    confirms: false,
    begin: (command, ctx) => chat.write(command, ctx),
    // Measured in 1.26.71: until the chat has faded away (between 350 and 450 ms) the key that opens it does nothing.
    async send(ctx) { await chat.send(ctx); await pause(CLOSING_MS, ctx.signal) },
    async reads(what, ctx) { await pause(150, ctx.signal); return (await chat.seen(ctx)).some((line) => what.test(line)) },
    async hear(_, ctx) {
      // The screen is all there is to hear with. Looking once in a while is enough to notice that nothing works.
      if (++sent % 20 !== 3) return null
      const wrong = (await chat.seen(ctx)).filter((line) => /no targets match|cheats aren.?t enabled|unknown command|syntax error/i.test(line))
      if (wrong.length < 2) return null
      throw /cheats/i.test(wrong[0]!) ? new Trouble(CHEATS_BEDROCK, 'cheats') : new Trouble(`ترفض ماينكرافت الأوامر: «${wrong.at(-1)!}». توقفت كي لا أملأ الدردشة.`, 'silent')
    }
  }
}

/** Offers the connection and waits for the user to accept it in the game. */
export async function connectBedrock(link: GameLink, chat: Chat, ctx: ToolContext, tell: (text: string) => void, waitMs = 25_000): Promise<boolean> {
  if (!link.connected) {
    const address = await link.listen()
    tell('اضغط «I trust this server» في اللعبة: هذا أنا، من جهازك نفسه. بهذا أبني أسرع بكثير وأعرف نتيجة كل أمر.')
    await chat.write(`connect ${address}`, ctx)
    await chat.send(ctx)
    let asked = false
    for (const until = Date.now() + waitMs; !(await link.arrived(700, ctx.signal)); ) {
      const lines = await chat.seen(ctx)
      if (lines.some((line) => /cheats aren.?t enabled/i.test(line))) throw new Trouble(CHEATS_BEDROCK, 'cheats')
      const open = lines.some((line) => /trust this server/i.test(line))
      // Gone without a connection: the user said no.
      if (asked && !open && !(await link.arrived(1500, ctx.signal))) return false
      asked ||= open
      if (Date.now() < until) continue
      // Nobody answered. The next Enter must not press "I trust this server" in the user's name.
      if (open) await chat.leave(ctx)
      return false
    }
  }
  const hello = await link.command('querytarget @s', ctx.signal, 3000)
  if (hello && !/encrypt/i.test(hello.statusMessage ?? '')) return true
  return link.encrypt(ctx.signal)
}
