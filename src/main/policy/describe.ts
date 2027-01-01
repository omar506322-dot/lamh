import type { ToolSpec } from '@shared/contracts'
import { redact } from './secrets'

const text = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v)) ?? ''
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s)

/** Short title for a step in the task list: "فتح برنامج Chrome". Typed text is never repeated there. */
export function stepTitle(spec: ToolSpec, args: Record<string, unknown>): string {
  if (spec.name === 'input.type') return `${spec.title.ar} (${text(args.text).length} حرفاً)`
  if (spec.describe) return cut(text(redact(spec.describe(args))), 120)
  const subject = args.name ?? args.label ?? args.query ?? args.url ?? args.path ?? args.from ?? args.project ?? args.purpose ?? (Array.isArray(args.keys) ? args.keys.join('+') : undefined)
  return subject === undefined ? spec.title.ar : `${spec.title.ar}: ${cut(text(redact(subject)), 80)}`
}

/** Exactly what will happen, with the real names. Built from the arguments that will run, never from what a model says about them. */
export function approvalSummary(spec: ToolSpec, args: Record<string, unknown>, reason?: string): string {
  const a = redact(args) as Record<string, unknown>
  const why = reason ? ` (${reason})` : ''
  switch (spec.name) {
    case 'file.trash': return `سأنقل «${text(a.path)}» إلى سلة المحذوفات${why}. هل توافق؟`
    case 'file.write': return `سأكتب ${text(args.content).length} حرفاً في «${text(a.path)}»${why}. هل توافق؟`
    case 'file.move': return `سأنقل «${text(a.from)}» إلى «${text(a.to)}»${why}. هل توافق؟`
    case 'blender.python': return `سأشغّل كود Python من ${text(args.code).split('\n').length} سطراً داخل Blender، والغرض المكتوب: «${text(a.purpose)}»${why}. الكود كامل في التفاصيل. هل توافق؟`
    case 'blender.new': return `سأبدأ مشهداً جديداً في Blender${why}. هل توافق؟`
    case 'blender.save': return `سأحفظ مشروع Blender${a.path ? ` في «${text(a.path)}»` : ''}${why}. هل توافق؟`
    case 'ui.act': case 'browser.act': case 'input.click': return `سأستخدم «${text(a.label)}»${a.value ? ` بالقيمة «${cut(text(a.value), 200)}»` : ''}${why}. هل توافق؟`
    case 'input.type': return `سأكتب: «${cut(text(a.text), 300)}»${why}. هل توافق؟`
    case 'input.hotkey': return `سأضغط ${(args.keys as string[]).join(' + ')}${why}. هل توافق؟`
  }
  const list = Object.entries(a).map(([k, v]) => `${k}: ${cut(text(v), 200)}`).join('، ')
  return `${spec.describe ? stepTitle(spec, args) : spec.title.ar}${list ? ` — ${list}` : ''}${why}. هل توافق؟`
}
