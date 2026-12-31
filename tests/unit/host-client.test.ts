import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { HOST_ERRORS } from '@shared/contracts'
import { createHostClient, HOST_EXTRA_ERRORS, HostError, lineSplitter, nextBackoff, type NexoraHostClient, timeoutFor } from '../../src/main/host/client'

const dir = resolve('test-results', `host-client-${process.pid}`)
const script = join(dir, 'fake-host.mjs')
/** Speaks the protocol; what a method does is chosen by the text of apps.search. */
const FAKE = `
import { createInterface } from 'node:readline'
const seen = []
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n')
let quietHalt = false
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  seen.push(method === '$/cancel' ? 'cancel:' + params.id : method + (params?.epoch !== undefined ? ':' + params.epoch : ''))
  if (method === '$/cancel') continue
  if (method === 'host.hello') send({ id, result: { version: 'fake', pid: process.pid, args: process.argv.slice(2) } })
  else if (method === 'host.halt') { if (!quietHalt) send({ id, result: { halted: true, tookMs: 0 } }) }
  else if (method === 'apps.search') {
    const q = params.query
    if (q === 'crash') process.exit(3)
    else if (q === 'silent') continue
    else if (q === 'quiet-halt') { quietHalt = true; send({ id, result: { apps: [] } }) }
    else if (q === 'error') send({ id, error: { code: -32003, message: 'gone', data: { a: 1 } } })
    else if (q === 'garbage') { process.stdout.write('not json\\n'); send({ id, result: { apps: [] } }) }
    else if (q === 'hotkey') { send({ method: 'event.hotkey', params: { name: 'emergencyStop' } }); send({ id, result: { apps: [] } }) }
    else send({ id, result: { apps: seen.map((name) => ({ appId: name, name })) } })
  } else send({ id, result: { ok: true } })
}
`
let client: NexoraHostClient
const create = () => (client = createHostClient({ exePath: process.execPath, args: [script], log: () => undefined, backoffMs: { first: 20, max: 100, stableAfter: 30_000 } }))
const seen = async () => (await client.call('apps.search', { query: 'seen' })).apps.map((a) => a.name)
const search = (query: string, opts?: { signal?: AbortSignal; timeoutMs?: number }) => client.call('apps.search', { query }, opts)
const reconnected = () => new Promise<void>((r) => { const off = client.onStatus((s) => { if (s.connected) { off(); r() } }) })

beforeAll(() => {
  mkdirSync(dir, { recursive: true })
  writeFileSync(script, FAKE)
})
afterEach(() => client?.dispose())
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('host client', () => {
  it('starts, answers, reports errors with their code', async () => {
    create()
    await expect(search('x')).rejects.toMatchObject({ code: HOST_EXTRA_ERRORS.disconnected })
    expect((await client.start()).version).toBe('fake')
    expect(client.connected).toBe(true)
    await expect(search('error')).rejects.toMatchObject({ code: HOST_ERRORS.notFound, data: { a: 1 } })
    await expect(search('garbage')).resolves.toEqual({ apps: [] })
  })

  it('gives up after the timeout and on abort, and tells the host', async () => {
    create()
    await client.start()
    await expect(search('silent', { timeoutMs: 50 })).rejects.toMatchObject({ code: HOST_ERRORS.timeout })
    const aborter = new AbortController()
    const waiting = search('silent', { signal: aborter.signal })
    aborter.abort()
    await expect(waiting).rejects.toMatchObject({ code: HOST_EXTRA_ERRORS.cancelled })
    await expect(search('x', { signal: aborter.signal })).rejects.toBeInstanceOf(HostError)
    expect((await seen()).filter((s) => s.startsWith('cancel:'))).toHaveLength(2)
  })

  it('after a crash: pending calls reject, nothing is replayed, the epoch is restored first', async () => {
    create()
    await client.start()
    await client.call('host.setEpoch', { epoch: 7 })
    const back = reconnected()
    const typing = client.call('input.type', { epoch: 7, text: 'x' }).catch((e: HostError) => e.code)
    await expect(search('crash')).rejects.toMatchObject({ code: HOST_EXTRA_ERRORS.disconnected })
    await typing
    expect(client.connected).toBe(false)
    await back
    expect(await seen()).toEqual(['host.hello', 'host.setEpoch:7', 'apps.search'])
    expect((client.hello as unknown as { args: string[] }).args).toEqual(['--owner', String(process.pid), '--recover'])
  })

  it.each(['call', 'hotkey'])('stays halted across a crash (%s)', async (how) => {
    create()
    await client.start()
    if (how === 'call') await client.call('host.halt', { epoch: 3, reason: 'test' })
    else await search('hotkey')
    const back = reconnected()
    await search('crash').catch(() => undefined)
    await back
    expect((await seen())[1]).toBe(how === 'call' ? 'host.halt:3' : 'host.halt:0')
  })

  it('a halt that is not confirmed terminates the host', async () => {
    create()
    await client.start()
    await search('quiet-halt')
    const back = reconnected()
    await expect(client.call('host.halt', { epoch: 4, reason: 'test' })).rejects.toBeInstanceOf(HostError)
    await back
    expect((await seen())[1]).toBe('host.halt:4')
  })

  it('dispose ends the process and stops restarting', async () => {
    create()
    const { pid } = await client.start()
    await client.dispose()
    expect(() => process.kill(pid, 0)).toThrow()
    await expect(client.start()).rejects.toThrow()
  })
})

it('a letter cut between two chunks stays whole', () => {
  const lines: string[] = []
  const feed = lineSplitter((l) => lines.push(l))
  const bytes = Buffer.from('مرحبا\r\n\nعالم\nrest', 'utf8')
  for (const b of bytes) feed(Buffer.from([b]))
  expect(lines).toEqual(['مرحبا', 'عالم'])
})

it('backoff grows, is capped, and starts over after a stable run', () => {
  const b = { first: 250, max: 1000, stableAfter: 30_000 }
  expect([nextBackoff(0, 0, b), nextBackoff(250, 10, b), nextBackoff(1000, 10, b), nextBackoff(1000, 40_000, b)]).toEqual([250, 500, 1000, 250])
})

it('long texts get the time they need', () => {
  expect(timeoutFor('input.type', { text: 'x'.repeat(20_000) })).toBeGreaterThan(60_000)
  expect(timeoutFor('host.halt', {})).toBe(500)
})
