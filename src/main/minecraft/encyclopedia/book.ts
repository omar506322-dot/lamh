/** The encyclopedia of buildings: one line of text for each kind and each style, read strictly, drawn by the shapes. The text is part of the program, and a newer copy may come from the project's own page. */
import { normalize } from '../../nlu/normalize'
import { MATERIALS } from '../blocks'
import { Canvas, unpack } from '../canvas'
import { DEFAULT_PALETTE, drawParts, readPart, ROLES, type Palette, type Role } from '../parts'
import * as B from './buildings'
import * as T from './things'
import { coaster } from './coasters'
import { lit, ROOFS, tidy, WINDOWS, type Kit, type Look, type Roof, type Window } from './kit'

const FORMAT = 1
const FORMS = {
  building: B.building, tower: B.tower, skyscraper: B.skyscraper, temple: B.temple, church: B.church, fort: B.fort, dome: B.dome, hut: B.hut, pyramid: B.pyramid, gate: B.gate, bridge: B.bridge, stadium: B.stadium, wall: B.wall, mast: B.mast,
  ship: T.ship, craft: T.craft, vehicle: T.vehicle, plant: T.plant, animal: T.animal, creature: T.creature, figure: T.figure, picture: T.picture, letters: T.letters, garden: T.garden, ride: T.ride, tanks: T.tanks, group: T.group, island: T.island, ruin: T.ruin,
  coaster,
  free: (): void => undefined
} as const satisfies Record<string, (k: Kit) => void>
type Form = keyof typeof FORMS

interface Group { id: string; ar: string; en: string }
export interface Entry {
  id: string
  ar: string
  /** Everything it is called, the Arabic name first and the English one last, as speech is compared. */
  names: string[]
  group: string
  form: Form
  args: Record<string, string>
  materials: Partial<Record<Role, string>>
  parts: string[]
}
export interface Style { id: string; ar: string; names: string[]; materials: Partial<Record<Role, string>>; look: Look }
export interface Book { rev: number; groups: Group[]; entries: Map<string, Entry>; styles: Map<string, Style>; errors: string[] }

const ID = /^[a-z][a-z0-9_]{1,40}$/
const VALUE = /^[\w.,:@-]{1,400}$/
const MOST = 5000

function materialsFrom(text: string, presets: Map<string, Partial<Record<Role, string>>>, fail: (why: string) => void): Partial<Record<Role, string>> {
  const out: Partial<Record<Role, string>> = {}
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (word.startsWith('@')) { const set = presets.get(word.slice(1)); if (set) Object.assign(out, set); else fail(`no set "${word}"`); continue }
    const [role = '', name = ''] = word.split('=')
    if (!(ROLES as readonly string[]).includes(role)) fail(`no part "${role}"`)
    else if (!MATERIALS[name]) fail(`no material "${name}"`)
    else out[role as Role] = name
  }
  return out
}
const namesOf = (ar: string, more: string, id: string): string[] => [...new Set([ar, ...more.split('،'), id.replace(/_/g, ' ')].map((w) => w.trim()).filter(Boolean))]

