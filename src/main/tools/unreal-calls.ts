/**
 * Everything Unreal does goes through its one generic tool, so what a call means is in its arguments. This list is ours:
 * looking, adding and adjusting in the open editor go ahead; removing, saving, files, scripts and anything unknown ask first.
 */
import type { Risk, SensitiveCategory } from '@shared/contracts'

const last = (v: unknown): string => String(v ?? '').split('.').at(-1)!
const inner = (args: Record<string, unknown>): { set: string; tool: string; args: Record<string, unknown> } => ({
  set: last(args.toolset_name), tool: last(args.tool_name),
  args: typeof args.arguments === 'object' && args.arguments !== null ? (args.arguments as Record<string, unknown>) : {}
})

const SETS = new Set(['ActorTools', 'SceneTools', 'PrimitiveTools', 'MaterialTools', 'MaterialInstanceTools', 'ObjectTools', 'StaticMeshTools', 'SkeletalMeshTools', 'AssetTools', 'BlueprintTools', 'TextureTools', 'DataTableTools', 'DataAssetTools', 'CurveTableTools', 'StringTableTools'])
const LOOK = /^(?:get|list|find|has|is|can|search|trace|read_graph)(?:_|$)|^exists$/
/** Each can be taken back in the editor and leaves existing content in place. */
const ADJUST = /^(?:add_|look_at$|set_|create(?:_|$)|connect_|layout_|arrange_|recompile$|compile_blueprint$|duplicate$|update_metadata_tags$|load_asset$)/
/** Matches the patterns above but reaches further than it sounds. */
const EXCEPT = new Set(['set_parent', 'set_lod_thresholds', 'create_level_instance'])

export function judgeUnrealCall(raw: Record<string, unknown>): { risk: Risk; category?: SensitiveCategory; reason?: string } | null {
  const { set, tool, args } = inner(raw)
  if (set === 'AgentSkillToolset' && /^(?:List|Get)Skills$/.test(tool)) return null
  if (SETS.has(set)) {
    if (LOOK.test(tool)) return null
    // Engine content is shared by every project on this PC.
    if (ADJUST.test(tool) && !EXCEPT.has(tool) && !/"\/(?:Engine|Script)\//.test(tool.startsWith('add_') || tool.startsWith('set_material') || tool.startsWith('create') || tool === 'duplicate' ? '' : JSON.stringify(args))) return null
  }
  if (/^(?:delete|remove|clear)/.test(tool)) return { risk: 'sensitive', category: 'delete_files', reason: 'حذف داخل مشروع Unreal' }
  if (/^save/.test(tool)) return { risk: 'sensitive', reason: 'حفظ فوق ملفات المشروع' }
  return { risk: 'sensitive', category: 'run_code' }
}

const VERBS: [RegExp, string][] = [
  [/^add_cube/, 'مكعب'], [/^add_sphere/, 'كرة'], [/^add_cylinder/, 'أسطوانة'], [/^add_cone/, 'مخروط'], [/^add_to_scene/, 'إضافة للمشهد'],
  [/transform$/, 'تحريك أو تدوير أو تحجيم'], [/^look_at/, 'توجيه'], [/^create_material|^create$/, 'إنشاء مادة أو ملف'], [/material/, 'تعديل مادة'], [/^set_propert/, 'ضبط خصائص'],
  [/^compile|^recompile/, 'ترجمة'], [/^save/, 'حفظ'], [/^delete|^remove/, 'حذف'], [/^find|^list|^search/, 'بحث'], [/^get|^has|^is|^can|^exists|^read/, 'قراءة'], [/^execute_tool_script/, 'تشغيل سكربت']
]
/** What the user reads in the step list. */
export function titleUnrealCall(raw: Record<string, unknown>): string {
  const { set, tool, args } = inner(raw)
  const verb = VERBS.find(([test]) => test.test(tool))?.[1]
  const subject = [args.label, args.name, args.asset_name, args.new_path, args.path].find((v) => typeof v === 'string' && v) as string | undefined
  return `Unreal: ${verb ? `${verb} ` : ''}(${set ? `${set}.` : ''}${tool})${subject ? ` «${subject.slice(0, 60)}»` : ''}`
}
