import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { constants, homedir, setPriority, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { freeRamMb, planFor, type Room, type Setup } from './capacity'
import { BrainError } from './http'
import type { Endpoint } from './providers/chat'
import { vcRuntime } from '../voice/stt'
import type { LocalStatus } from './types'

const START_MS = 120_000
const MINUTE = 60_000
/** Without a question for this long the model leaves the memory to other programs. The next one reloads it. */
const REST_AFTER_MS = { normal: 10 * MINUTE, game: 2 * MINUTE }
const LOOK_EVERY_MS = 15_000
/** Below this the PC starts swapping, so an idle model goes soon; not at once, or every request would load it again. */
const TIGHT = { ramMb: 900, afterMs: 45_000 }
const OLLAMA = 'http://127.0.0.1:11434'
const MISSING = 'لم أجد نموذج ذكاء محلياً على الجهاز. اختر ملف GGUF من الإعدادات، أو أضف مفتاح Gemini المجاني.'
const NO_ROOM = 'ذاكرة الجهاز ممتلئة الآن، فلم أشغّل النموذج المحلي حتى لا يتجمد الجهاز. الأوامر المباشرة تعمل، وإذا أغلقت برنامجاً ثقيلاً فسأجيبك.'

export interface LocalFiles { exe: string; model: string; mmproj?: string; draft?: string }

const modelIn = (dir: string): string | undefined => (existsSync(dir) ? readdirSync(dir).filter((f) => /\.gguf$/i.test(f) && !/mmproj/i.test(f)).map((f) => join(dir, f))[0] : undefined)

const chosenModel = (path: string | undefined): string | undefined => {
  if (!path || !existsSync(path)) return undefined
  return statSync(path).isDirectory() ? modelIn(path) : /\.gguf$/i.test(path) ? path : undefined
}

/** The engine LAMH fetched itself. The installer leaves a stamp per finished part; half an engine would run on the processor. */
function ownEngine(runtimeDir: string): string {
  const exe = join(runtimeDir, 'brain', 'engine', 'llama-server.exe')
  const stamps = join(runtimeDir, '.installed')
  const has = (id: string): boolean => existsSync(join(stamps, id))
  const whole = !existsSync(stamps) || has('llama-vulkan') || (has('llama-cuda') && has('llama-cudart'))
  return whole && existsSync(exe) ? exe : ''
}

/** LAMH's own engine and model first, then the ones of the user's NEXORA app, used in place and never written to. */
export function findLocal(modelPath: string | undefined, runtimeDir?: string, base = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'NEXORA')): LocalFiles | null {
  let installed = ''
  try {
    installed = (JSON.parse(readFileSync(join(base, 'engine', 'current.json'), 'utf8')) as { exe?: string }).exe ?? ''
  } catch { /* not installed */ }
  const exe = (runtimeDir && ownEngine(runtimeDir)) || installed
  if (!exe || basename(exe).toLowerCase() !== 'llama-server.exe' || !existsSync(exe)) return null
  // A path that is gone, or a folder saved as a model, must not leave the user without a brain while a model is there.
  const model = chosenModel(modelPath) || (runtimeDir && modelIn(join(runtimeDir, 'brain', 'models'))) || modelIn(join(base, 'models'))
  if (!model) return null
  // The picture half of a vision model sits next to it.
  const mmproj = [model.replace(/\.gguf$/i, '.mmproj.gguf'), join(dirname(model), `mmproj-${basename(model)}`)].find((f) => existsSync(f))
  // The helper belongs to this one model; with another it would only guess wrong.
  const helper = runtimeDir && join(runtimeDir, 'brain', 'drafts', 'mtp-Qwen3.5-4B-Q4_0.gguf')
  const draft = helper && /^Qwen3\.5-4B-/i.test(basename(model)) && existsSync(helper) ? helper : undefined
  return { exe, model, ...(mmproj && { mmproj }), ...(draft && { draft }) }
}

export const serverArgs = (files: LocalFiles, port: number, setup: Setup): string[] => [
  '-m', files.model, ...(files.mmproj && setup.eyes ? ['--mmproj', files.mmproj] : []),
  // Measured on an RTX 3050 with typical commands: 33 tokens a second without it, 80 with it; free text 33 and 40.
  ...(files.draft && setup.draft ? ['--spec-type', 'draft-mtp', '-md', files.draft, '--spec-draft-n-max', '5'] : []),
  '--host', '127.0.0.1', '--port', String(port), '--cors-origins', 'localhost', '--no-ui', '--no-slots',
  // One slot: a second one would halve the context and split the prompt cache.
  '-c', String(setup.context), '-np', '1', '-t', String(setup.threads),
  // Thinking, where it is switched on, is cut at about ten seconds.
  '--reasoning-budget', '400', '--fit-target', String(setup.keepVramMb), '--cache-ram', String(setup.promptCacheMb),
  // The model cannot rewind to any point of a prompt, only to a checkpoint; close ones keep a changed tool list cheap.
  '--checkpoint-min-step', '256'
]

