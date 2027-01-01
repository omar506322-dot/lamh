import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { book, resetBook } from '../../src/main/minecraft/encyclopedia'
import { createCloudBook, FIRST_LOOK, RETRY, SOURCE } from '../../src/main/minecraft/encyclopedia/cloud'

const newer = readFileSync('encyclopedia/minecraft.txt', 'utf8').replace(/^rev \d+/m, 'rev 50')
let dir = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'lamh-book-')) })
afterEach(() => { vi.useRealTimers(); resetBook(); rmSync(dir, { recursive: true, force: true }) })
const make = (answer: () => Response | Promise<Response>, auto = true) => {
  const get = vi.fn(async (..._: Parameters<typeof fetch>) => answer())
  const file = join(dir, 'encyclopedia', 'minecraft.txt')
  return { get, file, cloud: createCloudBook({ file, auto: () => auto, log: () => undefined, fetch: get as typeof fetch }) }
}

it('takes a newer copy, keeps it, and uses it at the next start', async () => {
  const t = make(() => new Response(newer))
  expect(await t.cloud.look()).toBe(true)
  expect(book().rev).toBe(50)
  expect(readFileSync(t.file, 'utf8')).toBe(newer)
  resetBook()
  expect(book().rev).not.toBe(50)
  await t.cloud.load()
  expect(book().rev).toBe(50)
  t.cloud.dispose()
})
it('asks without a word about the user', async () => {
  const t = make(() => new Response(newer))
  await t.cloud.look()
  const [url, init] = t.get.mock.calls[0]!
  expect(url).toBe(SOURCE)
  expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' })
  expect(init).not.toHaveProperty('headers')
})
it('a page that is missing, too large or unreachable changes nothing', async () => {
  for (const answer of [() => new Response('no', { status: 404 }), () => new Response('x'.repeat(2_100_000)), () => Promise.reject(new Error('offline'))]) {
    const t = make(answer)
    expect(await t.cloud.look()).toBe(false)
    expect(book().rev).not.toBe(50)
  }
})
it('a damaged kept copy is passed over', async () => {
  const t = make(() => new Response(newer))
  await t.cloud.look()
  writeFileSync(t.file, newer.slice(0, 500))
  resetBook()
  await t.cloud.load()
  expect(book().entries.size).toBeGreaterThan(500)
})
it('looks a little after the start, again soon without a connection, and not at all when updates are off', async () => {
  vi.useFakeTimers()
  const t = make(() => Promise.reject(new Error('offline')))
  t.cloud.start()
  await vi.advanceTimersByTimeAsync(FIRST_LOOK + 10)
  expect(t.get).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(RETRY + 10)
  expect(t.get).toHaveBeenCalledTimes(2)
  t.cloud.dispose()
  const off = make(() => new Response(newer), false)
  off.cloud.start()
  await vi.advanceTimersByTimeAsync(FIRST_LOOK + 10)
  expect(off.get).not.toHaveBeenCalled()
  off.cloud.dispose()
})
