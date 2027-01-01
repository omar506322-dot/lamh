/**
 * The user's real session of 31 December, line by line in its situation, through everything but Windows and the models:
 * recogniser text → intent engine → addressing → orchestrator → tools that answer as they did. Asserts what a sensible
 * person would have done, not what LAMH 0.1.0 did.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settingsSchema, type ToolResult, type VoiceEvent } from '@shared/contracts'
import { catalog, implement, type ToolName } from '@shared/tool-catalog'
import { createBus } from '../../src/main/bus'
import { createConversation, type BrainPort } from '../../src/main/conversation'
import { createStore } from '../../src/main/memory/store'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { createOrchestrator } from '../../src/main/orchestrator'
import { createPolicyEngine } from '../../src/main/policy'
import { createRegistry } from '../../src/main/tools/registry'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
const POLYBOARD = 'PolyBoard_ — PolyBoard 7.09a – Pro-PP Version'
const DIALOG = 'PolyBoard_ — New Cabinet'

function session(store = createStore({ path: ':memory:' })) {
  const now = () => Date.now()
  const bus = createBus((_, e) => { throw e })
  const registry = createRegistry()
  const ran: string[] = []
  let sound = 0
  for (const name of Object.keys(catalog) as ToolName[]) registry.register(implement(name, {
    run: async (args: any) => {
      ran.push(`${name} ${JSON.stringify(args)}`)
      if (name === 'blender.open') return { ok: false, verified: true, summary: 'لم أستطع تشغيل Blender.', error: 'start_failed' } satisfies ToolResult
      return { ok: true, verified: true, summary: `تم ${name}` } satisfies ToolResult
    }
  } as never))
  const host = { connected: true, call: vi.fn(async () => ({})), onNotification: () => () => {} }
  let conversation!: ReturnType<typeof createConversation>
  const orchestrator = createOrchestrator({ registry, policy: createPolicyEngine({ store: store.audit, now }), host: host as never, bus, store, now, onEpoch: () => conversation.halted(), goesOn: (id) => conversation.goesOn(id) })
  const asked: string[] = []
  const said: string[] = []
  const run: BrainPort['run'] = async ({ text }) => { asked.push(text) }
  conversation = createConversation({
    bus, registry, orchestrator, now, toolResult: () => {}, pcSound: () => sound,
    engine: createLiveIntentEngine({ now, hasTool: (n) => !!registry.get(n) }),
    speaker: { say: async (t) => { if (typeof t === 'string') said.push(t); else for await (const _ of t); }, stop: () => {} },
    brain: { run, steer: (t) => { asked.push(t) } }, getSettings: () => settingsSchema.parse({})
  })
  let n = 0
  const voice = (e: object) => bus.emit('voice', { at: now(), ...e } as VoiceEvent)
  /** What this one sentence made happen: tools run directly, and what went to the brain. */
  const hear = async (line: string, at: { app?: string; video?: boolean } = {}) => {
    ran.length = asked.length = said.length = 0
    sound = at.video ? 0.3 : 0
    if (at.app) conversation.setActiveApp(at.app)
    const utteranceId = `u${++n}`
    voice({ type: 'speech_start', utteranceId })
    const words = line.split(' ')
    for (let i = 1; i <= words.length; i++) { voice({ type: 'partial', utteranceId, text: words.slice(0, i).join(' ') }); await tick(200) }
    voice({ type: 'final', utteranceId, text: line })
    await tick(400)
    return { ran: [...ran], asked: [...asked], said: [...said] }
  }
  return { hear, orchestrator, store, tick }
}
const QUIET = { ran: [], asked: [], said: [] }

