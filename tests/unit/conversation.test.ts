import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { settingsSchema, type HostNotification, type ToolContext, type ToolResult, type VoiceEvent } from '@shared/contracts'
import { implement, type ToolName } from '@shared/tool-catalog'
import { createBus } from '../../src/main/bus'
import { createConversation, type BrainPort } from '../../src/main/conversation'
import { createStore } from '../../src/main/memory/store'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { createOrchestrator } from '../../src/main/orchestrator'
import { createPolicyEngine } from '../../src/main/policy'
import { createStateMachine } from '../../src/main/state'
import { createRegistry } from '../../src/main/tools/registry'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

/** Everything real except Windows, Blender, the model and the voice. */
function setup(options: { brain?: BrainPort['run']; provider?: 'local' | 'gemini-live'; pcSound?: () => number } = {}) {
  const now = () => Date.now()
  const bus = createBus((_, e) => { throw e })
  const store = createStore({ path: ':memory:' })
  const registry = createRegistry()
  const calls: { tool: string; args: unknown; signal: AbortSignal }[] = []
  const slow = new Map<string, number>()
  const answers = new Map<string, (args: any) => ToolResult | null>()
  const told: string[] = []
  const add = (name: ToolName, summary: string) => registry.register(implement(name, {
    run: (args: unknown, ctx: ToolContext) => {
      calls.push({ tool: name, args, signal: ctx.signal })
      const result: ToolResult = answers.get(name)?.(args) ?? { ok: true, verified: true, summary }
      return new Promise((r) => { const t = setTimeout(() => r(result), slow.get(name) ?? 5); ctx.signal.addEventListener('abort', () => (clearTimeout(t), r({ ...result, ok: false }))) })
    }
  } as never))
  add('app.open', 'فتحت البرنامج.')
  add('blender.open', 'فتحت بلندر.')
  add('blender.create_table', 'عملت الطاولة.')
  add('blender.set_look', 'غيّرت اللون.')
  add('blender.lighting', 'غيّرت الإضاءة.')
  add('blender.undo', 'رجعت خطوة.')
  add('file.trash', 'نقلته للسلة.')
  const notify: ((n: HostNotification) => void)[] = []
  const host = { connected: true, call: vi.fn(async () => ({})), onNotification: (fn: (n: HostNotification) => void) => { notify.push(fn); return () => {} } }
  const policy = createPolicyEngine({ store: store.audit, now })
  let conversation!: ReturnType<typeof createConversation>
  const orchestrator = createOrchestrator({ registry, policy, host: host as never, bus, store, now, onEpoch: () => conversation.halted(), goesOn: (id) => conversation.goesOn(id) })
  const machine = createStateMachine({ bus, now })
  const said: string[] = []
  const speaker = { say: vi.fn(async (t: string | AsyncIterable<string>) => { if (typeof t === 'string') said.push(t); else { let all = ''; for await (const d of t) all += d; said.push(all) } }), stop: vi.fn() }
  const steer = vi.fn()
  const run = vi.fn<BrainPort['run']>(options.brain ?? (async ({ onText }) => onText('تمام.')))
  const toolResult = vi.fn()
  conversation = createConversation({
    bus, registry, orchestrator, speaker, toolResult, now, tellVoice: (text) => told.push(text), ...(options.pcSound && { pcSound: options.pcSound }),
    engine: createLiveIntentEngine({ now, hasTool: (n) => !!registry.get(n) }),
    brain: { run, steer },
    getSettings: () => settingsSchema.parse({ voice: { provider: options.provider ?? 'local' } })
  })
  let n = 0
  const voice = (e: Record<string, unknown>) => bus.emit('voice', { at: now(), ...e } as VoiceEvent)
  /** Speaks word by word, 250 ms apart, like a recogniser that revises its partial. */
  const speak = async (sentence: string, opts: { finish?: boolean } = {}) => {
    const utteranceId = `u${++n}`
    voice({ type: 'speech_start', utteranceId })
    const words = sentence.split(' ')
    for (let i = 1; i <= words.length; i++) { voice({ type: 'partial', utteranceId, text: words.slice(0, i).join(' ') }); await tick(250) }
    if (opts.finish !== false) { voice({ type: 'speech_end', utteranceId }); voice({ type: 'final', utteranceId, text: sentence }); await tick(1) }
    return utteranceId
  }
  const answer = (tool: ToolName, fn: (args: any) => ToolResult | null) => { answers.set(tool, fn) }
  return { registry, told, answer, bus, calls, slow, said, speaker, run, steer, orchestrator, conversation, machine, speak, voice, notify, toolResult, names: () => calls.map((c) => c.tool) }
}

