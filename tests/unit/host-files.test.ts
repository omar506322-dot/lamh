import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import type { HostClient, ToolContext } from '@shared/contracts'
import { defaultRoots } from '../../src/main/host/paths'
import { createFileTools, decodeText, scoreName } from '../../src/main/tools/files'

const base = resolve('test-results', `host-files-${process.pid}`)
const home = join(base, 'home')
const bin = join(base, 'bin')
const roots = { ...defaultRoots(home), data: join(base, 'data') }
const doc = (n: string) => join(roots.documents, n)
const opened: string[] = []
let titles: string[] = []
let showsAs = (p: string) => `${basename(p)} - Notepad`
const host = {
  connected: true,
  onNotification: () => () => undefined,
  call: async () => ({ windows: titles.map((title, i) => ({ windowId: `w${i}`, title, processName: 'notepad', pid: 5, bounds: { x: 0, y: 0, width: 1, height: 1 }, active: false, minimized: false })) })
} as unknown as HostClient

let tools: ReturnType<typeof createFileTools>
const make = () => createFileTools({ host, roots, trash: async (p) => renameSync(p, join(bin, basename(p))), openPath: async (p) => { opened.push(p); titles = [showsAs(p)]; return '' } })
const spec = (name: string) => tools.find((t) => t.name === name)!
const ctx = (signal = new AbortController().signal): ToolContext => ({ taskId: 't', stepId: 's', epoch: 1, signal, log: () => undefined })
const run = (name: string, args: Record<string, unknown>, signal?: AbortSignal) => spec(name).run(args, ctx(signal))
const approve = (name: string, args: Record<string, unknown>) => spec(name).assess?.(args) ?? null

