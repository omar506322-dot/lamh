import { settingsSchema, type Task } from '@shared/contracts'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMemory, createStore } from '../../src/main/memory'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'nx-store-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })
const setup = () => {
  const store = createStore({ path: ':memory:' })
  let t = 100
  return { store, memory: createMemory({ store, now: () => ++t }) }
}
const task = (over: Partial<Task> = {}): Task => ({ id: 'a', title: 'x', status: 'active', origin: 'voice', steps: [], createdAt: 1, updatedAt: 1, ...over })

describe('store', () => {
  it('creates the folder, uses WAL and the current version, and keeps data', () => {
    const path = join(dir, 'deep', 'nexora.db')
    const a = createStore({ path })
    a.settings.update({ voice: { speed: 1.2 } })
    a.tasks.save(task())
    a.close()
    const db = new DatabaseSync(path)
    expect(db.prepare('PRAGMA journal_mode').get()).toMatchObject({ journal_mode: 'wal' })
    expect(db.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 1 })
    db.close()
    const b = createStore({ path })
    expect(b.settings.get().voice).toMatchObject({ speed: 1.2, provider: 'local' })
    expect(b.tasks.unfinished()).toHaveLength(1)
    b.close()
  })
  it('refuses a database from a newer build and leaves it untouched', () => {
    const path = join(dir, 'n.db')
    const db = new DatabaseSync(path)
    db.exec('PRAGMA user_version = 99')
    db.close()
    expect(() => createStore({ path })).toThrow(/newer/)
    expect(readdirSync(dir)).toContain('n.db')
  })
  it('sets a damaged file aside and starts fresh', () => {
    const path = join(dir, 'd.db')
    writeFileSync(path, 'this is not a database, not at all '.repeat(200))
    const s = createStore({ path })
    expect(s.settings.get()).toEqual(settingsSchema.parse({}))
    s.close()
    expect(readdirSync(dir).some((f) => f.includes('.damaged-'))).toBe(true)
  })
  it('free only, by default; invalid settings are refused and unreadable ones fall back', () => {
    const { store } = setup()
    expect(store.settings.get()).toMatchObject({ freeOnly: true, voice: { provider: 'local' } })
    expect(() => store.settings.update({ voice: { speed: 9 } })).toThrow()
    expect(store.settings.get().voice.speed).toBe(1)
    store.settings.update(JSON.parse('{"__proto__": {"polluted": 1}, "debug": true}'))
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(store.settings.get().debug).toBe(true)
  })
  it('does not keep screenshots, tool data or secrets of finished steps', () => {
    const { store } = setup()
    store.tasks.save(task({ steps: [{ id: 's', tool: 'x', args: { password: 'hunter2' }, title: 't', status: 'done', dependsOn: [], result: { ok: true, verified: true, summary: 's', data: 'secret file', image: 'data:…' } }] }))
    expect(JSON.stringify(store.tasks.recent())).not.toMatch(/hunter2|secret file|data:…/)
  })
  it('what a finished task is called gives no secret away either', () => {
    const { store } = setup()
    store.tasks.save(task({ title: 'كلمة السر هي احمد2020', steps: [{ id: 's', tool: 'x', args: {}, title: 'كلمة السر هي احمد2020', status: 'failed', dependsOn: [], result: { ok: false, verified: false, summary: 'كلمة السر هي احمد2020', error: 'كلمة السر هي احمد2020' } }] }))
    expect(JSON.stringify(store.tasks.recent())).not.toContain('احمد2020')
  })
  it('a cleared setting is really cleared', () => {
    const { store } = setup()
    store.settings.update({ brain: { localModelPath: 'C:/m.gguf', levels: { fast: { provider: 'local', model: 'a' }, pro: { provider: 'local', model: 'b' } } } })
    store.settings.update({ brain: { localModelPath: '', levels: { fast: { provider: 'local', model: 'a' } } } })
    expect(store.settings.get().brain.localModelPath).toBeUndefined()
    expect(store.settings.get().brain.levels).toEqual({ fast: { provider: 'local', model: 'a' } })
  })
  it('counts usage per model', () => {
    const { store } = setup()
    store.usage.add({ provider: 'openai', model: 'm' }, 1, 10)
    store.usage.add({ provider: 'openai', model: 'm' }, null, 20)
    expect(store.usage.since(0)).toEqual([{ provider: 'openai', model: 'm', calls: 2, usd: 1, unpriced: 1 }])
    expect(store.usage.since(15)[0]!.calls).toBe(1)
  })
})

describe('memories', () => {
  it('adds, updates, removes and joins duplicates', () => {
    const { memory } = setup()
    const a = memory.add({ text: 'بحب اللون البني', kind: 'preference' })
    const b = memory.add({ text: 'بحبّ اللون البُني', kind: 'preference' })
    expect(a.ok && b.ok && a.item.id === b.item.id).toBe(true)
    const id = memory.list()[0]!.id
    expect(memory.update(id, 'بحب الأسود').ok).toBe(true)
    expect(memory.update(999, 'x')).toMatchObject({ ok: false, reason: 'missing' })
    expect(memory.remove(id)).toBe(true)
    expect(memory.remove(id)).toBe(false)
  })
  it('finds by meaningful words and respects the project', () => {
    const { memory } = setup()
    memory.add({ text: 'المشروع الحالي اسمه المطبخ الحديث', kind: 'project', scope: 'D:\\a.blend' })
    memory.add({ text: 'الطابعة في الطابق الثاني', kind: 'fact' })
    memory.add({ text: 'بفضل الإضاءة الدافئة', kind: 'preference' })
    expect(memory.search('وين الطابعة').map((m) => m.text)[0]).toContain('الطابعة')
    expect(memory.search('المطبخ').some((m) => m.scope)).toBe(false)
    expect(memory.search('المطبخ', { scope: 'd:\\A.BLEND' })[0]!.text).toContain('المطبخ')
    expect(memory.search('شي ثاني تماما').every((m) => m.kind === 'preference' || m.text.includes('الثاني'))).toBe(true)
    expect(memory.clear('D:\\a.blend')).toBe(1)
    expect(memory.clear()).toBe(2)
  })
  it('refuses secrets, also through update', () => {
    const { memory } = setup()
    for (const text of ['كلمة السر 1234abc', 'بطاقتي 4111111111111111', 'sk-abcdefghijklmnop1234567890', 'رمز التحقق 482913']) expect(memory.add({ text, kind: 'fact' })).toMatchObject({ ok: false, reason: 'secret' })
    const ok = memory.add({ text: 'بحب القهوة', kind: 'fact' })
    if (!ok.ok) throw new Error('should be stored')
    expect(memory.update(ok.item.id, 'password hunter2')).toMatchObject({ ok: false, reason: 'secret' })
    expect(memory.list().map((m) => m.text)).toEqual(['بحب القهوة'])
  })
  it('switched off: nothing is written or used, but everything can be seen and deleted', () => {
    const { store, memory } = setup()
    memory.add({ text: 'بحب القهوة', kind: 'preference' })
    store.settings.update({ memory: { enabled: false } })
    expect(memory.add({ text: 'x y', kind: 'fact' })).toMatchObject({ ok: false, reason: 'disabled' })
    expect(memory.search('القهوة')).toEqual([])
    expect(memory.list()).toHaveLength(1)
    expect(memory.clear()).toBe(1)
  })
})
