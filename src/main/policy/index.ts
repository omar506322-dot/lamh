import { createHash, randomUUID } from 'node:crypto'
import type { ApprovalRequest, Risk, SensitiveCategory, ToolSpec } from '@shared/contracts'
import { catalog } from '@shared/tool-catalog'
import { maxRisk } from '../tools/registry'
import { createAuditLog, type AuditLog, type AuditStore } from './audit'
import { approvalSummary } from './describe'
import { redact } from './secrets'

export { detectSecret, redact, redactText } from './secrets'
export type { AuditLog, AuditStore } from './audit'

export const APPROVAL_TTL_MS = 60_000
/** A misheard "نعم" must not be able to cause these. */
const CLICK_ONLY: ReadonlySet<SensitiveCategory> = new Set(['purchase', 'financial', 'delete_files', 'install_software', 'admin', 'run_code'])

export type Decision =
  | { type: 'allow'; risk: Risk }
  /** The user is still talking; an effect must wait for the whole sentence. */
  | { type: 'defer'; risk: Risk }
  | { type: 'ask'; risk: Risk; category?: SensitiveCategory; reason?: string }

export type ResolveOutcome = 'approved' | 'refused' | 'needs_click' | 'expired' | 'unknown'

/**
 * Decides from a tool, its arguments and whether the user finished the sentence, and from nothing else. There is
 * deliberately no parameter for screen, file or web text: such text has no way in.
 */
export interface PolicyEngine {
  evaluate(req: { spec: ToolSpec; args: Record<string, unknown>; utteranceComplete: boolean }): Decision
  requestApproval(req: { spec: ToolSpec; args: Record<string, unknown>; taskId: string; stepId: string; category?: SensitiveCategory; reason?: string }): ApprovalRequest
  /** `by` is where the answer physically came from. Voice cannot grant click-only categories, but can always refuse. */
  resolve(id: string, approved: boolean, by: 'voice' | 'click'): ResolveOutcome
  /** Uses up a granted approval. False when it is missing, not granted, or was given for other arguments. */
  consume(id: string, tool: string, args: Record<string, unknown>): boolean
  /** Withdraws one request, or all of them after an interrupt. Returns the ids withdrawn. */
  revoke(id?: string): string[]
  pending(): ApprovalRequest[]
  audit: AuditLog
}

const canonical = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canonical(x)])) : v
export const actionHash = (tool: string, args: Record<string, unknown>): string => createHash('sha256').update(JSON.stringify([tool, canonical(args)])).digest('hex')

export function createPolicyEngine({ store, now }: { store: AuditStore; now: () => number }): PolicyEngine {
  const approvals = new Map<string, { request: ApprovalRequest; hash: string; clickOnly: boolean; granted: boolean }>()
  return {
    evaluate({ spec, args, utteranceComplete }) {
      const entry = Object.hasOwn(catalog, spec.name) ? (catalog[spec.name as keyof typeof catalog] as { risk: Risk; category?: SensitiveCategory }) : undefined
      let risk = maxRisk(spec.risk, entry?.risk ?? 'read')
      let category = spec.category ?? entry?.category
      let reason: string | undefined
      try {
        const extra = spec.assess?.(args)
        if (extra) {
          const raised = maxRisk(risk, extra.risk)
          if (raised === extra.risk) { category = extra.category ?? category; reason = extra.reason }
          risk = raised
        }
      } catch {
        risk = 'sensitive'
        reason = 'تعذر تقدير الخطورة'
      }
      if (risk === 'sensitive') return utteranceComplete ? { type: 'ask', risk, ...(category && { category }), ...(reason && { reason }) } : { type: 'defer', risk }
      if (risk === 'effect' && !utteranceComplete) return { type: 'defer', risk }
      return { type: 'allow', risk }
    },
    requestApproval({ spec, args, taskId, stepId, category, reason }) {
      const at = now()
      const request: ApprovalRequest = {
        id: randomUUID(), taskId, stepId, tool: spec.name, ...(category && { category }),
        summary: approvalSummary(spec, args, reason),
        details: redact(args) as Record<string, unknown>,
        createdAt: at, expiresAt: at + APPROVAL_TTL_MS
      }
      approvals.set(request.id, { request, hash: actionHash(spec.name, args), clickOnly: !category || CLICK_ONLY.has(category), granted: false })
      return request
    },
    resolve(id, approved, by) {
      const a = approvals.get(id)
      if (!a || a.granted) return 'unknown'
      if (now() >= a.request.expiresAt) { approvals.delete(id); return 'expired' }
      if (approved !== true) { approvals.delete(id); return 'refused' }
      if (by !== 'click' && (by !== 'voice' || a.clickOnly)) return 'needs_click'
      a.granted = true
      return 'approved'
    },
    consume(id, tool, args) {
      const a = approvals.get(id)
      if (!a?.granted) return false
      approvals.delete(id)
      return a.hash === actionHash(tool, args)
    },
    revoke(id) {
      const ids = id === undefined ? [...approvals.keys()] : approvals.has(id) ? [id] : []
      for (const k of ids) approvals.delete(k)
      return ids
    },
    pending: () => [...approvals.values()].filter((a) => !a.granted).map((a) => a.request),
    audit: createAuditLog({ store, now })
  }
}
