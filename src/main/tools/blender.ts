/**
 * Blender through the LAMH bridge (integrations/blender/nexora_bridge.py).
 * Blender connects back to a one-shot listener on 127.0.0.1 and proves itself with a one-time secret. Every result is
 * built from what Blender reports afterwards, never from what was asked. Renders and exports run in a separate
 * background Blender on a temporary copy, so the user can keep working.
 */
import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, open, readdir, readFile, rm, stat } from 'node:fs/promises'
import { type Server, type Socket, createServer } from 'node:net'
import { constants, homedir, setPriority, tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'
import { basename, dirname, extname, isAbsolute, join, normalize, resolve } from 'node:path'
import type { Bus, HostClient, ToolContext, ToolResult, ToolSpec } from '@shared/contracts'
import { type ToolArgs, type ToolName, implement } from '@shared/tool-catalog'
import { alive, failure } from '../common'
import { quote } from '../host/text'
import { buildThing, THINGS_BUILT } from '@shared/blender/things'
import type { ModelLibrary } from './blender-library'

const MIN_VERSION = [5, 0] as const
const START_TIMEOUT = 120_000
/** How long the pictures of a thing stay in front before it is built. */
const LOOKING_MS = 1_800

// ───────────────────────────── pure helpers ─────────────────────────────

/** Newest first; folders without a version number are ignored. */
export function newestVersions(names: string[]): string[] {
  const version = (n: string) => n.match(/(\d+)\.(\d+)(?:\.(\d+))?/)?.slice(1).map((v) => Number(v ?? 0))
  return names
    .map((name) => ({ name, v: version(name) }))
    .filter((x): x is { name: string; v: number[] } => !!x.v)
    .sort((a, b) => b.v[0]! - a.v[0]! || b.v[1]! - a.v[1]! || b.v[2]! - a.v[2]!)
    .map((x) => x.name)
}

const COLORS: [string, string][] = [
  ['#000000', 'أسود'], ['#ffffff', 'أبيض'], ['#808080', 'رمادي'], ['#404040', 'رمادي غامق'], ['#c8c8c8', 'رمادي فاتح'],
  ['#3b2314', 'بني غامق'], ['#6b4226', 'بني'], ['#a9845f', 'بني فاتح'], ['#e8dcc4', 'بيج'], ['#c00000', 'أحمر'], ['#701010', 'أحمر غامق'],
  ['#e87820', 'برتقالي'], ['#f0d020', 'أصفر'], ['#d4a020', 'ذهبي'], ['#209030', 'أخضر'], ['#104818', 'أخضر غامق'], ['#6b7a30', 'زيتي'],
  ['#2060d0', 'أزرق'], ['#101850', 'كحلي'], ['#70b8e8', 'سماوي'], ['#208888', 'تركوازي'], ['#7030a0', 'بنفسجي'], ['#e080b0', 'وردي']
]
const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]

/** The nearest everyday Arabic colour name, for speech. */
export function colorName(hex: string): string {
  const [r, g, b] = rgb(hex)
  let best = '', distance = Infinity
  for (const [sample, name] of COLORS) {
    const [x, y, z] = rgb(sample)
    const mean = (r + x) / 2
    const d = (2 + mean / 256) * (r - x) ** 2 + 4 * (g - y) ** 2 + (2 + (255 - mean) / 256) * (b - z) ** 2
    if (d < distance) [best, distance] = [name, d]
  }
  return best
}

const sameColor = (a: string, b: string) => rgb(a).every((v, i) => Math.abs(v - rgb(b)[i]!) <= 1)

export interface Look { color?: string; material?: string; roughness?: number }
interface SeenMaterial { name: string; kind?: string | null; color?: string; roughness?: number }
interface SeenObject { name: string; type: string; part?: string; size?: number[]; location: number[]; materials?: SeenMaterial[]; text?: string }
interface SeenGroup { name: string; parts: SeenObject[]; size?: number[]; center?: number[]; bottom?: number }

/** Does what Blender reads back match what was asked for? */
export function lookMatches(asked: Look | undefined, seen: SeenObject[]): boolean {
  if (!seen.length) return false
  return seen.every((o) => {
    const m = o.materials?.[0]
    if (!m) return false
    return (
      (!asked?.color || (!!m.color && sameColor(asked.color, m.color))) &&
      (!asked?.material || m.kind === asked.material) &&
      (asked?.roughness === undefined || (m.roughness !== undefined && Math.abs(m.roughness - asked.roughness) < 0.01))
    )
  })
}

const KNOWN: Record<string, string> = { desktop: 'Desktop', documents: 'Documents', downloads: 'Downloads', pictures: 'Pictures', music: 'Music', videos: 'Videos' }

/** Absolute path for a spoken/model-supplied destination: known folder names, "~", or relative to the output folder. */
export function resolveDestination(input: string, extension: string, outputDir: string, home = homedir(), exists = existsSync, own?: Partial<Record<string, string>>): string {
  let p = input.trim().replace(/^["']|["']$/g, '').replaceAll('/', '\\')
  const [head = '', ...rest] = p.split('\\')
  const known = KNOWN[head.toLowerCase()]
  if (known) {
    // OneDrive moves Desktop, Documents and Pictures; the folder the user sees is the redirected one.
    const cloud = join(home, 'OneDrive', known)
    // Windows itself knows best: on an Arabic one the folder may be called «المستندات».
    p = join(own?.[head.toLowerCase()] ?? (exists(cloud) ? cloud : join(home, known)), ...rest)
  } else if (head === '~') p = join(home, ...rest)
  if (!isAbsolute(p)) p = join(outputDir, p)
  p = normalize(p)
  if (extname(p).toLowerCase() !== extension) p += extension
  return p
}

/** A name that does not exist yet, so automatic saves never replace anything. */
export function freeName(dir: string, stem: string, extension: string, now = new Date(), exists = existsSync): string {
  const two = (n: number) => String(n).padStart(2, '0')
  const base = `${stem}_${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}_${two(now.getHours())}-${two(now.getMinutes())}`
  let path = join(dir, base + extension)
  for (let i = 2; exists(path); i++) path = join(dir, `${base}_${i}${extension}`)
  return path
}

/** Splits a byte stream into JSON lines, tolerating messages and UTF-8 characters cut anywhere. */
export function lineDecoder(onLine: (line: string) => void, maxBytes = 64 * 1024 * 1024) {
  let parts: Buffer[] = []
  let size = 0
  return (chunk: Buffer) => {
    let rest = chunk
    for (let at = rest.indexOf(10); at >= 0; at = rest.indexOf(10)) {
      parts.push(rest.subarray(0, at))
      const line = Buffer.concat(parts).toString('utf8').trim()
      parts = []
      size = 0
      rest = rest.subarray(at + 1)
      if (line) onLine(line)
    }
    size += rest.length
    if (size > maxBytes) throw new Error('line too long')
    if (rest.length) parts.push(rest)
  }
}

/** Reads the mesh count straight from the exported GLB: proof that the file is valid and not empty. */
export function inspectGlb(file: Buffer): { meshes: number; images: number } | null {
  if (file.length < 20 || file.toString('ascii', 0, 4) !== 'glTF' || file.readUInt32LE(8) !== file.length) return null
  try {
    const json = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)))
    return { meshes: json.meshes?.length ?? 0, images: json.images?.length ?? 0 }
  } catch {
    return null
  }
}

