import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { BrainError } from './http'
import type { Endpoint } from './providers/chat'
import type { LocalStatus } from './types'

export const LOCAL_CONTEXT = 12_288
const START_MS = 120_000
/** After this long without a question the model leaves the video memory, so Blender can have it. The next one reloads it. */
const SLEEP_AFTER_S = 600
const OLLAMA = 'http://127.0.0.1:11434'
const MISSING = 'ما لقيت نموذج ذكاء محلي على الجهاز. اختار ملف GGUF من الإعدادات، أو أضف مفتاح Gemini المجاني.'

export interface LocalFiles { exe: string; model: string; mmproj?: string }

/** llama.cpp and the model installed by the user's NEXORA app are used in place and never written to. */
export function findLocal(modelPath: string | undefined, base = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'NEXORA')): LocalFiles | null {
  let exe = ''
  try {
    exe = (JSON.parse(readFileSync(join(base, 'engine', 'current.json'), 'utf8')) as { exe?: string }).exe ?? ''
  } catch { /* not installed */ }
  if (!exe || basename(exe).toLowerCase() !== 'llama-server.exe' || !existsSync(exe)) return null
  const dir = join(base, 'models')
  const model = modelPath || (existsSync(dir) ? readdirSync(dir).filter((f) => /\.gguf$/i.test(f) && !/mmproj/i.test(f)).map((f) => join(dir, f))[0] : undefined)
  if (!model || !/\.gguf$/i.test(model) || !existsSync(model)) return null
  // The picture half of a vision model sits next to it.
  const mmproj = [model.replace(/\.gguf$/i, '.mmproj.gguf'), join(dirname(model), `mmproj-${basename(model)}`)].find((f) => existsSync(f))
  return { exe, model, ...(mmproj && { mmproj }) }
}

export const serverArgs = (files: LocalFiles, port: number): string[] => [
  '-m', files.model, ...(files.mmproj ? ['--mmproj', files.mmproj] : []),
  '--host', '127.0.0.1', '--port', String(port), '--cors-origins', 'localhost', '--no-ui', '--no-slots',
  '-c', String(LOCAL_CONTEXT), '-np', '1',
  // The fit target leaves video memory for Whisper and Blender; layers that do not fit run on the processor.
  // Thinking, where it is switched on, is cut at about ten seconds.
  '--reasoning-budget', '400', '--fit-target', '1536', '--cache-ram', '512',
  // The model cannot rewind to any point of a prompt, only to a checkpoint; close ones keep a changed tool list cheap.
  '--checkpoint-min-step', '256', '--sleep-idle-seconds', String(SLEEP_AFTER_S)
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
  status(): LocalStatus
  dispose(): Promise<void>
}

