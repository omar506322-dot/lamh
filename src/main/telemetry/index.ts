import type { Bus, MetricName } from '@shared/contracts'

export { CostRefusedError, createCostTracker, isFree, priceOf, PRICES_AS_OF, type CostTracker } from './cost'

export interface MetricStats { count: number; last: number; p50: number; p95: number }
export interface Telemetry {
  record(name: MetricName, value: number): void
  /** Percentiles cover the most recent measurements of each metric; `count` covers the whole session. */
  snapshot(): Partial<Record<MetricName, MetricStats>>
  dispose(): void
}

const WINDOW = 500
/** Nearest-rank percentile of an ascending list. */
export const percentile = (sorted: readonly number[], p: number): number => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!

/** Collects every `metric` event on the bus. `record` publishes one, so there is a single path in. */
export function createTelemetry({ bus, now }: { bus: Bus; now: () => number }): Telemetry {
  const series = new Map<MetricName, { values: number[]; count: number }>()
  const off = bus.on('metric', ({ name, value }) => {
    if (!Number.isFinite(value)) return
    const s = series.get(name) ?? { values: [], count: 0 }
    series.set(name, s)
    s.count++
    s.values.push(value)
    if (s.values.length > WINDOW) s.values.shift()
  })
  return {
    record: (name, value) => bus.emit('metric', { name, value, at: now() }),
    snapshot: () => Object.fromEntries([...series].map(([name, s]) => {
      const sorted = s.values.toSorted((a, b) => a - b)
      return [name, { count: s.count, last: s.values.at(-1)!, p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95) }]
    })),
    dispose: off
  }
}