/** "Sample 32/256" from Blender's own render output, as a percentage. */
export function renderProgress(line: string): number | null {
  const m = line.match(/Samples? (\d+)\s*\/\s*(\d+)/)
  return m && Number(m[2]) > 0 ? Math.min(100, Math.round((100 * Number(m[1])) / Number(m[2]))) : null
}

// ───────────────────────────── finding Blender ─────────────────────────────

const capture = (file: string, args: string[]) =>
  new Promise<string>((done) => execFile(file, args, { windowsHide: true, timeout: 5000 }, (error, stdout) => done(error ? '' : stdout)))

const list = (dir: string) => {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

export async function findBlender(configured?: string): Promise<string | null> {
  if (configured && existsSync(configured)) return configured
  const env = process.env
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')].filter((r): r is string => !!r)
  for (const root of roots) {
    const base = join(root, 'Blender Foundation')
    for (const name of newestVersions(list(base))) {
      const exe = join(base, name, 'blender.exe')
      if (existsSync(exe)) return exe
    }
  }
  // The installer (and a portable copy registered as default) leave the .blend association behind.
  for (const key of ['HKCU\\Software\\Classes\\blendfile\\shell\\open\\command', 'HKCR\\blendfile\\shell\\open\\command', 'HKCR\\blenderfile\\shell\\open\\command']) {
    const exe = (await capture('reg.exe', ['query', key, '/ve'])).match(/"([^"]+?)blender(?:-launcher)?\.exe"/i)?.[1]
    if (exe && existsSync(join(exe, 'blender.exe'))) return join(exe, 'blender.exe')
  }
  const home = homedir()
  for (const root of ['C:\\', 'D:\\', 'E:\\', join(home, 'Downloads'), join(home, 'Desktop'), 'D:\\Programs', 'D:\\Apps']) {
    for (const name of newestVersions(list(root).filter((n) => /^blender/i.test(n)))) {
      const exe = join(root, name, 'blender.exe')
      if (existsSync(exe)) return exe
    }
    if (existsSync(join(root, 'Blender', 'blender.exe'))) return join(root, 'Blender', 'blender.exe')
  }
  for (const root of [...roots, 'D:\\', 'D:\\SteamLibrary']) {
    for (const steam of ['Steam', '']) {
      const exe = join(root, steam, 'steamapps', 'common', 'Blender', 'blender.exe')
      if (existsSync(exe)) return exe
    }
  }
  const store = join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'Microsoft', 'WindowsApps', 'blender.exe')
  return list(dirname(store)).includes('blender.exe') ? store : null
}

/** Blender and the scripts it runs have no business with the user's cloud credentials. */
export function childEnv(extra: Record<string, string>, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(base).filter(([k]) => !/(_API_KEY|_TOKEN|_SECRET|_PASSWORD)$/i.test(k))), ...extra }
}

// ───────────────────────────── bridge session ─────────────────────────────

interface BridgeState { dirty: boolean; file: string | null; step: number }
interface Reply { id: string; ok: boolean; data?: any; error?: string; code?: string; cancelled?: boolean; traceback?: string; state?: BridgeState }

class BlenderError extends Error {
  constructor(readonly code: string, message: string, readonly detail?: string) {
    super(message)
  }
}
const CANCELLED = () => new BlenderError('cancelled', 'cancelled')

/** What Blender held when it went away. */
interface Lost {
  /** Its project file, when it had one. */
  file: string | null
  unsaved: boolean
  /** A copy of the unsaved work, opened in its place. */
  copy: string | null
  crashed: boolean
}

const mtime = (path: string): Promise<number> => stat(path).then((s) => (s.size ? s.mtimeMs : 0), () => 0)

/** The newest copy of a session's unsaved work: the bridge's own, Blender's "last session" file, or its autosave. */
async function findCopy(at: { keep: string; temp: string; pid: number; clean: boolean; startedAt: number; endedAt: number }): Promise<string | null> {
  const last = join(at.temp, 'quit.blend')
  // Written on every normal exit, so it is exact; an older one belongs to another session.
  if (at.clean && (await mtime(last)) >= at.endedAt - 5_000) return last
  const autosaves = (await readdir(at.temp).catch(() => [])).filter((n) => n === `${at.pid}_autosave.blend` || n.endsWith(`_${at.pid}_autosave.blend`)).map((n) => join(at.temp, n))
  const found = await Promise.all([at.keep, ...autosaves].map(async (path) => ({ path, at: await mtime(path) })))
  return found.filter((f) => f.at >= at.startedAt).sort((a, b) => b.at - a.at)[0]?.path ?? null
}

type OnPoint = (at: { x: number; y: number }, ctx: { epoch: number; signal: AbortSignal }) => void

/** Long enough for a hand to be off the mouse. */
const HANDS_OFF_MS = 1_500
/**
 * Takes the real mouse to the place Blender is working on, so that the user sees the work. Blender only names a place while
 * its window is in front. Nothing waits for the mouse, and nothing fails because of it.
 */
export function createGuide(host: HostClient | undefined, bus: Bus): { point: OnPoint; dispose(): void } {
  type Trip = Parameters<OnPoint>
  let moving = false
  /** Only the newest place matters when the work is faster than the mouse. */
  let next: Trip | null = null
  let touched = -Infinity
  const off = host?.onNotification((n) => {
    if (n.method === 'event.userInput' && n.params.kind === 'mouse') touched = performance.now()
  })
  async function travel(trip: Trip, to: HostClient) {
    moving = true
    for (let now: Trip | null = trip; now; now = next) {
      next = null
      const [at, ctx] = now
      if (ctx.signal.aborted || performance.now() - touched < HANDS_OFF_MS) continue
      const place = { x: Math.round(at.x), y: Math.round(at.y) }
      try {
        await to.call('input.move', { epoch: ctx.epoch, ...place }, { signal: ctx.signal })
        bus.emit('pointer', { ...place, action: 'move' })
      } catch {
        // The host refuses when the user takes the mouse; it stays theirs for a while.
        if (!ctx.signal.aborted) touched = performance.now()
      }
    }
    moving = false
  }
  return {
    point(at, ctx) {
      if (!host?.connected || !Number.isFinite(at.x) || !Number.isFinite(at.y)) return
      if (moving) next = [at, ctx]
      else void travel([at, ctx], host)
    },
    dispose: () => off?.()
  }
}