/** Lines: "rev 3", "= set | materials", "~ style | name | other names | materials | look", "# group | name | english", "id | name | other names | form key=value… | materials | parts". */
export function readBook(text: string): Book {
  const book: Book = { rev: 0, groups: [], entries: new Map(), styles: new Map(), errors: [] }
  const presets = new Map<string, Partial<Record<Role, string>>>()
  let n = 0
  for (const raw of text.split(/\r?\n/)) {
    n++
    const line = raw.trim()
    if (!line || line.startsWith('//')) continue
    const fail = (why: string): void => void book.errors.push(`${n}: ${why}`)
    const before = book.errors.length
    const bad = (): boolean => book.errors.length > before
    const head = /^(format|rev) (\d{1,9})$/.exec(line)
    if (head) { if (head[1] === 'rev') book.rev = Number(head[2]); else if (Number(head[2]) !== FORMAT) return { ...book, errors: [`format ${head[2]} is not for this version`] }; continue }
    const kind = /^[=~#]/.exec(line)?.[0] ?? ''
    const f = (kind ? line.slice(1) : line).split('|').map((w) => w.trim())
    const id = f[0]!
    if (!ID.test(id)) { fail(`"${id.slice(0, 40)}" is not an id`); continue }
    if (kind === '=') { const m = materialsFrom(f[1] ?? '', presets, fail); if (!bad()) presets.set(id, m); continue }
    if (!f[1] || f[1].length > 60) { fail(`${id} has no name`); continue }
    if (kind === '#') { book.groups.push({ id, ar: f[1], en: f[2] ?? id }); continue }
    if (kind === '~') {
      const materials = materialsFrom(f[3] ?? '', presets, fail)
      const look: Look = {}
      for (const word of (f[4] ?? '').split(/\s+/).filter(Boolean)) {
        const [key, value = ''] = word.split('=')
        if (!VALUE.test(value)) fail(`${word} cannot be read`)
        else if (key === 'roof') { if ((ROOFS as readonly string[]).includes(value)) look.roof = value as Roof; else fail(`no roof "${value}"`) }
        else if (key === 'win') { if ((WINDOWS as readonly string[]).includes(value)) look.window = value as Window; else fail(`no window "${value}"`) }
        else if (key === 'glass') { if (/^[a-z_]+$/.test(value)) look.glass = value; else fail(`no glass "${value}"`) }
        else if (key === 'posts') look.posts = value !== 'no'
        else if (key === 'with') look.extras = value.split(',')
        else fail(`no look "${key}"`)
      }
      if (book.styles.has(id)) fail(`style ${id} twice`)
      if (!bad()) book.styles.set(id, { id, ar: f[1], names: namesOf(f[1], f[2] ?? '', id), materials, look })
      continue
    }
    const [form = '', ...words] = (f[3] ?? '').split(/\s+/)
    if (!Object.hasOwn(FORMS, form)) fail(`${id}: no form "${form}"`)
    const args: Record<string, string> = {}
    for (const word of words) {
      const q = word.indexOf('=')
      const [key, value] = [word.slice(0, q), word.slice(q + 1)]
      if (q < 1 || !/^[a-z0-9]+$/.test(key) || !VALUE.test(value)) fail(`${id}: "${word}" cannot be read`)
      else if (/^-?[\d.]+$/.test(value) && !(Math.abs(Number(value)) <= 120)) fail(`${id}: ${word} is too large`)
      else args[key] = value
    }
    const materials = materialsFrom(f[4] ?? '', presets, (why) => fail(`${id}: ${why}`))
    const parts = (f[5] ?? '').split(';').map((w) => w.trim()).filter(Boolean)
    for (const p of parts) { const read = readPart(p, DEFAULT_PALETTE); if (typeof read === 'string') fail(`${id}: ${read}`) }
    if (!book.groups.length) fail(`${id} is in no group`)
    if (book.entries.has(id)) fail(`${id} twice`)
    if (book.entries.size >= MOST) fail('too many')
    if (!bad()) book.entries.set(id, { id, ar: f[1], names: namesOf(f[1], f[2] ?? '', id), group: book.groups.at(-1)!.id, form: form as Form, args, materials, parts })
  }
  return book
}

export interface Ask { s: number; tall: number; floors?: number | undefined; materials?: Partial<Palette>; style?: Style | undefined }
const wordsOf = (e: Entry, ask: Ask): number => Math.max(1, Math.min(e.form === 'skyscraper' ? 40 : 12, ask.floors ?? Number(e.args.f ?? 1)))
export const floorsIn = (e: Entry): number => Number(e.args.f ?? 1)

/** A style keeps what makes a thing itself: the accent of a shop sign or a flag stays when the style says nothing about it. */
function paletteFor(e: Pick<Entry, 'materials'>, ask: Pick<Ask, 'materials' | 'style'>): Palette {
  const named = (o: Partial<Record<Role, string>>): Partial<Palette> => Object.fromEntries(Object.entries(o).map(([r, m]) => [r, MATERIALS[m]!]))
  return { ...DEFAULT_PALETTE, ...named(e.materials), ...named(ask.style?.materials ?? {}), ...ask.materials }
}

export function drawEntry(book: Book, e: Entry, ask: Ask, depth = 0): { canvas: Canvas; palette: Palette } {
  const palette = paletteFor(e, ask)
  const canvas = new Canvas()
  const number = (key: string, otherwise: number): number => { const v = Number(e.args[key]); return Number.isFinite(v) ? v : otherwise }
  const kit: Kit = {
    c: canvas, p: palette, s: ask.s, tall: ask.tall, floors: wordsOf(e, ask), look: ask.style?.look ?? {},
    n: (key, otherwise, least = 0) => Math.max(least, Math.round(number(key, otherwise) * ask.s)),
    raw: number,
    word: (key, otherwise) => e.args[key] ?? otherwise,
    is: (key, word) => (e.args[key] ?? '').split(',').includes(word),
    other: (id, more) => { const next = book.entries.get(id); if (!next || depth > 2) return new Canvas(); return drawEntry(book, next, { s: ask.s, tall: 1, materials: ask.materials, style: ask.style, ...more } as Ask, depth + 1).canvas }
  }
  FORMS[e.form](kit)
  if (e.parts.length) drawParts(canvas, e.parts, palette, ask.s, ask.tall)
  // The ground is the user's: whatever a shape puts below it is left out.
  for (const key of [...canvas.cells.keys()]) if (unpack(key)[1] < 0) canvas.cells.delete(key)
  tidy(canvas)
  if (!depth) { lit(canvas, palette); tidy(canvas) }
  return { canvas, palette }
}

// ───────────────────────────── Finding ─────────────────────────────

const plain = (w: string): string => normalize(w).replace(/(^| )(?:ال|لل)(?=\S{2})/g, '$1').trim()
/** By id, by any name, then by the words that are shared; the best first. */
export function findEntries(book: Book, said: string, limit = 8): Entry[] {
  const direct = book.entries.get(said.trim().toLowerCase().replace(/[\s-]+/g, '_'))
  const want = plain(said)
  if (!want) return direct ? [direct] : []
  const words = want.split(' ')
  const scored: [number, Entry][] = []
  for (const e of book.entries.values()) {
    let best = e === direct ? 100 : 0
    for (const name of e.names) {
      const n = plain(name)
      if (n === want) { best = Math.max(best, 90); continue }
      const parts = n.split(' ')
      const shared = words.filter((w) => parts.includes(w)).length
      if (shared) best = Math.max(best, (60 * shared) / Math.max(words.length, parts.length) + (parts[0] === words[0] ? 8 : 0))
    }
    if (best > 20) scored.push([best, e])
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, e]) => e)
}
/** The entry that is meant, or nothing when only similar ones exist. */
export function entryNamed(book: Book, said: string): Entry | null {
  const [first] = findEntries(book, said, 1)
  return first && (first.id === said || first.names.some((n) => plain(n) === plain(said)) || first.id === said.trim().toLowerCase().replace(/[\s-]+/g, '_')) ? first : null
}
export function styleNamed(book: Book, said: string): Style | null {
  const want = plain(said)
  for (const s of book.styles.values()) if (s.id === said || s.names.some((n) => plain(n) === want)) return s
  return null
}