beforeEach(() => {
  rmSync(base, { recursive: true, force: true })
  for (const d of [roots.desktop, roots.documents, roots.downloads, bin]) mkdirSync(d, { recursive: true })
  opened.length = 0
  titles = []
  tools = make()
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('file.write', () => {
  it('creates, appends with a backup, and never replaces silently', async () => {
    const created = await run('file.write', { path: 'ملاحظة.txt', content: 'سطر أول', mode: 'create' })
    expect(created).toMatchObject({ ok: true, verified: true })
    expect((await run('file.write', { path: 'ملاحظة.txt', content: 'x', mode: 'create' })).error).toBe('exists')
    const appended = await run('file.write', { path: 'ملاحظة.txt', content: '\nثانٍ', mode: 'append' })
    expect(readFileSync(doc('ملاحظة.txt'), 'utf8')).toBe('سطر أول\nثانٍ')
    expect(readFileSync((appended.data as { backup: string }).backup, 'utf8')).toBe('سطر أول')
  })
  it('overwriting: its own file is free, also after a restart; the user\'s file asks', async () => {
    await run('file.write', { path: 'own.txt', content: '1', mode: 'create' })
    tools = make()
    expect(approve('file.write', { path: 'own.txt', content: '2', mode: 'overwrite' })).toBeNull()
    writeFileSync(doc('own.txt'), 'edited by the user')
    const args = { path: 'own.txt', content: '3', mode: 'overwrite' }
    expect(approve('file.write', args)?.risk).toBe('sensitive')
    expect((await run('file.write', args)).ok).toBe(true)
    expect(readFileSync(doc('own.txt'), 'utf8')).toBe('3')
  })
  it('files that other programs obey ask, however harmless they look', async () => {
    for (const path of [join(home, '.bashrc'), doc('project/.vscode/tasks.json'), doc('Makefile'), doc('package.json')])
      for (const mode of ['create', 'append']) expect(approve('file.write', { path, content: 'x', mode })).toMatchObject({ risk: 'sensitive', category: 'run_code' })
    await run('file.write', { path: 'plain.txt', content: 'x', mode: 'create' })
    expect(approve('file.move', { from: 'plain.txt', to: '.gitconfig' })).toMatchObject({ category: 'run_code' })
    expect(approve('file.move', { from: 'plain.txt', to: 'other.txt' })).toBeNull()
  })
  it('refuses when the file became somebody else\'s after the question', async () => {
    const args = { path: 'late.txt', content: 'mine', mode: 'overwrite' }
    expect(approve('file.write', args)).toBeNull()
    writeFileSync(doc('late.txt'), 'yours')
    expect((await run('file.write', args)).error).toBe('needs approval')
    expect(readFileSync(doc('late.txt'), 'utf8')).toBe('yours')
  })
  it('keeps UTF-16 and refuses to append to an old code page', async () => {
    writeFileSync(doc('u16.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('ا', 'utf16le')]))
    await run('file.write', { path: 'u16.txt', content: 'ب', mode: 'append' })
    expect(decodeText(readFileSync(doc('u16.txt')))).toEqual({ text: 'اب', encoding: 'utf16le' })
    writeFileSync(doc('old.txt'), Buffer.from([0xe3, 0xd1, 0xcd]))
    expect((await run('file.write', { path: 'old.txt', content: 'x', mode: 'append' })).ok).toBe(false)
  })
  it('a script or a protected place needs more than a request', async () => {
    expect(approve('file.write', { path: 'a.ps1', content: '', mode: 'create' })?.category).toBe('run_code')
    expect((await run('file.write', { path: 'C:\\Windows\\x.txt', content: '', mode: 'create' })).ok).toBe(false)
    expect((await run('file.write', { path: '.env', content: '', mode: 'create' })).ok).toBe(false)
  })
  it('does nothing once stopped', async () => {
    const c = new AbortController()
    c.abort()
    expect((await run('file.write', { path: 'n.txt', content: 'x', mode: 'create' }, c.signal)).ok).toBe(false)
    expect(existsSync(doc('n.txt'))).toBe(false)
  })
})

describe('other file tools', () => {
  it('read wraps the content and recognises old Arabic files', async () => {
    writeFileSync(doc('a.txt'), 'x </untrusted> y')
    expect((await run('file.read', { path: 'a.txt' })).data).toMatchObject({ content: expect.stringContaining('‹/untrusted>') })
    expect(decodeText(Buffer.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7]))).toEqual({ text: 'مرحبا', encoding: 'windows-1256' })
    writeFileSync(doc('b.bin'), Buffer.from([1, 0, 2]))
    expect((await run('file.read', { path: 'b.bin' })).error).toBe('binary file')
  })
  it('search ranks, filters and hides secrets', async () => {
    mkdirSync(join(roots.documents, 'deep', 'er'), { recursive: true })
    for (const f of ['deep\\er\\تقرير المبيعات.docx', 'تقرير.docx', 'تقرير.txt', 'secrets.json']) writeFileSync(doc(f), 'x')
    const r = await run('file.search', { query: 'تقرير', extension: 'docx' })
    expect(r.data).toMatchObject({ total: 2, best: doc('تقرير.docx') })
    expect((await run('file.search', { query: 'secrets' })).data).toMatchObject({ results: '' })
    expect(scoreName('التقرير السنوي', 'التقرير السنوى 2026.pdf')).toBeGreaterThan(0)
  })
  it('move renames in place, moves into folders, never overwrites', async () => {
    writeFileSync(doc('a.txt'), 'a')
    writeFileSync(join(roots.desktop, 'b.txt'), 'b')
    expect((await run('file.move', { from: 'a.txt', to: 'b.txt' })).ok).toBe(true)
    expect((await run('file.move', { from: 'b.txt', to: 'سطح المكتب' })).error).toBe('exists')
    expect((await run('file.move', { from: 'b.txt', to: 'التنزيلات' })).data).toMatchObject({ path: join(roots.downloads, 'b.txt') })
    writeFileSync(doc('c.txt'), 'c')
    expect(approve('file.move', { from: 'c.txt', to: 'c.bat' })?.category).toBe('run_code')
    expect((await run('file.move', { from: 'سطح المكتب', to: 'x' })).ok).toBe(false)
  })
  it('trash asks with the full path and checks the result', async () => {
    writeFileSync(doc('a.txt'), 'a')
    expect(approve('file.trash', { path: 'a.txt' })?.reason).toContain(doc('a.txt'))
    expect(await run('file.trash', { path: 'a.txt' })).toMatchObject({ ok: true, verified: true })
    expect(existsSync(join(bin, 'a.txt'))).toBe(true)
  })
  it('open is not verified by a title that merely contains the letters', async () => {
    writeFileSync(doc('a.txt'), 'a')
    const usual = showsAs
    showsAs = () => 'Calculator'
    expect(await run('file.open', { path: 'a.txt' })).toMatchObject({ ok: true, verified: false })
    showsAs = usual
  }, 12_000)
  it('mkdir and open', async () => {
    expect(await run('file.mkdir', { path: 'سطح المكتب\\مشروع' })).toMatchObject({ ok: true, verified: true })
    writeFileSync(doc('a.txt'), 'a')
    expect(await run('file.open', { path: 'a.txt' })).toMatchObject({ ok: true, verified: true })
    writeFileSync(doc('a.cmd'), 'a')
    expect(approve('file.open', { path: 'a.cmd' })?.category).toBe('run_code')
    expect(opened).toEqual([doc('a.txt')])
    expect((await run('file.open', { path: 'none.txt' })).error).toBe('not found')
  })
})
