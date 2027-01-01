/**
 * A stand-in for the game: a world in memory that understands the commands the engine writes, checks every block and state
 * against what the real versions list, and answers the way the real game does. It plays the part of NexoraHost too: a key opens
 * the chat a moment later, letters typed too early are lost, and answers go to a log file like latest.log.
 */
import { createCipheriv, createDecipheriv, createECDH, createHash, randomBytes, type Cipheriv, type Decipheriv } from 'node:crypto'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import type { HostClient, HostNotification, WindowInfo } from '../../src/shared/contracts'
import { HOST_ERRORS } from '../../src/shared/contracts'
import { HostError } from '../../src/main/host/client'
import blocks from './minecraft-blocks.json'

type Listing = { P: Record<string, string[]>[]; B: Record<string, number> }
const JAVA = blocks.java as unknown as Record<string, Listing>
const BEDROCK = blocks.bedrock as unknown as { P: Record<string, (string | number | boolean)[]>; B: Record<string, string[]> }

/** null, or what is wrong with a block the way Java writes it. */
export function javaFault(text: string, version: string): string | null {
  const [, id, props] = /^([a-z0-9_]+)(?:\[(.*)\])?$/.exec(text) ?? []
  const listing = JAVA[version]!
  if (!id || listing.B[id] === undefined) return `Unknown block type 'minecraft:${id ?? text}'`
  const known = listing.P[listing.B[id]!]!
  for (const pair of props ? props.split(',') : []) {
    const [k, v] = pair.split('=') as [string, string]
    if (!known[k]) return `Block minecraft:${id} does not have property '${k}'`
    if (!known[k].includes(v)) return `Block minecraft:${id} does not accept '${v}' for ${k} property`
  }
  return null
}
export function bedrockFault(text: string): string | null {
  const [, id, props] = /^([a-z0-9_]+)(?: \[(.*)\])?$/.exec(text) ?? []
  const known = id ? BEDROCK.B[id] : undefined
  if (!known) return `Syntax error: Unexpected "${id ?? text}": at "fill >>${text}<<"`
  for (const pair of props ? props.split(',') : []) {
    const [k, raw] = pair.split('=') as [string, string]
    const name = JSON.parse(k) as string
    if (!known.includes(name)) return `Syntax error: Unexpected "${name}"`
    if (!BEDROCK.P[name]!.map(String).includes(String(JSON.parse(raw)))) return `Syntax error: Unexpected "${raw}"`
  }
  return null
}

const REPLACEABLE = /^(air|water|short_grass|tall_grass|grass|fern|snow|vine)$/
export class StandInWorld {
  readonly blocks = new Map<string, string>()
  readonly commands: string[] = []
  readonly public: string[] = []
  cheats = true
  dimension = 'minecraft:overworld'
  player = { x: 0.5, y: 64, z: 0.5, yaw: 180 }
  /** Height of the first free block. */
  ground = (_x: number, _z: number): number => 64
  limit = 32768
  /** Ids this game does not know although its version should. */
  missing = new Set<string>()
  markers = 0
  constructor(readonly version: string, readonly bedrock = false) {}

