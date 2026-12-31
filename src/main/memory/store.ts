import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { settingsSchema, type ActionLogEntry, type MemoryItem, type MemoryKind, type Settings, type Task, type UsageRecord } from '@shared/contracts'
import type { AuditStore } from '../policy/audit'
import { redact, redactText } from '../policy/secrets'

/** Each entry upgrades the database by one version. Never edit one that has shipped; append. */
const MIGRATIONS = [
  `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
   CREATE TABLE tasks (id TEXT PRIMARY KEY, status TEXT NOT NULL, updated_at INTEGER NOT NULL, json TEXT NOT NULL) STRICT;
   CREATE INDEX tasks_updated ON tasks (updated_at);
   CREATE TABLE audit (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, task_id TEXT, step_id TEXT, kind TEXT NOT NULL, tool TEXT, message TEXT NOT NULL, ok INTEGER, duration_ms REAL, hash TEXT NOT NULL) STRICT;
   CREATE TABLE usage (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, usd REAL, json TEXT NOT NULL) STRICT;
   CREATE INDEX usage_at ON usage (at);
   CREATE TABLE memories (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, scope TEXT, text TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL) STRICT;`
]

type DeepPartial<T> = T extends unknown[] ? T : T extends object ? { [K in keyof T]?: DeepPartial<T[K]> } : T
export type SettingsPatch = DeepPartial<Settings>

export interface UsageSum { provider: string; model: string; calls: number; usd: number; unpriced: number }
export interface Store {
  settings: { get(): Settings; update(patch: SettingsPatch): Settings }
  tasks: { save(task: Task): void; unfinished(): Task[]; recent(limit?: number): Task[] }
  audit: AuditStore
  usage: { add(record: UsageRecord, usd: number | null, at: number): void; since(at: number): UsageSum[] }
  memories: {
    insert(item: Omit<MemoryItem, 'id'>): MemoryItem
    update(id: number, text: string, at: number): MemoryItem | null
    remove(id: number): boolean
    clear(scope?: string): number
    list(): MemoryItem[]
  }
  close(): void
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
function merge(base: unknown, patch: unknown): unknown {
  if (!isObject(base) || !isObject(patch)) return patch
  const out = { ...base }
  for (const [k, v] of Object.entries(patch)) if (v !== undefined && k !== '__proto__') out[k] = merge(out[k], v)
  return out
}

/** What a task leaves on disk: enough to show and resume it, without screenshots or file contents. */
function persistable(task: Task): Task {
  return {
    ...task,
    title: redactText(task.title),
    steps: task.steps.map((s) => {
      const settled = s.status !== 'pending' && s.status !== 'awaiting_approval' && s.status !== 'running'
      const { result, ...step } = s
      return { ...step, title: redactText(step.title), args: settled ? (redact(s.args) as Record<string, unknown>) : s.args, ...(result && { result: { ok: result.ok, verified: result.verified, summary: redactText(result.summary), ...(result.error && { error: redactText(result.error) }) } }) }
    })
  }
}

function openDatabase(path: string): DatabaseSync {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  const open = (): DatabaseSync => {
    const db = new DatabaseSync(path, { timeout: 3000 })
    try {
      db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;')
      db.prepare('SELECT count(*) FROM sqlite_master').get()
    } catch (error) {
      db.close()
      throw error
    }
    return db
  }
  try {
    return open()
  } catch (error) {
    // A damaged file is set aside, never deleted, and the app starts with a fresh one.
    if (!/not a database|malformed/i.test(String(error)) || !existsSync(path)) throw error
    const stamp = `${path}.damaged-${Date.now()}`
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(path + suffix)) renameSync(path + suffix, stamp + suffix)
    return open()
  }
}

