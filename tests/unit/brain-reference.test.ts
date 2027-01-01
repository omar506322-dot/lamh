import { describe, expect, it } from 'vitest'
import { createReferenceTools, telling } from '../../src/main/tools/reference'
import recorded from './brain-reference.fixture.json'

/** The first bytes decide the kind of a picture; the rest is not looked at. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])
interface Call { url: URL; headers: Record<string, string> }
type Answer = (url: URL, signal: AbortSignal) => Response | Promise<Response> | undefined

function wire(over: Answer = () => undefined) {
  const calls: Call[] = []
  const get = (async (input: string, init: RequestInit) => {
    const url = new URL(input)
    calls.push({ url, headers: init.headers as Record<string, string> })
    const special = await over(url, init.signal!)
    if (special) return special
    if (url.hostname.endsWith('.wikimedia.org')) return new Response(JPEG)
    const hit = recorded.wire.find((w) => w.host === url.hostname && Object.entries(w.query).every(([k, v]) => url.searchParams.get(k) === v))
    return hit ? Response.json(hit.body) : new Response('no recording', { status: 404 })
  }) as unknown as typeof fetch
  return { get, calls }
}
const run = (get: typeof fetch, subject: string, { want, signal = new AbortController().signal, budgetMs }: { want?: string; signal?: AbortSignal; budgetMs?: number } = {}, tools = createReferenceTools({ fetch: get, ...(budgetMs && { budgetMs }) })) =>
  tools[0]!.run({ subject, ...(want && { want }) }, { taskId: 't', stepId: 's', epoch: 1, signal, log: () => {} })
const never = (signal: AbortSignal) => new Promise<Response>((_, fail) => signal.addEventListener('abort', () => fail(signal.reason), { once: true }))

describe('looking up something real', () => {
  it('answers with the size in force, the materials, details for a builder and a picture', async () => {
    const { get, calls } = wire()
    const r = await run(get, 'Eiffel Tower')
    expect(r).toMatchObject({ ok: true, verified: true, summary: 'وجدت مرجعاً عن برج إيفل: الارتفاع 330 متر.', image: `data:image/jpeg;base64,${JPEG.toString('base64')}` })
    expect(r.data).toContain('height: 330 m')
    expect(r.data).toContain('made of: wrought iron, steel, puddled iron')
    expect(r.data).toContain('Its base is square')
    expect(r.data).not.toContain('hydraulic ram')
    expect(calls).toHaveLength(5)
    for (const c of calls) expect(c.headers).toMatchObject({ 'user-agent': 'LAMH-desktop/1.0' })
  })
  it('finds an Arabic name and reads the details of its English page', async () => {
    const r = await run(wire().get, 'قلعة بودروم')
    expect(r.summary).toContain('قلعة سانت بيير')
    expect(r.data).toContain('Bodrum Castle')
    expect(r.data).toContain('green volcanic stone')
  })
  it('says so when there is nothing, instead of taking the nearest page', async () => {
    const r = await run(wire().get, 'برج زعبوطلان')
    expect(r).toMatchObject({ ok: true, summary: expect.stringContaining('لم أجد مرجعاً') })
    expect(r.image).toBeUndefined()
  })
  it('asks once for the same thing', async () => {
    const { get, calls } = wire()
    const tools = createReferenceTools({ fetch: get })
    await run(get, 'Eiffel Tower', {}, tools)
    await run(get, 'eiffel  tower', {}, tools)
    expect(calls).toHaveLength(5)
  })
  it('sends a name only, never a long sentence', async () => {
    const { get, calls } = wire()
    await run(get, 'one two three four five six seven eight my phone number is 0790000000')
    expect(calls.every((c) => !c.url.href.includes('0790000000'))).toBe(true)
  })
})

describe('nothing holds up the building', () => {
  it('leaves out what is late', async () => {
    const { get } = wire((url, signal) => (url.hostname.endsWith('.wikimedia.org') || url.searchParams.get('props') === 'claims' ? never(signal) : undefined))
    const from = performance.now()
    const r = await run(get, 'Eiffel Tower', { budgetMs: 80 })
    expect(performance.now() - from).toBeLessThan(1_000)
    expect(r).toMatchObject({ ok: true })
    expect(r.data).toContain('lattice tower')
    expect(r.image).toBeUndefined()
  })
  it('goes on without the service, and says so', async () => {
    expect(await run(wire(() => new Response('', { status: 429 })).get, 'Eiffel Tower')).toMatchObject({ ok: false, error: 'HTTP 429', summary: expect.stringContaining('فسأعتمد على ما أعرفه') })
    expect(await run(wire((_, s) => never(s)).get, 'Eiffel Tower', { budgetMs: 40 })).toMatchObject({ ok: false })
  })
  it('stops when the user stops', async () => {
    const stop = new AbortController()
    const waiting = run(wire((_, s) => never(s)).get, 'Eiffel Tower', { signal: stop.signal })
    stop.abort()
    expect(await waiting).toMatchObject({ ok: false, error: 'cancelled' })
  })
  it('takes a picture for a picture by its content', async () => {
    const { get } = wire((url) => (url.hostname.endsWith('.wikimedia.org') ? new Response('<html>not a picture</html>', { headers: { 'content-type': 'image/jpeg' } }) : undefined))
    expect((await run(get, 'Eiffel Tower')).image).toBeUndefined()
  })
})

it('details are what helps a builder, in their order, within the limit', () => {
  const text = 'It opened in 1889 to a crowd.\nThe roof is made of green glass. The base is 125 m wide and built of iron. The lift moves at 12 km/h past 3 floors of steel columns.'
  expect(telling(text, '', 500)).toEqual(['The roof is made of green glass.', 'The base is 125 m wide and built of iron.'])
  expect(telling(text, '', 45)).toHaveLength(1)
})
