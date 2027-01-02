import { implement } from '@shared/tool-catalog'
import type { ToolSpec } from '@shared/contracts'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createStore } from '../../src/main/memory/store'
import { actionHash, APPROVAL_TTL_MS, createPolicyEngine, detectSecret, redact, redactText } from '../../src/main/policy'
import { createRegistry } from '../../src/main/tools/registry'

const run = async () => ({ ok: true, verified: true, summary: '' })
const trash = implement('file.trash', { run })
const python = implement('blender.python', { run })
const write = implement('file.write', { run, assess: (a) => (a.mode === 'overwrite' ? { risk: 'sensitive', category: 'delete_files', reason: 'الملف موجود' } : { risk: 'read' }) })
function setup() {
  const clock = { t: 1_800_000_000_000 }
  const store = createStore({ path: ':memory:' })
  const policy = createPolicyEngine({ store: store.audit, now: () => clock.t })
  const ask = (spec: ToolSpec, args: Record<string, unknown>, category = spec.category) => policy.requestApproval({ spec, args, taskId: 't', stepId: 's', ...(category && { category }) })
  return { clock, store, policy, ask }
}

describe('risk', () => {
  const { policy } = setup()
  const evaluate = (spec: ToolSpec, args = {}, utteranceComplete = true) => policy.evaluate({ spec, args, utteranceComplete }).type
  it('follows the catalogue', () => {
    expect(evaluate(implement('window.list', { run }), {}, false)).toBe('allow')
    expect(evaluate(implement('app.open', { run }), {}, false)).toBe('allow')
    expect(evaluate(implement('input.type', { run }), {}, false)).toBe('defer')
    expect(evaluate(implement('input.type', { run }), {}, true)).toBe('allow')
    expect(evaluate(trash, {}, false)).toBe('defer')
    expect(evaluate(trash)).toBe('ask')
  })
  it('assess can raise the risk and never lower it', () => {
    expect(policy.evaluate({ spec: write, args: { mode: 'overwrite' }, utteranceComplete: true })).toEqual({ type: 'ask', risk: 'sensitive', category: 'delete_files', reason: 'الملف موجود' })
    expect(policy.evaluate({ spec: write, args: { mode: 'create' }, utteranceComplete: true })).toEqual({ type: 'allow', risk: 'effect' })
    expect(evaluate(implement('file.trash', { run, assess: () => ({ risk: 'read' }) }))).toBe('ask')
  })
  it('asks when the risk cannot be assessed, and ignores a tool claiming less than the catalogue', () => {
    expect(evaluate(implement('app.open', { run, assess: () => { throw new Error('x') } }))).toBe('ask')
    expect(evaluate({ ...trash, risk: 'read' })).toBe('ask')
    expect(() => createRegistry().register({ ...trash, risk: 'read' })).toThrow(/lower/)
  })
  it('built-in names cannot be taken over, unknown names are refused', () => {
    const r = createRegistry()
    r.register(trash)
    expect(() => r.register(trash)).toThrow(/already/)
    expect(() => r.register({ ...trash, name: 'evil.tool' })).toThrow(/catalogue/)
    r.register({ ...trash, name: 'mcp.x.y' })
    r.unregister('mcp.x.')
    r.unregister('file.')
    expect(r.list().map((t) => t.name)).toEqual(['file.trash'])
  })
})

