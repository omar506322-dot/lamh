import { catalog, type ToolName } from '@shared/tool-catalog'
import type { InterruptKind } from '@shared/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import corpus from '../corpus/arabic-commands.json'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { harness, random, tick, type Call } from './orchestrator-harness'

const RUNS = Number(process.env.ORCH_RUNS ?? 400)
const REPEATABLE = new Set<string>(['app.open', 'window.focus', 'window.state', 'file.open', 'browser.open', 'browser.search', 'blender.open', 'blender.set_look', 'blender.lighting', 'blender.camera', 'unreal.open', 'file.search'])

beforeEach(() => { vi.useFakeTimers({ now: 1_800_000_000_000 }) })
afterEach(() => { vi.useRealTimers() })

/** Checks what must hold at the very moment any tool starts. */
function watch(seed: number, onStart?: (call: Call) => void) {
  const live = (list: Call[]) => list.filter((c) => !c.settled && !c.ctx.signal.aborted)
  /** The orchestrator turns whatever a tool throws into a failed step, so violations are kept aside and thrown by the test. */
  const violations: unknown[] = []
  const check = (call: Call): void => {
    const at = `seed ${seed}: ${call.tool} ${JSON.stringify(call.args)}`
    expect(call.ctx.signal.aborted, `${at} started after its cancellation`).toBe(false)
    expect(call.ctx.epoch, `${at} started with an old epoch`).toBe(h.orchestrator.epoch)
    expect(h.host.halted, `${at} started while the host was halted`).toBe(false)
    expect(h.calls.filter((c) => c.ctx.stepId === call.ctx.stepId), `${at} ran twice`).toHaveLength(1)
    const spec = (c: Call) => catalog[c.tool as ToolName] as { usesInput?: boolean; resource?: string }
    const held = live(h.calls)
    expect(held.filter((c) => spec(c).usesInput).length, `${at}: two tools hold the input`).toBeLessThanOrEqual(1)
    const resources = held.flatMap((c) => spec(c).resource ?? [])
    expect(new Set(resources).size, `${at}: a resource is shared`).toBe(resources.length)
    onStart?.(call)
  }
  const h: ReturnType<typeof harness> = harness({ onStart(call) { try { check(call) } catch (error) { violations.push(error) } } })
  return Object.assign(h, { assertClean: () => { if (violations.length) throw violations[0] } })
}

/** Finishes everything; nothing that is still wanted may be left hanging. */
async function drain(h: ReturnType<typeof watch>, seed: number): Promise<void> {
  for (let round = 0; round < 200; round++) {
    await tick()
    for (const id of h.policy.pending().map((p) => p.id)) h.orchestrator.resolveApproval(id, false, 'click')
    const open = h.open()
    if (!open.length && !h.policy.pending().length) break
    for (const c of open) c.finish()
  }
  await vi.advanceTimersByTimeAsync(3100)
  const stuck = h.orchestrator.tasks().filter((t) => t.status === 'active')
  expect(stuck, `seed ${seed}: active tasks left`).toEqual([])
  h.assertClean()
}

