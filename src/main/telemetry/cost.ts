import type { Bus, CostSummary, Settings, UsageRecord } from '@shared/contracts'
import type { Store } from '../memory/store'
import table from './prices.json'

interface Rate { in: number; cached?: number; out?: number }
interface Period { until?: string; text?: Rate; audio?: Rate; image?: Rate; perMinute?: number }
const MODELS = table.models as Record<string, { provider: string; periods: Period[] }>
export const PRICES_AS_OF: string = table.asOf
const FREE_MODELS: ReadonlySet<string> = new Set(table.freeTier.models)
/** Providers whose requests go to Google itself; a reseller of the same model has no free tier. */
const FREE_PROVIDERS: ReadonlySet<string> = new Set(['gemini', 'gemini-live'])
/** Only a trailing release date may be ignored; another suffix can be a differently priced model. */
const undated = (model: string): string => model.replace(/-\d{4}-\d{2}-\d{2}$/, '')

/** Costs nothing: an engine on this PC, or a Gemini model listed with a free tier. An unknown model is not free. */
export const isFree = (provider: string, model: string): boolean =>
  provider === 'local' || (FREE_PROVIDERS.has(provider) && FREE_MODELS.has(undated(model)))

const localDay = (at: number): string => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * USD for one call, or null when any part of it has no known price.
 * Token meaning: `inputTokens` is text input including its cached part; audio and image tokens are counted separately.
 * Cached tokens beyond the text input are cached audio, which is how the realtime models report them.
 */
export function priceOf(record: UsageRecord, at: number): number | null {
  if (record.provider === 'local') return 0
  const id = Object.hasOwn(MODELS, record.model) ? record.model : undated(record.model)
  const model = Object.hasOwn(MODELS, id) ? MODELS[id]! : null
  // Resellers such as OpenRouter set their own prices, so the provider must match too.
  if (!model || !record.provider.startsWith(model.provider)) return null
  const day = localDay(at)
  const rate = model.periods.find((p) => !p.until || day <= p.until)
  if (!rate) return null

  const { inputTokens = 0, cachedTokens = 0, outputTokens = 0, audioInputTokens = 0, audioOutputTokens = 0, imageTokens = 0, audioSeconds = 0 } = record
  const cachedText = Math.min(cachedTokens, inputTokens)
  const cachedAudio = Math.min(cachedTokens - cachedText, audioInputTokens)
  let usd = 0
  const charge = (tokens: number, price: number | undefined): boolean => {
    if (!tokens) return true
    if (price === undefined) return false
    usd += (tokens * price) / 1e6
    return true
  }
  const image = rate.image ?? rate.text
  const known =
    charge(inputTokens - cachedText, rate.text?.in) && charge(cachedText, rate.text?.cached ?? rate.text?.in) && charge(outputTokens, rate.text?.out) &&
    charge(audioInputTokens - cachedAudio, rate.audio?.in) && charge(cachedAudio, rate.audio?.cached ?? rate.audio?.in) && charge(audioOutputTokens, rate.audio?.out) &&
    charge(imageTokens, image?.in)
  if (!known) return null
  if (rate.perMinute !== undefined) usd += (audioSeconds / 60) * rate.perMinute
  return usd
}

/** Thrown before a request that may not be sent. `message` is the Arabic sentence to show and speak. */
export class CostRefusedError extends Error {
  constructor(readonly reason: 'free_only' | 'budget', message: string) {
    super(message)
    this.name = 'CostRefusedError'
  }
}

export interface CostTracker {
  /** Stores one call and returns its price (null = unpriced). */
  record(record: UsageRecord): number | null
  summary(): CostSummary
  /**
   * Call synchronously right before every request to a model, including minting a voice credential. Throws
   * CostRefusedError when freeOnly or the monthly budget forbids it. Engines on this PC always pass.
   */
  assertAllowed(provider: string, model: string): void
}

export function createCostTracker({ store, settings, now, bus }: { store: Store; settings: () => Settings; now: () => number; bus?: Bus }): CostTracker {
  const started = now()
  const sum = (since: number) => store.usage.since(since)
  const total = (rows: { usd: number }[]) => rows.reduce((s, r) => s + r.usd, 0)
  const startOfDay = () => new Date(now()).setHours(0, 0, 0, 0)
  const startOfMonth = () => { const d = new Date(now()); return new Date(d.getFullYear(), d.getMonth(), 1).getTime() }
  const summary = (): CostSummary => {
    const month = sum(startOfMonth())
    return {
      today: total(sum(startOfDay())), month: total(month), session: total(sum(started)),
      unpriced: month.reduce((s, r) => s + r.unpriced, 0),
      budgetMonthly: settings().budgetMonthlyUsd,
      byModel: month.map((r) => ({ provider: r.provider, model: r.model, calls: r.calls, usd: r.unpriced === r.calls ? null : r.usd }))
    }
  }
  return {
    record(record) {
      const at = now()
      // With freeOnly on, nothing but free use can have been sent (see assertAllowed).
      const usd = settings().freeOnly && isFree(record.provider, record.model) ? 0 : priceOf(record, at)
      store.usage.add(record, usd, at)
      bus?.emit('cost', summary())
      return usd
    },
    summary,
    assertAllowed(provider, model) {
      if (provider === 'local') return
      const { freeOnly, budgetMonthlyUsd: budget } = settings()
      if (freeOnly) {
        if (isFree(provider, model)) return
        throw new CostRefusedError('free_only', `«${model}» نموذج مدفوع، ووضع «مجاني فقط» مفعّل، فلم أرسل شيئاً. سأكمل بالمحركات المجانية، أو عطّل الوضع من الإعدادات.`)
      }
      if (budget !== null && total(sum(startOfMonth())) >= budget) {
        throw new CostRefusedError('budget', `وصلت ميزانية هذا الشهر (${budget}$)، فلم أرسل شيئاً. سأكمل بالنماذج المحلية، أو ارفع الميزانية من الإعدادات.`)
      }
    }
  }
}
