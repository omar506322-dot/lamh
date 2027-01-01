import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BusEvents } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { createRuntimeInstaller, type Asset } from '../../src/main/runtime'

const body = Buffer.from(Array.from({ length: 300_000 }, (_, i) => i % 251))
const sha256 = createHash('sha256').update(body).digest('hex')
let dir: string
let server: Server
let base: string
let ranges: (string | undefined)[]
let cut: number
/** How many connections in a row break after a few bytes. */
let weak: number

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'lamh-runtime-'))
  ranges = []
  cut = 0
  weak = 0
  server = createServer((req, res) => {
    ranges.push(req.headers.range)
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0)
    if (from >= body.length) return void res.writeHead(416).end()
    res.writeHead(from ? 206 : 200, { 'content-length': body.length - from })
    if (weak) {
      weak--
      return void res.write(body.subarray(from, from + 20_000), () => setTimeout(() => res.destroy(), 20))
    }
    if (!cut) return void res.end(body.subarray(from))
    const stop = cut
    cut = 0
    res.write(body.subarray(from, stop), () => setTimeout(() => res.destroy(), 60))
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
})
afterEach(() => { server.close(); rmSync(dir, { recursive: true, force: true }) })

const asset = (id: string, more: Partial<Asset> = {}): Asset => ({ id, group: 'hearing', url: `${base}/${id}.bin`, sha256, bytes: body.length, file: `models/${id}.bin`, ...more })
function setup(assets: Asset[], nvidia = true) {
  const bus = createBus()
  const events: BusEvents['runtimeInstall'][] = []
  bus.on('runtimeInstall', (e) => events.push(e))
  return { runtime: createRuntimeInstaller(dir, bus, () => nvidia, assets, 2), events }
}

describe('fetching the local engines', () => {
  it('fetches only the asked group, and only what fits the graphics card', async () => {
    const { runtime, events } = setup([asset('a'), asset('b', { requires: 'no-nvidia' }), asset('c', { group: 'brain' })])
    expect(runtime.ready('hearing')).toBe(false)
    await Promise.all([runtime.install('hearing'), runtime.install('hearing')])
    expect(readFileSync(join(dir, 'models/a.bin')).equals(body)).toBe(true)
    expect([runtime.ready('hearing'), runtime.ready('brain'), existsSync(join(dir, 'models/b.bin'))]).toEqual([true, false, false])
    expect(ranges).toHaveLength(1)
    expect(events.at(-1)).toMatchObject({ id: 'a', group: 'hearing', phase: 'done' })
  })
  it('continues where a broken connection stopped', async () => {
    cut = 120_000
    const { runtime } = setup([asset('a')])
    await runtime.install('hearing')
    expect(ranges[0]).toBeUndefined()
    expect(Number(/\d+/.exec(ranges[1]!)![0])).toBeGreaterThan(0)
    expect(readFileSync(join(dir, 'models/a.bin')).equals(body)).toBe(true)
  })
  it('gets there on a connection that breaks ten times, as long as something arrives each time', async () => {
    weak = 10
    const { runtime, events } = setup([asset('a')])
    await runtime.install('hearing')
    expect(ranges).toHaveLength(11)
    expect(readFileSync(join(dir, 'models/a.bin')).equals(body)).toBe(true)
    expect(events.some((e) => e.phase === 'failed')).toBe(false)
  })
  it('accepts a file that was complete but never moved into place', async () => {
    mkdirSync(join(dir, '.download'), { recursive: true })
    writeFileSync(join(dir, '.download/a.bin'), body)
    await setup([asset('a')]).runtime.install('hearing')
    expect(readFileSync(join(dir, 'models/a.bin')).equals(body)).toBe(true)
  })
  it('refuses a file whose fingerprint is wrong and says so', async () => {
    const { runtime, events } = setup([asset('a', { sha256: '0'.repeat(64) })])
    await expect(runtime.install('hearing')).rejects.toThrow('غير مطابقة')
    expect([runtime.ready('hearing'), existsSync(join(dir, 'models/a.bin')), existsSync(join(dir, '.download/a.bin'))]).toEqual([false, false, false])
    expect(events.at(-1)).toMatchObject({ phase: 'failed', group: 'hearing' })
  })
  it('fetches an engine again when an update of the app brings a newer one', async () => {
    mkdirSync(join(dir, '.installed'), { recursive: true })
    writeFileSync(join(dir, '.installed/a'), 'f'.repeat(64))
    const { runtime } = setup([asset('a')])
    expect(runtime.ready('hearing')).toBe(false)
    await runtime.install('hearing')
    expect(runtime.ready('hearing')).toBe(true)
  })
  it('refuses to fill the disk', async () => {
    await expect(setup([asset('a', { bytes: 1e15 })]).runtime.install('hearing')).rejects.toThrow('المساحة')
    expect(ranges).toHaveLength(0)
  })
})