class Session {
  readonly pid: number
  readonly temp: string
  readonly startedAt = Date.now()
  /** Blender announced that it is closing; without that it crashed or was ended from outside. */
  closing = false
  /** LAMH is closing it itself and tells so. */
  asked = false
  version = ''
  state: BridgeState = { dirty: false, file: null, step: 0 }
  private pending = new Map<string, { finish(r: Reply): void; ctx: { epoch: number; signal: AbortSignal } }>()
  private next = 1

  private constructor(private socket: Socket, hello: any, private onClose: () => void, private onPoint: OnPoint) {
    this.pid = hello.pid
    this.version = hello.blender
    this.state = hello.state
    this.temp = String(hello.temp || tmpdir())
  }

  /** Starts Blender and resolves when its bridge has said hello with the right secret. */
  static async start(exe: string, bridgePath: string, file: string | undefined, launchArgs: string[], keep: string, onClose: () => void, onPoint: OnPoint): Promise<Session> {
    const secret = randomBytes(32).toString('hex')
    const server = createServer()
    await new Promise<void>((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done))
    const port = (server.address() as { port: number }).port
    // Detached: closing LAMH must never take the user's Blender, and unsaved work, down with it.
    const child = spawn(exe, [...launchArgs, ...(file ? [file] : []), '--python', bridgePath], {
      env: childEnv({ NEXORA_BRIDGE_PORT: String(port), NEXORA_BRIDGE_SECRET: secret, NEXORA_BRIDGE_KEEP: keep }),
      detached: true,
      stdio: 'ignore',
      cwd: dirname(exe)
    })
    child.unref()
    try {
      return await Session.accept(server, child, secret, onClose, onPoint)
    } finally {
      server.close()
    }
  }

  private static accept(server: Server, child: ChildProcess, secret: string, onClose: () => void, onPoint: OnPoint): Promise<Session> {
    return new Promise((done, fail) => {
      const sockets = new Set<Socket>()
      const settle = (end: () => void, keep?: Socket) => {
        clearTimeout(timer)
        child.removeAllListeners()
        for (const s of sockets) if (s !== keep) s.destroy()
        end()
      }
      const timer = setTimeout(() => settle(() => fail(new BlenderError('start_timeout', 'Blender did not answer in time'))), START_TIMEOUT)
      child.once('error', (e) => settle(() => fail(new BlenderError('start_failed', e.message))))
      child.once('exit', (code) => settle(() => fail(new BlenderError('start_failed', `Blender closed while starting (${code})`))))
      server.on('connection', (socket) => {
        sockets.add(socket)
        socket.setNoDelay(true)
        let session: Session | null = null
        const reject = () => {
          sockets.delete(socket)
          socket.destroy()
        }
        // Any local program can connect to the port; only the one holding the secret is spoken to.
        const guard = setTimeout(reject, 10_000)
        const decode = lineDecoder((line) => {
          let message: any
          try {
            message = JSON.parse(line)
          } catch {
            return reject()
          }
          if (session) return session.receive(message)
          const given = Buffer.from(String(message?.secret ?? ''))
          const wanted = Buffer.from(secret)
          if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return reject()
          if (message.type === 'failed') return settle(() => fail(new BlenderError('start_failed', String(message.error))))
          if (message.type !== 'hello') return reject()
          clearTimeout(guard)
          session = new Session(socket, message, onClose, onPoint)
          const ready = session
          settle(() => done(ready), socket)
        })
        socket.on('data', (chunk: Buffer) => {
          try {
            decode(chunk)
          } catch {
            socket.destroy()
          }
        })
        socket.on('error', () => {})
        socket.on('close', () => {
          clearTimeout(guard)
          sockets.delete(socket)
          session?.closed()
        })
      })
    })
  }

  private receive(message: any) {
    if (message.state) this.state = message.state
    if (message.type === 'closing') this.closing = true
    if (message.type === 'point') {
      const ctx = this.pending.get(message.id)?.ctx
      if (ctx) this.onPoint({ x: Number(message.x), y: Number(message.y) }, ctx)
    }
    if (message.type === 'reply') this.pending.get(message.id)?.finish(message)
  }

  private closed() {
    this.onClose()
    for (const p of [...this.pending.values()]) p.finish({ id: '', ok: false, code: 'closed', error: 'Blender was closed' })
  }

  private write(message: unknown) {
    this.socket.write(`${JSON.stringify(message)}\n`)
  }

  cancelBelow(epoch: number) {
    this.write({ type: 'cancel', epoch })
  }

  request(op: string, args: object, ctx: { epoch: number; signal: AbortSignal }, timeoutMs: number): Promise<any> {
    return new Promise((done, fail) => {
      const id = String(this.next++)
      let grace: NodeJS.Timeout | undefined
      const stop = (code: string) => {
        this.write({ type: 'cancel', ids: [id] })
        // Wait briefly for Blender's own word: the operation may have finished just before the stop arrived.
        grace ??= setTimeout(() => finish({ id, ok: false, code, error: code, cancelled: code === 'cancelled' }), 1500)
      }
      const onAbort = () => stop('cancelled')
      const timer = setTimeout(() => stop('timeout'), timeoutMs)
      const finish = (r: Reply) => {
        this.pending.delete(id)
        clearTimeout(timer)
        clearTimeout(grace)
        ctx.signal.removeEventListener('abort', onAbort)
        if (r.ok) done(r.data ?? {})
        else fail(r.cancelled ? CANCELLED() : new BlenderError(r.code ?? 'failed', r.error ?? 'failed', r.traceback ?? r.data?.traceback))
      }
      this.pending.set(id, { finish, ctx })
      ctx.signal.addEventListener('abort', onAbort, { once: true })
      this.write({ type: 'op', id, epoch: ctx.epoch, op, args })
    })
  }

  disconnect() {
    this.socket.destroy()
  }
}

// ───────────────────────────── tools ─────────────────────────────

interface BlenderOptions {
  bus: Bus
  host?: HostClient
  /** Overrides the search, e.g. from settings. */
  blenderPath?: string
  /** Absolute path of nexora_bridge.py on disk (outside app.asar: Blender has to read it). */
  bridgePath: string
  /** Where renders, exports and unnamed projects go. Default: the user's Pictures\LAMH. */
  outputDir?: string
  /** The user's own folders by their English names, as Windows reports them. */
  folders?: object
  /** Extra command-line switches; the live checks open Blender behind the user's windows. */
  launchArgs?: string[]
  /** Where copies of unsaved work are kept until they are needed. */
  recoveryDir?: string
  /** The kit for realistic people, in LAMH's own folder. */
  people?: { dir: string; ready(): boolean; install(): Promise<void> }
  /** Finished models of real things. */
  library?: ModelLibrary
  /** Shows pictures of a real thing to the user before it is built. false: there are none to see. */
  pictures?: (thing: string, ctx: ToolContext) => Promise<boolean>
}

export interface BlenderTools {
  tools: ToolSpec[]
  /** For interruptions: every Blender operation with an older epoch vanishes, queued or running. */
  cancelBelow(epoch: number): void
  quit(pid: number, ctx: ToolContext): Promise<ToolResult | null>
  status(): { connected: boolean; starting: boolean; version?: string; pid?: number; dirty: boolean; file: string | null }
  /** Disconnects and stops background jobs. Blender itself stays open: it holds the user's work. */
  dispose(): Promise<void>
}

