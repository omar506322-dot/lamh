/**
 * Building inside the open Unreal level. The model only says what it wants in metres; what runs in the editor is LAMH's own
 * fixed batch (../unreal/scene.py), one undo step per call, and every object is read back before it is reported.
 */
import type { ToolContext, ToolResult, ToolSpec, HostClient } from '@shared/contracts'
import { implement, type ToolArgs } from '@shared/tool-catalog'
import { changed, drawWish, wishFrom, type Wish } from '../minecraft/builder'
import { pack, unpack, type Cells } from '../minecraft/canvas'
import { DESIGN_NAMES } from '../minecraft/names'
import { partsOf } from '../unreal/blocks'
import { extentOf, painted, paintOf, scriptFor, type Finish, type Part, type SceneObject, type Told } from '../unreal/scene'
import type { McpHub } from './mcp'

type Call = McpHub['call']
type Ref = object
type Undo = { op: 'sweep'; refs: Ref[]; what: string } | { op: 'restore'; before: object[]; what: string } | { op: 'key'; names: string[]; what: string } | { op: 'rebuild'; wish: Wish; what: string }
type AddArgs = ToolArgs<'unreal.add'>

const PROGRAMMATIC = 'editor_toolset.toolsets.programmatic.ProgrammaticToolset'
const EDITOR = 'EditorToolset.EditorAppToolset'
const failed = (summary: string, error: string, data?: unknown): ToolResult => ({ ok: false, verified: false, summary, error, ...(data !== undefined && { data }) })
const SHAPES: Record<AddArgs['objects'][number]['shape'], string> = { cube: 'مكعب', sphere: 'كرة', cylinder: 'أسطوانة', cone: 'مخروط', light: 'ضوء', camera: 'كاميرا', player_start: 'نقطة بداية اللاعب' }
const MOODS = {
  morning: { pitch: -18, from: 40, color: [255, 226, 190], intensity: 7, ar: 'صباحية' }, day: { pitch: -55, from: 30, color: [255, 250, 240], intensity: 10, ar: 'نهارية' },
  sunset: { pitch: -5, from: 160, color: [255, 176, 110], intensity: 6, ar: 'غروب' }, night: { pitch: 35, from: 40, color: [150, 180, 255], intensity: 0.4, ar: 'ليلية' }
} as const

/** What the editor objected to. Only the last line of its report matters. */
class Refused extends Error {}

export function objectsFrom(a: AddArgs): SceneObject[] {
  const out: SceneObject[] = []
  let edge = 0
  for (const o of a.objects) {
    const size = o.size ?? (o.shape === 'light' || o.shape === 'camera' || o.shape === 'player_start' ? [0.5, 0.5, 0.5] : [1, 1, 1]) as [number, number, number]
    const real = ['light', 'camera', 'player_start'].includes(o.shape)
    const count = o.count ?? 1
    const rows = o.rows ?? 1
    const step = size[0] + (o.gap ?? 1)
    const rowStep = size[1] + (o.rowGap ?? o.gap ?? 1)
    const wide = (count - 1) * step
    // Things nobody gave a place stand next to each other instead of inside each other.
    const middle = o.at?.[0] ?? (a.group || !out.length ? 0 : edge + 1 + (wide + size[0]) / 2)
    const [, forward, up] = o.at ?? [0, 0, o.shape === 'light' ? 2.5 : o.shape === 'camera' ? 1.6 : 0]
    const name = o.name ?? SHAPES[o.shape]
    for (let row = 0; row < rows; row++) for (let i = 0; i < count; i++) {
      const at: [number, number, number] = [middle - wide / 2 + i * step, forward + (row - (o.at ? (rows - 1) / 2 : 0)) * rowStep, up]
      const n = count * rows > 1 ? ` ${row * count + i + 1}` : ''
      if (real) out.push({ name: `${name}${n}`, kind: o.shape as 'light' | 'camera' | 'player_start', at, parts: [], ...(o.turn && { turn: o.turn }), ...(o.color && { color: o.color }) })
      else out.push({ name: `${name}${n}`, at, ...(o.turn && { turn: o.turn }), parts: [{ shape: o.shape as Part['shape'], at: [0, 0, size[2] / 2], size, color: o.color ?? '#c8c8c8', finish: (o.finish ?? 'matte') as Finish }] })
    }
    edge = Math.max(edge, middle + (wide + size[0]) / 2)
  }
  if (!a.group) return out
  // One thing of several shapes: one object in the level, which moves and turns as a whole. Its lights stay lights.
  const parts = out.filter((o) => !o.kind).map((o): Part => ({ ...o.parts[0]!, at: [o.at[0], o.at[1], o.at[2] + o.parts[0]!.at[2]], ...(o.turn && { turn: o.turn }) }))
  return [...(parts.length ? [{ name: a.group, at: [0, 0, 0] as [number, number, number], parts }] : []), ...out.filter((o) => o.kind)]
}

