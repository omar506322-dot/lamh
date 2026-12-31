/**
 * reference.find against the real Wikipedia and Wikidata. Light: no model, no window, a few small requests.
 *   node tests/live/blender-run.mjs tests/live/brain-reference.ts [subject…]
 * RECORD=1 also writes what came over the wire, for the unit test.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { subjectOf } from '../../src/main/brain/subject'
import { createReferenceTools } from '../../src/main/tools/reference'

const out = resolve('test-results/brain/reference')
mkdirSync(out, { recursive: true })
const wire: { url: string; status: number; type: string | null; body: string }[] = []
const recording: typeof fetch = async (url, init) => {
  const r = await fetch(url, init)
  const body = Buffer.from(await r.arrayBuffer())
  wire.push({ url: String(url), status: r.status, type: r.headers.get('content-type'), body: /json/.test(r.headers.get('content-type') ?? '') ? body.toString('utf8') : body.toString('base64') })
  return new Response(body, { status: r.status, headers: r.headers })
}
const [find] = createReferenceTools(process.env.RECORD ? { fetch: recording } : {})
const said = process.argv.slice(2).length ? process.argv.slice(2) : ['ابني برج ايفل', 'اعملي سيارة مرسيدس ببلندر', 'صمملي بيت ياباني حلو', 'ابني قلعة بودروم', 'ارسملي أسد', 'ابني برج زعبوطلان']
for (const sentence of said) {
  const s = subjectOf(sentence)
  const subject = s.kind === 'real' ? s.subject : sentence
  const t = performance.now()
  const r = await find!.run({ subject }, { taskId: '', stepId: '', epoch: 0, signal: new AbortController().signal, log: () => {} })
  console.log(`\n«${sentence}» → ${subject} ${Math.round(performance.now() - t)} ms ${r.ok ? '' : 'FAILED '}${r.summary}${r.error ? ` [${r.error}]` : ''} picture ${r.image ? Math.round(r.image.length / 1370) + ' KB' : 'none'}\n${r.data ?? ''}`)
  if (r.image) writeFileSync(join(out, `${subject.replace(/[^\p{L}\p{N}]+/gu, '_')}.${r.image.includes('png') ? 'png' : 'jpg'}`), Buffer.from(r.image.split(',')[1]!, 'base64'))
  // Wikimedia asks for pauses between requests of one program.
  await new Promise((ok) => setTimeout(ok, 1500))
}
if (process.env.RECORD) writeFileSync(join(out, 'wire.json'), JSON.stringify(wire))
