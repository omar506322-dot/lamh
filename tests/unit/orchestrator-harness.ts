import { implement, catalog, type ToolName } from '@shared/tool-catalog'
import type { Bus, BusEvents, HostClient, HostNotification, LiveIntent, ToolContext, ToolResult, ToolSpec } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { createStore, type Store } from '../../src/main/memory/store'
import { createOrchestrator } from '../../src/main/orchestrator'
import { createPolicyEngine } from '../../src/main/policy'
import { createRegistry } from '../../src/main/tools/registry'

export interface Call {
  tool: string
  args: Record<string, unknown>
  ctx: ToolContext
  /** Settles the tool, also after it was aborted. */
  finish(result?: Partial<ToolResult>): void
  settled: boolean
}

export const ok = (patch: Partial<ToolResult> = {}): ToolResult => ({ ok: true, verified: true, summary: 'تم', ...patch })

/** The real orchestrator, policy, registry, bus and SQLite store. Only the tools' bodies and the Windows host are doubles. */
export function harness(opts: { store?: Store; now?: () => number; tools?: ToolName[]; assess?: Partial<Record<ToolName, ToolSpec['assess']>>; onStart?: (call: Call) => void } = {}) {
  const now = opts.now ?? Date.now
  const store = opts.store ?? createStore({ path: ':memory:' })
  const bus: Bus = createBus()
  const policy = createPolicyEngine({ store: store.audit, now })
  const registry = createRegistry()
  const calls: Call[] = []
  const events: { name: keyof BusEvents; payload: unknown }[] = []
  for (const name of ['task', 'approval', 'approvalResolved', 'log', 'metric'] as const) bus.on(name, (payload) => void events.push({ name, payload }))

  for (const name of opts.tools ?? (Object.keys(catalog) as ToolName[])) {
    registry.register(implement(name, {
      ...(opts.assess?.[name] && { assess: opts.assess[name] }),
      run: (args, ctx) => new Promise<ToolResult>((resolve) => {
        const call: Call = { tool: name, args: args as Record<string, unknown>, ctx, settled: false, finish(result) { call.settled = true; resolve(ok(result)) } }
        calls.push(call)
        opts.onStart?.(call)
      })
    }))
  }

  const host = {
    connected: true, halted: false, epoch: 0, log: [] as string[],
    listeners: new Set<(n: HostNotification) => void>(),
    call(method: string, params: { epoch?: number }) {
      host.log.push(`${method}:${params.epoch}`)
      if (method === 'host.halt') { host.halted = true; host.epoch = Math.max(host.epoch, params.epoch!) }
      if (method === 'host.setEpoch') host.epoch = Math.max(host.epoch, params.epoch!)
      if (method === 'host.resume') {
        if (params.epoch! < host.epoch) return Promise.reject(new Error('stale epoch'))
        host.halted = false
      }
      return Promise.resolve({})
    },
    onNotification(fn: (n: HostNotification) => void) { host.listeners.add(fn); return () => host.listeners.delete(fn) },
    notify(n: HostNotification) { for (const fn of host.listeners) fn(n) }
  }
  const orchestrator = createOrchestrator({ registry, policy, host: host as unknown as HostClient, bus, store, now })

  let n = 0
  const act = (tool: ToolName, args: Record<string, unknown> = {}, extra: Partial<Extract<LiveIntent, { kind: 'action' }>> = {}): string => {
    const key = extra.key ?? `u:${tool}#${++n}`
    orchestrator.handleIntent({ kind: 'action', key, tool, args, confidence: 0.95, complete: true, stable: true, utteranceId: 'u', text: `${tool} ${n}`, ...extra })
    return key
  }
  const amend = (target: string, patch: Record<string, unknown>, key = `u:amend#${++n}`): boolean =>
    orchestrator.handleIntent({ kind: 'amend', key, target, patch, confidence: 0.9, stable: true, utteranceId: 'u', text: 'تعديل' })
  const say = (type: 'partial' | 'final', utteranceId: string, text = '…'): void => bus.emit('voice', { type, utteranceId, text, at: now() })
  return {
    orchestrator, policy, registry, bus, store, host, calls, events, act, amend, say,
    tools: () => calls.map((c) => c.tool),
    open: (tool?: string) => calls.filter((c) => !c.settled && (!tool || c.tool === tool)),
    /** Finishes the oldest unfinished call of a tool. */
    done(tool: ToolName, result?: Partial<ToolResult>) {
      const call = calls.find((c) => c.tool === tool && !c.settled)
      if (!call) throw new Error(`${tool} is not running; ran: ${calls.map((c) => c.tool).join()}`)
      call.finish(result)
      return tick()
    },
    steps: () => orchestrator.tasks().flatMap((t) => t.steps),
    logs: () => events.filter((e) => e.name === 'log').map((e) => (e.payload as BusEvents['log']).message),
    approvals: () => events.filter((e) => e.name === 'approval').map((e) => e.payload as BusEvents['approval'])
  }
}

/** Lets every promise callback already due run. */
export const tick = async (): Promise<void> => { for (let i = 0; i < 12; i++) await Promise.resolve() }

/** Small seeded generator, so a failing interleaving can be replayed. */
export function random(seed: number) {
  let a = seed >>> 0
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return { next, int: (max: number) => Math.floor(next() * max), pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!, chance: (p: number) => next() < p }
}
