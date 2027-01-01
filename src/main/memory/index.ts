import type { MemoryItem, MemoryKind } from '@shared/contracts'
import { normalize } from '../nlu/normalize'
import { detectSecret, type SecretKind } from '../policy/secrets'
import type { Store } from './store'

export { createStore, type SettingsPatch, type Store } from './store'

export type MemoryWrite = { ok: true; item: MemoryItem } | { ok: false; reason: 'disabled' | 'secret' | 'empty' | 'missing'; message: string }

export interface Memory {
  add(input: { text: string; kind: MemoryKind; scope?: string }): MemoryWrite
  update(id: number, text: string): MemoryWrite
  remove(id: number): boolean
  clear(scope?: string): number
  /** Everything stored. Works while memory is switched off, so the user can still see and delete it. */
  list(): MemoryItem[]
  /** What the brain may use: matching memories without a scope, or of the given project. Empty while memory is switched off. */
  search(query: string, opts?: { scope?: string; limit?: number }): MemoryItem[]
}

const SECRET_NAMES: Record<SecretKind, string> = { password: 'كلمة سر', card: 'رقم بطاقة', key: 'مفتاح سري', otp: 'رمز تحقق', iban: 'رقم حساب بنكي' }
const refuse = (reason: 'disabled' | 'secret' | 'empty' | 'missing', message: string): MemoryWrite => ({ ok: false, reason, message })
const words = (s: string): string[] => normalize(s).split(/[^\u0621-\u064aa-z0-9]+/).map((w) => w.replace(/^(?:وال|بال|ال|لل)(?=..)/, '')).filter((w) => w.length > 1)
const samePlace = (a: string | undefined, b: string | undefined): boolean => a?.toLowerCase() === b?.toLowerCase()

export function createMemory({ store, now }: { store: Store; now: () => number }): Memory {
  const enabled = (): boolean => store.settings.get().memory.enabled
  const check = (text: string): MemoryWrite | null => {
    if (!enabled()) return refuse('disabled', 'الذاكرة مطفأة.')
    if (!text) return refuse('empty', 'لا يوجد ما أحفظه.')
    const secret = detectSecret(text)
    return secret ? refuse('secret', `لن أحفظ هذا لأنه يبدو ${SECRET_NAMES[secret]}.`) : null
  }
  return {
    add({ text: raw, kind, scope }) {
      const text = raw.trim()
      const refused = check(text) ?? (scope ? check(scope) : null)
      if (refused) return refused
      const at = now()
      const key = normalize(text)
      const twin = store.memories.list().find((m) => samePlace(m.scope, scope) && normalize(m.text) === key)
      if (twin) return { ok: true, item: store.memories.update(twin.id, text, at)! }
      return { ok: true, item: store.memories.insert({ kind, text, ...(scope && { scope }), createdAt: at, updatedAt: at }) }
    },
    update(id, raw) {
      const text = raw.trim()
      const refused = check(text)
      if (refused) return refused
      const item = store.memories.update(id, text, now())
      return item ? { ok: true, item } : refuse('missing', 'هذه الذكرى غير موجودة.')
    },
    remove: (id) => store.memories.remove(id),
    clear: (scope) => store.memories.clear(scope),
    list: () => store.memories.list(),
    search(query, { scope, limit = 8 } = {}) {
      if (!enabled()) return []
      const wanted = words(query)
      return store.memories.list()
        .filter((m) => m.scope === undefined || samePlace(m.scope, scope))
        .map((item) => {
          const have = words(item.text)
          const hits = wanted.filter((w) => have.some((h) => h === w || (w.length > 3 && h.length > 3 && (h.startsWith(w) || w.startsWith(h))))).length
          // Preferences and the open project's notes matter even without shared words.
          return { item, score: hits * 2 + (item.scope !== undefined ? 1.5 : 0) + (item.kind === 'preference' ? 1 : 0) }
        })
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt)
        .slice(0, limit)
        .map((r) => r.item)
    }
  }
}