/** A pool or a moat reaches below the grass of the game; a level has no ground that could be dug out, so the whole stands on top. */
export function standing(cells: Cells): Cells {
  let low = 0
  for (const k of cells.keys()) low = Math.min(low, unpack(k)[1])
  return low ? new Map([...cells].map(([k, s]) => { const [x, y, z] = unpack(k); return [pack(x, y - low, z), s] })) : cells
}

export interface UnrealSceneOptions {
  call: Call
  host: Pick<HostClient, 'call'>
  /** Writes what is open in Blender to an .fbx with its textures and says where. */
  fromBlender?: (ctx: ToolContext) => Promise<ToolResult>
}
export function createUnrealSceneTools({ call, host, fromBlender }: UnrealSceneOptions): ToolSpec[] {
  const undo: Undo[] = []
  let last: string[] = []
  let building: { wish: Wish; name: string; refs: Ref[] } | null = null

  async function inEditor<T>(data: object, ctx: ToolContext): Promise<T> {
    const r = await call('unreal', 'call_tool', { toolset_name: PROGRAMMATIC, tool_name: 'execute_tool_script', arguments: { script: scriptFor(data) } }, ctx.signal)
    if (!r) throw new Refused('CLOSED')
    if (r.failed) throw new Refused(/(?:ValueError|RuntimeError|KeyError|[A-Za-z]+Error): "?([^\n"]+)/.exec(r.text)?.[1] ?? r.text.slice(0, 300))
    return JSON.parse((JSON.parse(r.text) as { returnValue: string }).returnValue) as T
  }
  const guarded = <A>(run: (args: A, ctx: ToolContext) => Promise<ToolResult>) => async (args: A, ctx: ToolContext): Promise<ToolResult> => {
    try { return await run(args, ctx) } catch (e) {
      if (ctx.signal.aborted) return failed('توقفت.', 'cancelled')
      const why = e instanceof Error ? e.message : String(e)
      if (why === 'CLOSED') return failed('لا يوجد مشروع Unreal متصل بي. افتح المشروع عن طريقي أولاً: قل «افتح مشروع» مع اسمه.', 'no Unreal project is open with its server; call unreal.open first')
      const missing = /^NOT_FOUND (.+)/.exec(why)?.[1]
      if (missing) return failed(`لا يوجد في المشهد شيء باسم «${missing}».`, 'no such object; unreal.look lists the names')
      const several = /^SEVERAL (.+)/.exec(why)?.[1]
      if (several) return failed(`يوجد أكثر من واحد: ${several.split('|').join('، ')}. أيها تقصد؟`, 'several objects match')
      if (/PIE is active/i.test(why)) return failed('اللعب يعمل الآن داخل المحرر. أوقفه أولاً.', 'play mode is on')
      return failed('رفض محرر Unreal هذا التغيير، ولم يبقَ منه شيء.', why)
    }
  }
  interface Made { made: Told[]; refs: Ref[] }
  const remember = (step: Undo): void => { undo.push(step); if (undo.length > 30) undo.shift() }

  /** The user watches it being built; and an editor in the background works at a crawl. */
  async function show(ctx: ToolContext): Promise<void> {
    const { windows } = await host.call('windows.list', {}, { signal: ctx.signal })
    const editor = windows.find((w) => /^UnrealEditor/i.test(w.processName) && !w.minimized) ?? windows.find((w) => /^UnrealEditor/i.test(w.processName))
    if (editor && !editor.active) await host.call('windows.focus', { epoch: ctx.epoch, windowId: editor.windowId }, { signal: ctx.signal })
  }

  async function place(objects: SceneObject[], where: object, ctx: ToolContext, more: object = {}): Promise<Made> {
    await show(ctx).catch(() => undefined)
    const { materials, objects: wire } = painted(objects)
    return inEditor<Made>({ op: 'make', materials, objects: wire, where, extent: extentOf(objects), focus: true, ...more }, ctx)
  }

  async function raise(wish: Wish, name: string, where: object, ctx: ToolContext, replace?: string): Promise<Made & { shapes: number }> {
    const parts = partsOf(standing(drawWish(wish).cells))
    const made = await place([{ name, at: [0, 0, 0], parts }], where, ctx, replace ? { replace } : {})
    building = { wish, name, refs: made.refs }
    last = [name]
    return { ...made, shapes: parts.length }
  }
  const metres = (t: Told): string => t.size.map((v) => String(Math.round(v * 10) / 10)).join(' × ')
  const places = (a: { beside?: string | undefined; side?: string | undefined }): object => (a.beside ? { beside: a.beside, side: a.side ?? 'right' } : {})
  const names = (list: string[]): string => (list.length > 4 ? `${list.length} عناصر` : list.map((n) => `«${n}»`).join(' و'))

  return [
    implement('unreal.add', {
      run: guarded<AddArgs>(async (a, ctx) => {
        const objects = objectsFrom(a)
        if (objects.length > 400) return failed('هذا العدد أكبر مما أضعه دفعة واحدة. اطلب أقل من 400.', 'too many objects')
        const { made, refs } = await place(objects, places(a), ctx, { land: !a.group && !a.beside })
        last = made.map((m) => m.name)
        remember({ op: 'sweep', refs, what: names(last) })
        const all = made.length === objects.length
        return { ok: all, verified: all, summary: made.length === 1 ? `أضفت «${made[0]!.name}» إلى المشهد.` : `أضفت ${made.length} عناصر إلى المشهد.`, data: { objects: made.slice(0, 20) } }
      })
    }),
    implement('unreal.build', {
      run: guarded<ToolArgs<'unreal.build'>>(async ({ beside, side, ...a }, ctx) => {
        const wish = wishFrom(a)
        const base = DESIGN_NAMES[a.design]
        const taken = new Set((await inEditor<{ objects: Told[] }>({ op: 'look', name: base }, ctx)).objects.map((o) => o.name))
        let name = base
        for (let n = 2; taken.has(name); n++) name = `${base} ${n}`
        const { made, refs, shapes } = await raise(wish, name, places({ beside, side }), ctx)
        remember({ op: 'sweep', refs, what: `«${name}»` })
        return { ok: true, verified: made.length === 1, summary: `بنيت «${name}» في المشهد: ${metres(made[0]!)} متر.`, data: { ...made[0], shapes } }
      })
    }),
    implement('unreal.import', {
      run: guarded<ToolArgs<'unreal.import'>>(async ({ name = 'مجسم', file, ...where }, ctx) => {
        // Asked before the export, which takes a while: without an open level it would be for nothing.
        const { objects } = await inEditor<{ objects: Told[] }>({ op: 'look', name }, ctx)
        let path = file
        if (!path) {
          if (!fromBlender) return failed('لا أستطيع الوصول إلى Blender.', 'no blender')
          const out = await fromBlender(ctx)
          if (!out.ok) return out
          path = String((out.data as { path?: string }).path)
        }
        if (!/^[a-z]:[\\/].+\.(fbx|obj)$/i.test(path)) return failed('أنقل إلى Unreal ملفات FBX وOBJ.', 'only .fbx and .obj with a full path')
        const taken = new Set(objects.map((o) => o.name))
        let label = name
        for (let n = 2; taken.has(label); n++) label = `${name} ${n}`
        await show(ctx).catch(() => undefined)
        const { made, refs, ...more } = await inEditor<Made & { asset: string; slots: string[]; assets: number; triangles: number }>({ op: 'bring', file: path.replace(/\\/g, '/'), name: label, asset: (/[\\/]([^\\/]+)\.\w+$/.exec(path)![1]!.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Model').slice(0, 40), turn: 0, where: places(where) }, ctx)
        last = [label]
        remember({ op: 'sweep', refs, what: `«${label}»` })
        return { ok: made.length === 1, verified: made.length === 1, summary: `نقلت «${label}» ${file ? 'من الملف' : 'من Blender'} إلى مشهد Unreal: ${metres(made[0]!)} متر.`, data: { ...made[0], ...more, file: path } }
      })
    }),
    implement('unreal.rebuild', {
      run: guarded<ToolArgs<'unreal.rebuild'>>(async (a, ctx) => {
        if (!building) return failed('لم أبنِ شيئاً في هذا المشهد بعد.', 'no building yet; use unreal.build')
        const before = building.wish
        const { made, shapes } = await raise(changed(before, a), building.name, {}, ctx, building.name)
        remember({ op: 'rebuild', wish: before, what: `«${building.name}»` })
        return { ok: true, verified: made.length === 1, summary: `عدّلت «${building.name}»، وصار ${metres(made[0]!)} متر.`, data: { ...made[0], shapes } }
      })
    }),
    implement('unreal.change', {
      run: guarded<ToolArgs<'unreal.change'>>(async ({ names: said, color, finish, ...a }, ctx) => {
        const wanted = said?.length ? said : last
        if (!wanted.length) return failed('أي عنصر تقصد؟ اذكر اسمه.', 'name the object')
        if (!color && !finish && !Object.keys(a).length) return failed('ما الذي أغيّره؟', 'nothing to change was given')
        const { changed: now, before } = await inEditor<{ changed: Told[]; before: object[] }>({ op: 'change', names: wanted, ...a, ...((color || finish) && { material: paintOf(color ?? '#c8c8c8', finish ?? 'matte') }) }, ctx)
        last = now.map((m) => m.name)
        remember({ op: 'restore', before, what: names(last) })
        return { ok: now.length > 0, verified: now.length > 0, summary: `غيّرت ${names(last)}.`, data: { objects: now.slice(0, 20) } }
      })
    }),
    implement('unreal.remove', {
      run: guarded<ToolArgs<'unreal.remove'>>(async ({ names: said }, ctx) => {
        const wanted = said?.length ? said : last
        if (!wanted.length) return failed('أي عنصر أحذف؟ اذكر اسمه.', 'name the object')
        const { removed } = await inEditor<{ removed: string[] }>({ op: 'remove', names: wanted }, ctx)
        last = []
        remember({ op: 'key', names: removed, what: names(removed) })
        return { ok: removed.length > 0, verified: removed.length > 0, summary: `حذفت ${names(removed)} من المشهد.`, data: { removed } }
      })
    }),
    implement('unreal.undo', {
      run: guarded<object>(async (_a, ctx) => {
        const step = undo.at(-1)
        if (!step) return failed('لا يوجد شيء فعلته في Unreal لأتراجع عنه.', 'nothing to undo')
        if (step.op === 'rebuild') {
          if (building) await raise(step.wish, building.name, {}, ctx, building.name)
        } else if (step.op === 'key') {
          // Only the editor itself can bring a deleted object back.
          const has = async (): Promise<boolean> => { const there = (await inEditor<{ objects: Told[] }>({ op: 'look', name: step.names[0]! }, ctx)).objects.map((o) => o.name); return there.includes(step.names[0]!) }
          const { windows } = await host.call('windows.list', {}, { signal: ctx.signal })
          const editor = windows.find((w) => /^UnrealEditor/i.test(w.processName))
          if (!editor) return failed('لا أرى نافذة محرر Unreal.', 'no editor window')
          await host.call('windows.focus', { epoch: ctx.epoch, windowId: editor.windowId }, { signal: ctx.signal })
          await host.call('input.hotkey', { epoch: ctx.epoch, keys: ['ctrl', 'z'] }, { signal: ctx.signal })
          await new Promise((r) => setTimeout(r, 400))
          if (!(await has())) return failed('ضغطت تراجع في المحرر، لكن العنصر المحذوف لم يعد: ربما فعلت شيئاً آخر بعده. اضغط Ctrl+Z حتى يعود.', 'the object did not come back')
        } else await inEditor(step, ctx)
        undo.pop()
        if (step.op === 'sweep') { last = []; if (building && step.refs.some((r) => JSON.stringify(r) === JSON.stringify(building!.refs[0]))) building = null }
        return { ok: true, verified: true, summary: `تراجعت عن آخر تغيير: ${step.what}.`, data: { left: undo.length } }
      })
    }),
    implement('unreal.light', {
      run: guarded<ToolArgs<'unreal.light'>>(async ({ mood }, ctx) => {
        const { ar, ...light } = MOODS[mood]
        const r = await inEditor<{ pitch: number; before: object[]; refs: Ref[] }>({ op: 'light', ...light }, ctx)
        remember(r.refs.length ? { op: 'sweep', refs: r.refs, what: 'الإضاءة' } : { op: 'restore', before: r.before, what: 'الإضاءة' })
        const right = Math.abs(r.pitch - light.pitch) < 1
        return { ok: right, verified: right, summary: `جعلت إضاءة المشهد ${ar}.` }
      })
    }),
    implement('unreal.look', {
      run: guarded<ToolArgs<'unreal.look'>>(async ({ name }, ctx) => {
        const seen = await inEditor<{ level: string; count: number; objects: Told[] }>({ op: 'look', name: name ?? '' }, ctx)
        const shot = await call('unreal', 'call_tool', { toolset_name: EDITOR, tool_name: 'CaptureViewport', arguments: { captureTransform: null, annotations: null, bShowUI: false } }, ctx.signal).catch(() => null)
        let image: string | undefined
        try { const v = (JSON.parse(shot?.text ?? '') as { returnValue: { image: { mimeType: string; data: string } } }).returnValue.image; image = `data:${v.mimeType};base64,${v.data}` } catch { /* the list alone is worth something */ }
        return { ok: true, verified: true, summary: `في المشهد ${seen.count} عناصر${seen.count ? `: ${seen.objects.slice(0, 6).map((o) => o.name).join('، ')}` : ''}.`, data: seen, ...(image && { image }) }
      })
    }),
    implement('unreal.play', {
      run: guarded<ToolArgs<'unreal.play'>>(async ({ stop }, ctx) => {
        const r = await call('unreal', 'call_tool', { toolset_name: EDITOR, tool_name: stop ? 'StopPIE' : 'StartPIE', arguments: stop ? {} : { options: {} } }, ctx.signal)
        if (!r) throw new Refused('CLOSED')
        if (r.failed) throw new Refused(r.text.slice(0, 300))
        const now = await call('unreal', 'call_tool', { toolset_name: EDITOR, tool_name: 'IsPIERunning', arguments: {} }, ctx.signal)
        const right = /true/i.test(now?.text ?? '') === !stop
        return { ok: right, verified: right, summary: right ? (stop ? 'أوقفت اللعب.' : 'بدأ اللعب داخل المحرر.') : 'لم يستجب المحرر لأمر اللعب.' }
      })
    })
  ]
}
