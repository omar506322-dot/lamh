/** JSON-RPC client of NexoraHost.exe: the only door to Windows. */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import type { HostClient, HostMethods, HostNotification } from '@shared/contracts'
import { HOST_ERRORS } from '@shared/contracts'

/** Codes the host adds to HOST_ERRORS. */
export const HOST_EXTRA_ERRORS = { protectedField: -32006, failed: -32007, cancelled: -32008, disconnected: -32050, /** The host calls it invalid params; the user should hear which key. */ unknownKey: -32051 } as const

export class HostError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown
  ) {
    super(message)
    this.name = 'HostError'
  }
}

export interface HostStatus {
  connected: boolean
  /** Set when the host is down and when the next start will be tried. */
  message?: string
  retryInMs?: number
}

/** What host.hello reports beyond the contract. false: another program owns the shortcut and the keyboard hook answers it. */
export type HostHello = HostMethods['host.hello'][1] & { hotkeys?: { emergencyStop: boolean; toggleListen: boolean; hook: boolean } }

export interface NexoraHostClient extends HostClient {
  /** Resolves when the first host process has answered host.hello. */
  start(): Promise<HostHello>
  dispose(): Promise<void>
  onStatus(fn: (s: HostStatus) => void): () => void
  readonly hello: HostHello | null
}

export interface HostClientOptions {
  exePath: string
  log: (message: string, data?: unknown) => void
  /** For tests: arguments placed before the client's own. */
  args?: string[]
  backoffMs?: { first: number; max: number; stableAfter: number }
}

type Method = keyof HostMethods
type Epoch = { epoch: number }

const DEFAULT_TIMEOUT = 10_000
/** The host has its own shorter limits; these only catch a host that stopped answering altogether. */
const TIMEOUTS: Partial<Record<Method, number>> = {
  'host.halt': 500,
  'host.setEpoch': 500,
  'host.resume': 1_000,
  'apps.search': 20_000,
  'apps.launch': 20_000,
  'screen.ocr': 20_000
}

export function timeoutFor(method: Method, params: unknown): number {
  if (method === 'windows.waitFor') return (params as { timeoutMs: number }).timeoutMs + 3_000
  // Typing is paced on purpose: about 2 ms a character, more on a busy machine.
  if (method === 'input.type') return 10_000 + (params as { text: string }).text.length * 15
  return TIMEOUTS[method] ?? DEFAULT_TIMEOUT
}

export function nextBackoff(previous: number, aliveMs: number, b: Required<HostClientOptions>['backoffMs']): number {
  return previous === 0 || aliveMs >= b.stableAfter ? b.first : Math.min(previous * 2, b.max)
}

/** Splits a byte stream into lines; a multi-byte letter cut between two chunks stays intact. */
export function lineSplitter(onLine: (line: string) => void): (chunk: Buffer) => void {
  let parts: Buffer[] = []
  return (chunk) => {
    let start = 0
    for (let nl = chunk.indexOf(10); nl !== -1; nl = chunk.indexOf(10, start)) {
      parts.push(chunk.subarray(start, nl))
      const line = Buffer.concat(parts).toString('utf8').trim()
      parts = []
      start = nl + 1
      if (line) onLine(line)
    }
    if (start < chunk.length) parts.push(chunk.subarray(start))
  }
}

interface Pending {
  method: Method
  resolve(v: unknown): void
  reject(e: Error): void
  cleanup(): void
}