  at(x: number, y: number, z: number): string { return this.blocks.get(`${x} ${y} ${z}`) ?? (y < this.ground(x, z) ? 'dirt' : 'air') }
  /** The answer in chat, and whether it is an error (which gets a second line). */
  run(command: string): { text: string; error?: boolean; count?: number } {
    this.commands.push(command)
    const unknown = { text: this.version === '26.4' ? 'Unknown or incomplete command. See below for error' : 'Unknown or incomplete command, see below for error', error: true }
    if (!this.cheats && !/^(help|list)\b/.test(command)) return this.bedrock ? { text: "Cheats aren't enabled in this world.", error: true } : unknown
    if (command.length > (this.bedrock ? 512 : 256)) return { text: 'too long', error: true }
    if (/^data get entity @s Pos$/.test(command)) return { text: `Player has the following entity data: [${[this.player.x, this.player.y, this.player.z].map((v) => `${v}d`).join(', ')}]` }
    if (/^data get entity @s Rotation$/.test(command)) return { text: `Player has the following entity data: [${this.player.yaw}f, 12.5f]` }
    if (/^data get entity @s Dimension$/.test(command)) return { text: `Player has the following entity data: "${this.dimension}"` }
    const over = /^execute positioned (-?\d+) (-?\d+) (-?\d+) positioned over motion_blocking_no_leaves summon marker run data get entity @s Pos$/.exec(command)
    if (over) { this.markers++; const [x, z] = [Number(over[1]), Number(over[3])]; let y = 200; while (y > -60 && this.at(x, y - 1, z) === 'air') y--; return { text: `Marker has the following entity data: [${x}.0d, ${y}.0d, ${z}.0d]` } }
    if (/^kill @e\[type=marker,x=-?[\d.]+,y=-?[\d.]+,z=-?[\d.]+,distance=\.\.0\.1,limit=1\]$/.test(command)) { this.markers--; return { text: 'Killed Marker' } }
    const fill = /^(?:execute in ([a-z_:]+) run )?fill ((?:-?\d+ ){6})(\S+?(?: \[.*?\])?)(?: (keep|replace (\S+)))$/.exec(command)
    if (fill) return this.fill(fill[2]!.trim().split(' ').map(Number), fill[3]!, fill[5] ?? 'keep')
    if (/^(time|weather|gamemode|give|tp) /.test(command)) return { text: 'Set the time to 1000' }
    return unknown
  }
  private fill(at: number[], block: string, over: string): { text: string; error?: boolean; count?: number } {
    const id = /^[a-z0-9_]+/.exec(block)?.[0] ?? ''
    const fault = this.missing.has(id) ? (this.bedrock ? `Syntax error: Unexpected "${id}"` : `Unknown block type 'minecraft:${id}'`) : this.bedrock ? bedrockFault(block) : javaFault(block, this.version)
    if (fault) return { text: fault, error: true }
    const [x1, y1, z1, x2, y2, z2] = at as [number, number, number, number, number, number]
    if (x1 > x2 || y1 > y2 || z1 > z2) return { text: 'corners in the wrong order', error: true }
    const volume = (x2 - x1 + 1) * (y2 - y1 + 1) * (z2 - z1 + 1)
    if (volume > this.limit) return { text: `Too many blocks in the specified area (maximum ${this.limit}, specified ${volume})`, error: true }
    let count = 0
    for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) {
      const now = this.at(x, y, z)
      const nowId = /^[a-z0-9_]+/.exec(now)![0]
      const fits = over === 'keep' ? nowId === 'air' : over === '#replaceable' ? REPLACEABLE.test(nowId) : over === '#small_flowers' ? /^(poppy|dandelion|cornflower|oxeye_daisy|allium|azure_bluet|\w+_tulip)$/.test(nowId) : nowId === over
      if (!fits || now === block) continue
      this.blocks.set(`${x} ${y} ${z}`, block)
      count++
    }
    if (this.bedrock) return count ? { text: `${count} blocks filled`, count } : { text: 'No blocks filled', error: true }
    return count ? { text: `Successfully filled ${count} block(s)`, count } : { text: 'No blocks were filled', error: true }
  }
}

export interface StandInOptions { dir: string; world: StandInWorld; title?: string; opensAfterMs?: number; answersAfterMs?: number; screen?: () => string[]; onSent?(command: string, n: number): void }

