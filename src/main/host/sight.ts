/**
 * Puts what is written and drawn on a window together with what the program tells about itself. Many programs name none
 * of their fields (PolyBoard and other Delphi programs), and games and Java programs tell nothing at all. Pure, no I/O.
 */
import type { Rect, UiNode } from '@shared/contracts'
import { fold } from './text'

export interface SeenLine { text: string; bounds: Rect }
/** An upright rectangle that looks like a field, a button or a tick box. */
export interface SeenBox { bounds: Rect; shade: number }
export interface SeenNode extends UiNode {
  /** Known from the picture only: used with the mouse and the keyboard, never through accessibility. */
  seen?: true
  /** Unit written beside the field. */
  unit?: string
  children?: SeenNode[]
}

export const flat = (n: SeenNode): SeenNode[] => [n, ...(n.children ?? []).flatMap(flat)]
const right = (r: Rect) => r.x + r.width
const bottom = (r: Rect) => r.y + r.height
const middle = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
const area = (r: Rect) => Math.max(0, r.width) * Math.max(0, r.height)
const overlap = (a: Rect, b: Rect) => Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)) * Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y))
const holds = (outer: Rect, inner: Rect) => {
  const c = middle(inner)
  return c.x >= outer.x && c.x < right(outer) && c.y >= outer.y && c.y < bottom(outer)
}
const compact = (s: string) => fold(s).replace(/[\s\p{P}\p{S}]+/gu, '')

const FIELDS = new Set(['edit', 'combobox', 'spinner'])
/** Roles whose words are drawn inside them. */
const WORDED = new Set(['button', 'splitbutton', 'tabitem', 'listitem', 'menuitem', 'treeitem', 'dataitem', 'link', 'headeritem'])
const TICKS = new Set(['checkbox', 'radio'])
export const isField = (n: UiNode) => FIELDS.has(n.role) || n.actions.includes('setValue')

/** A list that says nothing about what is in it: property lists such as PolyBoard's sizes draw their rows themselves. All they ever show is the one field that is being typed into. */
const isSilentList = (n: SeenNode) => /^(?:list|tree|table|datagrid)$/.test(n.role) && n.enabled && !n.children?.some((c) => !isField(c) && !/^(?:scrollbar|button|header)$/.test(c.role)) && n.bounds.width >= 120 && n.bounds.height >= 60

/** Does the program tell too little about itself to be used by name? */
export function needsPixels(root: UiNode): boolean {
  let useful = 0
  let nameless = false
  const walk = (n: UiNode) => {
    // Every window has these; they say nothing about the program.
    if (n.role === 'titlebar' || n.role === 'scrollbar') return
    if (n !== root) {
      if (n.name || (n.role === 'document' && n.value)) useful++
      else if (n.enabled && (FIELDS.has(n.role) || TICKS.has(n.role) || n.role === 'button')) nameless = true
    }
    n.children?.forEach(walk)
  }
  walk(root)
  return nameless || useful < 6 || flat(root).some(isSilentList)
}

// ── Numbers and units ──