async function freePort(): Promise<number> {
  const s = createServer()
  await new Promise<void>((ok, fail) => s.once('error', fail).listen(0, '127.0.0.1', ok))
  const { port } = s.address() as { port: number }
  await new Promise((ok) => s.close(ok))
  return port
}
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

/** A server whose app was killed still holds gigabytes of video memory. It is ended only if its owner is gone and the id is still a llama-server. */
async function reapOrphan(note: string): Promise<void> {
  if (!existsSync(note)) return
  const [pid, owner] = readFileSync(note, 'utf8').split(' ').map(Number)
  if (!pid || !owner || alive(owner)) return
  rmSync(note, { force: true })
  if (!alive(pid)) return
  const { stdout } = await promisify(execFile)('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { windowsHide: true })
  if (/^"llama-server\.exe"/i.test(stdout.trim())) process.kill(pid)
}

/** Fails as soon as the caller gives up; the server keeps starting for the next question. */
const orAbort = <T>(work: Promise<T>, signal: AbortSignal): Promise<T> =>
  new Promise((ok, fail) => {
    if (signal.aborted) return fail(signal.reason)
    const stop = (): void => fail(signal.reason)
    signal.addEventListener('abort', stop, { once: true })
    work.then(ok, fail).finally(() => signal.removeEventListener('abort', stop))
  })

export interface LocalModel {
  connect(signal: AbortSignal): Promise<Endpoint>
  /** Loads it before the first question, unless that would crowd the PC. False: it waits for a request that needs it. */
  ahead(signal: AbortSignal): Promise<boolean>
  /** Marks it as in use until the returned function is called. */
  hold(): () => void
  /** Tokens it can take in with the present setup. */
  context(): number
  status(): LocalStatus
  dispose(): Promise<void>
}
export interface LocalOptions {
  getModelPath(): string | undefined
  runtimeDir?: string
  /** What the PC has to spare right now. */
  room(): Promise<Room>
  playing(): boolean
  /** Said instead of "no model found" while it is still being fetched. */
  fetching?(): string | null
  onStatus?(s: LocalStatus): void
}

const sizeMb = (path: string | undefined): number => (path ? Math.round(statSync(path).size / 1_048_576) : 0)

export function createLocalModel({ getModelPath, runtimeDir, room, playing, fetching = () => null, onStatus = () => {} }: LocalOptions): LocalModel {
  let status: LocalStatus = { state: 'stopped', vision: false }
  let child: ChildProcess | null = null
  let endpoint: (Endpoint & { path: string | undefined }) | null = null
  let starting: Promise<Endpoint> | null = null
  let setup: Setup | null = null
  let disposed = false
  let inUse = 0
  let idleSince = Date.now()
  let watch: NodeJS.Timeout | undefined
  const note = join(tmpdir(), 'nexora-skydive', 'llama-server.pid')
  const set = (s: LocalStatus): void => { status = s; onStatus(s) }
  const stopped = (): BrainError => new BrainError('local_failed', 'النموذج المحلي توقف.', 'disposed')

  /** Ends the server on purpose. Its exit is then no failure. */
  function end(): ChildProcess | null {
    const proc = child
    child = null
    endpoint = null
    clearInterval(watch)
    proc?.kill()
    return proc
  }
  function rest(): void {
    if (inUse || starting || !child) return
    const idle = Date.now() - idleSince
    const patience = freeRamMb() < TIGHT.ramMb ? TIGHT.afterMs : playing() ? REST_AFTER_MS.game : REST_AFTER_MS.normal
    if (idle < patience) return
    end()
    set({ state: 'resting', vision: status.vision, ...(status.model && { model: status.model }) })
  }

  async function launch(files: LocalFiles, plan: Setup): Promise<Endpoint> {
    const name = basename(files.model).replace(/\.gguf$/i, '')
    const vision = !!files.mmproj && plan.eyes
    setup = plan
    set({ state: 'starting', model: name, vision, size: plan.size })
    await reapOrphan(note).catch(() => undefined)
    const port = await freePort()
    if (disposed) throw stopped()
    // A one-time key keeps web pages and other programs on this PC away from the model.
    const key = randomBytes(24).toString('hex')
    const { SystemRoot, PATH, Path, TEMP, TMP, LOCALAPPDATA, USERPROFILE } = process.env
    const proc = spawn(files.exe, serverArgs(files, port, plan), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { SystemRoot, PATH: [runtimeDir && vcRuntime(runtimeDir), PATH ?? Path].filter(Boolean).join(';'), TEMP, TMP, LOCALAPPDATA, USERPROFILE, LLAMA_API_KEY: key } })
    child = proc
    let log = ''
    let gone: string | null = null
    proc.stderr.setEncoding('utf8').on('data', (d: string) => { log = (log + d).slice(-4000) })
    proc.once('error', (e) => { gone = e.message })
    proc.once('exit', (code) => {
      gone ??= `llama-server exited with code ${code}: ${log.slice(-600)}`
      if (child !== proc) return
      end()
      if (status.state === 'ready') set({ state: 'failed', model: name, vision: false, error: gone })
    })
    if (proc.pid) {
      mkdirSync(dirname(note), { recursive: true })
      writeFileSync(note, `${proc.pid} ${process.pid}`)
      if (playing()) try { setPriority(proc.pid, constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* it just ended; the loop below sees that */ }
    }
    for (const deadline = Date.now() + START_MS; Date.now() < deadline; ) {
      if (gone || disposed) break
      const ready = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false)
      if (ready && !disposed) {
        idleSince = Date.now()
        watch = setInterval(rest, LOOK_EVERY_MS).unref()
        set({ state: 'ready', model: name, vision, size: plan.size, pid: proc.pid! })
        return { url: `http://127.0.0.1:${port}/v1`, headers: { authorization: `Bearer ${key}` }, vision }
      }
      await new Promise((r) => setTimeout(r, 100))
    }
    if (child === proc) end()
    throw disposed ? stopped() : new BrainError('local_failed', 'لم يعمل النموذج المحلي. ربما كانت ذاكرة الجهاز ممتلئة.', gone ?? `not ready after ${START_MS} ms`)
  }

  /** A running Ollama with a model that can use tools serves as well. */
  async function ollama(space: Room): Promise<Endpoint | null> {
    const ask = async (path: string, body?: object): Promise<any> => {
      const r = await fetch(OLLAMA + path, { signal: AbortSignal.timeout(1500), ...(body && { method: 'POST', body: JSON.stringify(body) }) })
      return r.ok ? r.json() : null
    }
    try {
      for (const { name, size = 0 } of ((await ask('/api/tags'))?.models ?? []) as { name: string; size?: number }[]) {
        if (size / 1_048_576 > space.freeRamMb + (space.freeVramMb ?? 0) - 2_000) continue
        const can: string[] = (await ask('/api/show', { model: name }))?.capabilities ?? []
        if (!can.includes('tools')) continue
        setup = null
        set({ state: 'ready', model: name, vision: can.includes('vision') })
        return { url: `${OLLAMA}/v1`, headers: {}, model: name, vision: can.includes('vision') }
      }
    } catch { /* not running */ }
    return null
  }

  async function start(path: string | undefined): Promise<Endpoint> {
    const files = findLocal(path, runtimeDir)
    const space = await room()
    if (disposed) throw stopped()
    if (!files) {
      const found = await ollama(space)
      if (!found) throw new BrainError('local_missing', fetching() ?? MISSING, path ? `not usable: ${path}` : 'no llama.cpp model and no Ollama')
      // Ollama is not ours and may stop at any time, so it is looked up again for every request.
      return found
    }
    const plan = planFor(space, sizeMb(files.model), sizeMb(files.mmproj), sizeMb(files.draft))
    if (!plan) throw new BrainError('no_room', NO_ROOM, `free: ${space.freeRamMb} MB of memory, ${space.freeVramMb ?? '?'} MB of video memory`)
    const found = await launch(files, plan).catch((e: unknown) => {
      // An engine that does not know the helper, or a card that was fuller than it said: the model works without it.
      if (!plan.draft || disposed) throw e
      return launch(files, { ...plan, draft: false })
    })
    endpoint = { ...found, path }
    return found
  }

  const model: LocalModel = {
    status: () => status,
    context: () => setup?.context ?? 8_192,
    hold() {
      inUse++
      let held = true
      return () => {
        if (!held) return
        held = false
        inUse--
        idleSince = Date.now()
      }
    },
    async ahead(signal) {
      if (endpoint || starting) return true
      const files = findLocal(getModelPath(), runtimeDir)
      if (!files || playing() || !planFor(await room(), sizeMb(files.model), sizeMb(files.mmproj))?.ahead) return false
      await model.connect(signal)
      return true
    },
    connect(signal) {
      if (disposed) return Promise.reject(stopped())
      const path = getModelPath()
      if (endpoint && !starting) {
        if (endpoint.path === path) return Promise.resolve(endpoint)
        // Another model file was chosen in the settings.
        end()
      }
      starting ??= start(path)
        .catch((e: unknown) => {
          const error = e instanceof BrainError ? e : new BrainError('local_failed', 'لم يعمل النموذج المحلي.', String(e))
          if (disposed) status = { state: 'stopped', vision: false }
          else set({ state: error.code === 'local_missing' ? 'missing' : error.code === 'no_room' ? 'crowded' : 'failed', vision: false, error: error.message })
          throw error
        })
        .finally(() => { starting = null })
      return orAbort(starting, signal)
    },
    async dispose() {
      disposed = true
      const proc = end()
      if (proc && proc.exitCode === null) await Promise.race([new Promise((r) => proc.once('exit', r)), new Promise((r) => setTimeout(r, 2000))])
      if (existsSync(note) && readFileSync(note, 'utf8').endsWith(` ${process.pid}`)) rmSync(note, { force: true })
      status = { state: 'stopped', vision: false }
    }
  }
  return model
}