export function createLocalModel(getModelPath: () => string | undefined, onStatus: (s: LocalStatus) => void = () => {}): LocalModel {
  let status: LocalStatus = { state: 'stopped', vision: false }
  let child: ChildProcess | null = null
  let endpoint: (Endpoint & { path: string | undefined }) | null = null
  let starting: Promise<Endpoint> | null = null
  let disposed = false
  const note = join(tmpdir(), 'nexora-skydive', 'llama-server.pid')
  const set = (s: LocalStatus): void => { status = s; onStatus(s) }

  async function launch(files: LocalFiles): Promise<Endpoint> {
    const name = basename(files.model).replace(/\.gguf$/i, '')
    set({ state: 'starting', model: name, vision: !!files.mmproj })
    await reapOrphan(note).catch(() => undefined)
    const port = await freePort()
    if (disposed) throw new BrainError('local_failed', 'النموذج المحلي توقف.', 'disposed')
    // A one-time key keeps web pages and other programs on this PC away from the model.
    const key = randomBytes(24).toString('hex')
    const { SystemRoot, PATH, Path, TEMP, TMP, LOCALAPPDATA, USERPROFILE } = process.env
    const proc = spawn(files.exe, serverArgs(files, port), { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], env: { SystemRoot, PATH: PATH ?? Path, TEMP, TMP, LOCALAPPDATA, USERPROFILE, LLAMA_API_KEY: key } })
    child = proc
    let log = ''
    let gone: string | null = null
    proc.stderr.setEncoding('utf8').on('data', (d: string) => { log = (log + d).slice(-4000) })
    proc.once('error', (e) => { gone = e.message })
    proc.once('exit', (code) => {
      gone ??= `llama-server exited with code ${code}: ${log.slice(-600)}`
      if (child !== proc) return
      child = null
      endpoint = null
      if (!disposed && status.state === 'ready') set({ state: 'failed', model: name, vision: false, error: gone })
    })
    if (proc.pid) {
      mkdirSync(dirname(note), { recursive: true })
      writeFileSync(note, `${proc.pid} ${process.pid}`)
    }
    for (const deadline = Date.now() + START_MS; Date.now() < deadline; ) {
      if (gone) break
      const ready = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false)
      if (ready) {
        set({ state: 'ready', model: name, vision: !!files.mmproj, pid: proc.pid! })
        return { url: `http://127.0.0.1:${port}/v1`, headers: { authorization: `Bearer ${key}` }, vision: !!files.mmproj }
      }
      await new Promise((r) => setTimeout(r, 100))
    }
    proc.kill()
    throw new BrainError('local_failed', 'النموذج المحلي ما اشتغل. يمكن ذاكرة الجهاز مليانة.', gone ?? `not ready after ${START_MS} ms`)
  }

  /** A running Ollama with a model that can use tools serves as well. */
  async function ollama(): Promise<Endpoint | null> {
    const ask = async (path: string, body?: object): Promise<any> => {
      const r = await fetch(OLLAMA + path, { signal: AbortSignal.timeout(1500), ...(body && { method: 'POST', body: JSON.stringify(body) }) })
      return r.ok ? r.json() : null
    }
    try {
      for (const { name } of ((await ask('/api/tags'))?.models ?? []) as { name: string }[]) {
        const can: string[] = (await ask('/api/show', { model: name }))?.capabilities ?? []
        if (!can.includes('tools')) continue
        set({ state: 'ready', model: name, vision: can.includes('vision') })
        return { url: `${OLLAMA}/v1`, headers: {}, model: name, vision: can.includes('vision') }
      }
    } catch { /* not running */ }
    return null
  }

  async function start(path: string | undefined): Promise<Endpoint> {
    const files = findLocal(path)
    const found = files ? await launch(files) : await ollama()
    if (!found) throw new BrainError('local_missing', MISSING, path ? `not usable: ${path}` : 'no llama.cpp model and no Ollama')
    // Ollama is not ours and may stop at any time, so it is looked up again for every request.
    if (files) endpoint = { ...found, path }
    return found
  }

  return {
    status: () => status,
    connect(signal) {
      if (disposed) return Promise.reject(new BrainError('local_failed', 'النموذج المحلي توقف.', 'disposed'))
      const path = getModelPath()
      if (endpoint && !starting) {
        if (endpoint.path === path) return Promise.resolve(endpoint)
        // Another model file was chosen in the settings.
        endpoint = null
        child?.kill()
        child = null
      }
      starting ??= start(path)
        .catch((e: unknown) => {
          const error = e instanceof BrainError ? e : new BrainError('local_failed', 'النموذج المحلي ما اشتغل.', String(e))
          set({ state: error.code === 'local_missing' ? 'missing' : 'failed', vision: false, error: error.detail || error.message })
          throw error
        })
        .finally(() => { starting = null })
      return orAbort(starting, signal)
    },
    async dispose() {
      disposed = true
      endpoint = null
      const proc = child
      child = null
      if (proc && proc.exitCode === null) {
        const ended = new Promise((r) => proc.once('exit', r))
        proc.kill()
        await Promise.race([ended, new Promise((r) => setTimeout(r, 2000))])
      }
      if (existsSync(note) && readFileSync(note, 'utf8').endsWith(` ${process.pid}`)) rmSync(note, { force: true })
      status = { state: 'stopped', vision: false }
    }
  }
}