const MILLIMETRES: [number, RegExp][] = [
  [1, /^(mm|millimet\w*|ملم|مم|ملي|مليمتر|ميليمتر|ميلي\S*)$/],
  [10, /^(cm|centimet\w*|سم|سنتي|سانتي|سنتيمتر|سانتيمتر)$/],
  [1000, /^(m|met(er|re)s?|م|متر|امتار)$/],
  [25.4, /^(in|inch(es)?|"|''|انش|بوصه|بوصات|انشات)$/],
  [304.8, /^(ft|foot|feet|'|قدم|اقدام)$/]
]
const OTHER_UNIT = /^(%|°|px|pt|kg|كغ|كغم|g|غ|€|\$)$/
const factorOf = (unit: string) => MILLIMETRES.find(([, re]) => re.test(fold(unit).replace(/\.$/, '')))?.[0]
export const isUnit = (text: string) => factorOf(text) !== undefined || OTHER_UNIT.test(fold(text))

const latinDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/٫/g, '.').replace(/٬/g, '')

/** "٢٧٥ سم" → 275 with the unit سم; null when it is not just a number. */
export function parseAmount(text: string): { value: number; unit?: string } | null {
  const m = /^([-+]?)(\d[\d.,]*|[.,]\d+)\s*(\S+)?$/.exec(latinDigits(text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')).trim())
  if (!m || (m[3] && !isUnit(m[3]))) return null
  let digits = m[2]!.replace(/[.,]$/, '')
  // The last separator is the decimal one, unless it groups thousands: 1,250 and 1.250,5.
  const last = Math.max(digits.lastIndexOf('.'), digits.lastIndexOf(','))
  if (last >= 0) {
    const separators = digits.replace(/\d/g, '')
    const grouped = separators.length > 1 ? new Set(separators).size === 1 : digits[last] === ',' && digits.length - last === 4 && last > 0 && digits[0] !== '0'
    digits = grouped ? digits.replace(/[.,]/g, '') : `${digits.slice(0, last).replace(/[.,]/g, '')}.${digits.slice(last + 1)}`
  }
  const value = Number(`${m[1]}${digits}`)
  return Number.isFinite(value) ? { value, ...(m[3] && { unit: m[3] }) } : null
}

/** What to type so that the field ends up with what was meant: 275 cm in a field of millimetres is 2750. */
export function wordingFor(value: string, field: Pick<SeenNode, 'unit' | 'value'>): string {
  const amount = parseAmount(value)
  if (!amount) return value
  const from = amount.unit && factorOf(amount.unit)
  const to = field.unit && factorOf(field.unit)
  const number = from && to ? Number(((amount.value * from) / to).toFixed(4)) : amount.value
  // The field shows which decimal sign it understands.
  return field.value && /\d,\d{1,2}(\D|$)/.test(field.value) ? String(number).replace('.', ',') : String(number)
}

export function sameValue(wanted: string, shown: string): boolean {
  if (compact(wanted) === compact(shown) && fold(wanted) !== '') return true
  const a = parseAmount(wanted)
  const b = parseAmount(shown)
  if (!a || !b) return fold(wanted) === fold(shown)
  // 1,250 is a thousand and more to some programs and one and a quarter to others; both are what was typed.
  const alike = [b.value, Number(latinDigits(shown).replace(/[^\d.,-]/g, '').replace(',', '.'))]
  return alike.some((v) => Math.abs(v - a.value) < 0.005)
}

// ── Joining picture and program ──

interface Row { top: number; height: number; x: number; label: string; value?: string }
/** The rows drawn in a list, and where the values begin when it has names on the left and values on the right. */
function rowsOf(lines: SeenLine[]): { rows: Row[]; column: number | null } {
  const groups: SeenLine[][] = []
  for (const l of [...lines].sort((a, b) => middle(a.bounds).y - middle(b.bounds).y)) {
    const last = groups.at(-1)
    if (last && Math.abs(middle(last[0]!.bounds).y - middle(l.bounds).y) < 0.5 * Math.min(last[0]!.bounds.height, l.bounds.height)) last.push(l)
    else groups.push([l])
  }
  for (const g of groups) g.sort((a, b) => a.bounds.x - b.bounds.x)
  const starts = groups.filter((g) => g.length === 2).map((g) => g[1]!.bounds.x).sort((a, b) => a - b)
  const usual = starts[starts.length >> 1]
  const column = usual !== undefined && starts.length >= 2 && starts.filter((x) => Math.abs(x - usual) < 10).length >= 0.7 * groups.filter((g) => g.length > 1).length ? usual : null
  const rows = groups.map((g): Row => {
    const top = Math.min(...g.map((l) => l.bounds.y))
    const row = { top, height: Math.max(...g.map((l) => bottom(l.bounds))) - top, x: g[0]!.bounds.x }
    if (column === null) return { ...row, label: joined(g) }
    const left = g.filter((l) => l.bounds.x < column - 10)
    const value = joined(g.filter((l) => l.bounds.x >= column - 10))
    if (left.length !== 1 || value) return { ...row, label: joined(left), ...(value && { value }) }
    // "Positioning Overall" was read as one line: it is two when a space falls right where the values begin.
    const { text, bounds: b } = left[0]!
    const each = b.width / Math.max(1, text.length)
    const cut = [...text.matchAll(/ /g)].map((m) => m.index).find((i) => Math.abs(b.x + (i + 0.5) * each - column) <= 8)
    return right(b) > column + 10 && cut !== undefined ? { ...row, label: text.slice(0, cut), value: text.slice(cut + 1) } : { ...row, label: text }
  })
  return { rows, column }
}

export type IdOf = (role: string, name: string, bounds: Rect) => string

const joined = (lines: SeenLine[]) => [...lines].sort((a, b) => (Math.abs(a.bounds.y - b.bounds.y) > a.bounds.height / 2 ? a.bounds.y - b.bounds.y : a.bounds.x - b.bounds.x)).map((l) => l.text).join(' ')

/** The tree with names, values and units filled in from the picture, and whatever only the picture shows added to it. */
export function combine(root: SeenNode, lines: SeenLine[], boxes: SeenBox[], idOf: IdOf): SeenNode {
  const nodes = flat(root).slice(1)
  const patches = new Map<string, Partial<SeenNode>>()
  const patch = (n: SeenNode, p: Partial<SeenNode>) => patches.set(n.elementId, { ...patches.get(n.elementId), ...p })
  const smallest = (at: Rect, of: SeenNode[]) => of.filter((n) => holds(n.bounds, at)).sort((a, b) => area(a.bounds) - area(b.bounds))[0]

  // ── Lists that draw their own rows ──
  const added: SeenNode[] = []
  const add = (role: string, name: string, bounds: Rect, more: Partial<SeenNode> = {}) => {
    const n: SeenNode = { elementId: '', role, name, enabled: true, bounds, actions: role === 'edit' ? ['setValue', 'invoke'] : ['invoke'], seen: true, ...more }
    added.push(n)
    return n
  }
  const silent = nodes.filter(isSilentList)
  for (const list of silent) {
    const { rows, column } = rowsOf(lines.filter((l) => compact(l.text) && holds(list.bounds, l.bounds)))
    const names = new Set<string>()
    let section = ''
    for (const r of rows) {
      const y = { y: r.top, height: r.height }
      if (column === null || r.value === undefined || !r.label) {
        section = (r.label || r.value || '').replace(/^[^\p{L}\p{N}]+/u, '')
        add(column === null ? 'listitem' : 'text', section, { ...y, x: r.x, width: right(list.bounds) - r.x - 20 })
        continue
      }
      // "Present" stands under Top, Bottom and Back; the first one keeps its short name.
      const name = names.has(compact(r.label)) && section ? `${section} ${r.label}` : r.label
      names.add(compact(r.label))
      const unit = parseAmount(r.value)?.unit
      add('edit', name, { ...y, x: column - 2, width: right(list.bounds) - column - 16 }, { value: r.value, ...(unit && { unit }) })
    }
  }
  const inList = (b: Rect) => silent.some((n) => holds(n.bounds, b))

  // ── Lines the program already told, or that belong into one of its controls ──
  const fields = nodes.filter((n) => isField(n) && n.role !== 'document' && area(n.bounds) > 0)
  const worded = nodes.filter((n) => !n.name && WORDED.has(n.role))
  const inside = new Map<SeenNode, SeenLine[]>()
  let free: SeenLine[] = []
  for (const line of lines) {
    const text = compact(line.text)
    if (!text || inList(line.bounds)) continue
    if (nodes.some((n) => holds(n.bounds, line.bounds) && [n.name, n.value ?? ''].some((s) => s && compact(s).includes(text)))) continue
    const owner = smallest(line.bounds, fields) ?? smallest(line.bounds, worded)
    if (owner) inside.set(owner, [...(inside.get(owner) ?? []), line])
    else free.push(line)
  }
  for (const [n, own] of inside) {
    if (!isField(n)) patch(n, { name: joined(own) })
    else if (!n.value) patch(n, { value: joined(own) })
  }

  // ── Boxes ──
  const controls = nodes.filter((n) => n.actions.length > 0 && !['window', 'pane', 'document', 'list', 'tree', 'group'].includes(n.role))
  const fresh = boxes.filter((b) => !inList(b.bounds) && !controls.some((n) => overlap(n.bounds, b.bounds) > 0.5 * Math.min(area(n.bounds), area(b.bounds))))
  const separate = fresh.filter((b) => !fresh.some((o) => o !== b && area(o.bounds) > area(b.bounds) && overlap(o.bounds, b.bounds) > 0.9 * area(b.bounds) && area(b.bounds) > 0.6 * area(o.bounds)))
  const ticks: SeenBox[] = []
  for (const box of separate) {
    const { width: w, height: h } = box.bounds
    if (separate.filter((o) => o !== box && holds(box.bounds, o.bounds)).length > 1) continue
    const own = free.filter((l) => holds(box.bounds, l.bounds))
    if (own.length > 2) continue
    if (own.length === 0) {
      if (w <= 26 && h <= 26 && w / h > 0.7 && w / h < 1.4) ticks.push(box)
      else if (w >= 2.2 * h && w >= 36 && h >= 14) add('edit', '', box.bounds, { value: '' })
      continue
    }
    free = free.filter((l) => !own.includes(l))
    const text = joined(own)
    const before = Math.min(...own.map((l) => l.bounds.x)) - box.bounds.x
    const after = right(box.bounds) - Math.max(...own.map((l) => right(l.bounds)))
    const aside = Math.min(before, after) <= Math.max(10, h * 0.7) && Math.max(before, after) > 2 * Math.min(before, after) + h
    if (aside || (parseAmount(text) && w >= 2 * h)) add('edit', '', box.bounds, { value: text })
    else add('button', text, box.bounds)
  }

  // ── Labels ──
  const told = nodes.filter((n) => n.role === 'text' && n.name).map((n) => ({ text: n.name, bounds: n.bounds }))
  const labels = [...free, ...told]
  const now = (n: SeenNode): SeenNode => ({ ...n, ...patches.get(n.elementId) })
  const forms = [...fields, ...added.filter((n) => n.role === 'edit')]
  const used = new Set<SeenLine>()
  const sameRow = (a: Rect, b: Rect) => Math.abs(middle(a).y - middle(b).y) < 0.6 * Math.max(Math.min(a.height, b.height), 12)
  const between = (from: number, to: number, row: Rect, but: SeenNode) => forms.some((f) => f !== but && sameRow(f.bounds, row) && f.bounds.x >= from - 2 && right(f.bounds) <= to + 2)
  const beside = (f: SeenNode, side: 'left' | 'right') =>
    labels
      .map((l) => ({ l, gap: side === 'left' ? f.bounds.x - right(l.bounds) : l.bounds.x - right(f.bounds) }))
      .filter(({ l, gap }) => gap >= -4 && gap < 320 && sameRow(l.bounds, f.bounds) && !(side === 'left' ? between(right(l.bounds), f.bounds.x, f.bounds, f) : between(right(f.bounds), l.bounds.x, f.bounds, f)))
      .sort((a, b) => a.gap - b.gap)
      .map(({ l }) => l)
  const above = (f: SeenNode) =>
    labels
      .map((l) => ({ l, gap: f.bounds.y - bottom(l.bounds) }))
      .filter(({ l, gap }) => gap >= -3 && gap < 1.4 * Math.max(12, l.bounds.height) && (Math.abs(l.bounds.x - f.bounds.x) < 14 || Math.abs(right(l.bounds) - right(f.bounds)) < 14 || Math.abs(middle(l.bounds).x - middle(f.bounds).x) < 14))
      .sort((a, b) => a.gap - b.gap)[0]?.l
  const nameless = forms.filter((f) => !f.name && !inList(f.bounds))
  const labelAt = (f: SeenNode, side: 'left' | 'right') => beside(f, side).find((l) => !isUnit(l.text) && compact(l.text))
  // All fields of a form have their labels on the same side; Arabic forms on the right.
  const count = (side: 'left' | 'right') => nameless.filter((f) => labelAt(f, side)).length
  const sides = count('right') > count('left') ? (['right', 'left'] as const) : (['left', 'right'] as const)
  for (const f of forms) {
    if (inList(f.bounds)) continue
    const unit = [...beside(f, 'right').slice(0, 1), ...beside(f, 'left').slice(0, 1)].find((l) => isUnit(l.text) && (l.bounds.x - right(f.bounds) < 40 || f.bounds.x - right(l.bounds) < 40))
    if (unit) used.add(unit)
    const top = above(f)
    const label = f.name ? undefined : labelAt(f, sides[0]) ?? (top && !isUnit(top.text) ? top : undefined) ?? labelAt(f, sides[1])
    if (label) used.add(label)
    const name = (f.name || label?.text || '').trim()
    const written = /[([]\s*([^)\]\s]{1,12})\s*[)\]]\s*:?$/.exec(name)?.[1]
    const about = { ...(name && !f.name && { name: name.replace(/\s*[:：*]+$/, '') }), ...((unit || (written && isUnit(written))) && { unit: unit?.text ?? written! }) }
    if (f.seen) Object.assign(f, about)
    else patch(f, about)
  }
  for (const box of ticks) {
    const label = labels.filter((l) => !used.has(l) && sameRow(l.bounds, box.bounds) && Math.min(Math.abs(l.bounds.x - right(box.bounds)), Math.abs(box.bounds.x - right(l.bounds))) < 1.6 * box.bounds.height).sort((a, b) => Math.abs(middle(a.bounds).x - middle(box.bounds).x) - Math.abs(middle(b.bounds).x - middle(box.bounds).x))[0]
    if (!label) continue
    used.add(label)
    add('checkbox', label.text, box.bounds)
  }
  for (const n of nodes.filter((n) => !n.name && TICKS.has(n.role) && !patches.get(n.elementId)?.name)) {
    const label = labels.find((l) => !used.has(l) && sameRow(l.bounds, n.bounds) && (overlap(l.bounds, n.bounds) > 0 || Math.abs(l.bounds.x - right(n.bounds)) < 24 || Math.abs(n.bounds.x - right(l.bounds)) < 24))
    if (label) { used.add(label); patch(n, { name: label.text }) }
  }
  for (const l of free) if (!used.has(l)) add('text', l.text, l.bounds)

  for (const n of added) n.elementId = idOf(n.role, n.name, n.bounds)
  added.sort((a, b) => (Math.abs(a.bounds.y - b.bounds.y) > 8 ? a.bounds.y - b.bounds.y : a.bounds.x - b.bounds.x))
  const renew = (n: SeenNode): SeenNode => ({ ...now(n), ...(n.children && { children: n.children.map(renew) }) })
  const result = renew(root)
  return added.length ? { ...result, children: [...(result.children ?? []), ...added] } : result
}

// ── Finding by name ──

/** One wrong letter in seven, which is what a text recogniser still gets wrong. */
function almost(a: string, b: string): boolean {
  const most = Math.floor(Math.max(a.length, b.length) / 7)
  if (most === 0 || Math.abs(a.length - b.length) > most) return false
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const next = [i]
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)))
    row = next
  }
  return row[b.length]! <= most
}