/** A HostClient whose keyboard ends in the stand-in world. */
export function standInHost({ dir, world, title = 'Minecraft 26.4 - Singleplayer', opensAfterMs = 0, answersAfterMs = 0, screen = () => [], onSent }: StandInOptions) {
  mkdirSync(join(dir, 'logs'), { recursive: true })
  const log = join(dir, 'logs', 'latest.log')
  writeFileSync(log, `[18:00:00] [main/INFO]: ModLauncher running: args [--version, ${world.version}, --gameDir, x]\r\n[18:00:01] [Server thread/INFO]: Starting integrated minecraft server version ${world.version}\r\n[18:00:02] [Server thread/INFO]: Preparing level "New World"\r\n`)
  const window: WindowInfo = { windowId: 'w1', title, processName: world.bedrock ? 'Minecraft.Windows' : 'javaw', pid: 4242, bounds: { x: 0, y: 0, width: 1600, height: 900 }, active: true, minimized: false }
  const state = { front: true, epoch: 1, halted: false, openAt: Infinity, buffer: '', sent: 0, loseNext: 0, silent: 0 }
  const listeners = new Set<(n: HostNotification) => void>()
  const on: { sent?: (command: string, n: number) => void } = { ...(onSent && { sent: onSent }) }
  const calls: string[] = []
  const chat = (text: string, error = false): void => appendFileSync(log, `[18:00:03] [Render thread/INFO]: [System] [CHAT] ${text}\r\n${error ? `[18:00:03] [Render thread/INFO]: [System] [CHAT] ...fill 1 2 3<--[HERE]\r\n` : ''}`)
  const enter = (): void => {
    const text = state.buffer
    const open = state.openAt <= Date.now()
    state.buffer = ''; state.openAt = Infinity
    if (!open) return
    if (!text.startsWith('/')) { world.public.push(text); return }
    state.sent++
    on.sent?.(text.slice(1), state.sent)
    if (state.silent > 0) { state.silent--; return }
    const { text: answer, error } = world.run(text.slice(1))
    if (answersAfterMs) setTimeout(() => chat(answer, error), answersAfterMs)
    else chat(answer, error)
  }
  const host = {
    connected: true,
    onNotification(fn: (n: HostNotification) => void) { listeners.add(fn); return () => listeners.delete(fn) },
    async call(method: string, params: Record<string, unknown>, o?: { signal?: AbortSignal }): Promise<unknown> {
      calls.push(method)
      if (o?.signal?.aborted) throw new DOMException('stopped', 'AbortError')
      if (!method.startsWith('host.') && 'epoch' in params && ((params.epoch as number) < state.epoch || state.halted)) throw new HostError(HOST_ERRORS.halted, 'halted')
      switch (method) {
        case 'host.halt': state.halted = true; state.epoch = Math.max(state.epoch, params.epoch as number); return {}
        case 'host.setEpoch': state.epoch = Math.max(state.epoch, params.epoch as number); return {}
        case 'host.resume': state.halted = false; return {}
        case 'windows.list': return { windows: [{ ...window, active: state.front }] }
        case 'windows.active': return { window: state.front ? window : { ...window, pid: 1, processName: 'notepad', windowId: 'n' } }
        case 'windows.focus': state.front = true; return { focused: true }
        case 'screen.ocr': return { lines: screen().map((text) => ({ text, bounds: window.bounds, language: 'en' })) }
        case 'input.hotkey': {
          const key = (params.keys as string[])[0]
          if (key === 'enter') enter()
          else if (key === 'escape') { state.buffer = ''; state.openAt = Infinity }
          else if (key === '/') { state.openAt = Date.now() + opensAfterMs; state.buffer = '/' }
          else if (key === 't') { state.openAt = Date.now() + opensAfterMs; state.buffer = '' }
          return { ok: true }
        }
        case 'input.type': {
          let text = params.text as string
          if (state.loseNext > 0) { state.loseNext--; text = text.slice(3) }
          if (Date.now() >= state.openAt) state.buffer += text
          return { typed: text.length }
        }
      }
      throw new Error(`the stand-in has no ${method}`)
    }
  } as unknown as HostClient
  return { host, state, on, calls, log, window, chat, write: (line: string) => appendFileSync(log, `${line}\r\n`), notify: (n: HostNotification) => listeners.forEach((fn) => fn(n)), type: { enter } }
}

