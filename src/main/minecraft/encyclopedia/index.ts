/** The book that is in use: the one inside the program, or a newer copy from the project's page. Read on first use. */
import bundled from '../../../../encyclopedia/minecraft.txt?raw'
import type { Design, Plan } from '../designs'
import { findMaterial, type Material } from '../blocks'
import { boundsOf, type Canvas } from '../canvas'
import type { Palette, Role } from '../parts'
import { dress, topicNamed } from '../topics'
import { drawEntry, entryNamed, findEntries, floorsIn, readBook, styleNamed, type Book, type Entry, type Style } from './book'

export { entryNamed, findEntries, floorsIn, readBook, styleNamed, type Book, type Entry, type Style }

/** A copy from outside is only taken when it has at least this much of what the program came with. */
const LEAST = 0.8
let current: Book | null = null
export const book = (): Book => (current ??= readBook(bundled))
/** Takes a newer copy; says why not when it is refused. */
export function takeBook(text: string): { taken: boolean; why?: string } {
  const now = book()
  const next = readBook(text)
  if (next.errors.length) return { taken: false, why: next.errors.slice(0, 3).join('; ') }
  if (next.rev <= now.rev) return { taken: false, why: `rev ${next.rev} is not newer than ${now.rev}` }
  if (next.entries.size < now.entries.size * LEAST || next.styles.size < now.styles.size * LEAST) return { taken: false, why: 'too much is missing' }
  current = next
  return { taken: true }
}
/** For tests: back to the book inside the program. */
export const resetBook = (): void => { current = null }

/** Entries that are only pieces of others have no other name and are not offered. */
const OFFERED = (e: Entry): boolean => e.names.length > 2
export const offered = (b = book()): Entry[] => [...b.entries.values()].filter(OFFERED)

/** What a ready design becomes when a style is asked for; the others keep their shape and change their materials. */
const STYLED: Partial<Record<Design, string>> = { house: 'villa', cottage: 'family_house', castle: 'square_castle', tower: 'round_tower', bridge: 'stone_bridge', wall: 'great_wall' }
export const entryOf = (plan: Pick<Plan, 'kind' | 'design' | 'style'>): Entry | null =>
  book().entries.get(plan.kind ?? (plan.style && plan.design ? STYLED[plan.design] ?? '' : '')) ?? null
const styleOf = (plan: Pick<Plan, 'style'>): Style | undefined => (plan.style ? book().styles.get(plan.style) : undefined)

/** Nothing may reach the sky or take the game minutes to place; what would is drawn smaller. */
const MOST = { height: 150, cells: 90_000 }
export function drawKind(plan: Plan, e: Entry, materials: Partial<Palette>): { canvas: Canvas; palette: Palette } {
  // "أفعوانية حمراء": what is seen of it is the track.
  if (e.form === 'coaster' && materials.wall) materials = { accent: materials.wall, ...materials }
  const topic = topicNamed(plan.about)
  const shop = e.form === 'building'
  if (topic) e = { ...e, materials: { ...e.materials, ...topic.materials }, ...(shop && { args: { ...e.args, sign: topic.sign, second: topic.second, in: `of:${topic.goods},${e.args.in ?? 'counter'}` } }) }
  for (let s = plan.scale; ; s *= 0.85) {
    const out = drawEntry(book(), e, { s, tall: plan.tall, materials, style: styleOf(plan), ...(plan.floors && { floors: plan.floors }) })
    if (topic) dress(out.canvas, topic, out.palette, !shop, findMaterial)
    const b = boundsOf(out.canvas.cells.keys())
    if (s < 0.5 || !b || (b.y2 < MOST.height && out.canvas.cells.size < MOST.cells)) return out
  }
}
export const styleMaterials = (plan: Pick<Plan, 'style'>): Partial<Record<Role, string>> => styleOf(plan)?.materials ?? {}
export const named = (materials: Partial<Record<Role, string>>, find: (said: string) => Material | null): Partial<Palette> =>
  Object.fromEntries(Object.entries(materials).flatMap(([role, said]) => { const m = find(said); return m ? [[role, m]] : [] }))