/** What the same field or button is called in programs of another language. */
const SAME = [['height', 'الارتفاع', 'hauteur', 'höhe'], ['width', 'العرض', 'largeur', 'breite'], ['depth', 'العمق', 'profondeur', 'tiefe'], ['thickness', 'السماكة', 'épaisseur'], ['length', 'الطول', 'longueur', 'länge'], ['name', 'الاسم', 'nom'], ['material', 'المادة', 'matériau'], ['quantity', 'الكمية', 'العدد', 'quantité'], ['ok', 'موافق', 'حسناً'], ['cancel', 'إلغاء الأمر', 'إلغاء', 'annuler', 'abbrechen'], ['apply', 'تطبيق', 'appliquer'], ['next', 'التالي', 'suivant'], ['back', 'السابق', 'رجوع'], ['yes', 'نعم'], ['no', 'لا'], ['save', 'حفظ'], ['close', 'إغلاق'], ['open', 'فتح'], ['search', 'بحث']]
/** A model repeats the line it read: Edit "Height", CheckBox "Keep proportions" off. */
const bare = (label: string): string => /^[\p{L} ]{3,20}\s*["«“]([^"»”]+)["»”](?: (?:on|off|= .*|\([^)]*\)))*$/u.exec(label.trim())?.[1] ?? label
function otherNames(label: string): string[] {
  const wanted = compact(label)
  return SAME.find((group) => group.some((name) => [compact(name), compact(name).replace(/^ال/, '')].includes(wanted)))?.filter((name) => compact(name) !== wanted) ?? []
}

/** The elements a visible label means, best first. More than one equally good hit with different names is a question. */
export function findByLabel(label: string, nodes: SeenNode[], action: string): { best: SeenNode | null; rivals: SeenNode[] } {
  const said = bare(label)
  let hit = findNamed(said, nodes, action)
  for (const name of hit.best ? [] : otherNames(said)) if ((hit = findNamed(name, nodes, action)).best) break
  return hit
}

function findNamed(label: string, nodes: SeenNode[], action: string): { best: SeenNode | null; rivals: SeenNode[] } {
  const wanted = compact(label)
  if (!wanted) return { best: null, rivals: [] }
  const wantedWords = fold(label).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const score = (n: SeenNode) => {
    const name = compact(n.name)
    if (!name || !n.enabled) return 0
    // "New" and "New..." can stand next to each other and do different things.
    if (name === wanted) return fold(n.name).trim() === fold(label).trim() ? 41 : 40
    if (almost(name, wanted)) return 30
    const own = fold(n.name).split(/[^\p{L}\p{N}]+/u)
    if (wantedWords.every((w) => own.includes(w))) return 20
    return wanted.length >= 4 && name.includes(wanted) ? 10 : 0
  }
  const fit = (n: SeenNode) => (action === 'setValue' ? (isField(n) ? 5 : 0) : n.actions.length > 0 && n.role !== 'text' ? 5 : n.actions.length > 0 ? 2 : 0)
  const hits = nodes.map((n) => ({ n, s: score(n), f: fit(n) })).filter((h) => h.s > 0).sort((a, b) => b.s - a.s || b.f - a.f)
  const best = hits[0]
  if (!best) return { best: null, rivals: [] }
  const rivals = hits.filter((h) => h.s === best.s && h.f === best.f && compact(h.n.name) !== compact(best.n.name)).map((h) => h.n)
  return { best: best.n, rivals: best.s <= 20 ? rivals : [] }
}