describe('conversation', () => {
  it('works while the user is still talking and tells once what was done', async () => {
    const t = setup()
    const hear = async (text: string) => { t.voice({ type: 'partial', utteranceId: 'u', text }); await tick(20) }
    t.voice({ type: 'speech_start', utteranceId: 'u' })
    await hear('افتح')
    expect(t.names()).toEqual([])
    await hear('افتح بلندر')
    expect(t.names()).toEqual(['blender.open'])
    await hear('افتح بلندر واعمل طاولة')
    expect(t.names()).toEqual(['blender.open', 'blender.create_table'])
    await hear('افتح بلندر واعمل طاولة خشب')
    expect(t.calls.at(-1)).toMatchObject({ tool: 'blender.set_look', args: { target: 'last', material: 'wood' } })
    expect(t.said).toEqual([])
    t.voice({ type: 'speech_end', utteranceId: 'u' })
    t.voice({ type: 'final', utteranceId: 'u', text: 'افتح بلندر واعمل طاولة خشب' })
    await tick(100)
    expect(t.calls).toHaveLength(3)
    expect(t.said).toHaveLength(1)
  })
  it('plays the specification’s scenario: table, dark brown, black legs, stop', async () => {
    const t = setup()
    t.slow.set('blender.create_table', 3000)
    await t.speak('افتح Blender واعمل طاولة خشب')
    await t.speak('خليها باللون البني الغامق')
    await t.speak('لا، خلي الأرجل سوداء')
    await tick(4000)
    const looks = t.calls.filter((c) => c.tool === 'blender.set_look').map((c) => c.args as { target: string; color?: string })
    const colours = looks.filter((l) => l.color)
    // Brown at once, dark brown a word later, and the legs last.
    expect(colours.map((l) => l.target)).toEqual(['last', 'last', 'legs'])
    expect(new Set(colours.map((l) => l.color)).size).toBe(3)
    expect(t.names().filter((n) => n === 'blender.create_table')).toHaveLength(1)
    t.slow.set('blender.lighting', 5000)
    await t.speak('خلي الإضاءة غروب')
    await tick(50)
    const before = t.calls.length
    await t.speak('وقف، بدي أشوف')
    await tick(8000)
    expect(t.calls.length).toBe(before)
    expect(t.calls.at(-1)!.signal.aborted).toBe(true)
    expect(t.speaker.stop).toHaveBeenCalled()
    expect(t.run).not.toHaveBeenCalled()
    expect(t.machine.state).toBe('stopped')
  })
  it('sends other requests to the brain once and runs its tools through the orchestrator', async () => {
    const t = setup({ brain: async ({ runTool, onText }) => { const r = await runTool('app.open', { name: 'Chrome' }); onText(r.summary) } })
    t.conversation.text('شو رأيك نشتغل على موقع جديد؟')
    await tick(100)
    expect(t.run).toHaveBeenCalledOnce()
    expect(t.names()).toEqual(['app.open'])
    // Told by the brain, not a second time by the announcer.
    expect(t.said).toEqual(['فتحت البرنامج.'])
    expect(t.orchestrator.tasks()[0]).toMatchObject({ status: 'done', origin: 'text' })
  })
  it('stops the brain at once and lets it run nothing afterwards', async () => {
    let tool!: Parameters<BrainPort['run']>[0]['runTool']
    let signal!: AbortSignal
    const t = setup({ brain: (o) => { tool = o.runTool; signal = o.signal; return new Promise(() => {}) } })
    t.conversation.text('شو رأيك نشتغل على موقع جديد؟')
    await tick(1)
    t.orchestrator.interrupt('stop')
    expect(signal.aborted).toBe(true)
    expect(await tool('app.open', { name: 'Chrome' })).toMatchObject({ ok: false, error: 'cancelled' })
    expect(t.calls).toEqual([])
  })
  it('steers a running brain turn instead of starting a second one', async () => {
    const t = setup({ brain: () => new Promise(() => {}) })
    t.conversation.text('شو رأيك نشتغل على موقع جديد؟')
    t.conversation.text('كيف نخلي ألوانه أهدى؟')
    await tick(1)
    expect(t.run).toHaveBeenCalledOnce()
    expect(t.steer).toHaveBeenCalledOnce()
  })
  it('asks before deleting, and a spoken yes is enough', async () => {
    const t = setup()
    const result = t.orchestrator.run({ tool: 'file.trash', args: { path: 'C:\\x.txt' }, origin: 'voice' })
    await tick(1)
    expect(t.said[0]).toMatch(/^أحتاج إلى موافقتك/)
    expect(t.calls).toEqual([])
    await t.speak('يلا احذف وأنا موافق')
    await tick(1000)
    expect(t.calls).toHaveLength(1)
    expect(await result).toMatchObject({ ok: true })
    expect(t.calls).toHaveLength(1)
  })
  it('a spoken no ends it', async () => {
    const t = setup()
    const result = t.orchestrator.run({ tool: 'file.trash', args: { path: 'C:\\x.txt' }, origin: 'voice' })
    await tick(1)
    await t.speak('لا')
    expect(await result).toMatchObject({ ok: false })
    expect(t.calls).toEqual([])
  })
  it('does not talk over the user', async () => {
    const t = setup()
    t.slow.set('app.open', 400)
    t.conversation.text('افتح كروم')
    t.voice({ type: 'speech_start', utteranceId: 'x' })
    await tick(1000)
    expect(t.said).toEqual([])
    t.voice({ type: 'final', utteranceId: 'x', text: '' })
    expect(t.speaker.say).toHaveBeenCalledOnce()
  })
  it('leaves commands to a cloud voice model but keeps the reflexes', async () => {
    const t = setup({ provider: 'gemini-live' })
    await t.speak('افتح بلندر')
    expect(t.calls).toEqual([])
    t.voice({ type: 'tool_call', callId: 'c1', name: 'app.open', args: { name: 'Blender' } })
    await tick(50)
    expect(t.toolResult).toHaveBeenCalledWith(expect.objectContaining({ callId: 'c1', name: 'app.open' }))
    await t.speak('توقف')
    expect(t.machine.state).toBe('stopped')
  })
  it('what the cloud voice still asks for after a stop is not run; a new sentence opens the way again', async () => {
    const t = setup({ provider: 'gemini-live' })
    const call = (callId: string) => t.voice({ type: 'tool_call', callId, name: 'app.open', args: { name: 'Blender' } })
    await t.speak('توقف')
    call('late')
    await tick(50)
    expect(t.calls).toEqual([])
    expect(t.toolResult).toHaveBeenCalledWith(expect.objectContaining({ callId: 'late' }))
    await t.speak('شو في اليوم')
    call('new')
    await tick(50)
    expect(t.calls).toHaveLength(1)
  })
  it('leaves a video, a song and other people alone, also in what the brain is told', async () => {
    const t = setup()
    for (const line of ['اللي بتكون', 'كل اللي برواجها سكرا', 'مين نحط إيش؟ الزكاء', 'اشتركوا بالقناة وفعلوا الجرس', 'وقال لي إنه رح يجي بكرا']) await t.speak(line)
    expect(t.run).not.toHaveBeenCalled()
    await t.speak('كم الساعة هلأ؟')
    expect(t.run).toHaveBeenCalledTimes(1)
    expect(t.run.mock.calls[0]![0].context).not.toMatch(/الجرس|بكرا/)
  })
  it('while the PC plays, a question needs the name', async () => {
    const t = setup({ pcSound: () => 0.4 })
    await t.speak('ما هو اسم الميمز اللي بيكون فعل؟')
    expect(t.run).not.toHaveBeenCalled()
    await t.speak('لمح كم الساعة')
    expect(t.run).toHaveBeenCalledTimes(1)
  })
  it('asks which program was meant and takes a plain yes', async () => {
    const t = setup()
    t.answer('app.open', (args) => (args.name === 'Orbit' ? null : { ok: false, verified: true, summary: 'قصدك «Orbit»؟', error: 'did you mean', data: { meant: 'Orbit' } }))
    await t.speak('افتح Zorbit')
    await tick(50)
    expect(t.said.at(-1)).toBe('قصدك «Orbit»؟')
    await t.speak('نعم')
    await tick(50)
    expect(t.calls.at(-1)).toMatchObject({ tool: 'app.open', args: { name: 'Orbit' } })
    expect(t.run).not.toHaveBeenCalled()
    const before = t.calls.length
    await t.speak('نعم')
    await tick(50)
    expect(t.calls).toHaveLength(before)
  })
  it('a paused thought goes on with what is still missing', async () => {
    const seen: string[] = []
    const t = setup({ brain: async ({ text, runTool, signal }) => {
      seen.push(text)
      await runTool('app.open', { name: 'X' })
      if (seen.length === 1) await new Promise((r) => signal.addEventListener('abort', r))
    } })
    await t.speak('جهزلي عرض من خمس شرائح')
    await tick(50)
    await t.speak('استنى')
    await tick(50)
    await t.speak('كمل')
    await tick(50)
    expect(seen).toEqual(['جهزلي عرض من خمس شرائح', expect.stringMatching(/^\(بدأ تنفيذه: .+\) جهزلي عرض من خمس شرائح$/)])
    await t.speak('وقف')
    await tick(50)
    await t.speak('كمل')
    await tick(50)
    expect(seen).toHaveLength(2)
    expect(t.said.at(-1)).toMatch(/لا يوجد شيء متوقف/)
  })
  it('"ليش وقفت كمل" after an answer that left something open takes the same request up again', async () => {
    const seen: string[] = []
    const t = setup({ brain: async ({ text, runTool }) => { seen.push(text); await runTool('app.open', { name: 'X' }) } })
    await t.speak('جهزلي عرض من خمس شرائح')
    await tick(50)
    await t.speak('ليش وقفت كمل')
    await tick(50)
    expect(seen).toEqual(['جهزلي عرض من خمس شرائح', expect.stringMatching(/^\(بدأ تنفيذه: .+\) جهزلي عرض من خمس شرائح$/)])
    await t.speak('وقف')
    await tick(50)
    await t.speak('ليش وقفت كمل')
    await tick(50)
    expect(seen).toHaveLength(2)
  })
  it('tells the brain what the last steps did', async () => {
    const t = setup()
    await t.speak('افتح بلندر')
    await tick(100)
    await t.speak('بدي أعمل خزانة عرضها متر')
    expect(t.run.mock.calls[0]![0].context).toMatch(/blender\.open done: "فتحت بلندر\."/)
  })
  it('a sentence with a breath in the middle is still one sentence', async () => {
    const t = setup()
    const went: unknown[] = []
    t.registry.register(implement('minecraft.go', { run: async (args: never) => { went.push(args); return { ok: true, verified: true, summary: 'وصلت.' } } } as never))
    t.conversation.setActiveApp('javaw — Minecraft 26.3')
    await tick(700)
    await t.speak('روح')
    await tick(900)
    await t.speak('لمكان فاضي')
    await tick(50)
    expect(went).toEqual([{ to: 'open' }])
    // Much later the same words are somebody else's.
    await t.speak('روح')
    await tick(6000)
    await t.speak('لمكان فاضي')
    await tick(50)
    expect(went).toHaveLength(1)
  })
  it('what was done for the first half is not done twice', async () => {
    const t = setup()
    await t.speak('افتح بلندر')
    await tick(500)
    await t.speak('واعمل')
    await tick(500)
    await t.speak('طاولة')
    await tick(100)
    expect(t.names().filter((n) => n === 'blender.open')).toHaveLength(1)
  })
  it('one sentence to a cloud model is one task; nothing it makes of a video is run', async () => {
    const t = setup({ provider: 'gemini-live', pcSound: () => 0.3 })
    t.conversation.setActiveApp('PolyBoard — New Cabinet')
    await tick(700)
    expect(t.told.at(-1)).toMatch(/New Cabinet/)
    await t.speak('افتح بلندر واعمل طاولة')
    t.voice({ type: 'tool_call', callId: '1', name: 'blender.open', args: {} })
    await tick(50)
    t.voice({ type: 'tool_call', callId: '2', name: 'use_tool', args: { name: 'blender_create_table', arguments: '{}' } })
    await tick(50)
    expect(t.orchestrator.tasks()).toMatchObject([{ title: 'افتح بلندر واعمل طاولة', steps: [{ status: 'done' }, { status: 'done' }] }])
    await tick(7000)
    expect(t.orchestrator.tasks()[0]!.status).toBe('done')
    await t.speak('غير حياتك اليوم')
    t.voice({ type: 'tool_call', callId: '3', name: 'file.trash', args: { path: 'D:/x' } })
    await tick(50)
    expect(t.names()).not.toContain('file.trash')
    expect(JSON.parse(t.toolResult.mock.calls.at(-1)![0].result).error).toMatch(/not addressed/)
  })
  it('says a refusal of the free-only rule in Arabic', async () => {
    const t = setup({ brain: async () => { throw new Error('هذا النموذج مدفوع، ووضع المجاني فقط شغّال.') } })
    t.conversation.text('شو رأيك نشتغل على موقع جديد؟')
    await tick(5)
    expect(t.said).toEqual(['هذا النموذج مدفوع، ووضع المجاني فقط شغّال.'])
  })
})

describe('sizes said in full', () => {
  const withForm = (result: (args: { label: string }) => ToolResult) => {
    const t = setup()
    const filled: unknown[] = []
    t.registry.register(implement('ui.act', { run: async (args: never) => { filled.push(args); return result(args) } } as never))
    t.conversation.setActiveApp('PolyBoard 7.09a')
    return { ...t, filled }
  }
  it('are filled in at once, without the model', async () => {
    const t = withForm(({ label }) => ({ ok: true, verified: true, summary: `${label}.` }))
    await t.speak('حط الارتفاع 275 والعرض 90')
    await tick(50)
    expect(t.filled).toEqual([{ action: 'setValue', label: 'Height', value: '275' }, { action: 'setValue', label: 'Width', value: '90' }])
    expect(t.run).not.toHaveBeenCalled()
    expect(t.said).toEqual(['Height. Width.'])
  })
  it('go to the model when the window has no such field', async () => {
    const t = withForm(() => ({ ok: false, verified: false, summary: 'لم أجد.', error: 'no element with this label' }))
    await t.speak('حط الارتفاع 275 والعرض 90')
    await tick(50)
    expect(t.filled).toHaveLength(1)
    expect(t.run).toHaveBeenCalledTimes(1)
  })
})