/** Roller coasters differ in their tracks, not only in their colours: a style that is asked for one of them is another of them. */
const COASTER = 'أفعوانية '
const coasters = (): Entry[] => offered().filter((e) => e.form === 'coaster')
/** What follows "أفعوانية" in the names of each. */
export const coasterThemes = (b = book()): [id: string, themes: string[]][] =>
  offered(b).filter((e) => e.form === 'coaster').map((e) => [e.id, e.names.filter((n) => n.startsWith(COASTER)).map((n) => n.slice(COASTER.length)).filter((n) => !/^(ستايل|ملاهي|الملاهي)/.test(n))])
export function coasterLike(said: string, now?: string): Entry | null {
  const all = coasters()
  if (said === 'another') return all[(all.findIndex((e) => e.id === now) + 1) % all.length]!
  const own = all.find((e) => e.id === said)
  const words = own ? [] : styleNamed(book(), said)?.names ?? [said]
  return own ?? words.map((w) => entryNamed(book(), COASTER + w)).find((e) => e?.form === 'coaster') ?? null
}

/** "غيّر الستايل" without a name: these in turn, so that each looks clearly different from the one before. */
const TOUR = ['japanese', 'modern', 'medieval', 'moroccan', 'futuristic', 'victorian', 'farmhouse', 'gothic', 'greek', 'cyberpunk', 'swiss', 'royal', 'levantine', 'fantasy', 'chinese', 'najdi']
export function nextStyle(now: string | undefined): string {
  const tour = TOUR.filter((id) => book().styles.has(id))
  return tour[(tour.indexOf(now ?? '') + 1) % tour.length]!
}

// ───────────────────────────── "What can you build?" ─────────────────────────────

const counted = (n: number, [one, two, few, many]: readonly [string, string, string, string]): string =>
  n === 1 ? one : n === 2 ? two : n % 100 >= 3 && n % 100 <= 10 ? `${n} ${few}` : n % 100 ? `${n} ${many}` : `${n} ${many.replace(/اً$/, '')}`
const KINDS = ['نوعاً واحداً', 'نوعين', 'أنواع', 'نوعاً'] as const
/** In one breath: everything in general, one group, or the styles. */
export function catalogAnswer(about: { group?: string | undefined; styles?: boolean | undefined } = {}): string {
  const b = book()
  const all = offered(b)
  if (about.styles) return `أعرف ${b.styles.size} ستايلاً: ${[...b.styles.values()].slice(0, 12).map((s) => s.ar).join('، ')} وغيرها. قل مثلاً: غيّر ستايل البيت إلى ياباني.`
  const group = about.group ? b.groups.find((g) => g.id === about.group) : undefined
  if (group) {
    const mine = all.filter((e) => e.group === group.id)
    if (group.id === 'coasters') return `أعرف ${mine.length - 1} ستايلاً للأفعوانية: ${mine.slice(1).map((e) => e.ar.slice(COASTER.length)).join('، ')}. قل مثلاً: ابنِ لي أفعوانية خشبية، أو: غيّر ستايل الأفعوانية إلى التنين.`
    return `${group.ar}: أعرف منها ${counted(mine.length, KINDS)}، مثل ${mine.slice(0, 10).map((e) => e.ar).join('، ')}${mine.length > 10 ? ' وغيرها' : ''}. قل «ابنِ لي» مع الاسم الذي تريده.`
  }
  return `أستطيع بناء ${counted(all.length, KINDS)} في ماينكرافت، بـ ${b.styles.size} ستايلاً: ${b.groups.map((g) => g.ar).join('، ')}. اسألني عن أي قسم، أو قل مثلاً: ابنِ لي قلعة يابانية.`
}
/** When nothing can think about a name that is not in the book: what comes closest, ready to be said. */
export function unknownAnswer(said: string): string {
  const near = findEntries(book(), said, 24).filter(OFFERED).slice(0, 3)
  return near.length ? `لا أعرف بناءً بهذا الاسم. أقرب ما أعرفه: ${near.map((e) => e.ar).join('، ')}. قل «ابنِ لي» مع الاسم الذي تريده.`
    : 'لا أعرف بناءً بهذا الاسم. اسألني: ماذا تستطيع أن تبني؟ أو قل مثلاً: ابنِ لي بيتاً، أو ابنِ لي مدينة.'
}
/** For the model: ids it can build, by what the user said. */
export const searchKinds = (said: string, limit = 24): { kind: string; name: string }[] => findEntries(book(), said, limit).map((e) => ({ kind: e.id, name: e.ar }))
