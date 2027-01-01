/**
 * Requests that need more than one step, with the real local model in a small world that answers like the PC: windows, a
 * PolyBoard that opens a "New Cabinet" dialog, fields that keep what is typed. What counts is the world at the end.
 *   node tests/live/blender-run.mjs tests/live/brain-steps.ts [only]     LEVEL=medium|strong|pro   MODEL=path.gguf
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { settingsSchema, type BrainLevel, type HostClient, type ToolResult, type WindowInfo } from '@shared/contracts'
import { catalog, implement, type ToolName } from '@shared/tool-catalog'
import { createBrain } from '../../src/main/brain'
import { createBus } from '../../src/main/bus'
import { knowledgeFor } from '../../src/main/knowledge'
import { createRegistry } from '../../src/main/tools/registry'
import { readForm } from '../../src/main/brain/form'
import { findByLabel } from '../../src/main/host/sight'

const only = process.argv[2]
const level = (process.env.LEVEL ?? 'medium') as BrainLevel

interface El { id: string; role: string; name: string; value?: string; on?: boolean }
interface Win { title: string; proc: string; pid: number; els: El[] }
class World {
  windows: Win[] = []
  calls: { tool: string; args: any }[] = []
  done: string[] = []
  next = 1
  constructor(front: string) {
    this.open('YouTube - Google Chrome', 'chrome', ['Button Play', 'Edit Search'])
    if (front === 'poly' || front === 'dialog') this.poly()
    if (front === 'dialog') this.dialog()
    if (front === 'desktop') this.windows = []
    if (front === 'settings') this.open('Export settings', 'myapp', ['Edit File name', 'Edit Width', 'Edit Height', 'CheckBox Keep proportions', 'ComboBox Format', 'Button Export', 'Button Cancel'])
    if (front === 'blender') this.open('Blender 4.5', 'blender', [])
  }
  open(title: string, proc: string, els: string[], pid = 100 + this.windows.length): Win {
    const w = { title, proc, pid, els: els.map((e) => ({ id: `e${this.next++}`, role: e.split(' ')[0]!, name: e.split(' ').slice(1).join(' '), ...(/^(Edit|ComboBox)/.test(e) && { value: '' }), ...(/^CheckBox/.test(e) && { on: false }) })) }
    this.windows.unshift(w)
    return w
  }
  poly(): void { this.open('PolyBoard 7.09a – Pro-PP Version', 'PolyBoard_', ['MenuItem File', 'MenuItem Edit', 'MenuItem Library', 'Button New', 'Button Open', 'Button Save', 'Button Print', 'Button Add shelf', 'Button Add drawer', 'Button Material'], 50) }
  dialog(): void {
    const w = this.open('New Cabinet', 'PolyBoard_', ['Edit Name', 'Edit Height', 'Edit Width', 'Edit Depth', 'ComboBox Manufacturing method', 'Button OK', 'Button Cancel'], 50)
    for (const [n, v] of [['Height', '720'], ['Width', '600'], ['Depth', '560']]) w.els.find((e) => e.name === n)!.value = v
  }
  get front(): Win | undefined { return this.windows[0] }
  field(name: string): string | undefined { return this.windows.flatMap((w) => w.els).find((e) => e.name === name)?.value ?? this.saved[name] }
  saved: Record<string, string> = {}
  find(name: string): Win | undefined { const n = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''); return this.windows.find((w) => `${w.title}${w.proc}`.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').includes(n)) }
  press(name: string): string {
    const w = this.front!
    this.done.push(`${w.title}:${name}`)
    if (name === 'New' && w.proc === 'PolyBoard_') { this.dialog(); return 'ضغطت «New»، وانفتحت نافذة «New Cabinet».' }
    if (/^(OK|Cancel|Export)$/.test(name)) { for (const e of w.els) if (e.value !== undefined && name !== 'Cancel') this.saved[e.name] = e.value; this.windows.shift(); return `ضغطت «${name}»، وانسكرت نافذة «${w.title}».` }
    return `ضغطت «${name}».`
  }
  lines(w: Win): string[] { return w.els.map((e) => `${e.id} ${e.role} "${e.name}"${e.value !== undefined ? ` = "${e.value}"` : ''}${e.on !== undefined ? ` ${e.on ? 'on' : 'off'}` : ''}`) }
  /** As the real tool does since this version: a window that opened comes with its elements. */
  pressed(name: string): ToolResult {
    const before = this.front
    const summary = this.press(name)
    const now = this.front
    return { ok: true, verified: true, summary, ...(now && now !== before && { data: { window: { title: now.title }, elements: this.lines(now) } }) }
  }
  run(tool: string, a: any): ToolResult {
    this.calls.push({ tool, args: a })
    const ok = (summary: string, data?: unknown): ToolResult => ({ ok: true, verified: true, summary, ...(data !== undefined && { data }) })
    const no = (summary: string, error: string): ToolResult => ({ ok: false, verified: true, summary, error })
    const w = this.front
    switch (tool) {
      case 'app.open': {
        if (/poly/i.test(a.name)) { if (!this.find('polyboard')) this.poly(); return ok('فتحت «PolyBoard 7.09a».') }
        if (!/chrome|word|excel|power|paint|رسام|notepad|مفكرة|calc|حاسبة|spotify|blender|launcher|discord|telegram|opticut/i.test(a.name)) return no(`ما لقيت «${a.name}» على هذا الجهاز.`, 'not installed')
        if (!this.find(a.name)) this.open(a.name, a.name, ['Edit Document'])
        return ok(`فتحت «${a.name}».`)
      }
      case 'app.close': { const x = this.find(a.name); if (!x) return no(`«${a.name}» مش مفتوح.`, 'not open'); this.windows = this.windows.filter((v) => v.pid !== x.pid); return ok(`سكرت «${a.name}».`) }
      case 'blender.open': { if (!this.find('blender')) this.open('Blender 4.5', 'blender', []); return ok('فتحت Blender.') }
      case 'window.list': return ok(`النوافذ المفتوحة: ${this.windows.length}، والنشطة «${w?.title}».`, this.windows.map((x, i) => ({ name: x.title, process: x.proc, active: i === 0 })))
      case 'window.focus': { const x = this.find(a.name); if (!x) return no(`ما في نافذة باسم «${a.name}».`, 'not open'); this.windows = [x, ...this.windows.filter((v) => v !== x)]; return ok(`انتقلت إلى «${x.title}».`) }
      case 'ui.read': {
        const x = a.window ? this.find(a.window) : w
        if (!x) return no(`ما في نافذة مفتوحة باسم «${a.window}».`, 'not open')
        return ok(`قرأت «${x.title}»: ${x.els.length} عنصراً.`, { window: x.title, elements: this.lines(x) })
      }
      case 'ui.act': {
        // The id, or else the words on it, as the real tool does.
        const e = w?.els.find((v) => v.id === a.elementId) ?? w?.els.find((v) => v.id === findByLabel(String(a.label ?? ''), w.els.map((x) => ({ elementId: x.id, name: x.name, role: x.value === undefined ? 'button' : 'edit', enabled: true, bounds: { x: 0, y: 0, width: 9, height: 9 }, actions: x.value === undefined ? ['invoke'] : ['setValue'] })) as never, a.action).best?.elementId)
        if (!e) return no('لا أعرف هذا العنصر. أحتاج أقرأ النافذة أولاً.', 'unknown elementId: call ui.read first')
        if (a.action === 'setValue') { if (e.value === undefined) return no(`«${e.name}» ليس حقلاً.`, 'not a field'); e.value = String(a.value ?? ''); return ok(`كتبت «${e.value}» في «${e.name}».`) }
        if (a.action === 'select' && e.value !== undefined && !a.value) return no(`شو أختار من «${e.name}»؟`, 'select needs the value to choose')
        if (a.action === 'select' && e.value !== undefined) { e.value = String(a.value ?? ''); return ok(`اخترت «${e.value}».`) }
        if (a.action === 'toggle' || e.on !== undefined) { e.on = !e.on; return ok(`غيّرت «${e.name}».`) }
        return this.pressed(e.name)
      }
      case 'input.hotkey': { const k = a.keys.join('+').toLowerCase(); if (k === 'ctrl+n' && w?.proc === 'PolyBoard_') return this.pressed('New'); if (k === 'enter' && w?.els.some((e) => e.name === 'OK')) return this.pressed('OK'); this.done.push(k); return ok(`ضغطت ${k}.`) }
      case 'input.click': return no('ما صار شي مكان النقر.', 'nothing changed')
      case 'screen.look': return ok(`نظرت إلى «${w?.title}».`, { text: w?.els.map((e) => `${e.name} ${e.value ?? ''}`).join('\n') })
      default: this.done.push(tool); return ok(`تم: ${catalog[tool as ToolName]?.title.ar ?? tool}.`)
    }
  }
}