/** The side of Bedrock that a "/connect" opens: it asks for the connection, runs what arrives and answers each command. */
export function bedrockConnects(address: string, world: StandInWorld, o: { encryptionOnly?: boolean } = {}): Promise<Duplex> {
  const url = new URL(`http://${address}`)
  return new Promise((resolve, reject) => {
    const req = request({ host: url.hostname, port: url.port, path: url.pathname, headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': randomBytes(16).toString('base64'), 'sec-websocket-protocol': 'com.microsoft.minecraft.wsencrypt' } })
    req.on('error', reject)
    req.on('response', (r) => reject(new Error(`refused: ${r.statusCode}`)))
    req.on('upgrade', (_, socket: Duplex, head: Buffer) => {
      if (head.length) socket.unshift(head)
      let secret: { read: Decipheriv; write: Cipheriv } | null = null
      const send = (text: string): void => {
        const data = secret ? secret.write.update(text, 'utf8') : Buffer.from(text)
        const mask = randomBytes(4)
        const head = data.length < 126 ? Buffer.from([0x82, 0x80 | data.length]) : Buffer.from([0x82, 0x80 | 126, data.length >> 8, data.length & 255])
        socket.write(Buffer.concat([head, mask, Buffer.from(data.map((b, i) => b ^ mask[i % 4]!))]))
      }
      let buffer = Buffer.alloc(0)
      socket.on('error', () => undefined)
      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk])
        while (buffer.length >= 2) {
          let [length, at] = [buffer[1]! & 127, 2]
          if (length === 126) { if (buffer.length < 4) return; length = buffer.readUInt16BE(2); at = 4 }
          if (buffer.length < at + length) return
          const data = buffer.subarray(at, at + length)
          buffer = buffer.subarray(at + length)
          const { header, body } = JSON.parse((secret ? secret.read.update(data) : data).toString('utf8')) as { header: { requestId: string }; body: { commandLine: string } }
          const reply = (b: object, purpose = 'commandResponse'): void => send(JSON.stringify({ header: { requestId: header.requestId, messagePurpose: purpose }, body: b }))
          const key = /^enableencryption "([^"]+)" "([^"]+)" cfb8$/.exec(body.commandLine)
          if (key) {
            const own = createECDH('secp384r1')
            const mine = own.generateKeys()
            const spki = Buffer.from(key[1]!, 'base64')
            const shared = createHash('sha256').update(Buffer.from(key[2]!, 'base64')).update(own.computeSecret(spki.subarray(spki.length - 97))).digest()
            reply({ publicKey: Buffer.concat([spki.subarray(0, spki.length - 97), mine]).toString('base64'), statusCode: 0 }, 'ws:encrypt')
            secret = { read: createDecipheriv('aes-256-cfb8', shared, shared.subarray(0, 16)), write: createCipheriv('aes-256-cfb8', shared, shared.subarray(0, 16)) }
            continue
          }
          if (o.encryptionOnly && !secret) { reply({ statusCode: -2147483648, statusMessage: 'Encryption is required' }, 'error'); continue }
          reply(bedrockAnswer(body.commandLine, world))
        }
      })
      resolve(socket)
    })
    req.end()
  })
}
function bedrockAnswer(command: string, world: StandInWorld): object {
  const bad = -2147483648
  if (!world.cheats) return { statusCode: bad, statusMessage: "Cheats aren't enabled in this world." }
  const { x, y, z, yaw } = world.player
  if (command === 'querytarget @s') return { statusCode: 0, statusMessage: 'Target data: []', details: JSON.stringify([{ dimension: 0, position: { x, y: y + 1.62, z }, yRot: yaw }]) }
  const test = /^testforblock (-?\d+) (-?\d+) (-?\d+) air$/.exec(command)
  if (test) {
    const id = world.at(Number(test[1]), Number(test[2]), Number(test[3]))
    return id === 'air' ? { statusCode: 0, statusMessage: 'Successfully found the block' } : { statusCode: bad, statusMessage: `The block at ${test.slice(1).join(',')} is ${id} (expected: Air).` }
  }
  const { text, error, count } = world.run(command)
  return { statusCode: error ? bad : 0, statusMessage: text, ...(count !== undefined && { fillCount: count }) }
}
