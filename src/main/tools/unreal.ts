/**
 * Unreal: finds projects and engines and opens a project. The level itself is edited through Unreal's own MCP server
 * (plugin ModelContextProtocol, UE 5.8), which is switched on for that launch only: the .uproject is never changed.
 */
import { type SpawnOptions, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import type { HostClient, ToolResult, ToolSpec } from '@shared/contracts'
import { implement } from '@shared/tool-catalog'
import { bestName } from '../nlu/sounds'

export const UNREAL_MCP_PORT = 8000
const SKIP = new Set(['node_modules', '$recycle.bin', 'system volume information', 'windows', 'program files', 'program files (x86)', 'programdata', 'appdata', 'intermediate', 'saved', 'deriveddatacache', 'binaries', 'content', 'engine', '.git'])

export interface UnrealProject { name: string; path: string; engine: string }
export interface UnrealEngine { version: string; root: string; editor: string; mcp: boolean }
export interface UnrealOptions {
  host: Pick<HostClient, 'call'>
  /** Called once the editor window is there, so that the hub starts looking for its MCP server. */
  onOpened?: () => void
  searchRoots?: string[]
  /** The user's own folders as Windows names them: on an Arabic Windows, Documents is «المستندات». */
  folders?: { documents: string; desktop: string }
  /** Whether the editor's server answers on this PC. */
  reachable?: () => Promise<boolean>
  engines?: () => UnrealEngine[]
  start?: (exe: string, args: string[], options: SpawnOptions) => { pid?: number | undefined; unref(): void; once(event: 'error', fn: (e: Error) => void): unknown }
}

const failed = (summary: string, error: string, data?: unknown): ToolResult => ({ ok: false, verified: false, summary, error, ...(data !== undefined && { data }) })
const plain = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

/** Breadth-first and bounded: a project folder is never searched further. */
export async function findProjects(roots: string[], { depth = 4, maxFolders = 4000 } = {}): Promise<UnrealProject[]> {
  const found = new Map<string, UnrealProject>()
  let level = roots.filter((r) => existsSync(r))
  let visited = 0
  for (let d = 0; d <= depth && level.length; d++) {
    const next: string[] = []
    for (const dir of level) {
      if (++visited > maxFolders) return [...found.values()]
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
      const project = entries.find((e) => e.isFile() && extname(e.name).toLowerCase() === '.uproject')
      if (project) {
        const path = join(dir, project.name)
        const json = await readFile(path, 'utf8').then((t) => JSON.parse(t.replace(/^\uFEFF/, '')) as { EngineAssociation?: unknown }, () => ({}) as { EngineAssociation?: unknown })
        found.set(path.toLowerCase(), { name: basename(path, extname(path)), path, engine: String(json.EngineAssociation ?? '') })
        continue
      }
      // Links are not followed: they could lead out of the searched folders or in circles.
      for (const e of entries) if (e.isDirectory() && !SKIP.has(e.name.toLowerCase())) next.push(join(dir, e.name))
    }
    level = next
  }
  return [...found.values()]
}

/** Engines the Epic launcher installed and that still contain an editor. */
export function installedEngines(programData = process.env.ProgramData ?? 'C:\\ProgramData'): UnrealEngine[] {
  let list: { AppName?: string; InstallLocation?: string }[] = []
  try {
    list = (JSON.parse(readFileSync(join(programData, 'Epic', 'UnrealEngineLauncher', 'LauncherInstalled.dat'), 'utf8')) as { InstallationList?: typeof list }).InstallationList ?? []
  } catch { /* no launcher, no engines */ }
  return list.flatMap(({ AppName, InstallLocation: root }) => {
    const version = AppName?.match(/^UE_(\d+\.\d+)$/)?.[1]
    if (!version || !root) return []
    const editor = join(root, 'Engine', 'Binaries', 'Win64', 'UnrealEditor.exe')
    return existsSync(editor) ? [{ version, root, editor, mcp: existsSync(join(root, 'Engine', 'Plugins', 'Experimental', 'ModelContextProtocol', 'ModelContextProtocol.uplugin')) }] : []
  })
}

const defaultRoots = (own?: UnrealOptions['folders']): string[] => {
  const home = homedir()
  return [...(own ? [join(own.documents, 'Unreal Projects'), own.desktop] : []), join(home, 'Documents', 'Unreal Projects'), join(home, 'OneDrive', 'Documents', 'Unreal Projects'), join(home, 'Desktop'), join(home, 'OneDrive', 'Desktop'), ...'DEFGH'.split('').map((l) => `${l}:\\`)]
}

const answering = (): Promise<boolean> => new Promise((done) => {
  const s = connect({ host: '127.0.0.1', port: UNREAL_MCP_PORT, timeout: 500 })
  const end = (ok: boolean) => () => { s.destroy(); done(ok) }
  s.once('connect', end(true)).once('error', end(false)).once('timeout', end(false))
})

export function createUnrealTools({ host, onOpened, folders, searchRoots = defaultRoots(folders), engines = installedEngines, start = spawn, reachable = answering }: UnrealOptions): ToolSpec[] {
  const projects = (): Promise<UnrealProject[]> => findProjects(searchRoots)
  return [
    implement('unreal.projects', {
      async run() {
        const all = await projects()
        return { ok: true, verified: true, summary: all.length ? `وجدت ${all.length === 1 ? 'مشروع واحد' : `${all.length} مشاريع`}: ${all.slice(0, 5).map((p) => p.name).join('، ')}.` : 'لم أجد مشاريع Unreal على الجهاز.', data: { projects: all, engines: engines().map(({ version, mcp }) => ({ version, mcp })) } }
      }
    }),
    implement('unreal.open', {
      async run({ project }, ctx) {
        let chosen: UnrealProject | undefined
        const all = await projects()
        if (project && isAbsolute(project)) chosen = all.find((p) => p.path.toLowerCase() === project.toLowerCase())
        else {
          const wanted = plain(project ?? '')
          const close = wanted ? all.filter((p) => plain(p.name) === wanted) : all
          let matches = close.length ? close : all.filter((p) => plain(p.name).includes(wanted))
          // "ستيم قيم" is steam_game: said in Arabic, and a project name has no spaces.
          const heard = matches.length ? null : bestName(project ?? '', all.map((p) => p.name.replace(/[_-]+/g, ' ')))
          if (heard) matches = all.filter((p) => p.name === all[heard.index]!.name)
          // Two copies of one project can only be told apart by where they are.
          const called = (p: UnrealProject): string => (matches.filter((m) => m.name === p.name).length > 1 ? `${p.name} في ${dirname(dirname(p.path))}` : p.name)
          if (matches.length > 1) return failed(`يوجد أكثر من مشروع: ${matches.slice(0, 5).map(called).join('، ')}. أيها تقصد؟`, 'several projects match', { projects: matches })
          chosen = matches[0]
        }
        if (!chosen) return failed(project ? `لم أجد مشروع Unreal باسم «${project}».` : 'لم أجد مشاريع Unreal على الجهاز.', 'project not found', { projects: all })
        const title = basename(dirname(chosen.path)) === chosen.name ? chosen.name : basename(chosen.path, '.uproject')
        const { windows } = await host.call('windows.list', {}, { signal: ctx.signal })
        const already = windows.find((w) => /^UnrealEditor/i.test(w.processName) && w.title.includes(title))
        if (already) {
          await host.call('windows.focus', { epoch: ctx.epoch, windowId: already.windowId }, { signal: ctx.signal })
          onOpened?.()
          const joined = await reachable()
          return { ok: true, verified: true, summary: joined ? `مشروع ${chosen.name} مفتوح أصلاً، وأظهرته أمامك.` : `مشروع ${chosen.name} مفتوح أصلاً، وأظهرته أمامك. لكي أبني داخله يجب أن أفتحه أنا: احفظ عملك وأغلقه، ثم قل: افتح مشروع ${chosen.name}.`, data: { ...chosen, windowId: already.windowId } }
        }
        const engine = engines().find((e) => e.version === chosen.engine)
        if (!engine) return failed(`يحتاج المشروع إلى Unreal ${chosen.engine || 'بنسخة خاصة'}، وهي غير مثبتة على الجهاز.`, 'engine not installed')
        if (ctx.signal.aborted) return failed('توقفت قبل فتح Unreal.', 'cancelled')
        // Command-line switches of UE 5.8 (ModelContextProtocolSettings.cpp, PluginManager.cpp). The server listens on this PC only.
        const args = [chosen.path, ...(engine.mcp ? ['-EnablePlugins=ModelContextProtocol,EditorToolset', '-ModelContextProtocolStartServer', `-ModelContextProtocolPort=${UNREAL_MCP_PORT}`] : [])]
        const child = start(engine.editor, args, { detached: true, stdio: 'ignore', cwd: dirname(engine.editor) })
        const error = await new Promise<Error | null>((resolve) => { child.once('error', resolve); setTimeout(() => resolve(null), 300) })
        if (error) return failed('لم أستطع تشغيل Unreal.', error.message)
        child.unref()
        ctx.log(`تشغيل Unreal ${engine.version}`, { project: chosen.path })
        // The editor compiles shaders on the way; waiting in short rounds keeps a stop instant.
        const deadline = Date.now() + 240_000
        while (Date.now() < deadline) {
          if (ctx.signal.aborted) return failed('توقفت. أما Unreal نفسه فما زال قيد الفتح.', 'cancelled')
          const { window } = await host.call('windows.waitFor', { processName: 'UnrealEditor', titleContains: title, timeoutMs: 5000 }, { signal: ctx.signal })
          if (window) {
            onOpened?.()
            return { ok: true, verified: true, summary: `فتحت مشروع ${chosen.name} على Unreal ${engine.version}.`, data: { ...chosen, windowId: window.windowId, mcp: engine.mcp } }
          }
        }
        return failed('شغّلت Unreal، لكن نافذة المشروع لم تظهر خلال 4 دقائق.', 'window did not appear')
      }
    })
  ]
}