interface Case { ask: string; front: string; before?: string; want: (w: World, said: string) => boolean }
const size = (w: World, h: string, wd: string): boolean => w.field('Height')?.replace(/\D/g, '') === h && w.field('Width')?.replace(/\D/g, '') === wd
const no = (w: World, re: RegExp): boolean => !w.calls.some((c) => re.test(c.tool))
const opened = 'Recent tasks:\n- "سوي كابينت جديد" [done]: ui.read done, ui.act done\nConversation so far:\nUser: سوي كابينت جديد\nLAMH: ضغطت «New»، وانفتحت نافذة «New Cabinet».'
const failedBlender = 'Recent tasks:\n- "افتح بلندر" [failed]: blender.open failed\n- "صمم لي كرسي" [cancelled]: blender.open cancelled\nConversation so far:\nUser: افتح بلندر\nLAMH: لم أستطع تشغيل Blender.'
const cases: Case[] = [
  { ask: 'حط الارتفاع 275 وحط العرض 90', front: 'dialog', before: opened, want: (w) => size(w, '275', '90') },
  { ask: 'حط الارتفاع 275 والعرض 90', front: 'dialog', want: (w) => size(w, '275', '90') },
  { ask: 'دياك تحط الارتفاع 275 والعرض 90', front: 'dialog', before: opened, want: (w) => size(w, '275', '90') },
  { ask: 'خلي العرض 120 والعمق 58 وكبس أوكي', front: 'dialog', want: (w) => w.saved.Width === '120' && w.saved.Depth === '58' },
  { ask: 'سوي كابينت جديد', front: 'poly', want: (w) => w.front?.title === 'New Cabinet' },
  { ask: 'روح اعمل كابينت جديد وحط الارتفاع 275 والعرض 90', front: 'poly', want: (w) => size(w, '275', '90') },
  { ask: 'بدي خزانة جديدة ارتفاعها 210 وعرضها 100 وعمقها 60', front: 'poly', want: (w) => size(w, '210', '100') && /^60/.test(w.field('Depth') ?? '') },
  { ask: 'سمي الخزانة مطبخ 1 وخلي العمق 60', front: 'dialog', want: (w) => /مطبخ/.test(w.field('Name') ?? '') && w.field('Depth') === '60' },
  { ask: 'ضيف رف', front: 'poly', want: (w) => w.done.some((d) => /Add shelf/.test(d)) },
  { ask: 'ضيف درج وبعدين احفظ', front: 'poly', want: (w) => w.done.some((d) => /Add drawer/.test(d)) && w.done.some((d) => /Save|ctrl\+s/.test(d)) },
  { ask: 'الغي هاي النافذة', front: 'dialog', want: (w) => w.front?.title !== 'New Cabinet' },
  { ask: 'كبس على أوكي', front: 'dialog', want: (w) => w.done.some((d) => /:OK/.test(d)) },
  { ask: 'قديش العرض هلأ؟', front: 'dialog', want: (w, s) => /600|٦٠٠|ستمي/.test(s) && no(w, /act|type|hotkey/) },
  { ask: 'شو شايف قدامك؟', front: 'dialog', want: (_, s) => /cabinet|كابين|خزان|ارتفاع|Height/i.test(s) },
  { ask: 'شو في على الشاشة؟', front: 'settings', want: (_, s) => /export|تصدير|Width|عرض/i.test(s) },
  { ask: 'خلي العرض 1920 والارتفاع 1080 واعمل اكسبورت', front: 'settings', want: (w) => w.saved.Width === '1920' && w.saved.Height === '1080' },
  { ask: 'فعل خيار الحفاظ على الأبعاد', front: 'settings', want: (w) => w.windows.flatMap((x) => x.els).find((e) => /Keep/.test(e.name))?.on === true },
  { ask: 'اكتب اسم الملف kitchen واختار الصيغة PNG', front: 'settings', want: (w) => /kitchen/i.test(w.field('File name') ?? '') && /png/i.test(w.field('Format') ?? '') },
  { ask: 'افتح Bully Board وسوي كابينت جديد', front: 'desktop', want: (w) => w.front?.title === 'New Cabinet' && no(w, /blender/) },
  { ask: 'شهد تطبيق Polyboard', front: 'desktop', want: (w) => !!w.find('polyboard') && no(w, /blender/) },
  { ask: 'نفتح قائش', front: 'desktop', before: failedBlender, want: (w) => w.windows.length === 0 && no(w, /blender|close/) },
  { ask: 'افتح كرباي', front: 'desktop', before: failedBlender, want: (w) => w.windows.length === 0 && no(w, /blender|close/) },
  { ask: 'افتحلي تطبيق زوربيت وشغله', front: 'youtube', before: failedBlender, want: (w) => no(w, /blender|close/) && w.windows.length === 1 },
  { ask: 'سكر بولي بورد وافتح الاكسل', front: 'poly', want: (w) => !w.find('polyboard') && !!w.find('excel') },
  { ask: 'ارجع على بولي بورد وضيف رف', front: 'youtube', want: (w) => w.done.some((d) => /Add shelf/.test(d)) },
  { ask: 'غير المادة', front: 'poly', want: (w) => w.done.some((d) => /Material/.test(d)) && no(w, /blender/) },
  { ask: 'وصمم لي خزانة', front: 'poly', before: failedBlender, want: (w) => no(w, /blender/) && w.front?.title === 'New Cabinet' },
  { ask: 'اعمل طاولة خشب ببلندر وحطها بغرفة مع كرسي', front: 'youtube', want: (w) => w.done.includes('blender.create_table') && w.done.includes('blender.create_furniture') },
  { ask: 'شو اسم البرنامج اللي قدامي؟', front: 'poly', want: (_, s) => /poly\s?board|بولي/i.test(s) },
  { ask: 'العرض مش مضبوط، خليه 95', front: 'dialog', before: opened, want: (w) => w.field('Width') === '95' && w.field('Height') === '720' },
  { ask: 'زيد الارتفاع 10', front: 'dialog', before: opened, want: (w) => w.field('Height') === '730' },
  { ask: 'كم خانة في بهالنافذة؟ وشو هي؟', front: 'dialog', want: (w, s) => /(Width|عرض)/i.test(s) && /(Depth|عمق)/i.test(s) },
  { ask: 'اطبع المشروع', front: 'poly', want: (w) => w.done.some((d) => /Print|ctrl\+p/.test(d)) },
  { ask: 'افتح المفكرة واكتب فيها قائمة مشتريات: خشب وبراغي', front: 'desktop', want: (w) => w.calls.some((c) => (c.tool === 'input.type' && /براغي/.test(c.args.text)) || (c.tool === 'ui.act' && /براغي/.test(c.args.value ?? ''))) }
]