export function createHostClient(options: HostClientOptions): NexoraHostClient {
  const { exePath, log } = options
  const backoff = options.backoffMs ?? { first: 250, max: 10_000, stableAfter: 30_000 }
  const pending = new Map<number, Pending>()
  const listeners = new Set<(n: HostNotification) => void>()
  const statusListeners = new Set<(s: HostStatus) => void>()

  let child: ChildProcessWithoutNullStreams | null = null
  let ready = false
  let hello: HostHello | null = null
  let started = false
  let disposed = false
  let nextId = 1
  let delay = 0
  let timer: NodeJS.Timeout | null = null
  // A new host process starts at epoch 0 and not halted. Both are restored before it accepts any call, or a cancelled
  // action could slip through after a crash.
  let epoch = 0
  let halted = false

  const setStatus = (s: HostStatus) => {
    for (const fn of statusListeners) fn(s)
  }

  function failPending(reason: string) {
    const calls = [...pending.values()]
    pending.clear()
    for (const p of calls) {
      p.cleanup()
      p.reject(new HostError(HOST_EXTRA_ERRORS.disconnected, `${p.method}: ${reason}`))
    }
  }

  function send(proc: ChildProcessWithoutNullStreams, message: object) {
    if (proc.stdin.writable) proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  }

  function request<M extends Method>(proc: ChildProcessWithoutNullStreams, method: M, params: HostMethods[M][0], signal?: AbortSignal, timeoutMs = timeoutFor(method, params)) {
    return new Promise<HostMethods[M][1]>((resolve, reject) => {
      if (signal?.aborted) return reject(new HostError(HOST_EXTRA_ERRORS.cancelled, `${method}: cancelled before it was sent`))
      const id = nextId++
      /** The host is told as well: giving up here must also stop a half-typed text over there. */
      const abandon = (error: HostError) => {
        const call = pending.get(id)
        if (!call) return
        pending.delete(id)
        call.cleanup()
        send(proc, { method: '$/cancel', params: { id: String(id) } })
        reject(error)
      }
      const onAbort = () => abandon(new HostError(HOST_EXTRA_ERRORS.cancelled, `${method}: cancelled`))
      const timeout = setTimeout(() => abandon(new HostError(HOST_ERRORS.timeout, `${method}: no answer within ${timeoutMs} ms`)), timeoutMs)
      signal?.addEventListener('abort', onAbort, { once: true })
      pending.set(id, {
        method,
        resolve: resolve as (v: unknown) => void,
        reject,
        cleanup: () => {
          clearTimeout(timeout)
          signal?.removeEventListener('abort', onAbort)
        }
      })
      send(proc, { id, method, params })
    })
  }

  function onLine(line: string) {
    let message: { id?: number | null; method?: string; params?: unknown; result?: unknown; error?: { code: number; message: string; data?: unknown } }
    try {
      message = JSON.parse(line)
    } catch {
      log('host sent something that is not JSON', { length: line.length })
      return
    }
    if (message.method) {
      const notification = { method: message.method, params: message.params } as HostNotification
      // The host stops itself on its hotkey; remember it, in case the host dies before the main process reacts.
      if (notification.method === 'event.hotkey' && notification.params.name === 'emergencyStop') halted = true
      for (const fn of listeners) {
        try {
          fn(notification)
        } catch (e) {
          log('host notification listener failed', e)
        }
      }
      return
    }
    const call = message.id == null ? undefined : pending.get(message.id)
    if (!call) return // Answer to a call that timed out or was cancelled.
    pending.delete(message.id!)
    call.cleanup()
    if (message.error) call.reject(new HostError(message.error.code, message.error.message, message.error.data ?? undefined))
    else call.resolve(message.result)
  }

  async function launch(recovering: boolean): Promise<HostHello> {
    const startedAt = Date.now()
    const proc = spawn(exePath, [...(options.args ?? []), '--owner', String(process.pid), ...(recovering ? ['--recover'] : [])], { windowsHide: true, stdio: 'pipe' })
    child = proc
    proc.stdout.on('data', lineSplitter(onLine))
    proc.stderr.on('data', lineSplitter((line) => log(`host: ${line}`)))
    proc.stdin.on('error', () => undefined) // The exit handler below reports it.
    let gone = false
    const down = (reason: string) => {
      if (gone) return
      gone = true
      if (child === proc) child = null
      ready = false
      failPending(reason)
      if (disposed) return
      delay = nextBackoff(delay, Date.now() - startedAt, backoff)
      log(`${reason}; restarting in ${delay} ms`)
      setStatus({ connected: false, message: reason, retryInMs: delay })
      timer = setTimeout(() => void launch(true).catch(() => undefined), delay)
    }
    proc.on('error', (e) => down(`the host could not start: ${e.message}`))
    proc.on('exit', (code, signal) => down(`the host stopped (${signal ?? code})`))

    try {
      const answer = (await request(proc, 'host.hello', {})) as HostHello
      if (halted) await request(proc, 'host.halt', { epoch, reason: 'restored after restart' })
      else if (epoch > 0) await request(proc, 'host.setEpoch', { epoch })
      hello = answer
      ready = true
      if (answer.hotkeys && !(answer.hotkeys.emergencyStop && answer.hotkeys.toggleListen)) log('a global shortcut is owned by another program; the keyboard hook answers it instead', answer.hotkeys)
      setStatus({ connected: true })
      return answer
    } catch (e) {
      proc.kill() // Alive but not answering: the exit handler starts another one.
      throw e
    }
  }

  const client: NexoraHostClient = {
    get connected() {
      return ready
    },
    get hello() {
      return hello
    },
    start: () => {
      if (disposed) return Promise.reject(new Error('the host client was disposed'))
      if (started) return Promise.reject(new Error('the host client is already started'))
      started = true
      return launch(false)
    },
    async call(method, params, opts) {
      if (method === 'host.setEpoch' || method === 'host.halt' || method === 'host.resume') {
        epoch = Math.max(epoch, (params as Epoch).epoch)
        if (method === 'host.halt') halted = true
        if (method === 'host.resume' && (params as Epoch).epoch >= epoch) halted = false
      }
      const proc = child
      if (!proc || !ready) throw new HostError(HOST_EXTRA_ERRORS.disconnected, `${method}: the host is not running`)
      try {
        return await request(proc, method, params, opts?.signal, opts?.timeoutMs)
      } catch (e) {
        // A stop that is not confirmed is not a stop. Without the process nothing can be injected any more.
        if (method === 'host.halt' && e instanceof HostError && e.code === HOST_ERRORS.timeout && child === proc) {
          log('halt was not confirmed; terminating the host')
          proc.kill()
        }
        throw e
      }
    },
    onNotification(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    onStatus(fn) {
      statusListeners.add(fn)
      return () => statusListeners.delete(fn)
    },
    async dispose() {
      if (disposed) return
      disposed = true
      ready = false
      if (timer) clearTimeout(timer)
      const proc = child
      failPending('the host client was disposed')
      if (!proc || proc.exitCode !== null) return
      await new Promise<void>((resolve) => {
        const force = setTimeout(() => proc.kill(), 1_000)
        proc.once('exit', () => {
          clearTimeout(force)
          resolve()
        })
        proc.stdin.end() // The host releases held keys and leaves.
      })
    }
  }
  return client
}