describe('random interleavings', () => {
  it(`keeps every promise over ${RUNS} random sessions of intents, interrupts, completions and approvals`, async () => {
    let started = 0, interrupted = 0, resumed = 0
    for (let seed = 1; seed <= RUNS; seed++) {
      const r = random(seed)
      /** Marker of each command → what happened to it. */
      const commands = new Map<string, { dropped: boolean; paused: boolean; approvedIn: number; starts: number; startedIn: Set<number>; tool: string }>()
      let resumes = 0
      const marker = (call: Call): string | undefined => {
        const a = call.args
        return [a.name, a.text, a.path, a.query].find((v): v is string => typeof v === 'string' && v.startsWith('m'))
      }
      const h = watch(seed, (call) => {
        started++
        const m = marker(call)
        const c = m === undefined ? undefined : commands.get(m)
        if (!c) return
        c.starts++
        const at = `seed ${seed}: ${call.tool} ${m}`
        expect(c.dropped, `${at} started after it was cancelled`).toBe(false)
        expect(c.paused, `${at} started while paused`).toBe(false)
        if (call.tool === 'file.trash') expect(c.approvedIn, `${at} started without a click in this epoch`).toBe(call.ctx.epoch)
        expect(c.startedIn.has(call.ctx.epoch), `${at} ran twice in one epoch`).toBe(false)
        c.startedIn.add(call.ctx.epoch)
        expect(c.starts, `${at} ran too often`).toBeLessThanOrEqual(REPEATABLE.has(call.tool) ? 1 + resumes : 1)
      })
      const keys: string[] = []
      const utterances = new Set<string>()
      let n = 0
      const command = (tool: ToolName, field: string, rest: Record<string, unknown> = {}): [string, Record<string, unknown>] => {
        const m = `m${++n}`
        commands.set(m, { dropped: false, paused: false, approvedIn: -1, starts: 0, startedIn: new Set(), tool })
        return [m, { [field]: m, ...rest }]
      }
      const kinds: [ToolName, string, Record<string, unknown>?][] = [['app.open', 'name'], ['app.close', 'name'], ['input.type', 'text'], ['file.search', 'query'], ['browser.search', 'query'], ['file.trash', 'path'], ['blender.add_object', 'name', { kind: 'cube' }]]
      for (let op = 0; op < 45; op++) {
        const dice = r.int(100)
        if (dice < 28) {
          const [tool, field, rest] = r.pick(kinds)
          const [m, args] = command(tool, field, rest)
          const utteranceId = `u${r.int(4)}-${op >> 3}`
          if (r.chance(0.3)) h.say('partial', utteranceId)
          utterances.add(utteranceId)
          const key = `${utteranceId}:${m}`
          keys.push(key)
          for (let again = 0; again <= r.int(2); again++) h.act(tool, args, { key, utteranceId })
          if (r.chance(0.7)) h.say('final', utteranceId)
        } else if (dice < 38) {
          const [tool, field, rest] = r.pick(kinds)
          const [, args] = command(tool, field, rest)
          void h.orchestrator.run({ tool, args, origin: 'voice', ...(r.chance(0.5) && { taskId: `t${r.int(3)}` }) })
        } else if (dice < 66) {
          const open = h.open()
          if (open.length) r.pick(open).finish({ ok: r.chance(0.85) })
        } else if (dice < 76) {
          for (const p of h.policy.pending().slice(0, 1)) {
            const yes = r.chance(0.7)
            const c = commands.get(p.details.path as string)
            if (yes && c) c.approvedIn = h.orchestrator.epoch
            // A granted approval may only start the step now or later in this very epoch.
            h.orchestrator.resolveApproval(p.id, yes, r.chance(0.8) ? 'click' : 'voice')
            if (yes && c && h.policy.pending().some((q) => q.id === p.id)) c.approvedIn = -1
          }
        } else if (dice < 82) {
          h.amend(r.pick(['legs', 'all', 'lighting']), r.pick([{ color: '#112233' }, { scale: 1.1 }, { preset: 'night' }]))
          if (keys.length && r.chance(0.3)) h.amend('retract', {}, `${r.pick(keys)}~${op}`)
        } else if (dice < 92) {
          const kind = r.pick<InterruptKind>(['stop', 'pause', 'cancel', 'undo', 'takeover', 'replan', 'resume', 'resume'])
          if (kind === 'resume') {
            resumes++
            resumed++
            for (const c of commands.values()) c.paused = false
          } else {
            interrupted++
            const activeBefore = h.orchestrator.tasks().some((t) => t.status === 'active')
            const pausedMarkers = new Set(h.orchestrator.tasks().filter((t) => t.status === 'paused').flatMap((t) => t.steps.map((s) => String(s.args.name ?? s.args.text ?? s.args.path ?? s.args.query))))
            for (const [m, c] of commands) {
              const drops = kind === 'cancel' || kind === 'replan'
              // Cancelling drops what is active; paused work is dropped only when nothing is active.
              if (drops && !(activeBefore && pausedMarkers.has(m))) c.dropped = true
              else c.paused = true
            }
          }
          if (kind === 'takeover' && r.chance(0.5)) h.host.notify({ method: 'event.userInput', params: { kind: 'mouse' } })
          h.orchestrator.interrupt(kind)
        } else if (dice < 97) await vi.advanceTimersByTimeAsync(r.pick([5, 400, 3100, 61_000]))
        if (r.chance(0.6)) await tick()
      }
      for (const id of utterances) h.say('final', id)
      await drain(h, seed)
      expect(h.policy.audit.verify().ok).toBe(true)
      h.orchestrator.dispose()
      h.store.close()
    }
    console.log(`${RUNS} sessions, ${started} tool starts, ${interrupted} interrupts, ${resumed} resumes`)
    expect(started).toBeGreaterThan(RUNS * 5)
  }, 60_000)

  it('real sentences, streamed in random pieces through the intent engine, with random stops', async () => {
    const dev = corpus.entries.filter((e) => e.split === 'dev' && (e.context === '-' || e.context === 'T'))
    let started = 0
    for (let seed = 1; seed <= RUNS; seed++) {
      const r = random(seed * 7919)
      const h = watch(seed)
      const engine = createLiveIntentEngine({ now: Date.now, hasTool: (n) => n in catalog })
      const keysRun = new Map<string, number>()
      const handle = (list: ReturnType<typeof engine.onFinal>) => {
        for (const intent of list) {
          if ('key' in intent && intent.kind === 'action') keysRun.set(intent.key, (keysRun.get(intent.key) ?? 0) + 1)
          h.bus.emit('intent', intent)
          h.orchestrator.handleIntent(intent)
        }
      }
      for (let u = 0; u < 4; u++) {
        const id = `s${u}`
        const entry = r.pick(dev)
        engine.setContext((corpus.contexts as Record<string, object>)[entry.context]!)
        const words = entry.text.split(' ')
        let stopped = false
        for (let n = 1; n <= words.length; n++) {
          // Recognisers revise: now and then the newest word is heard wrong at first.
          const heard = words.slice(0, n)
          if (r.chance(0.15)) heard[n - 1] = r.pick(words)
          const text = heard.join(' ')
          h.say('partial', id, text)
          handle(engine.onPartial(id, text))
          await vi.advanceTimersByTimeAsync(r.pick([50, 300, 600]))
          if (r.chance(0.3)) for (const c of h.open()) if (r.chance(0.6)) c.finish({ ok: r.chance(0.9) })
          if (r.chance(0.05)) { h.orchestrator.interrupt('stop'); stopped = true }
        }
        h.say('final', id, entry.text)
        const calls = h.calls.length
        handle(engine.onFinal(id, entry.text))
        await tick()
        if (stopped) expect(h.calls.slice(calls).filter((c) => c.tool !== 'blender.undo' && !h.orchestrator.tasks().some((t) => t.status === 'active' && t.id === c.ctx.taskId)), `seed ${seed}: "${entry.text}" went on after a stop`).toEqual([])
      }
      for (const [key, count] of keysRun) expect(count, `seed ${seed}: ${key}`).toBe(1)
      started += h.calls.length
      await drain(h, seed)
      h.orchestrator.dispose()
      h.store.close()
    }
    console.log(`${RUNS} spoken sessions, ${started} tool starts`)
  }, 60_000)
})
