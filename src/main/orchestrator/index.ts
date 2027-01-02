import { randomUUID } from 'node:crypto'
import type { ActionLogEntry, ApprovalRequest, Bus, HostClient, InterruptKind, LiveIntent, Risk, Task, TaskStep, ToolRegistry, ToolResult, ToolSpec } from '@shared/contracts'
import type { Store } from '../memory/store'
import type { PolicyEngine, ResolveOutcome } from '../policy'
import { stepTitle } from '../policy/describe'
import { redact } from '../policy/secrets'
import { correctRun, createsObject, followUps, mergeAmendment, undoCall, type Call } from './amend'
import { failure } from '../common'

type Args = Record<string, unknown>
type ActionIntent = Extract<LiveIntent, { kind: 'action' }>
type AmendIntent = Extract<LiveIntent, { kind: 'amend' }>

interface RunRequest {
  tool: string
  args: unknown
  /** Reuse one id for everything a brain turn does, so that an interrupt reaches all of it. An unknown id creates the task. */
  taskId?: string
  origin: Task['origin']
  title?: string
}

export interface Orchestrator {
  /**
   * Executes interrupts, actions, amendments and approvals. Returns false for a `delegate` the brain should answer, and
   * true for one whose sentence was stopped by a button or hotkey. Emit the intent on the bus before calling this.
   */
  handleIntent(intent: LiveIntent): boolean
  run(request: RunRequest): Promise<ToolResult>
  /**
   * Opens a task for a brain turn before its first tool call; close it with endTask. Returns the task id.
   * `onContinue` runs when the user resumes the turn after a pause: the task is open again and the same id goes on. Its
   * steps are never repeated here, because only the thought behind them knows what is still wanted.
   */
  beginTask(task: { title: string; origin: Task['origin']; onContinue?: () => void }): string
  endTask(id: string): void
  /** `resume` here means a button: it also reaches work left over from before a restart. */
  interrupt(kind: InterruptKind): void
  /** The button of one paused task. false: it is not paused any more. */
  resumeTask(id: string): boolean
  resolveApproval(id: string, approved: boolean, by: 'voice' | 'click'): ResolveOutcome
  tasks(): Task[]
  /** Loads unfinished tasks of the previous run as paused. Nothing runs until the user says so. */
  restore(): void
  readonly epoch: number
  dispose(): void
}

interface OrchestratorOptions {
  registry: ToolRegistry
  policy: PolicyEngine
  host: HostClient
  bus: Bus
  store: Pick<Store, 'tasks'>
  now: () => number
  /** Called synchronously with the new epoch on every interrupt, right after the host was halted (e.g. blender.cancelBelow). */
  onEpoch?: (epoch: number) => void
  /** "كمّل" with nothing paused here: takes up the last request of the conversation. false: there is none. */
  goesOn?: (utteranceId: string) => boolean
}

/** How long a cancelled tool may keep its resource while it winds down. The epoch already keeps its commands out. */
const WIND_DOWN_MS = 3000
/** Repeating these after an interrupted attempt leaves the same result as running them once. */
const REPEATABLE: ReadonlySet<string> = new Set(['app.open', 'window.focus', 'window.state', 'file.open', 'browser.open', 'browser.search', 'blender.open', 'blender.set_look', 'blender.lighting', 'blender.camera', 'unreal.open', 'unreal.build', 'unreal.light', 'minecraft.build', 'minecraft.change'])
const INTERRUPTED = 'interrupted'
/** "كمّل" means what was just paused; for anything older the user presses the button of the task they see. */
const RESUME_MS = 10 * 60_000
/** Bringing a window forward or scrolling is no new job, so what is paused stays available. */
const ASIDE = /^(?:window\.|input\.scroll$)/
/** Unfinished tasks older than this are not offered again after a start. */
const STALE_MS = 12 * 3_600_000

interface Run { step: Step; controller: AbortController; input: boolean; resource?: string }
interface Step {
  task: TaskRecord
  data: TaskStep
  seq: number
  priority: number
  /** Order only: wait until these have ended, whatever their outcome. */
  after: Step[]
  utteranceId?: string
  /** Called by the brain, which hears about an interrupt at once and does not come back for this step. */
  caller?: (result: ToolResult) => void
  approvalId?: string
  approvalTimer?: NodeJS.Timeout
  run?: Run
  requestedAt: number
  undone?: boolean
  /** Replaced by a repeat or a correction, so its outcome no longer matters to later work. */
  superseded?: boolean
  /** What the user meant after corrections, when that differs from the arguments that ran. */
  meant?: Args
  onLate?: (result: ToolResult) => void
}
interface TaskRecord {
  data: Task
  steps: Step[]
  held: boolean
  pauseGroup: number
  pausedAt?: number
  /** Comes from the previous run of the program: only its button may start it again. */
  restored?: boolean
  onContinue?: () => void
}

const settled = (s: Step): boolean => !['pending', 'awaiting_approval', 'running'].includes(s.data.status)
const DONE_WORDS: Record<InterruptKind, string> = {
  stop: 'توقفت. التحكم معك.', pause: 'توقفت مؤقتاً.', cancel: 'ألغيت المهمة.', undo: 'أتراجع خطوة.', takeover: 'التحكم معك.', replan: 'أوقفت الخطة الحالية لنغيّرها.', resume: 'أكمل من حيث توقفت.'
}

