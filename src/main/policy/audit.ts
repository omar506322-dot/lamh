import { createHash } from 'node:crypto'
import type { ActionLogEntry } from '@shared/contracts'
import { redactText } from './secrets'

/** Where audit rows live. `head` is kept apart from the rows so that cutting off the newest rows is noticed too. */
export interface AuditStore {
  append(entry: ActionLogEntry): void
  last(): { id: number; hash: string } | null
  head(): { id: number; hash: string } | null
  list(limit: number): ActionLogEntry[]
  all(): Iterable<ActionLogEntry>
}

export interface AuditLog {
  append(entry: Omit<ActionLogEntry, 'id' | 'hash' | 'at'>): ActionLogEntry
  list(limit?: number): ActionLogEntry[]
  verify(): { ok: boolean; count: number; brokenAt?: number }
}

const GENESIS = '0'.repeat(64)
const link = (previous: string, e: ActionLogEntry): string =>
  createHash('sha256').update(previous).update(JSON.stringify([e.id, e.at, e.taskId ?? null, e.stepId ?? null, e.kind, e.tool ?? null, e.message, e.ok ?? null, e.durationMs ?? null])).digest('hex')

export function createAuditLog({ store, now }: { store: AuditStore; now: () => number }): AuditLog {
  return {
    append(input) {
      const last = store.last()
      const entry: ActionLogEntry = { ...input, id: (last?.id ?? 0) + 1, at: now(), message: redactText(input.message) }
      entry.hash = link(last?.hash ?? GENESIS, entry)
      store.append(entry)
      return entry
    },
    list: (limit = 200) => store.list(limit),
    verify() {
      let previous = GENESIS
      let count = 0
      let lastId = 0
      for (const entry of store.all()) {
        if (entry.id !== lastId + 1 || entry.hash !== link(previous, entry)) return { ok: false, count, brokenAt: entry.id }
        previous = entry.hash
        lastId = entry.id
        count++
      }
      const head = store.head()
      if ((head?.id ?? 0) !== lastId || (head?.hash ?? GENESIS) !== previous) return { ok: false, count, brokenAt: lastId + 1 }
      return { ok: true, count }
    }
  }
}
