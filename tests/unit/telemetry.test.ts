import type { CostSummary, UsageRecord } from '@shared/contracts'
import { describe, expect, it } from 'vitest'
import { createBus } from '../../src/main/bus'
import { createStore } from '../../src/main/memory/store'
import { CostRefusedError, createCostTracker, createTelemetry, isFree, priceOf } from '../../src/main/telemetry'
import { percentile } from '../../src/main/telemetry'

const DEC30 = new Date(2026, 11, 30, 12).getTime()
const M = 1e6
const price = (r: Omit<UsageRecord, 'provider'> & { provider?: string }, at = DEC30) => priceOf({ provider: r.model.startsWith('gemini') ? 'gemini' : 'openai', ...r }, at)

describe('prices', () => {
  it('per million tokens, cached apart', () => {
    expect(price({ model: 'gpt-6.2-sol', inputTokens: M, outputTokens: M })).toBeCloseTo(12)
    expect(price({ model: 'gpt-6.2-sol', inputTokens: M, cachedTokens: M / 2 })).toBeCloseTo(1.05)
    expect(price({ model: 'gpt-realtime-2.1', audioInputTokens: M, audioOutputTokens: M, imageTokens: M })).toBeCloseTo(101)
    expect(price({ model: 'gpt-realtime-2.1-mini', inputTokens: M, cachedTokens: 2 * M, audioInputTokens: M })).toBeCloseTo(0.06 + 0.3)
    expect(price({ model: 'gpt-live-transcribe', audioSeconds: 120 })).toBeCloseTo(0.034)
    expect(price({ model: 'gemini-4-live', audioInputTokens: M, audioOutputTokens: M })).toBeCloseTo(15)
  })
  it('changes on the announced day', () => {
    const r = { model: 'gemini-3.8-flash', inputTokens: M, outputTokens: M }
    expect(price(r, new Date(2026, 11, 31, 23, 59).getTime())).toBeCloseTo(4.5)
    expect(price(r, new Date(2027, 0, 1).getTime())).toBeCloseTo(9)
  })
  it('unknown is unpriced, never free', () => {
    expect(price({ model: 'gpt-9', inputTokens: 1 })).toBeNull()
    expect(price({ model: 'gpt-6-luna-pro', inputTokens: 1 })).toBeNull()
    expect(price({ model: 'gpt-6-luna', provider: 'openrouter', inputTokens: 1 })).toBeNull()
    expect(price({ model: 'gpt-6-luna', audioInputTokens: 1 })).toBeNull()
    expect(price({ model: 'constructor', inputTokens: 1 })).toBeNull()
    expect(price({ model: 'gpt-6-luna-2026-10-01', inputTokens: M })).toBeCloseTo(0.1)
    expect(price({ model: 'whisper', provider: 'local', audioSeconds: 60 })).toBe(0)
  })
})

function setup(settings: { freeOnly?: boolean; budgetMonthlyUsd?: number | null } = {}) {
  const store = createStore({ path: ':memory:' })
  store.settings.update(settings)
  const clock = { t: DEC30 }
  const bus = createBus()
  const costs: CostSummary[] = []
  bus.on('cost', (c) => void costs.push(c))
  const tracker = createCostTracker({ store, settings: store.settings.get, now: () => clock.t, bus })
  const refusal = (provider: string, model: string): CostRefusedError | null => {
    try { tracker.assertAllowed(provider, model); return null } catch (e) { if (e instanceof CostRefusedError) return e; throw e }
  }
  return { store, clock, tracker, costs, refusal }
}

