import type { AssistantState, Bus } from '@shared/contracts'

export interface StateMachine {
  readonly state: AssistantState
  dispose(): void
}

/**
 * The assistant's visible state, derived only from bus events, so the interface can never claim something that did not
 * happen. Each fact below is switched by the event that proves it; the state is the most important true fact.
 */
export function createStateMachine({ bus, now }: { bus: Bus; now: () => number }): StateMachine {
  const facts = { connected: false, hearing: false, analyzing: false, thinking: false, speaking: false, stopped: false }
  let error: string | null = null
  const approvals = new Set<string>()
  const running = new Map<string, string>()
  let state: AssistantState = 'idle'
  let detail: string | undefined

  const derive = (): [AssistantState, string?] => {
    if (error !== null) return ['error', error]
    if (approvals.size) return ['awaiting_approval']
    if (facts.speaking) return ['speaking']
    if (running.size) return ['executing', [...running.values()].at(-1)]
    if (facts.thinking) return ['thinking']
    if (facts.analyzing) return ['analyzing']
    if (facts.stopped) return ['stopped']
    return [facts.connected || facts.hearing ? 'listening' : 'idle']
  }
  const update = (): void => {
    const [next, nextDetail] = derive()
    if (next === state && nextDetail === detail) return
    state = next
    detail = nextDetail
    bus.emit('state', { state, ...(detail && { detail }), at: now() })
  }

  const off = [
    bus.on('voice', (e) => {
      switch (e.type) {
        case 'connected': facts.connected = true; error = null; break
        case 'disconnected':
          Object.assign(facts, { connected: false, hearing: false, analyzing: false, speaking: false })
          break
        case 'speech_start': facts.hearing = true; facts.stopped = false; error = null; break
        case 'speech_end': facts.hearing = false; facts.analyzing = true; break
        case 'final': facts.hearing = false; facts.analyzing = false; break
        case 'assistant_text': if (e.done) facts.thinking = false; break
        case 'playback_start': facts.speaking = true; facts.thinking = false; break
        case 'playback_end': facts.speaking = false; break
        case 'error':
          facts.analyzing = false
          facts.thinking = false
          if (e.fatal) error = e.message
          break
      }
      update()
    }),
    bus.on('intent', (k) => {
      facts.analyzing = false
      if (k.kind === 'delegate') { facts.thinking = true; facts.stopped = false; error = null }
      update()
    }),
    bus.on('task', (task) => {
      const step = task.steps.findLast((s) => s.status === 'running')
      if (step) { running.set(task.id, step.title); facts.stopped = false; error = null }
      else running.delete(task.id)
      update()
    }),
    bus.on('approval', (a) => { approvals.add(a.id); update() }),
    bus.on('approvalResolved', (a) => { approvals.delete(a.id); update() }),
    bus.on('log', (entry) => {
      // Every interrupt, spoken, clicked or by hotkey, is logged by the orchestrator as "interrupt.<kind>".
      if (entry.kind !== 'interrupt') return
      facts.stopped = entry.tool !== 'interrupt.resume'
      facts.analyzing = false
      facts.thinking = false
      update()
    })
  ]
  return { get state() { return state }, dispose: () => { for (const fn of off) fn() } }
}
