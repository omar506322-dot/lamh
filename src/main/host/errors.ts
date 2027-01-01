import type { ToolResult } from '@shared/contracts'
import { HOST_ERRORS } from '@shared/contracts'
import { HOST_EXTRA_ERRORS, HostError } from './client'

export const failure = (summary: string, error?: string, data?: unknown): ToolResult => ({ ok: false, verified: false, summary, ...(error && { error }), ...(data !== undefined && { data }) })

const SENTENCES: Record<number, string> = {
  [HOST_ERRORS.staleEpoch]: 'توقفت عن التنفيذ.',
  [HOST_ERRORS.halted]: 'توقفت عن التنفيذ.',
  [HOST_EXTRA_ERRORS.cancelled]: 'توقفت عن التنفيذ.',
  [HOST_ERRORS.notFound]: 'لم يعد موجوداً على الشاشة. أحتاج إلى قراءة النافذة من جديد.',
  [HOST_ERRORS.elevated]: 'هذه النافذة تعمل بصلاحية المسؤول، وويندوز يمنعني من التحكم بها.',
  [HOST_ERRORS.timeout]: 'البرنامج لا يستجيب الآن، ولا أعرف إن تم الطلب.',
  [HOST_EXTRA_ERRORS.protectedField]: 'هذا حقل كلمة مرور. اكتبها أنت، أنا لا ألمس كلمات المرور.',
  [HOST_EXTRA_ERRORS.unknownKey]: 'لا أعرف زراً بهذا الاسم على لوحة المفاتيح.',
  [HOST_EXTRA_ERRORS.disconnected]: 'خدمة التحكم بويندوز متوقفة وتُعاد الآن. جرّب بعد لحظة.'
}

/** Every host failure becomes one honest sentence; the technical message stays in `error`. */
export function hostFailure(e: unknown): ToolResult {
  if (!(e instanceof HostError)) throw e
  const typed = (e.data as { typed?: number } | undefined)?.typed
  if (typed !== undefined) return failure(`توقفت بعد ${typed} حرفاً لأن النافذة النشطة تغيّرت.`, e.message, { typed })
  return failure(SENTENCES[e.code] ?? 'لم يقبل ويندوز هذه الخطوة.', e.message)
}