export function createStore({ path }: { path: string }): Store {
  const db = openDatabase(path)
  const tx = <T>(fn: () => T): T => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  if (version > MIGRATIONS.length) {
    db.close()
    throw new Error(`database version ${version} is newer than this build understands (${MIGRATIONS.length})`)
  }
  for (let v = version; v < MIGRATIONS.length; v++) tx(() => db.exec(`${MIGRATIONS[v]!} PRAGMA user_version = ${v + 1};`))

  const q = {
    get: db.prepare('SELECT value FROM settings WHERE key = ?'),
    set: db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value'),
    task: db.prepare('INSERT INTO tasks (id, status, updated_at, json) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at, json = excluded.json'),
    pruneTasks: db.prepare('DELETE FROM tasks WHERE id NOT IN (SELECT id FROM tasks ORDER BY updated_at DESC LIMIT 200)'),
    unfinished: db.prepare("SELECT json FROM tasks WHERE status IN ('active', 'paused') ORDER BY updated_at"),
    recent: db.prepare('SELECT json FROM tasks ORDER BY updated_at DESC LIMIT ?'),
    audit: db.prepare('INSERT INTO audit VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    auditLast: db.prepare('SELECT id, hash FROM audit ORDER BY id DESC LIMIT 1'),
    auditList: db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT ?'),
    auditAll: db.prepare('SELECT * FROM audit ORDER BY id'),
    usage: db.prepare('INSERT INTO usage (at, provider, model, usd, json) VALUES (?, ?, ?, ?, ?)'),
    usageSince: db.prepare('SELECT provider, model, count(*) AS calls, total(usd) AS usd, sum(usd IS NULL) AS unpriced FROM usage WHERE at >= ? GROUP BY provider, model ORDER BY usd DESC'),
    memInsert: db.prepare('INSERT INTO memories (kind, scope, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'),
    memUpdate: db.prepare('UPDATE memories SET text = ?, updated_at = ? WHERE id = ?'),
    memGet: db.prepare('SELECT * FROM memories WHERE id = ?'),
    memDelete: db.prepare('DELETE FROM memories WHERE id = ?'),
    memClear: db.prepare('DELETE FROM memories'),
    memClearScope: db.prepare('DELETE FROM memories WHERE scope = ?'),
    memList: db.prepare('SELECT * FROM memories ORDER BY updated_at DESC, id DESC')
  }
  q.pruneTasks.run()

  type AuditRow = { id: number; at: number; task_id: string | null; step_id: string | null; kind: ActionLogEntry['kind']; tool: string | null; message: string; ok: number | null; duration_ms: number | null; hash: string }
  const toEntry = (r: AuditRow): ActionLogEntry => ({
    id: r.id, at: r.at, kind: r.kind, message: r.message, hash: r.hash,
    ...(r.task_id !== null && { taskId: r.task_id }), ...(r.step_id !== null && { stepId: r.step_id }), ...(r.tool !== null && { tool: r.tool }),
    ...(r.ok !== null && { ok: r.ok === 1 }), ...(r.duration_ms !== null && { durationMs: r.duration_ms })
  })
  type MemoryRow = { id: number; kind: MemoryKind; scope: string | null; text: string; created_at: number; updated_at: number }
  const toMemory = (r: MemoryRow): MemoryItem => ({ id: r.id, kind: r.kind, text: r.text, createdAt: r.created_at, updatedAt: r.updated_at, ...(r.scope !== null && { scope: r.scope }) })
  const tasksFrom = (rows: unknown[]): Task[] => (rows as { json: string }[]).map((r) => JSON.parse(r.json) as Task)

  let cached: Settings | null = null
  const readSettings = (): Settings => {
    if (cached) return cached
    const row = q.get.get('settings') as { value: string } | undefined
    let raw: unknown = {}
    try { raw = row ? JSON.parse(row.value) : {} } catch { /* unreadable settings fall back to the defaults below */ }
    const parsed = settingsSchema.safeParse(raw)
    return (cached = parsed.success ? parsed.data : settingsSchema.parse({}))
  }

  return {
    settings: {
      get: () => structuredClone(readSettings()),
      update(patch) {
        const merged = merge(readSettings(), patch) as Settings
        // The levels come as a whole: one that is no longer in it goes back to the default.
        if (patch.brain && 'levels' in patch.brain) merged.brain.levels = patch.brain.levels as Settings['brain']['levels']
        const next = settingsSchema.parse(merged)
        q.set.run('settings', JSON.stringify(next))
        cached = next
        return structuredClone(next)
      }
    },
    tasks: {
      save: (task) => void q.task.run(task.id, task.status, task.updatedAt, JSON.stringify(persistable(task))),
      unfinished: () => tasksFrom(q.unfinished.all()),
      recent: (limit = 50) => tasksFrom(q.recent.all(limit))
    },
    audit: {
      append: (e) => tx(() => {
        q.audit.run(e.id, e.at, e.taskId ?? null, e.stepId ?? null, e.kind, e.tool ?? null, e.message, e.ok === undefined ? null : Number(e.ok), e.durationMs ?? null, e.hash!)
        q.set.run('audit_head', JSON.stringify({ id: e.id, hash: e.hash }))
      }),
      last: () => (q.auditLast.get() as { id: number; hash: string } | undefined) ?? null,
      head: () => {
        const row = q.get.get('audit_head') as { value: string } | undefined
        return row ? (JSON.parse(row.value) as { id: number; hash: string }) : null
      },
      list: (limit) => (q.auditList.all(limit) as unknown as AuditRow[]).map(toEntry).reverse(),
      *all() { for (const r of q.auditAll.iterate()) yield toEntry(r as unknown as AuditRow) }
    },
    usage: {
      add: (record, usd, at) => void q.usage.run(at, record.provider, record.model, usd, JSON.stringify(record)),
      since: (at) => (q.usageSince.all(at) as unknown as UsageSum[]).map((r) => ({ ...r }))
    },
    memories: {
      insert(item) {
        const { lastInsertRowid } = q.memInsert.run(item.kind, item.scope ?? null, item.text, item.createdAt, item.updatedAt)
        return { ...item, id: Number(lastInsertRowid) }
      },
      update(id, text, at) {
        q.memUpdate.run(text, at, id)
        const row = q.memGet.get(id) as MemoryRow | undefined
        return row ? toMemory(row) : null
      },
      remove: (id) => Number(q.memDelete.run(id).changes) > 0,
      clear: (scope) => Number((scope === undefined ? q.memClear.run() : q.memClearScope.run(scope)).changes),
      list: () => (q.memList.all() as unknown as MemoryRow[]).map(toMemory)
    },
    close: () => db.close()
  }
}