const SHAPES: Record<string, string> = { rectangular: 'طاولة', square: 'طاولة مربعة', round: 'طاولة دائرية' }
const FURNITURE: Record<string, string> = { chair: 'كرسي', shelf: 'رف', bed: 'سرير', lamp: 'مصباح' }
const PRIMITIVES: Record<string, string> = { cube: 'مكعب', sphere: 'كرة', cylinder: 'أسطوانة', cone: 'مخروط', torus: 'حلقة', plane: 'سطح', monkey: 'رأس القرد', text: 'النص' }
const MATERIALS: Record<string, string> = { wood: 'خشب', metal: 'معدن', gold: 'ذهب', glass: 'زجاج', plastic: 'بلاستيك', marble: 'رخام', fabric: 'قماش', leather: 'جلد', concrete: 'خرسانة', emission: 'مضيء' }
const LIGHTING: Record<string, string> = { sunset: 'غروب', day: 'نهار', night: 'ليل', studio: 'استوديو', dramatic: 'درامية', soft: 'ناعمة' }
/** "tea glass" → كاسة شاي */
const nameInArabic = (target: string): string | undefined => THINGS_BUILT[target.trim().toLowerCase().replace(/ /g, '_')]?.ar ?? FURNITURE[target.trim().toLowerCase()]
/** The same for an object of the scene, which Blender may have numbered: "Tea Glass.001". */
const thingInArabic = (name: unknown): string | undefined => (typeof name === 'string' ? nameInArabic(name.replace(/\.\d+$/, '')) : undefined)
const TARGETS: Record<string, string> = { all: 'الكل', top: 'السطح', legs: 'الأرجل', accent: 'الجزء الثانوي', selected: 'المحدد', last: 'آخر مجسم' }

const FAILURES: Record<string, string> = {
  cancelled: 'توقفت ولم أكمل هذه الخطوة.',
  closed: 'أُغلق Blender قبل أن تكتمل الخطوة.',
  restore_failed: 'أُغلق Blender وفيه عمل غير محفوظ، ولم أستطع فتح نسخته. تركت النسخة في مكانها.',
  timeout: 'لم يرد Blender في الوقت المتوقع.',
  start_timeout: 'تأخر Blender ولم يُفتح.',
  start_failed: 'لم أستطع تشغيل Blender.',
  not_installed: 'لم أجد Blender على جهازك.',
  too_old: 'نسخة Blender لديك قديمة، وأحتاج إلى 5.0 أو أحدث.',
  not_found: 'لم أجد هذا الجزء في المشهد.',
  nothing_to_undo: 'لا يوجد ما أتراجع عنه.',
  undo_exhausted: 'سجل التراجع في Blender لا يصل إلى هذه الخطوة.',
  unsaved: 'يوجد عمل غير محفوظ. أحتاج إلى موافقتك قبل تركه.',
  overwrite: 'يوجد ملف بالاسم نفسه. أحتاج إلى موافقتك قبل استبداله.',
  empty: 'المشهد فارغ، ولا يوجد ما أُصدّره.',
  script_failed: 'حدث خطأ في الكود، فأعدت المشهد كما كان.',
  missing_file: 'لم أجد الملف.',
  no_people: 'لم يكتمل تنزيل أدوات الإنسان الواقعي بعد. سأكمله في الخلفية، فأعد الطلب بعد قليل.',
  no_library: 'لم أستطع الوصول إلى مكتبة المجسمات المجانية. تأكد من اتصال الإنترنت.'
}

/** "رجل واقعي", "امرأة مسنّة", "طفل". */
const PERSON = ({ gender, age = 28, outfit }: ToolArgs<'blender.create_human'>): string => {
  const she = gender === 'female'
  const who = age < 13 ? (she ? 'طفلة واقعية' : 'طفل واقعي') : age >= 62 ? (she ? 'امرأة مسنّة واقعية' : 'رجل مسنّ واقعي') : she ? 'امرأة واقعية' : 'رجل واقعي'
  return `${who}${outfit === 'formal' ? ' بملابس رسمية' : outfit === 'work' ? ' بملابس عمل' : outfit === 'sport' ? ' بملابس رياضية' : ''}`
}

const lookWords = (look?: Look) => [look?.material && MATERIALS[look.material], look?.color && colorName(look.color)].filter(Boolean).join(' ')

