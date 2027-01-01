import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createUnrealTools, findProjects, installedEngines } from '../../src/main/tools/unreal'

let root = ''
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'nexora-unreal-'))
  const project = (dir: string, name: string, engine: string): void => {
    mkdirSync(join(root, dir), { recursive: true })
    writeFileSync(join(root, dir, `${name}.uproject`), JSON.stringify({ EngineAssociation: engine }))
  }
  project('games/City', 'City', '5.8')
  project('games/City Night', 'City Night', '5.8')
  project('old/Desert', 'Desert', '4.27')
  project('games/City/Saved/Backup', 'Backup', '5.8')
  mkdirSync(join(root, 'Epic', 'UnrealEngineLauncher'), { recursive: true })
  writeFileSync(join(root, 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat'), JSON.stringify({ InstallationList: [{ AppName: 'UE_5.6', InstallLocation: join(root, 'gone') }] }))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const ctx = { taskId: 't', stepId: 's', epoch: 7, signal: new AbortController().signal, log: () => {} }
const engine = { version: '5.8', root: 'C:\\UE', editor: 'C:\\UE\\UnrealEditor.exe', mcp: true }
const window = { windowId: 'w1', title: 'City - Unreal Editor', processName: 'UnrealEditor', pid: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, active: true, minimized: false }

function setup(windows: unknown[] = [], reachable = true) {
  const start = vi.fn((_exe: string, _args: string[]) => ({ pid: 1, unref() {}, once: () => undefined }))
  const call = vi.fn(async (method: string) => (method === 'windows.list' ? { windows } : method === 'windows.waitFor' ? { window } : { focused: true }))
  const onOpened = vi.fn()
  const tools = createUnrealTools({ host: { call: call as never }, onOpened, searchRoots: [root], engines: () => [engine], start: start as never, reachable: async () => reachable })
  return { start, call, onOpened, open: (project?: string) => tools.find((t) => t.name === 'unreal.open')!.run({ project }, ctx) }
}

describe('Unreal', () => {
  it('finds projects without descending into them', async () => {
    expect((await findProjects([root])).map((p) => `${p.name} ${p.engine}`).sort()).toEqual(['City 5.8', 'City Night 5.8', 'Desert 4.27'])
  })
  it('ignores an engine folder that has no editor', () => expect(installedEngines(root)).toEqual([]))
  it('opens the exact match with the MCP server on, and only then reports success', async () => {
    const t = setup()
    expect(await t.open('city')).toMatchObject({ ok: true, verified: true })
    expect(t.start.mock.calls[0]![1]).toEqual([join(root, 'games', 'City', 'City.uproject'), '-EnablePlugins=ModelContextProtocol,EditorToolset', '-ModelContextProtocolStartServer', '-ModelContextProtocolPort=8000'])
    expect(t.onOpened).toHaveBeenCalledOnce()
  })
  it('focuses an open project instead of starting a second editor', async () => {
    const t = setup([window])
    expect(await t.open('City')).toMatchObject({ ok: true })
    expect(t.start).not.toHaveBeenCalled()
  })
  it('says that it cannot build in an editor the user opened', async () => {
    expect((await setup([window], false).open('City')).summary).toContain('أغلقه')
    expect((await setup([window]).open('City')).summary).not.toContain('أغلقه')
  })
  it('looks in the folder Windows calls Documents, whatever its name', async () => {
    const own = join(root, 'المستندات')
    mkdirSync(join(own, 'Unreal Projects', 'Oasis'), { recursive: true })
    writeFileSync(join(own, 'Unreal Projects', 'Oasis', 'Oasis.uproject'), JSON.stringify({ EngineAssociation: '5.8' }))
    const start = vi.fn(() => ({ pid: 1, unref() {}, once: () => undefined }))
    const tools = createUnrealTools({ host: { call: (async (m: string) => (m === 'windows.list' ? { windows: [] } : { window })) as never }, folders: { documents: own, desktop: join(own, 'none') }, engines: () => [engine], start: start as never })
    expect(await tools.find((t) => t.name === 'unreal.open')!.run({ project: 'Oasis' }, ctx)).toMatchObject({ ok: true })
    expect(start).toHaveBeenCalledOnce()
  }, 30_000) // also looks through the real drives
  it('asks when the name fits several projects', async () => {
    const t = setup()
    expect(await t.open('cit')).toMatchObject({ ok: false, error: 'several projects match' })
    expect(t.start).not.toHaveBeenCalled()
  })
  it('knows a project by how its name sounds', async () => {
    const t = setup()
    expect((await t.open('ديزرت')).error).toBe('engine not installed')
    expect((await t.open('بطاطا')).error).toBe('project not found')
  })
  it('says which engine is missing', async () => expect(await setup().open('Desert')).toMatchObject({ ok: false, error: 'engine not installed' }))
  it('does not open a path that was not found as a project', async () => expect(await setup().open('C:\\evil\\x.uproject')).toMatchObject({ ok: false, error: 'project not found' }))
})