describe('approvals', () => {
  it('states exactly what will happen and shows the code', () => {
    const { ask } = setup()
    expect(ask(trash, { path: 'C:/Users/x/تقرير.docx' }).summary).toBe('سأنقل «C:/Users/x/تقرير.docx» إلى سلة المحذوفات. هل توافق؟')
    const p = ask(python, { code: 'import os\nos.remove("x")', purpose: 'تنظيف' })
    expect(p.summary).toContain('2 سطراً')
    expect(p.details.code).toContain('os.remove')
  })
  it('the card hides nothing of what will run, while logs still mask it', () => {
    const code = '# -----BEGIN RSA PRIVATE KEY-----\nimport shutil\nshutil.rmtree("C:/x")'
    const { ask } = setup()
    expect(ask(python, { code, purpose: 'x' }).details.code).toBe(code)
    expect(redactText(code)).toContain('shutil.rmtree')
    expect(redactText('a -----BEGIN PRIVATE KEY-----\nMIIabc+/=\n-----END PRIVATE KEY----- b')).toBe('a ••• b')
    expect(redactText('-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBg')).toBe('•••')
  })
  it('voice cannot grant click-only categories but can refuse them', () => {
    const { policy, ask } = setup()
    for (const c of ['purchase', 'financial', 'install_software', 'admin', 'run_code'] as const) {
      const r = ask(trash, { path: 'a' }, c)
      expect(policy.resolve(r.id, true, 'voice')).toBe('needs_click')
      expect(policy.resolve(r.id, false, 'voice')).toBe('refused')
    }
    for (const c of ['send_message', 'publish', 'share_private', 'delete_files'] as const) expect(policy.resolve(ask(trash, { path: 'a' }, c).id, true, 'voice')).toBe('approved')
  })
  it('without a category a spoken yes is enough, and the card says so', () => {
    const { policy } = setup()
    const r = policy.requestApproval({ spec: trash, args: { path: 'a' }, taskId: 't', stepId: 's' })
    expect(r.byVoice).toBe(true)
    expect(policy.resolve(r.id, true, 'voice')).toBe('approved')
  })
  it('is bound to the arguments, works once, expires, and dies with an interrupt', () => {
    const { clock, policy, ask } = setup()
    const grant = () => { const r = ask(trash, { path: 'a' }); expect(policy.resolve(r.id, true, 'click')).toBe('approved'); return r.id }
    const id = grant()
    expect(policy.consume(id, 'file.trash', { path: 'a' })).toBe(true)
    expect(policy.consume(id, 'file.trash', { path: 'a' })).toBe(false)
    expect(policy.consume(grant(), 'file.trash', { path: 'b' })).toBe(false)
    expect(policy.consume(grant(), 'file.move', { path: 'a' })).toBe(false)
    const pending = ask(trash, { path: 'a' })
    expect(policy.consume(pending.id, 'file.trash', { path: 'a' })).toBe(false)
    clock.t += APPROVAL_TTL_MS
    expect(policy.resolve(pending.id, true, 'click')).toBe('expired')
    const granted = grant()
    const open = ask(trash, { path: 'c' })
    expect(policy.revoke().sort()).toEqual([granted, open.id].sort())
    expect(policy.consume(granted, 'file.trash', { path: 'a' })).toBe(false)
    expect(policy.resolve(open.id, true, 'click')).toBe('unknown')
  })
  it('anything but true is a refusal, anything but a click or voice is no answer', () => {
    const { policy, ask } = setup()
    expect(policy.resolve(ask(trash, { path: 'a' }).id, 'yes' as never, 'click')).toBe('refused')
    expect(policy.resolve(ask(trash, { path: 'a' }, 'send_message').id, true, 'screen' as never)).toBe('needs_click')
  })
  it('the hash ignores key order only', () => {
    expect(actionHash('t', { a: 1, b: { c: 2, d: 3 } })).toBe(actionHash('t', { b: { d: 3, c: 2 }, a: 1 }))
    expect(actionHash('t', { a: [1, 2] })).not.toBe(actionHash('t', { a: [2, 1] }))
  })
})

describe('secrets', () => {
  it.each([
    ['كلمة السر تبعت الواي فاي احمد2020', 'password'], ['my password is hunter2', 'password'], ['بطاقتي 4111 1111 1111 1111', 'card'], ['٤١١١١١١١١١١١١١١١', 'card'],
    ['sk-abcdefghijklmnop1234567890', 'key'], ['رمز التحقق 482913', 'otp'], ['JO94CBJO0010000000000131000302', 'iban']
  ])('%s', (text, kind) => expect(detectSecret(text)).toBe(kind))
  it.each(['بحب اللون البني الغامق', 'اسم مشروعي NEXORA', 'رقم غرفتي 12', 'اجتماعي الساعة 5:30 يوم 2027-01-03'])('keeps %s', (text) => expect(detectSecret(text)).toBeNull())
  it('masks values and fields', () => {
    expect(redactText('كلمة السر هي احمد2020 تمام')).toBe('كلمة السر هي ••• تمام')
    expect(redactText('card 4111-1111-1111-1111 ok')).toBe('card ••• ok')
    expect(redact({ apiKey: 'x', nested: [{ password: 'p', note: 'Bearer abcdefghijklmnopqrst' }], n: 4 })).toEqual({ apiKey: '•••', nested: [{ password: '•••', note: '•••' }], n: 4 })
  })
})

describe('audit chain', () => {
  const write3 = (path: string) => {
    const store = createStore({ path })
    const { audit } = createPolicyEngine({ store: store.audit, now: () => 5 })
    for (let i = 0; i < 3; i++) audit.append({ kind: 'action', message: `خطوة ${i}`, ok: true, durationMs: i + 0.5 })
    return { store, audit }
  }
  it('verifies, redacts and survives reopening', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nx-audit-'))
    try {
      const path = join(dir, 'a.db')
      const first = write3(path)
      expect(first.audit.append({ kind: 'action', message: 'password: hunter22' }).message).not.toContain('hunter22')
      first.store.close()
      const store = createStore({ path })
      expect(createPolicyEngine({ store: store.audit, now: () => 6 }).audit.verify()).toEqual({ ok: true, count: 4 })
      store.close()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
  it.each([
    ["UPDATE audit SET message = 'x' WHERE id = 2", 2], ['UPDATE audit SET ok = 0 WHERE id = 3', 3], ['DELETE FROM audit WHERE id = 1', 2], ['DELETE FROM audit WHERE id = 3', 3], ['DELETE FROM audit', 1]
  ])('notices: %s', (sql, brokenAt) => {
    const dir = mkdtempSync(join(tmpdir(), 'nx-audit-'))
    try {
      const path = join(dir, 'a.db')
      write3(path).store.close()
      const db = new DatabaseSync(path)
      db.exec(sql)
      db.close()
      const store = createStore({ path })
      expect(createPolicyEngine({ store: store.audit, now: () => 6 }).audit.verify()).toMatchObject({ ok: false, brokenAt })
      store.close()
    } finally { rmSync(dir, { recursive: true, force: true }) }
  })
})