export function createBlenderTools(options: BlenderOptions): BlenderTools {
  const { bus, host } = options
  const outputDir = options.outputDir ?? join(homedir(), 'Pictures', 'LAMH')
  const placed = (path: string, extension: string): string => resolveDestination(path, extension, outputDir, homedir(), existsSync, options.folders as Partial<Record<string, string>> | undefined)
  const jobPath = join(dirname(options.bridgePath), 'nexora_job.py')
  const guide = createGuide(host, bus)
  const jobs = new Set<ChildProcess>()
  const ownFiles = new Set<string>()
  /** Destructive outcomes the policy engine was told about (and therefore got approval for) through assess(). */
  const announced = new Set<string>()
  let session: Session | null = null
  let starting: Promise<Session> | null = null
  let floor = 0
  let disposed = false
  let exePath: string | null = null
  let besideForeign = false
  const recoveryDir = options.recoveryDir ?? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'LAMH', 'recovery')
  /** Set when Blender goes away with something in it, until it is open again. */
  let lost: Promise<Lost | null> | null = null
  /** Said with the next result, so that a restored scene never passes for the one that was open. */
  let news = ''

  const key = (p: string) => normalize(p).toLowerCase()
  const health = (ok: boolean, message: string) => bus.emit('health', { component: 'blender', ok, message })

  async function executable(): Promise<string> {
    exePath ??= await findBlender(options.blenderPath)
    if (!exePath) throw new BlenderError('not_installed', 'Blender is not installed')
    const version = exePath.match(/(\d+)\.(\d+)/)
    if (version && Number(version[1]) < MIN_VERSION[0]) throw new BlenderError('too_old', `Blender ${version[0]} is too old`)
    return exePath
  }

  /** Blender windows we did not start: we cannot control them and must not touch them. */
  async function foreignBlender(): Promise<boolean> {
    const ours = session?.pid
    if (host?.connected) {
      const { windows } = await host.call('windows.list', {}).catch(() => ({ windows: [] }))
      return windows.some((w) => /^blender(\.exe)?$/i.test(w.processName) && w.pid !== ours)
    }
    const background = new Set([...jobs].map((j) => j.pid))
    const rows = await capture('tasklist.exe', ['/FI', 'IMAGENAME eq blender.exe', '/FO', 'CSV', '/NH'])
    return [...rows.matchAll(/^"blender\.exe","(\d+)"/gim)].some((m) => Number(m[1]) !== ours && !background.has(Number(m[1])))
  }

  /** Blender went away without being asked to by us. */
  async function closedBy(s: Session, keep: string): Promise<Lost | null> {
    const endedAt = Date.now()
    const { dirty, file } = s.state
    if (!dirty) await rm(keep, { force: true }).catch(() => {})
    if (disposed || (!dirty && !file)) {
      health(false, 'Blender مغلق')
      return null
    }
    let copy: string | null = null
    if (dirty) {
      // The connection ends before the program has finished writing its last session.
      for (let i = 0; i < 50 && alive(s.pid); i++) await new Promise((r) => setTimeout(r, 100))
      const found = await findCopy({ keep, temp: s.temp, pid: s.pid, clean: s.closing, startedAt: s.startedAt, endedAt })
      if (found) {
        // Blender's own files are overwritten by its next session.
        copy = join(recoveryDir, `unsaved-${s.pid}-${endedAt}.blend`)
        await copyFile(found, copy).then(() => rm(keep, { force: true })).catch(() => (copy = found))
      }
    }
    const how = s.closing ? 'أُغلق' : 'توقف فجأة'
    const message = !dirty ? 'Blender مغلق' : copy ? `Blender ${how} وفيه عمل غير محفوظ. حفظت نسخة منه، وسأعيدها حين نفتحه.` : `Blender ${how} وفيه عمل غير محفوظ، ولم أجد نسخة منه.`
    health(false, message)
    if (dirty && !s.asked) bus.emit('voice', { type: 'assistant_text', text: message, done: true, at: Date.now() })
    return { file, unsaved: dirty, copy, crashed: !s.closing }
  }

  /** The file to open instead of an empty scene, and what the user is told about it. */
  async function restore(before: Lost, instead: boolean): Promise<{ file?: string; news: string }> {
    const how = before.crashed ? 'توقف فجأة' : 'كان مغلقاً'
    const saved = before.file && existsSync(before.file) ? before.file : undefined
    if (before.unsaved && before.copy) {
      // Its own new file in the user's folder: the project on disk stays as they last saved it.
      const path = freeName(outputDir, `${before.file ? basename(before.file, extname(before.file)) : 'LAMH'}_recovered`, '.blend')
      try {
        await mkdir(outputDir, { recursive: true })
        await copyFile(before.copy, path)
      } catch (e) {
        throw new BlenderError('restore_failed', before.copy, String(e))
      }
      ownFiles.add(key(path))
      if (instead) return { news: `ووضعت نسخة العمل السابق غير المحفوظ في مجلد ${basename(outputDir)} باسم ${basename(path)}.` }
      return { file: path, news: `Blender ${how}، ففتحته وأعدت العمل غير المحفوظ في ملف ${basename(path)}.` }
    }
    if (instead) return { news: '' }
    const missing = before.unsaved ? ' ضاعت التعديلات غير المحفوظة.' : ''
    return saved ? { file: saved, news: `Blender ${how}، ففتحت ${basename(saved)} من جديد.${missing}` } : { news: `Blender ${how}، ففتحت مشهداً جديداً فارغاً.${missing}` }
  }

  function launch(file?: string, fresh = false): Promise<Session> {
    if (starting) return starting
    health(true, 'Blender قيد الفتح')
    starting = (async () => {
      const exe = await executable()
      const [foreign, before] = await Promise.all([foreignBlender(), lost, mkdir(recoveryDir, { recursive: true })])
      besideForeign = foreign
      const back = before ? await restore(before, !!file || fresh) : null
      const keep = join(recoveryDir, `keep-${randomBytes(6).toString('hex')}.blend`)
      let current: Session | null = null
      const opened = await Session.start(exe, options.bridgePath, file ?? back?.file, options.launchArgs ?? [], keep, () => {
        if (!current || session !== current) return
        session = null
        lost = closedBy(current, keep).catch(() => null)
      }, guide.point)
      current = opened
      if (Number(opened.version.split('.')[0]) < MIN_VERSION[0]) {
        opened.disconnect()
        throw new BlenderError('too_old', `Blender ${opened.version} is too old`)
      }
      if (disposed) {
        opened.disconnect()
        throw CANCELLED()
      }
      if (back?.file && key(opened.state.file ?? '') !== key(back.file)) {
        opened.disconnect()
        throw new BlenderError('restore_failed', back.file)
      }
      lost = null
      news = back?.news ?? ''
      session = opened
      if (floor) opened.cancelBelow(floor)
      health(true, `Blender ${opened.version} متصل`)
      void tidyRecovery()
      return opened
    })()
    starting.catch((e: Error) => health(false, FAILURES[(e as BlenderError).code] ?? e.message)).finally(() => {
      starting = null
    })
    return starting
  }

  async function tidyRecovery() {
    const old = Date.now() - 14 * 86_400_000
    for (const name of await readdir(recoveryDir).catch(() => [])) {
      if (!/^(?:keep|unsaved)-.*\.blend1?$/.test(name)) continue
      const path = join(recoveryDir, name)
      if ((await mtime(path)) < old) await rm(path, { force: true }).catch(() => {})
    }
  }

  /** Resolves with the session, or rejects at once when this request is cancelled while Blender is still starting. */
  function connected(ctx: ToolContext, fresh = false): Promise<Session> {
    if (ctx.signal.aborted || ctx.epoch < floor) return Promise.reject(CANCELLED())
    if (session) return Promise.resolve(session)
    return new Promise((done, fail) => {
      const onAbort = () => fail(CANCELLED())
      ctx.signal.addEventListener('abort', onAbort, { once: true })
      launch(undefined, fresh)
        .then((s) => (ctx.signal.aborted || ctx.epoch < floor ? fail(CANCELLED()) : done(s)), fail)
        .finally(() => ctx.signal.removeEventListener('abort', onAbort))
    })
  }

  async function call(op: string, args: object, ctx: ToolContext, timeoutMs = 30_000): Promise<any> {
    const s = await connected(ctx)
    return s.request(op, args, ctx, timeoutMs)
  }

  async function focus(s: Session, ctx: ToolContext) {
    if (!host?.connected) return false
    const { windows } = await host.call('windows.list', {})
    const window = windows.find((w) => w.pid === s.pid)
    return window ? (await host.call('windows.focus', { epoch: ctx.epoch, windowId: window.windowId })).focused : false
  }

  // ── background jobs ──

  async function runJob(job: Record<string, unknown>, ctx: ToolContext, timeoutMs: number): Promise<any> {
    const dir = await mkdtemp(join(tmpdir(), 'nexora-blender-'))
    try {
      const copy = join(dir, 'scene.blend')
      await call('copy', { path: copy }, ctx, 60_000)
      return await unseen(dir, ['--factory-startup', copy], jobPath, { ...job, preview: join(dir, 'preview.jpg') }, {}, ctx, timeoutMs)
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
    }
  }

  /** A Blender without a window that runs one script of ours and ends. */
  async function unseen(dir: string, first: string[], script: string, job: Record<string, unknown>, env: Record<string, string>, ctx: ToolContext, timeoutMs: number): Promise<any> {
    const exe = await executable()
    return new Promise((done, fail) => {
        const args = ['-b', ...first, '--python-exit-code', '1', '--python', script, '--', JSON.stringify(job)]
        const child = spawn(exe, args, { env: childEnv(env), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
        jobs.add(child)
        try {
          if (child.pid) setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL)
        } catch {
          // It may already have exited; its exit handler reports that.
        }
        let result: any = null
        let failure: BlenderError | null = null
        let tail = ''
        let shown = -10
        const stop = (code: string) => {
          failure = new BlenderError(code, code)
          child.kill()
        }
        const onAbort = () => stop('cancelled')
        ctx.signal.addEventListener('abort', onAbort, { once: true })
        if (ctx.signal.aborted) onAbort()
        const timer = setTimeout(() => stop('timeout'), timeoutMs)
        const read = lineDecoder((line) => {
          if (line.startsWith('NEXORA ')) {
            const event = JSON.parse(line.slice(7))
            if (event.event === 'done') result = event
            else if (event.event === 'error') failure ??= new BlenderError('failed', event.message, event.traceback)
            else ctx.log(`blender job: ${event.stage}`, event)
            return
          }
          tail = (tail + line + '\n').slice(-3000)
          const percent = renderProgress(line)
          if (percent !== null && percent >= shown + 10) {
            shown = percent
            ctx.log(`render ${percent}%`, { percent })
          }
        })
        child.stdout.on('data', read)
        child.stderr.on('data', (d: Buffer) => (tail = (tail + d.toString()).slice(-3000)))
        child.once('error', (e) => (failure ??= new BlenderError('start_failed', e.message)))
        child.once('close', async (code) => {
          jobs.delete(child)
          clearTimeout(timer)
          ctx.signal.removeEventListener('abort', onAbort)
          if (failure) return fail(failure)
          if (!result) return fail(new BlenderError('failed', `background Blender ended with code ${code}`, tail))
          const preview = await readFile(join(dir, 'preview.jpg')).catch(() => null)
          done({ ...result, image: preview ? `data:image/jpeg;base64,${preview.toString('base64')}` : undefined })
        })
    })
  }

  /** Waits for something that goes on by itself when the user stops waiting. */
  const waitFor = (work: Promise<void>, ctx: ToolContext): Promise<void> => Promise.race([
    work, new Promise<never>((_, reject) => ctx.signal.addEventListener('abort', () => reject(CANCELLED()), { once: true }))
  ])

  async function human(args: ToolArgs<'blender.create_human'>, ctx: ToolContext): Promise<ToolResult> {
    const { people } = options
    if (!people) throw new BlenderError('no_people', 'the human kit is not set up')
    if (!people.ready()) {
      bus.emit('voice', { type: 'assistant_text', text: 'أجلب أدوات الإنسان الواقعي لأول مرة (٣٢٧ ميغابايت)، ثم أصنعه.', done: true, at: Date.now() })
      await waitFor(people.install(), ctx).catch((e) => { throw e instanceof BlenderError ? e : new BlenderError('no_people', (e as Error).message) })
    }
    const { replace, ...wish } = args
    const dir = await mkdtemp(join(tmpdir(), 'nexora-blender-'))
    try {
      // Blender opens while the person is being made.
      const [made] = await Promise.all([
        unseen(dir, [], join(dirname(options.bridgePath), 'nexora_human.py'), { ...wish, out: join(dir, 'person.blend'), name: wish.gender === 'female' ? 'Woman' : 'Man' }, { BLENDER_USER_RESOURCES: people.dir }, ctx, 120_000),
        connected(ctx)
      ])
      const data = await call('bring', { file: made.file, title: made.collection, person: true, ...(replace && { replace }) }, ctx, 120_000)
      const seen = (data.created as SeenGroup).parts
      const tall = (data.created as SeenGroup).size?.[2] ?? 0
      return done(seen.length >= 6 && tall > 0.5, `${replace && data.replaced ? 'غيّرته كما طلبت' : PERSON(args)} أمامك، بهيكل عظمي جاهز للتحريك.`, { ...data, clothes: made.clothes })
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})
    }
  }

  // ── overwriting and discarding need the user's word ──

  function overwrites(path: string): boolean {
    const current = session?.state.file
    return existsSync(path) && key(path) !== key(current ?? '') && !ownFiles.has(key(path))
  }

  function assessWrite(path: string | undefined, extension: string) {
    if (!path) return null
    const full = placed(path, extension)
    if (!overwrites(full)) return null
    announced.add(key(full))
    return { risk: 'sensitive' as const, reason: `يستبدل الملف الموجود ${full}` }
  }

  function destination(path: string | undefined, extension: string, stem: string): string {
    if (!path) return freeName(outputDir, stem, extension)
    const full = placed(path, extension)
    // The file may have appeared after the policy check; approval is only valid for what was announced.
    if (overwrites(full) && !announced.delete(key(full))) throw new BlenderError('overwrite', `${full} already exists`)
    return full
  }

  function assessDiscard() {
    if (!session?.state.dirty) return null
    announced.add('discard')
    const file = session.state.file
    return { risk: 'sensitive' as const, reason: file ? `تضيع التعديلات غير المحفوظة في ${basename(file)}` : 'يضيع المشهد الحالي لأنه غير محفوظ' }
  }

  const stem = () => (session?.state.file ? basename(session.state.file, extname(session.state.file)) : 'LAMH')

  // ── results ──

  const fail = (e: unknown): ToolResult => {
    const error = e instanceof BlenderError ? e : new BlenderError('failed', e instanceof Error ? e.message : String(e))
    return {
      ok: false,
      verified: false,
      summary: FAILURES[error.code] ?? 'لم تنجح الخطوة في Blender.',
      error: [error.code, error.message !== error.code && error.message, error.detail].filter(Boolean).join(': ')
    }
  }

  const define = <N extends ToolName>(
    name: N,
    run: (args: ToolArgs<N>, ctx: ToolContext) => Promise<ToolResult>,
    assess?: ToolSpec<ToolArgs<N>>['assess']
  ): ToolSpec => implement(name, { run: (args, ctx) => run(args, ctx).catch(fail).then(tell), ...(assess ? { assess } : {}) }) as ToolSpec

  const tell = (r: ToolResult): ToolResult => {
    if (!news) return r
    const summary = `${news} ${r.summary}`
    news = ''
    return { ...r, summary }
  }

  const done = (verified: boolean, summary: string, data?: unknown, image?: string): ToolResult => ({
    ok: true,
    verified,
    summary: verified ? summary : 'نفّذتها في Blender، لكن النتيجة التي أراها لا تطابق المطلوب تماماً.',
    data,
    ...(image ? { image } : {})
  })

  function created(data: any, title: string, main?: Look, accent?: Look): ToolResult {
    const group = data.created as SeenGroup
    const role = (r: string) => group.parts.filter((p) => p.part === r && p.materials?.length)
    const right = group.parts.length > 0 && !!group.size?.every((v) => v >= 0) && lookMatches(main, role('main')) && (!accent || lookMatches(accent, role('accent')))
    const words = [lookWords(main), accent && lookWords(accent) && `والأرجل ${lookWords(accent)}`].filter(Boolean).join('، ')
    return done(right, `${title} جاهزة أمامك${words ? `، ${words}` : ''}.`, data)
  }

  const tools: ToolSpec[] = [
    define('blender.open', async ({ file }, ctx) => {
      const path = file && placed(file, '.blend')
      if (path && !existsSync(path)) throw new BlenderError('missing_file', path)
      if (session) {
        let data: any
        if (path && key(path) !== key(session.state.file ?? '')) data = await call('open_file', { path, discard: announced.delete('discard') }, ctx, 120_000)
        await focus(session, ctx).catch(() => false)
        return data ? done(data.opened, `فتحت ${basename(path!)}.`, data) : done(true, 'Blender مفتوح وجاهز.', { version: session.version, pid: session.pid })
      }
      if (!starting) void launch(path)
      const s = await connected(ctx)
      await focus(s, ctx).catch(() => false)
      const data = { version: s.version, pid: s.pid, file: s.state.file, secondInstance: besideForeign }
      if (path && key(s.state.file ?? '') !== key(path)) return { ok: false, verified: false, summary: 'فتحت Blender لكن الملف لم يُفتح.', data }
      return done(true, besideForeign ? 'لديك Blender مفتوح ولا أستطيع التحكم فيه، ففتحت نسخة أخرى وتركت نسختك كما هي.' : path ? `فتحت ${basename(path)} في Blender.` : 'فتحت Blender.', data)
    }, (args) => (args.file && session && key(placed(args.file, '.blend')) !== key(session.state.file ?? '') ? assessDiscard() : null)),

    define('blender.new', async (_args, ctx) => {
      // Asked for an empty scene: what was open before is not brought back, its copy stays in the recovery folder.
      await connected(ctx, true)
      const data = await call('new', { discard: announced.delete('discard') }, ctx, 60_000)
      return done(data.objects === 0 && !data.dirty, 'مشهد جديد فارغ.', data)
    }, assessDiscard),

    define('blender.create_table', async (args, ctx) => created(await call('create_table', args, ctx), SHAPES[args.shape ?? 'rectangular']!, args.top, args.legs)),

    define('blender.create_furniture', async (args, ctx) => {
      const data = await call('create_furniture', args, ctx)
      const result = created(data, FURNITURE[args.kind]!, args.main, args.accent)
      return { ...result, summary: result.summary.replace('جاهزة', 'جاهز') }
    }),

    define('blender.create_human', human),

    define('blender.find_model', async ({ query, location }, ctx) => {
      if (!options.library) throw new BlenderError('no_library', 'no library')
      void connected(ctx).catch(() => undefined)
      const found = await options.library.find(query, ctx.signal).catch((e) => { throw ctx.signal.aborted ? CANCELLED() : new BlenderError('no_library', (e as Error).message) })
      if (!found) return { ok: false, verified: false, summary: `لا يوجد مجسم جاهز لهذا في المكتبة المجانية، فأصمّمه بنفسي.`, error: `nothing for "${query}"; design it with blender.compose` }
      const data = await call('bring', { file: found.file, title: found.name, ...(location && { location }) }, ctx, 120_000)
      return done((data.created as SeenGroup).parts.length > 0, `وضعت ${quote(found.name)} أمامك، وهو مجسم واقعي مجاني من Poly Haven.`, { ...data, source: found.page })
    }),

    define('blender.make', async ({ thing, name, color, second, material, roughness, height_cm, size, location, imagined }, ctx) => {
      const { ar } = THINGS_BUILT[thing]!
      void connected(ctx).catch(() => undefined)
      // Like a designer: its pictures first, on the screen of the user, then the building.
      const looked = !imagined && !!options.pictures && (await options.pictures(name ?? ar, ctx).catch(() => false))
      const session = await connected(ctx)
      if (looked) {
        await pause(LOOKING_MS, undefined, { signal: ctx.signal }).catch(() => { throw CANCELLED() })
        await focus(session, ctx).catch(() => false)
      }
      const parts = buildThing(thing, { color, second, material }).map((p) => (roughness !== undefined && p.role === 'main' ? { ...p, roughness } : p))
      const factor = size === 'small' ? 0.6 : size === 'large' ? 1.7 : undefined
      const data = await call('compose', { name: thing.split('_').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' '), parts, ...(height_cm && { height: height_cm / 100 }), ...(!height_cm && factor && { factor }), ...(location && { location }) }, ctx, 120_000)
      const seen = data.created as SeenGroup
      const right = seen.parts.length >= parts.length && (!height_cm || Math.abs((seen.size?.[2] ?? 0) - height_cm / 100) < height_cm / 2000)
      return done(right, `${looked ? `فتحت لك صور ${quote(name ?? ar)} في غوغل، ثم بنيت المجسم` : `بنيت ${quote(name ?? ar)}`} من ${seen.parts.length} قطعة.`, data)
    }),

    define('blender.compose', async (args, ctx) => {
      await focus(await connected(ctx), ctx).catch(() => false)
      const data = await call('compose', args, ctx, 120_000)
      return done((data.created as SeenGroup).parts.length >= args.parts.length, `صمّمت ${quote(args.name)} من ${(data.created as SeenGroup).parts.length} قطعة.`, data)
    }),

    define('blender.add_object', async (args, ctx) => {
      const data = await call('add_object', args, ctx)
      const seen = (data.created as SeenGroup).parts
      const look = { color: args.color, material: args.material, roughness: args.roughness }
      const placed = !args.location || args.location.every((v, i) => Math.abs(v - seen[0]!.location[i]!) < 0.001)
      const words = lookWords(look)
      return done(lookMatches(look, seen) && placed && (!args.text || seen[0]!.text === args.text), `أضفت ${PRIMITIVES[args.kind]}${words ? `، ${words}` : ''}.`, data)
    }),

    define('blender.set_look', async (args, ctx) => {
      const data = await call('set_look', args, ctx)
      const target = args.target.toLowerCase()
      const whole = TARGETS[target] && target !== 'last' ? undefined : thingInArabic(data.of)
      if (whole) return done(lookMatches(args, data.changed), `غيّرت ${quote(whole)}: ${lookWords(args) || 'ملمس جديد'}.`, data)
      return done(lookMatches(args, data.changed), `${TARGETS[target] ?? nameInArabic(target) ?? PRIMITIVES[target] ?? args.target} ${target === 'legs' ? 'صارت' : 'صار'} ${lookWords(args) || 'بالملمس الجديد'}.`, data)
    }),

    define('blender.remove', async ({ target }, ctx) => {
      // The whole scene is emptied by its own tool, which looks after unsaved work.
      if (/^(?:all|everything|scene)$/i.test(target.trim())) return failure('هذه تحذف كل ما في المشهد. قل «مشروع جديد» لتبدأ من مشهد فارغ.', 'use blender.new for an empty scene')
      const data = await call('remove', { target }, ctx)
      return done(data.gone === true, `حذفت ${TARGETS[target.toLowerCase()] ?? quote(thingInArabic(data.removed[0]) ?? nameInArabic(target) ?? target)}. قل «تراجع» لأعيده.`, data)
    }),

    define('blender.transform', async (args, ctx) => {
      const data = await call('transform', args, ctx)
      const moved = (data.changed as { before: SeenGroup; after: SeenGroup }[]).every(({ before, after }) => JSON.stringify([before.size, before.center, before.parts.map((p) => p.location)]) !== JSON.stringify([after.size, after.center, after.parts.map((p) => p.location)]))
      const bigger = typeof args.scale === 'number' ? (args.scale > 1 ? 'كبرته' : 'صغرته') : args.scale ? 'غيرت حجمه' : args.rotate ? 'أدرته' : 'حركته'
      return done(moved && data.changed.length > 0, `${bigger}.`, data)
    }),

    define('blender.lighting', async (args, ctx) => {
      const data = await call('lighting', args, ctx)
      return done(data.lighting.preset === args.preset && data.lighting.lights > 0, `الإضاءة صارت ${LIGHTING[args.preset]}.`, data)
    }),

    define('blender.camera', async (args, ctx) => {
      const data = await call('camera', args, ctx)
      return done(data.camera.active && data.camera.framed === 1, 'ضبطت الكاميرا على المشهد.', data)
    }),

    define('blender.inspect', async (_args, ctx) => {
      const { image, ...data } = await call('inspect', { image: true }, ctx)
      const n = data.objectCount as number
      return done(true, n ? `في المشهد ${n === 1 ? 'مجسم واحد' : n === 2 ? 'مجسمان' : `${n} مجسمات`}${data.unsaved ? '، وفيه تعديلات غير محفوظة' : ''}.` : 'المشهد فارغ.', data, image && `data:image/png;base64,${image}`)
    }),

    define('blender.undo', async (args, ctx) => {
      const data = await call('undo', args, ctx)
      const n = data.undone.length as number
      const also = data.userChangesUndone ? ' وأُلغي معها تعديل أجريته أنت بعدها، ويمكنك إعادته بـ Ctrl+Shift+Z.' : '.'
      return done(n === (args.steps ?? 1), `تراجعت عن ${n === 1 ? 'آخر خطوة' : n === 2 ? 'آخر خطوتين' : `آخر ${n} خطوات`}${also}`, data)
    }),

    define('blender.save', async (args, ctx) => {
      await connected(ctx)
      const path = args.path || !session?.state.file ? destination(args.path, '.blend', 'LAMH') : session.state.file
      const data = await call('save', { path }, ctx, 120_000)
      const file = await stat(path).catch(() => null)
      ownFiles.add(key(path))
      return done(!!file?.size && !data.dirty && key(data.path) === key(path), `حفظت المشروع باسم ${basename(path)}.`, { ...data, path })
    }, (args) => assessWrite(args.path, '.blend')),

    // Renders and exports work on a copy, so they must not hold the lock that editing needs.
    { ...define('blender.render', async (args, ctx) => {
      const quality = args.quality ?? 'preview'
      const width = args.width ?? (args.height ? Math.round((args.height * 16) / 9) : quality === 'preview' ? 1280 : 1920)
      const height = args.height ?? Math.round((width * 9) / 16)
      await connected(ctx)
      const output = freeName(outputDir, `${stem()}_render`, '.png')
      await mkdir(outputDir, { recursive: true })
      const started = Date.now()
      const { image, ...data } = await runJob({ job: 'render', quality, width, height, output }, ctx, quality === 'preview' ? 5 * 60_000 : 45 * 60_000)
      const size = await pngSize(output)
      ownFiles.add(key(output))
      return done(size?.width === width && size.height === height, `الرندر جاهز في مجلد ${basename(outputDir)}.`, { ...data, path: output, width, height, seconds: Math.round((Date.now() - started) / 100) / 10 }, image)
    }), resource: 'blender.job' },

    { ...define('blender.export', async (args, ctx) => {
      await connected(ctx)
      const extension = `.${args.format}`
      const output = destination(args.path, extension, stem())
      await mkdir(dirname(output), { recursive: true })
      const data = await runJob({ job: 'export', format: args.format, output, ...('unreal' in args && { unreal: true }) }, ctx, 10 * 60_000)
      const written = await readFile(output)
      const glb = args.format === 'glb' ? inspectGlb(written) : null
      ownFiles.add(key(output))
      return done(args.format === 'glb' ? !!glb && glb.meshes > 0 : written.length > 200 && data.meshes > 0, `صدّرت المشهد بصيغة ${args.format.toUpperCase()} باسم ${basename(output)}.`, { ...data, ...glb, path: output, bytes: written.length })
    }, (args) => assessWrite(args.path, `.${args.format}`)), resource: 'blender.job' },

    define('blender.python', async (args, ctx) => {
      ctx.log('blender.python', { sha256: createHash('sha256').update(args.code).digest('hex'), purpose: args.purpose })
      const data = await call('python', { code: args.code }, ctx, 10 * 60_000)
      return done(true, 'عمل الكود من دون أخطاء.', data)
    })
  ]

  return {
    tools,
    /** Closes the Blender this application works in. Unsaved work is kept as a copy that comes back with the next start. null: that window is another Blender. */
    async quit(pid: number, ctx: ToolContext): Promise<ToolResult | null> {
      const s = session
      if (!s || s.pid !== pid) return null
      const { dirty } = s.state
      s.asked = true
      await s.request('quit', {}, ctx, 30_000)
      for (const end = Date.now() + 10_000; session === s && Date.now() < end && !ctx.signal.aborted; ) await new Promise((r) => setTimeout(r, 50))
      if (session === s) return { ok: false, verified: true, summary: 'لم يُغلق Blender بعد.', error: 'still open' }
      return { ok: true, verified: true, summary: dirty ? 'أغلقت Blender، وعملك غير المحفوظ محفوظ عندي.' : 'أغلقت Blender.' }
    },
    cancelBelow(epoch) {
      floor = Math.max(floor, epoch)
      session?.cancelBelow(floor)
    },
    status: () => ({ connected: !!session, starting: !!starting, version: session?.version, pid: session?.pid, dirty: session?.state.dirty ?? false, file: session?.state.file ?? null }),
    async dispose() {
      disposed = true
      guide.dispose()
      for (const job of jobs) job.kill()
      const s = session
      session = null
      s?.disconnect()
    }
  }
}

async function pngSize(path: string): Promise<{ width: number; height: number } | null> {
  const file = await open(resolve(path)).catch(() => null)
  if (!file) return null
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(24), 0, 24, 0)
    return bytesRead === 24 && buffer.readUInt32BE(0) === 0x89504e47 ? { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) } : null
  } finally {
    await file.close()
  }
}
