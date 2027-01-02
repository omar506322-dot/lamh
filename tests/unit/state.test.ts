import type { AssistantState, Task } from '@shared/contracts'
import { describe, expect, it, vi } from 'vitest'
import { createBus } from '../../src/main/bus'
import { createStateMachine } from '../../src/main/state'
import { harness, tick } from './orchestrator-harness'

const task = (status: 'running' | 'done'): Task => ({ id: 't', title: 'x', status: 'active', origin: 'voice', createdAt: 0, updatedAt: 0, steps: [{ id: 's', tool: 'app.open', args: {}, title: 'فتح برنامج: Word', status, dependsOn: [] }] })
function setup() {
  const bus = createBus()
  const seen: AssistantState[] = []
  bus.on('state', (s) => void seen.push(s.state))
  return { bus, seen, machine: createStateMachine({ bus, now: () => 0 }) }
}

describe('bus', () => {
  it('a listener that throws or rejects disturbs nobody', async () => {
    const errors = vi.fn()
    const bus = createBus(errors)
    const got = vi.fn()
    bus.on('level', () => { throw new Error('a') })
    bus.on('level', (async () => { throw new Error('b') }) as () => void)
    bus.on('level', got)
    bus.emit('level', { mic: 0, out: 0 })
    await tick()
    expect(got).toHaveBeenCalledOnce()
    expect(errors).toHaveBeenCalledTimes(2)
  })
  it('unsubscribing removes that registration only, also while emitting', () => {
    const bus = createBus()
    const fn = vi.fn()
    const off = bus.on('level', fn)
    bus.on('level', fn)
    bus.on('level', off)
    bus.emit('level', { mic: 0, out: 0 })
    bus.emit('level', { mic: 0, out: 0 })
    expect(fn).toHaveBeenCalledTimes(3)
  })
})

describe('assistant state', () => {
  it('follows one spoken question', () => {
    const { bus, seen, machine } = setup()
    expect(machine.state).toBe('idle')
    bus.emit('voice', { type: 'connected', provider: 'local', at: 0 })
    bus.emit('voice', { type: 'speech_start', utteranceId: 'u', at: 0 })
    bus.emit('voice', { type: 'speech_end', utteranceId: 'u', at: 0 })
    bus.emit('voice', { type: 'final', utteranceId: 'u', text: 'x', at: 0 })
    bus.emit('intent', { kind: 'delegate', key: 'k', text: 'x', utteranceId: 'u' })
    bus.emit('task', task('running'))
    bus.emit('task', task('done'))
    bus.emit('voice', { type: 'playback_start', at: 0 })
    bus.emit('voice', { type: 'assistant_text', text: 'تم', done: true, at: 0 })
    bus.emit('voice', { type: 'playback_end', interrupted: false, at: 0 })
    bus.emit('voice', { type: 'disconnected', reason: '', willRetry: false, at: 0 })
    expect(seen).toEqual(['listening', 'analyzing', 'listening', 'thinking', 'executing', 'thinking', 'speaking', 'listening', 'idle'])
  })
  it('a pending approval outranks everything but an error, and an error lasts until the user speaks', () => {
    const { bus, machine } = setup()
    bus.emit('approval', { id: 'a', taskId: 't', stepId: 's', tool: 'x', summary: '', byVoice: true, details: {}, createdAt: 0, expiresAt: 1 })
    bus.emit('task', task('running'))
    expect(machine.state).toBe('awaiting_approval')
    bus.emit('voice', { type: 'error', message: 'لا يوجد ميكروفون', fatal: true, at: 0 })
    expect(machine.state).toBe('error')
    bus.emit('voice', { type: 'speech_start', utteranceId: 'u', at: 0 })
    expect(machine.state).toBe('awaiting_approval')
    bus.emit('approvalResolved', { id: 'a', approved: false, by: 'click' })
    expect(machine.state).toBe('executing')
  })
  it('with the real orchestrator: executing, stopped, executing again, done', async () => {
    const h = harness()
    const machine = createStateMachine({ bus: h.bus, now: Date.now })
    h.act('app.open', { name: 'Word' })
    expect(machine.state).toBe('executing')
    h.orchestrator.interrupt('pause')
    expect(machine.state).toBe('stopped')
    h.calls[0]!.finish()
    h.orchestrator.interrupt('resume')
    await tick()
    expect(machine.state).toBe('executing')
    await h.done('app.open')
    expect(machine.state).toBe('idle')
    void h.orchestrator.run({ tool: 'file.trash', args: { path: 'x' }, origin: 'text' })
    expect(machine.state).toBe('awaiting_approval')
    h.orchestrator.interrupt('cancel')
    expect(machine.state).toBe('stopped')
  })
  it('does not stay "thinking" about a sentence that a button stopped', () => {
    const h = harness()
    const machine = createStateMachine({ bus: h.bus, now: Date.now })
    h.say('partial', 'u')
    h.orchestrator.interrupt('stop')
    const late = { kind: 'delegate', key: 'u:delegate', text: 'x', utteranceId: 'u' } as const
    h.bus.emit('intent', late)
    expect(h.orchestrator.handleIntent(late)).toBe(true)
    expect(machine.state).toBe('stopped')
  })
})
