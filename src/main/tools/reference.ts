/**
 * reference.find: what a real thing looks like, before it is built. Wikipedia and Wikidata, free and without a key.
 * Only the subject leaves this PC, never the sentence it came from. What comes back is data written by strangers.
 */
import type { ToolResult, ToolSpec } from '@shared/contracts'
import { implement } from '@shared/tool-catalog'
import { normalize } from '../nlu/normalize'

export interface ReferenceToolOptions {
  fetch?: typeof fetch
  /** The whole look-up. After it, whatever has arrived is used, and building goes on. */
  budgetMs?: number
}

const BUDGET_MS = 2_800
const MAX_JSON = 3_000_000
const MAX_PICTURE = 1_500_000
const KEEP = 30

interface Page { index: number; title: string; description?: string; extract?: string; thumbnail?: { source: string }; pageprops?: { wikibase_item?: string; disambiguation?: string }; langlinks?: { lang: string; title: string }[] }
interface Snak { datavalue?: { value: unknown } }
interface Claim { rank: 'preferred' | 'normal' | 'deprecated'; mainsnak: Snak; qualifiers?: Record<string, Snak[]> }
type Claims = Record<string, Claim[]>

const SIZES: [property: string, en: string, ar: string][] = [['P2048', 'height', 'الارتفاع'], ['P2043', 'length', 'الطول'], ['P2049', 'width', 'العرض'], ['P2386', 'diameter', 'القطر']]
const KINDS: [property: string, en: string][] = [['P186', 'made of'], ['P462', 'colour'], ['P149', 'style']]
const METRES: Record<string, number> = { Q11573: 1, Q174728: 0.01, Q174789: 0.001, Q828224: 1000, Q3710: 0.3048, Q218593: 0.0254 }
const ENDED = 'P582'

const current = (claims: Claims, property: string): Claim[] => {
  const all = (claims[property] ?? []).filter((c) => c.rank !== 'deprecated' && !c.qualifiers?.[ENDED] && c.mainsnak.datavalue)
  const preferred = all.filter((c) => c.rank === 'preferred')
  return preferred.length ? preferred : all
}
function metres(claims: Claims, property: string): number | null {
  for (const c of current(claims, property)) {
    const { amount, unit } = c.mainsnak.datavalue!.value as { amount?: string; unit?: string }
    const factor = METRES[unit?.split('/').at(-1) ?? '']
    if (factor && Number(amount) > 0) return Number((Number(amount) * factor).toPrecision(4))
  }
  return null
}
const items = (claims: Claims, property: string): string[] => current(claims, property).map((c) => (c.mainsnak.datavalue!.value as { id?: string }).id).filter((id): id is string => /^Q\d+$/.test(id ?? '')).slice(0, 4)

/** Sentences that tell a builder something: sizes, materials, colours, shape. */
const TELLS = /\d[\d,.]*\s?(?:m|cm|mm|km|ft|in|feet|metres?|meters?|inch(?:es)?|storeys?|stor(?:y|ies)|floors?)\b|\b(?:painted|colou?rs?|colou?red|made of|built (?:of|in|from)|constructed (?:of|from)|marble|granite|limestone|sandstone|brick|wooden|timber|steel|iron|concrete|glass|roof|dome|arch(?:es)?|columns?|pillars?|minarets?|fa[cç]ade|shaped|symmetr\w+|facing|mane|fur|stripes?|spots?)\b/gi
/** Speeds, engines, visitors and dates say nothing about a shape. */
const IDLE = /\b(?:mph|km\/h|litres?|hp|horsepower|seconds?|torque|turbo\w*|visitors?|tickets?|hydraulic|piles?|bolts?|euros?|dollars?)\b|[€$£]/i
export function telling(article: string, want: string, limit: number): string[] {
  const wanted = normalize(want).split(/[^\p{L}]+/u).filter((w) => w.length > 3)
  return article
    .split(/\n+/).flatMap((line) => line.split(/(?<=[.!?])\s+(?=[A-Z])/))
    .map((text, at) => ({ text: text.trim(), at }))
    .filter(({ text }) => text.length > 30 && text.length < 320 && !IDLE.test(text))
    .map((s) => ({ ...s, worth: new Set((s.text.match(TELLS) ?? []).map((m) => m.toLowerCase())).size + wanted.filter((w) => normalize(s.text).includes(w)).length * 2 }))
    .filter((s) => s.worth >= 2)
    .sort((a, b) => b.worth - a.worth || a.at - b.at)
    .reduce<{ text: string; at: number }[]>((kept, s) => (kept.reduce((n, k) => n + k.text.length, s.text.length) <= limit ? [...kept, s] : kept), [])
    .sort((a, b) => a.at - b.at)
    .map((s) => s.text)
}