describe('the session of 31 December, as it should have gone', () => {
  it.each([
    ['اللي بتكون', { video: true }], ['ما هو اسم الميمز اللي بيكون فعل؟', { video: true }],
    ['كل اللي برواجها سكرا', { app: POLYBOARD }], ['مين نحط إيش؟ الزكاء', {}]
  ])('«%s» came from a video or from nobody: nothing happens', async (line, at) => {
    expect(await session().hear(line, at)).toEqual(QUIET)
  })

  it.each([
    ['افتح Blender', ['blender.open {}']], ['افتح بلندر', ['blender.open {}']],
    ['سكر بلندر', ['app.close {"name":"Blender"}']], ['سكر بلندار', ['app.close {"name":"Blender"}']], ['ساكل ساكل بلندر', ['app.close {"name":"Blender"}']],
    ['افتح بولي بورد', ['app.open {"name":"PolyBoard"}']], ['افتح Bully Board', ['app.open {"name":"PolyBoard"}']], ['افتح بليبارد', ['app.open {"name":"PolyBoard"}']],
    ['افتح Google', ['browser.open {"url":"https://www.google.com"}']]
  ])('«%s» is done at once', async (line, wanted) => {
    expect(await session().hear(line)).toMatchObject({ ran: wanted, asked: [] })
  })

  it.each(['اضغط على Cancel', 'اكبس إلغاء', 'كبس كنسل'])('«%s» presses the button and stops nothing', async (line) => {
    expect((await session().hear(line, { app: DIALOG })).ran).toEqual(['ui.answer {"answer":"cancel"}'])
  })
  it.each(['كنسل', 'وقف', 'اضغط وقف'])('«%s» still stops and presses nothing', async (line) => {
    expect((await session().hear(line, { app: DIALOG })).ran).toEqual([])
  })

  it.each(['دياك تحط الارتفاع 275 والعرض 90', 'حط الارتفاع 275 وحط العرض 90'])('«%s» is filled in at once, without the brain', async (line) => {
    expect(await session().hear(line, { app: DIALOG })).toMatchObject({ ran: ['ui.act {"action":"setValue","value":"275","label":"Height"}', 'ui.act {"action":"setValue","value":"90","label":"Width"}'], asked: [] })
  })

  it.each(['صمم لي تاخت', 'وصمم لي كرباي.', 'نفتح قائش', 'شهد تطبيق Polyboard', 'حسنا بوليبورد، حط ارتفاع الخزانة 275', 'حط ارتفاع الخزانة 275 وعرضها 90'])('«%s» needs thinking: it goes to the brain and starts nothing by itself', async (line) => {
    const r = await session().hear(line, { app: DIALOG })
    expect(r.ran).toEqual([])
    expect(r.asked).toHaveLength(1)
  })

  it('«افتح Bully Board، سكر كل شيء و افتح Bully Board» opens PolyBoard, and never Blender', async () => {
    const r = await session().hear('افتح Bully Board، سكر كل شيء و افتح Bully Board')
    expect(r.ran[0]).toBe('app.open {"name":"PolyBoard"}')
    expect(r.ran.join()).not.toMatch(/blender/)
  })

  it('20:46–20:53: a Blender that was stopped or failed never opens again by "كمّل" or by other words', async () => {
    const s = session()
    await s.hear('افتح بلندر')
    for (const line of ['وقف', 'كمل', 'نفتح قائش', 'كمل', 'مين نحط إيش؟ الزكاء', 'كمل', 'اللي بتكون']) {
      expect((await s.hear(line)).ran, line).toEqual([])
    }
    expect((await s.hear('كمل')).said).toEqual(['لا يوجد شيء متوقف لأكمله.'])
  })

  it('20:56: after a restart "كمّل" does not bring back what was left over; its own button does', async () => {
    const store = createStore({ path: ':memory:' })
    store.tasks.save({ id: 'old', title: 'افتح بلندر', status: 'active', origin: 'voice', createdAt: Date.now() - 60_000, updatedAt: Date.now() - 60_000, steps: [{ id: 's', tool: 'blender.open', args: {}, title: 'فتح Blender', status: 'running', dependsOn: [] }] })
    const s = session(store)
    s.orchestrator.restore()
    expect((await s.hear('كمل')).ran).toEqual([])
    expect((await s.hear('سكر بلندار')).ran).toEqual(['app.close {"name":"Blender"}'])
    expect(s.orchestrator.tasks().find((t) => t.id === 'old')!.status).toBe('cancelled')
  })
})