describe('free only (the default)', () => {
  it.each([['local', 'anything'], ['gemini', 'gemini-3.8-flash'], ['gemini-live', 'gemini-4-live'], ['gemini', 'gemini-3.8-flash-2026-11-01']])('allows %s %s', (p, m) => {
    expect(setup().refusal(p, m)).toBeNull()
    expect(isFree(p, m)).toBe(true)
  })
  it.each([['openai', 'gpt-6-luna'], ['openai-realtime', 'gpt-realtime-2.1-mini'], ['anthropic', 'claude-haiku-5-5'], ['openrouter', 'gemini-3.8-flash'], ['openrouter', 'some/model:free'], ['gemini', 'gemini-4-carbon'], ['gemini', 'gemini-unknown'], ['gemini', ''], ['openai', 'gemini-4-live']])('refuses %s %s with a clear sentence', (p, m) => {
    const e = setup().refusal(p, m)
    expect(e?.reason).toBe('free_only')
    expect(e?.message).toContain('مجاني فقط')
  })
  it('counts Gemini free use as 0 USD, even when the budget is spent', () => {
    const s = setup({ budgetMonthlyUsd: 1 })
    s.store.usage.add({ provider: 'openai', model: 'gpt-6.2-sol' }, 5, DEC30)
    expect(s.refusal('gemini', 'gemini-3.8-flash')).toBeNull()
    expect(s.tracker.record({ provider: 'gemini', model: 'gemini-3.8-flash', inputTokens: M })).toBe(0)
    expect(s.tracker.summary().byModel.find((m) => m.provider === 'gemini')).toMatchObject({ calls: 1, usd: 0 })
  })
  it('follows the setting at once', () => {
    const s = setup()
    s.store.settings.update({ freeOnly: false })
    expect(s.refusal('openai', 'gpt-6-luna')).toBeNull()
    expect(s.tracker.record({ provider: 'gemini', model: 'gemini-3.8-flash', inputTokens: M })).toBeCloseTo(0.75)
    s.store.settings.update({ freeOnly: true })
    expect(s.refusal('openai', 'gpt-6-luna')).not.toBeNull()
  })
})

describe('budget', () => {
  it('blocks paid calls when reached, until the next month', () => {
    const s = setup({ freeOnly: false, budgetMonthlyUsd: 2 })
    s.tracker.record({ provider: 'openai', model: 'gpt-6.2-sol', inputTokens: 0.9 * M })
    expect(s.refusal('openai', 'gpt-6.2-sol')).toBeNull()
    s.tracker.record({ provider: 'openai', model: 'gpt-6.2-sol', inputTokens: 0.1 * M })
    expect(s.refusal('openai', 'gpt-6.2-sol')?.reason).toBe('budget')
    expect(s.refusal('local', 'x')).toBeNull()
    s.clock.t = new Date(2027, 0, 1, 1).getTime()
    expect(s.refusal('openai', 'gpt-6.2-sol')).toBeNull()
    expect(s.tracker.summary()).toMatchObject({ today: 0, month: 0 })
    expect(s.tracker.summary().session).toBeCloseTo(2)
  })
  it('shows unpriced calls and publishes every change', () => {
    const s = setup({ freeOnly: false, budgetMonthlyUsd: null })
    expect(s.tracker.record({ provider: 'openrouter', model: 'x/y', inputTokens: 5 })).toBeNull()
    expect(s.costs.at(-1)).toMatchObject({ unpriced: 1, month: 0, byModel: [{ model: 'x/y', calls: 1, usd: null }] })
  })
})

describe('metrics', () => {
  it('percentiles by nearest rank', () => {
    const list = Array.from({ length: 100 }, (_, i) => i + 1)
    expect([percentile(list, 0.5), percentile(list, 0.95), percentile([7], 0.95)]).toEqual([50, 95, 7])
  })
  it('collects from the bus, ignores nonsense and forgets the oldest', () => {
    const bus = createBus()
    const t = createTelemetry({ bus, now: () => 1 })
    expect(t.snapshot()).toEqual({})
    for (let i = 0; i < 600; i++) t.record('intent.ms', i < 100 ? 1000 : 2)
    bus.emit('metric', { name: 'intent.ms', value: NaN, at: 1 })
    expect(t.snapshot()['intent.ms']).toEqual({ count: 600, last: 2, p50: 2, p95: 2 })
    t.dispose()
    t.record('voice.stt_ms', 5)
    expect(t.snapshot()['voice.stt_ms']).toBeUndefined()
  })
})