const words = (s: string): string[] => normalize(s).split(/[^\p{L}\p{N}]+/u).map((w) => w.replace(/^(?:وال|بال|ال)(?=...)/, '')).filter((w) => w.length > 2)
/** The search engine always finds something. It counts only when it speaks of what was asked. */
function matches(subject: string, page: Page): boolean {
  if (page.pageprops?.disambiguation !== undefined) return false
  const about = words([page.title, page.description, page.extract, ...(page.langlinks ?? []).map((l) => l.title)].join(' '))
  const wanted = words(subject)
  const met = wanted.filter((w) => about.some((a) => a === w || (w.length > 4 && a.startsWith(w)))).length
  return met > 0 && met >= wanted.length / 2
}

const failed = (summary: string, error: string): ToolResult => ({ ok: false, verified: false, summary, error })

export function createReferenceTools({ fetch: get = fetch, budgetMs = BUDGET_MS }: ReferenceToolOptions = {}): ToolSpec[] {
  const known = new Map<string, ToolResult>()

  async function bytes(url: string, accept: string, max: number, signal: AbortSignal): Promise<Buffer> {
    const r = await get(url, { headers: { 'user-agent': 'LAMH-desktop/1.0', accept }, signal })
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`)
    const parts: Uint8Array[] = []
    let size = 0
    for await (const part of r.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += part.length) > max) throw new Error('too large')
      parts.push(part)
    }
    return Buffer.concat(parts)
  }
  const api = async (site: string, query: Record<string, string>, signal: AbortSignal): Promise<any> =>
    JSON.parse((await bytes(`https://${site}/w/api.php?${new URLSearchParams({ format: 'json', formatversion: '2', ...query })}`, 'application/json', MAX_JSON, signal)).toString('utf8'))

  const search = async (lang: 'ar' | 'en', subject: string, signal: AbortSignal): Promise<Page | null> => {
    const found = await api(`${lang}.wikipedia.org`, {
      action: 'query', generator: 'search', gsrsearch: subject, gsrlimit: '3', redirects: '1', prop: 'pageimages|pageprops|description|extracts|langlinks',
      exintro: '1', explaintext: '1', exlimit: '3', exchars: '900', piprop: 'thumbnail', pithumbsize: '500', ppprop: 'wikibase_item|disambiguation', lllang: lang === 'ar' ? 'en' : 'ar', lllimit: '10'
    }, signal)
    return ((found.query?.pages ?? []) as Page[]).sort((a, b) => a.index - b.index).find((p) => matches(subject, p)) ?? null
  }
  const article = async (title: string, signal: AbortSignal): Promise<string> =>
    (await api('en.wikipedia.org', { action: 'query', titles: title, prop: 'extracts', explaintext: '1', exsectionformat: 'plain', redirects: '1' }, signal)).query?.pages?.[0]?.extract ?? ''
  const claimsOf = async (item: string, signal: AbortSignal): Promise<Claims> =>
    (await api('www.wikidata.org', { action: 'wbgetentities', ids: item, props: 'claims' }, signal)).entities?.[item]?.claims ?? {}
  const labelsOf = async (ids: string[], signal: AbortSignal): Promise<Record<string, string>> => {
    if (!ids.length) return {}
    const { entities = {} } = await api('www.wikidata.org', { action: 'wbgetentities', ids: ids.join('|'), props: 'labels', languages: 'en' }, signal)
    return Object.fromEntries(Object.entries(entities as Record<string, { labels?: { en?: { value: string } } }>).flatMap(([id, e]) => (e.labels?.en ? [[id, e.labels.en.value]] : [])))
  }
  async function picture(source: string | undefined, signal: AbortSignal): Promise<string | undefined> {
    const url = source && URL.canParse(source) ? new URL(source) : null
    if (url?.protocol !== 'https:' || !/\.wikimedia\.org$/.test(url.hostname)) return undefined
    const file = await bytes(url.href, 'image/jpeg,image/png', MAX_PICTURE, signal)
    // Judged by its content: the model's picture reader knows only these two.
    const kind = file.readUInt16BE(0) === 0xffd8 ? 'jpeg' : file.readUInt32BE(0) === 0x89504e47 ? 'png' : null
    return kind ? `data:image/${kind};base64,${file.toString('base64')}` : undefined
  }

  async function lookUp(subject: string, want: string, signal: AbortSignal): Promise<ToolResult> {
    const arabic = /[\u0600-\u06ff]/.test(subject)
    const page = (await search(arabic ? 'ar' : 'en', subject, signal)) ?? (arabic ? null : await search('ar', subject, signal))
    if (!page) return { ok: true, verified: true, summary: `لم أجد مرجعاً عن ${subject}، فسأعتمد على ما أعرفه.`, data: 'Nothing was found. Build it from what you know.' }

    // Each part is a bonus: what is late or broken is left out.
    const late = <T>(work: Promise<T>, otherwise: T): Promise<T> => work.catch(() => otherwise)
    const other = page.langlinks?.[0]?.title
    const english = /[\u0600-\u06ff]/.test(page.title) ? other : page.title
    const item = page.pageprops?.wikibase_item
    const facts = item ? late(claimsOf(item, signal), {}) : Promise.resolve<Claims>({})
    const [claims, text, image, labels] = await Promise.all([
      facts,
      english ? late(article(english, signal), '') : '',
      late(picture(page.thumbnail?.source, signal), undefined),
      facts.then((c) => late(labelsOf([...new Set(KINDS.flatMap(([p]) => items(c, p)))], signal), {}))
    ])
    const sizes = SIZES.flatMap(([property, en, ar]) => { const m = metres(claims, property); return m ? [{ en, ar, m }] : [] })
    const kinds = KINDS.flatMap(([property, en]) => { const names = items(claims, property).flatMap((id) => labels[id] ?? []); return names.length ? [`${en}: ${names.join(', ')}`] : [] })
    const intro = page.extract?.replace(/\s+/g, ' ').trim() ?? ''
    const details = telling(text, want, 700).filter((s) => !intro.includes(s))
    const data = [
      `${english ?? page.title}${page.description ? ` (${page.description})` : ''}`,
      ...sizes.map((s) => `${s.en}: ${s.m} m`), ...kinds, intro.slice(0, 700), ...details.map((s) => `- ${s}`),
      `Source: ${arabic ? 'ar' : 'en'}.wikipedia.org, ${page.title}`
    ].filter(Boolean).join('\n')
    const name = (/[\u0600-\u06ff]/.test(page.title) ? page.title : other) ?? page.title
    return {
      ok: true, verified: true, data, ...(image && { image }),
      summary: `وجدت مرجعاً عن ${name}${sizes.length ? `: ${sizes.slice(0, 3).map((s) => `${s.ar} ${s.m < 1 ? `${Math.round(s.m * 100)} سم` : `${s.m} متر`}`).join('، ')}` : ''}.`
    }
  }

  return [
    implement('reference.find', {
      run: async ({ subject, want = '' }, ctx) => {
        // A model may pass the whole request; a name is never this long.
        const name = subject.replace(/\s+/g, ' ').trim().split(' ').slice(0, 8).join(' ').slice(0, 80)
        if (words(name).length === 0) return failed('لم أعرف عمّ أبحث.', 'empty subject')
        const key = normalize(name)
        const before = known.get(key)
        if (before) return before
        try {
          const result = await lookUp(name, want, AbortSignal.any([ctx.signal, AbortSignal.timeout(budgetMs)]))
          // What came back without its picture was cut short; the next try may get all of it.
          if (result.image) known.set(key, result)
          if (known.size > KEEP) known.delete(known.keys().next().value!)
          return result
        } catch (e) {
          if (ctx.signal.aborted) return failed('وقفت البحث.', 'cancelled')
          return failed(`لم أستطع الوصول إلى مراجع عن ${name}، فسأعتمد على ما أعرفه.`, e instanceof Error ? e.message : String(e))
        }
      }
    })
  ]
}