export function createOrchestrator({ registry, policy, host, bus, store, now, onEpoch, goesOn }: OrchestratorOptions): Orchestrator {
  let epoch = 1
  let seq = 0
  let pauseGroup = 0
  /** The newest finished task, when it failed and may be tried again. Whatever the user ends or begins afterwards clears it. */
  let lastFailed: TaskRecord | null = null
  let hostHalted = false
  let resuming = false
  let blenderReady = false
  let disposed = false
  const tasks = new Map<string, TaskRecord>()
  const steps = new Map<string, Step>()
  /** Tools whose promise has not settled, including cancelled ones winding down: they still occupy input and resources. */
  const running = new Set<Run>()
  const byKey = new Map<string, Step>()
  const seenKeys = new Set<string>()
  const taskOfUtterance = new Map<string, string>()
  /** Utterances heard but not yet final, with the time they began. */
  const openUtterances = new Set<string>()
  const startedAt = new Map<string, number>()
  const deadUtterances = new Set<string>()
  /** Heard rather than typed: only speech has a beginning before its final text. */
  const spokenUtterances = new Set<string>()
  /** "وقف" heard in a sentence that goes on: it may still turn out to be "وقف الموسيقى". Stopped for good once it ends. */
  const provisionalStops = new Set<string>()

  // ── Reporting. A full disk or a broken listener must not stop an interrupt. ──
  const guarded = (what: string, fn: () => void): void => {
    try { fn() } catch (error) { console.error(`[orchestrator] ${what} failed`, error) }
  }
  const log = (entry: Omit<ActionLogEntry, 'id' | 'at' | 'hash'>): void => guarded('audit', () => bus.emit('log', policy.audit.append(entry)))
  const metric = (name: 'action.start_ms' | 'action.duration_ms' | 'action.ok' | 'action.fail', value: number): void => bus.emit('metric', { name, value, at: now() })
  const publish = (task: TaskRecord): void => {
    task.data.updatedAt = now()
    guarded('saving a task', () => store.tasks.save(task.data))
    bus.emit('task', structuredClone(task.data))
  }

  // ── Tasks and steps ──
  function createTask(title: string, origin: Task['origin'], id: string = randomUUID(), held = false): TaskRecord {
    const at = now()
    const record: TaskRecord = { data: { id, title: title.slice(0, 120), status: 'active', origin, steps: [], createdAt: at, updatedAt: at }, steps: [], held, pauseGroup: 0 }
    tasks.set(id, record)
    // Old finished tasks stay in the database, not in memory.
    if (tasks.size > 100) for (const [key, t] of tasks) {
      if (tasks.size <= 100) break
      if (t.data.status === 'active' || t.data.status === 'paused') continue
      tasks.delete(key)
      for (const s of t.steps) steps.delete(s.data.id)
    }
    return record
  }

  function close(task: TaskRecord): void {
    if (task.data.status !== 'active' || task.held || !task.steps.every(settled)) return
    const states = task.steps.filter((s) => !s.superseded).map((s) => s.data.status)
    if (!states.length && task.steps.length) task.data.status = 'cancelled'
    else task.data.status = states.some((s) => s === 'failed' || s === 'skipped') ? 'failed' : states.length && states.every((s) => s === 'cancelled') ? 'cancelled' : 'done'
    lastFailed = task.data.status === 'failed' && !task.onContinue && task.steps.some(canRetry) ? task : null
  }

  function settle(step: Step, status: 'done' | 'failed' | 'cancelled' | 'skipped', result: ToolResult): void {
    step.data.status = status
    step.data.endedAt = now()
    const { image: _image, ...kept } = result
    step.data.result = kept
    dropApproval(step, status === 'cancelled' ? 'interrupt' : null)
    close(step.task)
    publish(step.task)
    const caller = step.caller
    step.caller = undefined
    caller?.(result)
  }

  function dropApproval(step: Step, by: 'interrupt' | 'timeout' | null): void {
    clearTimeout(step.approvalTimer)
    const id = step.approvalId
    step.approvalId = undefined
    if (id && by && policy.revoke(id).length) bus.emit('approvalResolved', { id, approved: false, by })
  }

  const isBarrier = (spec: ToolSpec | undefined): boolean => !spec || spec.usesInput === true || spec.risk === 'effect' || spec.risk === 'sensitive'

  function addStep(task: TaskRecord, call: Call, opts: { priority: number; title?: string; utteranceId?: string; needs?: Step[]; after?: Step[]; fromIntent: boolean; caller?: Step['caller'] }): Step {
    const spec = registry.get(call.tool)!
    const needs = new Set(opts.needs)
    const after: Step[] = [...(opts.after ?? [])]
    // Work that types, clicks or changes data relies on everything said before it ("افتح وورد واكتب مرحبا").
    // Everything else only keeps its place behind such work and may otherwise run in parallel.
    for (const s of task.steps) {
      if (s.superseded) continue
      if (isBarrier(spec) && (opts.fromIntent || !settled(s))) needs.add(s)
      else if (isBarrier(registry.get(s.data.tool)) && !settled(s)) after.push(s)
    }
    if (call.tool.startsWith('blender.') && call.tool !== 'blender.open' && registry.get('blender.open')) {
      const opening = [...steps.values()].findLast((s) => s.data.tool === 'blender.open' && !settled(s) && (s.task === task || s.task.data.status === 'active'))
      if (opening) needs.add(opening)
      else if (!blenderReady) needs.add(addStep(task, { tool: 'blender.open', args: {} }, { priority: opts.priority, utteranceId: opts.utteranceId, fromIntent: opts.fromIntent }))
    }
    const step: Step = {
      task, seq: ++seq, priority: opts.priority, after, requestedAt: now(),
      ...(opts.utteranceId && { utteranceId: opts.utteranceId }), ...(opts.caller && { caller: opts.caller }),
      data: { id: randomUUID(), tool: call.tool, args: call.args, title: opts.title ?? stepTitle(spec, call.args), status: 'pending', dependsOn: [...needs].map((s) => s.data.id) }
    }
    task.steps.push(step)
    task.data.steps.push(step.data)
    steps.set(step.data.id, step)
    if (task.data.status !== 'paused') task.data.status = 'active'
    return step
  }

  /** Validated call, or the reason it cannot run. */
  function validate(tool: string, args: unknown): { call: Call } | { error: ToolResult } {
    const spec = registry.get(tool)
    if (!spec) return { error: failure('هذه الأداة غير متوفرة الآن.', `unknown tool "${tool}"`) }
    const parsed = spec.input.safeParse(args ?? {})
    if (!parsed.success) return { error: failure('لم أستطع تنفيذها لأن المعلومات ناقصة أو غير صحيحة.', `invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'args'}: ${i.message}`).join('; ')}`) }
    return { call: { tool, args: parsed.data as Args } }
  }

  // ── Scheduler ──
  const active = (): Step[] => [...tasks.values()].filter((t) => t.data.status === 'active').flatMap((t) => t.steps)

  function pump(): void {
    if (disposed) return
    const waiting = active().filter((s) => s.data.status === 'pending').sort((a, b) => a.priority - b.priority || a.seq - b.seq)
    for (const step of waiting) {
      // Starting one step can, through a listener, cancel the next.
      if (step.data.status !== 'pending' || step.task.data.status !== 'active') continue
      const needs = step.data.dependsOn.map((id) => steps.get(id))
      if (needs.some((d) => d && settled(d) && d.data.status !== 'done')) {
        settle(step, 'skipped', failure('لم أنفذها لأن خطوة قبلها لم تنجح.', 'dependency failed'))
        log({ kind: 'action', taskId: step.task.data.id, stepId: step.data.id, tool: step.data.tool, message: `${step.data.title}: لم تُنفذ لأن خطوة قبلها لم تنجح`, ok: false })
        // Steps depending on this one come later in the same order, but not across priorities.
        queueMicrotask(pump)
        continue
      }
      if (needs.some((d) => d && !settled(d)) || step.after.some((d) => !settled(d))) continue
      const spec = registry.get(step.data.tool)
      if (!spec) { settle(step, 'failed', failure('هذه الأداة لم تعد متوفرة.', 'tool disappeared')); continue }
      const mine = (s: Step): boolean => {
        const other = registry.get(s.data.tool)
        return s.seq < step.seq && !settled(s) && ((!!spec.resource && other?.resource === spec.resource) || (!!spec.usesInput && !!other?.usesInput))
      }
      if (step.task.steps.some(mine)) continue
      if ([...running].some((r) => (spec.usesInput && r.input) || (spec.resource && r.resource === spec.resource))) continue
      if (hostHalted) { resumeHost(); return }

      const decision = policy.evaluate({ spec, args: step.data.args, utteranceComplete: !step.utteranceId || !openUtterances.has(step.utteranceId) })
      if (decision.type === 'defer') continue
      if (decision.type === 'ask') {
        const id = step.approvalId
        step.approvalId = undefined
        if (!id || !policy.consume(id, step.data.tool, step.data.args)) { ask(step, spec, decision); continue }
      }
      start(step, spec, decision.risk)
    }
  }

  function resumeHost(): void {
    if (resuming) return
    resuming = true
    const at = epoch
    // An unreachable host must not block tools that do not need it; the others report the failure themselves.
    host.call('host.resume', { epoch: at }).then(() => true, () => !host.connected).then((ready) => {
      resuming = false
      if (epoch === at && ready) hostHalted = false
      if (ready || epoch !== at) pump()
      else {
        log({ kind: 'error', message: 'خدمة التحكم لم تستأنف العمل بعد الإيقاف.', ok: false })
        for (const s of active()) if (s.data.status === 'pending') settle(s, 'failed', failure('خدمة التحكم لا تستجيب.', 'host did not resume'))
      }
    })
  }

  function ask(step: Step, spec: ToolSpec, decision: { category?: ApprovalRequest['category']; reason?: string }): void {
    const request = policy.requestApproval({ spec, args: step.data.args, taskId: step.task.data.id, stepId: step.data.id, ...(decision.category && { category: decision.category }), ...(decision.reason && { reason: decision.reason }) })
    step.approvalId = request.id
    step.data.status = 'awaiting_approval'
    step.approvalTimer = setTimeout(() => {
      if (step.approvalId !== request.id || step.data.status !== 'awaiting_approval') return
      dropApproval(step, 'timeout')
      log({ kind: 'approval', taskId: step.task.data.id, stepId: step.data.id, tool: spec.name, message: `انتهت مهلة الموافقة: ${request.summary}`, ok: false })
      settle(step, 'cancelled', failure('انتهت مهلة الموافقة فلم أنفذها.', 'approval expired'))
      pump()
    }, request.expiresAt - now())
    step.approvalTimer.unref()
    log({ kind: 'approval', taskId: request.taskId, stepId: request.stepId, tool: spec.name, message: `طلب موافقة: ${request.summary}` })
    publish(step.task)
    bus.emit('approval', request)
  }

  function start(step: Step, spec: ToolSpec, risk: Risk): void {
    const run: Run = { step, controller: new AbortController(), input: spec.usesInput === true, ...(spec.resource && { resource: spec.resource }) }
    step.run = run
    step.data.status = 'running'
    step.data.startedAt = now()
    running.add(run)
    metric('action.start_ms', step.data.startedAt - step.requestedAt)
    publish(step.task)
    const { id: taskId } = step.task.data
    const context = {
      taskId, stepId: step.data.id, epoch, signal: run.controller.signal,
      log: (message: string, data?: unknown) => log({ kind: 'action', taskId, stepId: step.data.id, tool: spec.name, message: data === undefined ? message : `${message} ${JSON.stringify(redact(data))?.slice(0, 500)}` })
    }
    // A listener of the event above may have interrupted; the tool must then never start.
    if (run.controller.signal.aborted) { running.delete(run); return }
    let outcome: Promise<ToolResult>
    try {
      outcome = Promise.resolve(spec.run(step.data.args, context))
    } catch (error) {
      outcome = Promise.reject(error)
    }
    outcome.catch((error: unknown): ToolResult => failure('حدث خطأ أثناء التنفيذ.', error instanceof Error ? error.message : String(error))).then((result) => finish(run, result, risk))
  }

  function finish(run: Run, result: ToolResult, risk: Risk): void {
    const { step } = run
    running.delete(run)
    const ref = { taskId: step.task.data.id, stepId: step.data.id, tool: step.data.tool }
    if (run.controller.signal.aborted) {
      log({ kind: 'action', ...ref, message: `${step.data.title}: ألغيت، والنتيجة المتأخرة أُهملت`, ok: false })
      const late = step.onLate
      step.onLate = undefined
      late?.(result)
      pump()
      return
    }
    if (step.data.tool.startsWith('blender.') && risk !== 'read') blenderReady = result.ok
    const durationMs = now() - step.data.startedAt!
    metric('action.duration_ms', durationMs)
    metric(result.ok ? 'action.ok' : 'action.fail', 1)
    log({ kind: 'action', ...ref, message: result.ok && !result.verified ? `${result.summary} (لم أتحقق من النتيجة)` : result.summary, ok: result.ok, durationMs })
    settle(step, result.ok ? 'done' : 'failed', result)
    pump()
  }

  /** Cancels one step wherever it stands. A running tool is aborted and its result will be ignored. */
  function cancelStep(step: Step, error: string, summary = 'توقفت قبل أن تكتمل.'): void {
    if (settled(step)) return
    const { run } = step
    if (step.data.status === 'running' && run) {
      if (!run.controller.signal.aborted) run.controller.abort(new Error(error))
      setTimeout(() => { if (running.delete(run)) pump() }, WIND_DOWN_MS).unref()
    }
    settle(step, 'cancelled', failure(summary, error))
  }

  // ── Interrupts ──
  function interrupt(kind: InterruptKind, from: { utteranceId?: string } = {}): void {
    if (kind === 'resume') return resume(from.utteranceId)
    lastFailed = null
    epoch++
    for (const run of running) run.controller.abort(new Error(INTERRUPTED))
    hostHalted = true
    try {
      host.call('host.halt', { epoch, reason: kind }).catch((error: unknown) => {
        if (host.connected) log({ kind: 'error', message: `تعذر إيقاف خدمة التحكم: ${String(error)}`, ok: false })
      })
    } catch (error) {
      log({ kind: 'error', message: `تعذر إيقاف خدمة التحكم: ${String(error)}`, ok: false })
    }
    if (onEpoch) guarded('onEpoch', () => onEpoch(epoch))

    // A sentence that was still being spoken when a button or hotkey stopped everything is stopped with it.
    for (const id of openUtterances) if (id !== from.utteranceId) deadUtterances.add(id)

    const last = [...steps.values()].filter((s) => s.data.startedAt !== undefined && !s.undone && s.data.tool !== 'blender.undo' && registry.get(s.data.tool)?.risk !== 'read' && (s.data.status === 'done' || s.data.status === 'running'))
      .sort((a, b) => b.data.startedAt! - a.data.startedAt! || b.seq - a.seq)[0]
    const lastWasRunning = last?.data.status === 'running'
    // Taken back on purpose, so resuming must not bring it back.
    if (kind === 'undo' && lastWasRunning) last!.undone = true

    const provisional = kind === 'stop' && from.utteranceId !== undefined && openUtterances.has(from.utteranceId)
    if (provisional) provisionalStops.add(from.utteranceId!)
    // Stopped is over: "كمّل" an hour later must not bring back what the user got rid of. Only a pause can be resumed.
    const dropping = kind === 'cancel' || kind === 'replan' || (kind === 'stop' && !provisional)
    const live = [...tasks.values()].filter((t) => t.data.status === 'active')
    const affected = dropping && !live.length ? [...tasks.values()].filter((t) => t.data.status === 'paused' && (kind !== 'stop' || !t.restored)) : live
    const group = ++pauseGroup
    for (const task of affected) {
      // Set first, so that settling a step cannot close or continue the task.
      task.data.status = dropping ? 'cancelled' : 'paused'
      task.pauseGroup = group
      task.pausedAt = now()
      for (const step of [...task.steps]) {
        if (step.data.status === 'running') cancelStep(step, INTERRUPTED)
        else if (!settled(step) && (dropping || step.caller)) cancelStep(step, 'cancelled', 'ألغيت قبل أن تبدأ.')
        else if (step.data.status === 'awaiting_approval') {
          dropApproval(step, 'interrupt')
          step.data.status = 'pending'
        } else step.approvalId = undefined
      }
      if (dropping) task.held = false
      else if (!task.held && !canContinue(task)) task.data.status = task.steps.some((s) => s.data.status === 'done') ? 'done' : 'cancelled'
      publish(task)
    }
    // Also answers already given but not used yet.
    policy.revoke()
    log({ kind: 'interrupt', tool: `interrupt.${kind}`, message: DONE_WORDS[kind] })
    if (kind === 'undo') undo(last, lastWasRunning)
  }

  function undo(step: Step | undefined, wasRunning: boolean): void {
    if (!step) return log({ kind: 'action', message: 'لا توجد خطوة لأتراجع عنها.', ok: false })
    const call = undoCall(step.data.tool)
    if (!call || !registry.get(call.tool)) return log({ kind: 'action', tool: step.data.tool, message: `لا توجد طريقة للتراجع عن «${step.data.title}».`, ok: false })
    const compensate = (): void => {
      // The undo tool takes back the newest change, which must still be this one.
      if ([...steps.values()].some((s) => s !== step && !s.undone && undoCall(s.data.tool) && s.data.startedAt !== undefined && s.data.startedAt >= step.data.startedAt! && s.seq > step.seq && (s.data.status === 'running' || s.data.status === 'done'))) {
        return log({ kind: 'action', tool: step.data.tool, message: `لم أتراجع عن «${step.data.title}» لأن تغييرات أحدث جاءت بعدها.`, ok: false })
      }
      step.undone = true
      addStep(createTask(`تراجع عن: ${step.data.title}`, step.task.data.origin), call, { priority: 0, fromIntent: false })
      pump()
    }
    if (!wasRunning) return compensate()
    // Aborted a moment ago: only take it back if it turns out to have gone through anyway.
    // A building that was stopped halfway has already placed blocks.
    step.onLate = (result) => { if (result.ok || step.data.tool.startsWith('minecraft.')) compensate() }
  }

  /** The Minecraft builder finishes a building it still remembers; after a restart it would begin a second one. */
  const forgotten = (s: Step): boolean => !!s.task.restored && s.data.tool.startsWith('minecraft.')
  const canRepeat = (s: Step): boolean => !forgotten(s) && !s.task.onContinue && !s.undone && !s.superseded && s.data.status === 'cancelled' && s.data.result?.error === INTERRUPTED && (REPEATABLE.has(s.data.tool) || registry.get(s.data.tool)?.risk === 'read')

  const canRetry = (s: Step): boolean => !forgotten(s) && !s.undone && !s.superseded && s.data.status === 'failed' && /^minecraft\.(?:build|change|world|play|go)$/.test(s.data.tool)

  const canContinue = (task: TaskRecord): boolean => !!task.onContinue || task.steps.some((s) => s.data.status === 'pending' || canRepeat(s))

  /** The sentence that said "وقف" is complete and meant it. */
  function settleStop(utteranceId: string): void {
    if (!provisionalStops.delete(utteranceId)) return
    for (const task of tasks.values()) if (task.data.status === 'paused' && !task.restored) drop(task)
  }

  function drop(task: TaskRecord): void {
    task.data.status = 'cancelled'
    task.held = false
    for (const step of [...task.steps]) cancelStep(step, 'cancelled', 'ألغيت قبل أن تبدأ.')
    publish(task)
  }

  function resume(utteranceId?: string): void {
    // "وقف الموسيقى" had stopped the work with its first word.
    if (utteranceId !== undefined) provisionalStops.delete(utteranceId)
    const paused = [...tasks.values()].filter((t) => t.data.status === 'paused')
    const spoken = utteranceId !== undefined
    const session = paused.filter((t) => !t.restored)
    // A button is pressed by someone who sees what waits; a word may come from a video or be misheard.
    const fresh = spoken ? session.filter((t) => now() - (t.pausedAt ?? 0) <= RESUME_MS) : session.length ? session : paused
    const group = Math.max(...fresh.map((t) => t.pauseGroup))
    const chosen = fresh.filter((t) => t.pauseGroup === group)
    // Everything left over from before a restart shares one group, but one press starts one thing.
    const list = chosen.some((t) => t.restored) ? [chosen.reduce((a, b) => (b.data.updatedAt > a.data.updatedAt ? b : a))] : chosen
    const found = list.length > 0 || retry() || (spoken && (goesOn?.(utteranceId) ?? false))
    log({ kind: 'interrupt', tool: 'interrupt.resume', message: found ? DONE_WORDS.resume : paused.length ? `توجد مهمة متوقفة من قبل: «${paused.at(-1)!.data.title}». اضغط زر «أكمل» إن أردتها.` : 'لا يوجد شيء متوقف لأكمله.', ok: found })
    for (const task of list) carryOn(task)
    pump()
  }

  /** Nothing waits, but the newest work in the game failed a moment ago: a world that was still loading may be there by now. */
  function retry(): boolean {
    const task = lastFailed
    lastFailed = null
    if (!task || now() - task.data.updatedAt > RESUME_MS) return false
    carryOn(task, (s) => canRetry(s) || (s.data.status === 'skipped' && !s.superseded))
    return true
  }

  function carryOn(task: TaskRecord, repeats: (s: Step) => boolean = canRepeat): void {
    task.data.status = 'active'
    if (task.onContinue) {
      task.restored = false
      task.held = true
      publish(task)
      task.onContinue()
      return
    }
    const anew = new Map<string, string>()
    for (const old of [...task.steps]) {
      if (!repeats(old)) continue
      old.data.result = failure('أعيدت بعد الاستئناف.', 'repeated')
      old.superseded = true
      const again = addStep(task, { tool: old.data.tool, args: old.data.args }, { priority: old.priority, title: old.data.title, fromIntent: false })
      // It takes the place of the interrupted attempt, in front of whatever waited for that.
      again.seq = old.seq
      again.after = old.after
      again.data.dependsOn = old.data.dependsOn.map((id) => anew.get(id) ?? id)
      anew.set(old.data.id, again.data.id)
      for (const s of steps.values()) {
        if (s !== again && !settled(s)) s.data.dependsOn = s.data.dependsOn.map((id) => (id === old.data.id ? again.data.id : id))
      }
      for (const [key, s] of byKey) if (s === old) byKey.set(key, again)
    }
    task.restored = false
    close(task)
    publish(task)
  }

  /** The user moved on to something else, so a later "كمّل" must not surprise them with what they left. */
  function replacePaused(call: Call, by: TaskRecord): void {
    if (registry.get(call.tool)?.risk === 'read' || ASIDE.test(call.tool)) return
    for (const task of tasks.values()) if (task !== by && task.data.status === 'paused') drop(task)
  }

  // ── Intents ──
  function taskForUtterance(id: string, title: string): TaskRecord {
    const existing = tasks.get(taskOfUtterance.get(id) ?? '')
    if (existing && existing.data.status !== 'paused' && existing.data.status !== 'cancelled') return existing
    const task = createTask(title, spokenUtterances.has(id) ? 'voice' : 'text')
    taskOfUtterance.set(id, task.data.id)
    return task
  }

  function schedule(call: Call, intent: { utteranceId: string; text: string }, order: { needs?: Step[]; after?: Step[] } = {}): Step | null {
    const checked = validate(call.tool, call.args)
    if ('error' in checked) {
      log({ kind: 'error', tool: call.tool, message: `${checked.error.summary} ${checked.error.error}`, ok: false })
      return null
    }
    const task = taskForUtterance(intent.utteranceId, intent.text)
    const step = addStep(task, checked.call, { priority: 1, utteranceId: intent.utteranceId, fromIntent: true, ...order })
    publish(task)
    return step
  }

  function onAction(intent: ActionIntent): void {
    const step = schedule({ tool: intent.tool, args: intent.args }, intent)
    if (!step) return
    byKey.set(intent.key, step)
    replacePaused(step.data, step.task)
  }

  function changeArgs(step: Step, args: Args): boolean {
    const checked = validate(step.data.tool, args)
    if ('error' in checked) return false
    step.data.args = checked.call.args
    step.data.title = stepTitle(registry.get(step.data.tool)!, step.data.args)
    // The approval was for the old arguments.
    if (step.data.status === 'awaiting_approval') {
      dropApproval(step, 'interrupt')
      step.data.status = 'pending'
    }
    publish(step.task)
    return true
  }

  function onAmend(intent: AmendIntent): void {
    const base = byKey.get(intent.key.split('~')[0]!)
    if (intent.target === 'retract') return base ? retract(base) : undefined
    const open = (s: Step): boolean => s.data.status === 'pending' || s.data.status === 'awaiting_approval'
    if (intent.target === 'args') {
      if (!base) return
      if (open(base) && changeArgs(base, { ...base.data.args, ...intent.patch })) return
      const { tool } = base.data
      const args = base.meant ?? base.data.args
      let previous = settled(base) ? undefined : base
      base.superseded = true
      const calls = base.data.status === 'done' || base.data.status === 'running' ? correctRun(tool, args, intent.patch) : [{ tool, args: { ...args, ...intent.patch } }]
      for (const call of calls) {
        // Repainting or undoing needs the first attempt to have worked; doing the right thing instead does not.
        const step = schedule(call, intent, previous && (call.tool === tool ? { after: [previous] } : { needs: [previous] }))
        if (!step) return
        previous = step
        // Later revisions of the same words correct the correction.
        if (call.tool === tool) byKey.set(intent.key.split('~')[0]!, step)
      }
      base.meant = { ...args, ...intent.patch }
      return
    }
    const recent = [...steps.values()].filter((s) => !['failed', 'cancelled', 'skipped'].includes(s.data.status) && s.task.data.status !== 'cancelled')
    const subject = recent.findLast((s) => (intent.target === 'lighting' ? s.data.tool === 'blender.lighting' : createsObject(s.data.tool)))
    if (subject && open(subject)) {
      const merged = mergeAmendment(subject.data.tool, subject.data.args, intent.target, intent.patch)
      if (merged && changeArgs(subject, merged)) return
    }
    const order = subject && !settled(subject) && subject.task.data.status === 'active' ? { needs: [subject] } : {}
    for (const call of followUps(intent.target, intent.patch)) schedule(call, intent, order)
  }

  function retract(step: Step): void {
    const wasRunning = step.data.status === 'running'
    const wasDone = step.data.status === 'done'
    step.superseded = true
    cancelStep(step, 'retracted', 'أخطأت فهم الجملة في البداية، فألغيتها.')
    if (wasRunning || wasDone) {
      if (undoCall(step.data.tool)) undo(step, wasRunning)
      else log({ kind: 'action', tool: step.data.tool, taskId: step.task.data.id, stepId: step.data.id, message: `بدأت «${step.data.title}» قبل أن تكتمل الجملة، ثم تبيّن أنها غير مطلوبة.`, ok: false })
    }
  }

  function onApproval(intent: Extract<LiveIntent, { kind: 'approval' }>): void {
    const pending = policy.pending()
    if (!intent.approved) {
      for (const p of pending) resolveApproval(p.id, false, 'voice')
      return
    }
    // The answer is to the question on screen, which is the oldest, and must have begun after it was asked. The same question twice needs one answer.
    const [shown] = pending
    if (!shown) return
    if ((startedAt.get(intent.utteranceId) ?? Infinity) < shown.createdAt) {
      log({ kind: 'policy', message: 'سمعت موافقتك قبل أن يظهر الطلب. قل «موافق» مرة أخرى.', ok: false })
      return
    }
    const same = pending.filter((p) => p !== shown && p.tool === shown.tool && p.summary === shown.summary)
    const outcome = resolveApproval(shown.id, true, 'voice')
    if (outcome === 'approved') for (const p of same) resolveApproval(p.id, true, 'voice')
    if (outcome === 'needs_click') bus.emit('voice', { type: 'error', message: 'هذه الخطوة تحتاج ضغطة على الزر، فالصوت وحده لا يكفي لها.', fatal: false, at: now() })
  }

  function resolveApproval(id: string, approved: boolean, by: 'voice' | 'click'): ResolveOutcome {
    const step = active().find((s) => s.approvalId === id && s.data.status === 'awaiting_approval')
    if (!step) return 'unknown'
    const outcome = policy.resolve(id, approved, by)
    const ref = { taskId: step.task.data.id, stepId: step.data.id, tool: step.data.tool }
    if (outcome === 'needs_click') {
      log({ kind: 'policy', ...ref, message: 'هذه العملية تحتاج تأكيداً بالزر، الصوت وحده لا يكفي.', ok: false })
      return outcome
    }
    clearTimeout(step.approvalTimer)
    bus.emit('approvalResolved', { id, approved: outcome === 'approved', by: outcome === 'expired' ? 'timeout' : by })
    if (step.data.status !== 'awaiting_approval' || step.approvalId !== id) return outcome
    if (outcome === 'approved') {
      log({ kind: 'approval', ...ref, message: `وافقت ${by === 'click' ? 'بالزر' : 'بالصوت'} على: ${step.data.title}`, ok: true })
      step.data.status = 'pending'
      publish(step.task)
    } else {
      step.approvalId = undefined
      log({ kind: 'approval', ...ref, message: `${outcome === 'expired' ? 'انتهت مهلتها' : by === 'click' ? 'رفضت بالزر' : 'رفضت بالصوت'}: ${step.data.title}`, ok: false })
      settle(step, 'cancelled', failure(outcome === 'expired' ? 'انتهت مهلة الموافقة فلم أنفذها.' : 'لم توافق، فلم أنفذها.', outcome === 'expired' ? 'approval expired' : 'refused by the user'))
    }
    pump()
    return outcome
  }

  // ── What the rest of the system reports ──
  const remember = (id: string, at: number): void => {
    if (startedAt.has(id)) return
    startedAt.set(id, at)
    if (startedAt.size > 200) {
      const oldest = startedAt.keys().next().value!
      for (const known of [startedAt, openUtterances, deadUtterances, spokenUtterances, taskOfUtterance]) known.delete(oldest)
    }
  }
  const subscriptions = [
    bus.on('voice', (e) => {
      if (e.type === 'speech_start' || e.type === 'partial') {
        remember(e.utteranceId, e.at)
        openUtterances.add(e.utteranceId)
        spokenUtterances.add(e.utteranceId)
      } else if (e.type === 'final') {
        remember(e.utteranceId, e.at)
        if (openUtterances.delete(e.utteranceId)) pump()
        // Its last words may take the stop back, and they are read by listeners after this one.
        if (provisionalStops.has(e.utteranceId)) queueMicrotask(() => settleStop(e.utteranceId))
      } else if (e.type === 'disconnected' || (e.type === 'error' && e.fatal)) {
        // The rest of these sentences will never arrive, so what waited for it must not run.
        for (const id of openUtterances) {
          deadUtterances.add(id)
          for (const s of active()) if (s.utteranceId === id && s.data.status === 'pending' && isBarrier(registry.get(s.data.tool))) cancelStep(s, 'cancelled', 'انقطع الصوت قبل أن تكتمل الجملة.')
        }
        openUtterances.clear()
        for (const id of [...provisionalStops]) settleStop(id)
      }
    }),
    bus.on('health', (h) => { if (h.component === 'blender' && !h.ok) blenderReady = false }),
    host.onNotification((n) => {
      // The user's hand on the mouse is no order to stop: the host waits for a gap and goes on.
      if (n.method === 'event.hotkey' && n.params.name === 'emergencyStop') interrupt('stop')
    })
  ]
  if (host.connected) host.call('host.setEpoch', { epoch }).catch(() => { /* the client restores the epoch when the host is back */ })

  return {
    get epoch() { return epoch },
    interrupt: (kind) => interrupt(kind),
    resumeTask(id) {
      const task = tasks.get(id)
      if (task?.data.status !== 'paused') return false
      log({ kind: 'interrupt', tool: 'interrupt.resume', taskId: id, message: DONE_WORDS.resume, ok: true })
      carryOn(task)
      pump()
      return true
    },
    resolveApproval,
    handleIntent(intent) {
      if (intent.kind === 'delegate') {
        if (!deadUtterances.has(intent.utteranceId)) return false
        log({ kind: 'interrupt', tool: 'interrupt.dropped', message: 'تركت الجملة التي أوقفتها قبل أن تكتمل.' })
        return true
      }
      if (intent.kind === 'interrupt') { interrupt(intent.interrupt, { utteranceId: intent.utteranceId }); return true }
      if (deadUtterances.has(intent.utteranceId)) return true
      if (intent.kind === 'approval') { onApproval(intent); return true }
      // An unfinished reading may come again under the same key once it is complete.
      if (!intent.stable || (intent.kind === 'action' && !intent.complete) || seenKeys.has(intent.key)) return true
      seenKeys.add(intent.key)
      if (seenKeys.size > 2000) seenKeys.delete(seenKeys.values().next().value!)
      if (byKey.size > 500) byKey.delete(byKey.keys().next().value!)
      if (intent.kind === 'action') onAction(intent)
      else onAmend(intent)
      pump()
      return true
    },
    run({ tool, args, taskId, origin, title }) {
      const known = taskId === undefined ? undefined : tasks.get(taskId)
      if (known?.data.status === 'cancelled') return Promise.resolve(failure('المهمة ملغاة.', 'cancelled'))
      if (known?.data.status === 'paused') return Promise.resolve(failure('المهمة متوقفة الآن.', 'paused'))
      const checked = validate(tool, args)
      if ('error' in checked) return Promise.resolve(checked.error)
      const task = known ?? createTask(title ?? stepTitle(registry.get(tool)!, checked.call.args), origin, taskId)
      return new Promise((resolve) => {
        addStep(task, checked.call, { priority: 2, fromIntent: false, caller: resolve, ...(title && { title }) })
        replacePaused(checked.call, task)
        publish(task)
        pump()
      })
    },
    beginTask({ title, origin, onContinue }) {
      const task = createTask(title, origin, undefined, true)
      task.onContinue = onContinue
      publish(task)
      return task.data.id
    },
    endTask(id) {
      const task = tasks.get(id)
      if (!task?.held) return
      task.held = false
      if (task.data.status === 'paused' && !canContinue(task)) task.data.status = 'cancelled'
      close(task)
      publish(task)
    },
    tasks: () => [...tasks.values()].map((t) => structuredClone(t.data)),
    restore() {
      for (const data of store.tasks.unfinished()) {
        if (tasks.has(data.id)) continue
        // Nobody comes back to "carry on" with something from days ago.
        if (now() - data.updatedAt > STALE_MS) {
          for (const step of data.steps) if (['running', 'awaiting_approval', 'pending'].includes(step.status)) step.status = 'cancelled'
          store.tasks.save({ ...data, status: 'cancelled' })
          continue
        }
        const record: TaskRecord = { data, steps: [], held: false, pauseGroup: 0, restored: true }
        for (const step of data.steps) {
          if (step.status === 'running') {
            // Nobody saw how it ended.
            step.status = 'cancelled'
            step.result = failure('أُغلق البرنامج قبل أن أعرف نتيجتها.', INTERRUPTED)
          } else if (step.status === 'awaiting_approval') step.status = 'pending'
          const restored: Step = { task: record, data: step, seq: ++seq, priority: 1, after: [], requestedAt: now() }
          record.steps.push(restored)
          steps.set(step.id, restored)
        }
        data.status = record.steps.some((s) => s.data.status === 'pending' || canRepeat(s)) ? 'paused' : 'cancelled'
        tasks.set(data.id, record)
        publish(record)
      }
    },
    dispose() {
      disposed = true
      for (const off of subscriptions) off()
      for (const run of running) run.controller.abort(new Error('shutdown'))
      for (const s of steps.values()) clearTimeout(s.approvalTimer)
    }
  }
}
