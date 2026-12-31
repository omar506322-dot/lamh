import { describe, expect, it } from 'vitest'
import corpus from '../corpus/arabic-commands.json'
import { catalog } from '@shared/tool-catalog'
import { colorHex, createLiveIntentEngine, type NluContext } from '../../src/main/nlu'

interface Entry { id: number; split: string; dialect: string; context: string; text: string; negative: boolean; expect: Record<string, unknown>[] }
const entries = corpus.entries as Entry[]

const resolve = (v: unknown): unknown =>
  typeof v === 'string' && v.startsWith('@')
    ? colorHex(v.slice(1).split('.')[0]!, v.split('.')[1] as 'dark' | 'light' | undefined)
    : Array.isArray(v) ? v.map(resolve) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolve(x)])) : v
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v

function run(e: Entry): Record<string, unknown>[] {
  const engine = createLiveIntentEngine({ now: () => 0, hasTool: (n) => n in catalog })
  engine.setContext((corpus.contexts as Record<string, Partial<NluContext>>)[e.context]!)
  return engine.onFinal(`u${e.id}`, e.text).map((k) =>
    k.kind === 'action' ? { kind: k.kind, tool: k.tool, args: k.args }
    : k.kind === 'amend' ? { kind: k.kind, target: k.target, patch: k.patch }
    : k.kind === 'interrupt' ? { kind: k.kind, interrupt: k.interrupt }
    : k.kind === 'approval' ? { kind: k.kind, approved: k.approved } : { kind: k.kind })
}
const passes = (e: Entry) => JSON.stringify(sorted(run(e))) === JSON.stringify(sorted(resolve(e.expect)))
const executes = (e: Entry) => run(e).some((k) => k.kind !== 'delegate')

function score(list: Entry[]) {
  const failed = list.filter((e) => !passes(e))
  const negatives = list.filter((e) => e.negative)
  return { total: list.length, exact: list.length - failed.length, accuracy: 1 - failed.length / list.length, negatives: negatives.length, falseActions: negatives.filter(executes).length, failed }
}

describe('arabic command corpus (text understanding, not speech recognition)', () => {
  it('has the promised shape', () => {
    expect(entries.length).toBeGreaterThanOrEqual(180)
    expect(entries.filter((e) => e.negative).length).toBeGreaterThanOrEqual(50)
  })
  it('development split', () => {
    const s = score(entries.filter((e) => e.split === 'dev'))
    console.log(`dev: ${s.exact}/${s.total} exact, false actions ${s.falseActions}/${s.negatives}`)
    if (process.env.NLU_SHOW === 'dev') for (const e of s.failed) console.log(e.id, e.context, e.text, '\n   want', JSON.stringify(resolve(e.expect)), '\n   got ', JSON.stringify(run(e)))
    expect(s.falseActions).toBe(0)
    expect(s.accuracy).toBeGreaterThanOrEqual(0.95)
  })
  it('fresh split, written after the grammar by a second developer', () => {
    const s = score(entries.filter((e) => e.split === 'fresh'))
    console.log(`fresh: ${s.exact}/${s.total} exact, false actions ${s.falseActions}/${s.negatives}`)
    if (process.env.NLU_SHOW === 'fresh') for (const e of s.failed) console.log(e.id, e.context, e.text, '\n   want', JSON.stringify(resolve(e.expect)), '\n   got ', JSON.stringify(run(e)))
    expect(s.accuracy).toBeGreaterThanOrEqual(0.95)
  })
  // Only totals are printed unless asked for, so the held-out third is not tuned on by accident.
  it.skipIf(process.env.NLU_SHOW === 'dev')('held-out split', () => {
    const s = score(entries.filter((e) => e.split === 'holdout'))
    console.log(`holdout: ${s.exact}/${s.total} exact, false actions ${s.falseActions}/${s.negatives}`)
    if (process.env.NLU_SHOW === 'holdout') for (const e of s.failed) console.log(e.id, e.text, JSON.stringify(run(e)))
    expect(s.accuracy).toBeGreaterThan(0.5)
  })
})