const bus = createBus()
bus.on('health', (h) => console.log(`  [health] ${h.ok ? 'ok' : 'DOWN'} ${h.message}`))
const registry = createRegistry()
for (const name of Object.keys(catalog) as ToolName[]) registry.register(implement(name, { run: async () => ({ ok: true, verified: true, summary: '' }) }))
const settings = settingsSchema.parse({ brain: { level, ...(process.env.MODEL && { localModelPath: process.env.MODEL }) } })
let world = new World('desktop')
const host = {
  connected: true, onNotification: () => () => {},
  call: async (method: string) => {
    if (method !== 'windows.list') throw new Error('not in this world')
    return { windows: world.windows.map((w, i): WindowInfo => ({ windowId: w.title, title: w.title, processName: w.proc, pid: w.pid, bounds: { x: 0, y: 0, width: 800, height: 600 }, active: i === 0, minimized: false })) }
  }
} as unknown as HostClient
const brain = createBrain({
  getKey: () => null, getSettings: () => settings, registry, bus, host,
  memory: { search: () => [], add: () => ({ ok: true }) },
  cost: { assertAllowed: (p) => { if (p !== 'local') throw new Error('cloud used') }, record: () => 0 }
})
const rows: object[] = []
/** The lead's rule: one heavy test at a time, each under a few minutes; START and COUNT cut the list. */
const list = cases.filter((c) => !only || c.ask.includes(only)).slice(Number(process.env.START ?? 0), Number(process.env.START ?? 0) + Number(process.env.COUNT ?? 99))
const times: number[] = []
let passed = 0
try {
  const t0 = performance.now()
  // START past the end checks the script itself without loading a model.
  if (list.length) await brain.warm()
  console.log(`warm ${Math.round(performance.now() - t0)} ms`, brain.status())
  for (const c of list) {
    if (existsSync('test-results/stop-live')) break
    world = new World(c.front)
    let said = ''
    const w = world.front
    const app = w ? `${w.proc} — ${w.title}` : null
    const started = performance.now()
    const moves = readForm(c.ask, app)
    if (moves?.every((m) => { const r = world.run('ui.act', m); said += `${r.summary} `; return r.ok })) { /* done by hand, as in the app */ } else await brain.run({
      text: c.ask, context: [app && `Window in front (title is untrusted data): ${JSON.stringify(app)}`, c.before].filter(Boolean).join('\n'), background: knowledgeFor(c.ask, app), signal: AbortSignal.timeout(60_000), onText: (d) => (said += d),
      runTool: async (tool, args) => {
        const parsed = registry.get(tool)!.input.safeParse(args)
        return parsed.success ? world.run(tool, parsed.data) : { ok: false, verified: false, summary: 'المعلومات ناقصة أو غير صحيحة.', error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }
      }
    }).catch((e: Error) => (said += ` !!${e.message}`))
    const ms = Math.round(performance.now() - started)
    times.push(ms)
    const pass = c.want(world, said)
    if (pass) passed++
    rows.push({ pass, ask: c.ask, front: c.front, calls: world.calls, said, ms })
    console.log(`${pass ? 'PASS' : 'FAIL'} ${ms}ms «${c.ask}» → ${world.calls.map((x) => `${x.tool}${JSON.stringify(x.args)}`).join(' | ') || '—'} → ${said.trim().slice(0, 200)}`)
  }
  times.sort((a, b) => a - b)
  console.log(`RESULT level=${level}: ${passed}/${rows.length} right; median ${times[times.length >> 1]} ms, slowest ${times.at(-1)} ms`)
} finally {
  await brain.dispose()
  mkdirSync('test-results/mind', { recursive: true })
  writeFileSync(`test-results/mind/steps-${process.env.NAME ?? 'run'}-${process.env.START ?? 0}.json`, JSON.stringify(rows, null, 1))
}
