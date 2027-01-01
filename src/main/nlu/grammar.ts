/**
 * Deterministic command grammar. It is deliberately strict: a clause is executable only when every one of its words is
 * understood. One unknown word ("قال لي المدير افتح كروم") makes the clause `unknown`, which the brain then handles.
 */
import type { InterruptKind } from '@shared/contracts'
import type { ToolName } from '@shared/tool-catalog'
import { KNOWN_APPS } from '../host/apps'
import * as L from './lexicon'
import { matchVerb, type Lemma, type Lexicon } from './lexicon'
import { answering, cabinetry, volume, endsInAnswer, isSize } from './desk'
import { beforeBuild, bringing, catalogQuestion, GAME, kindAt, finishesBuild, looseBuild, minecraft, onlyTalk, startsBringing, unrealBuilding } from './minecraft'
import { DESIGNED, modelling, sameThing } from './modelling'
import { nounForms, normalize, parseNumber, tokenize, type Token } from './normalize'
import { reword } from './reword'
import { bestName, soundsLike, type NameCandidate } from './sounds'

export type Domain = 'blender' | 'unreal' | 'minecraft' | 'design' | 'other' | null
/** Programs that make shelves and tables of their own: "ضيف رف" in front of one is meant for it, not for Blender. */
export const DESIGN_PROGRAM = /^(?:polyboard|opticut|acad\b|autocad|sketchup|revit|sldworks|solidworks|3ds ?max|maya\b|cinema 4d|zbrush)/i
export interface GrammarEnv {
  hasTool(name: string): boolean
  domain: Domain
  /** An object exists that "خليها" can refer to: its kind when known, true when not. */
  object: string | true | null
  /** "process — title" of the window in front. */
  front?: string | null
  /** Names of the installed programs, for names the recogniser spelled its own way. */
  programs?: () => readonly string[]
}

interface Span {
  start: number
  end: number
  /** Another clause has begun after this one, so its wording is settled. */
  closed: boolean
  /** What follows starts like a correction ("افتح كروم، لا ..."): wait for the whole sentence. */
  contested?: boolean
}
export type Command =
  /** `openEnded`: the next word may still belong to it (a program name nobody knows). */
  | { type: 'action'; tool: ToolName; args: Record<string, unknown>; lemma: Lemma; openEnded?: boolean }
  | { type: 'amend'; target: string; patch: Record<string, unknown>; tool: ToolName }
export type Item =
  | (Span & Extract<Command, { type: 'action' }> & { freeText: boolean })
  | (Span & Extract<Command, { type: 'amend' }>)
  | (Span & { type: 'interrupt'; interrupt: InterruptKind; instant: boolean })
  | (Span & { type: 'negated'; lemma: Lemma | null })
  | (Span & { type: 'unknown' })

interface Parsed { tokens: Token[]; items: Item[] }

type Look = { color?: string; material?: L.Material; roughness?: number }
const isEmpty = (o: object): boolean => Object.keys(o).length === 0
const FREE_TEXT: ReadonlySet<Lemma> = new Set(['search', 'type'])

/** Cursor over one clause. */
class Cur {
  constructor(readonly t: readonly Token[], public i: number, readonly end: number, readonly text: string) {}
  get tok(): Token | undefined { return this.i < this.end ? this.t[this.i] : undefined }
  get done(): boolean { return this.i >= this.end }
  peek<T>(lex: Lexicon<T>): L.Match<T> | null { return lex.match(this.t, this.i, this.end) }
  take<T>(lex: Lexicon<T>): L.Match<T> | null {
    const m = this.peek(lex)
    if (m) this.i += m.len
    return m
  }
  skip(...lexes: Lexicon<unknown>[]): void {
    for (let moved = true; moved && !this.done; ) {
      moved = false
      if (this.tok!.punct && this.tok!.n === ',') { this.i++; moved = true; continue }
      for (const lex of lexes) if (this.take(lex)) { moved = true; break }
    }
  }
  /** Original wording from here to the end of the clause. */
  rest(from = this.i, to = this.end): string {
    let b = to
    while (b > from && this.t[b - 1]!.punct) b--
    return b > from ? this.text.slice(this.t[from]!.start, this.t[b - 1]!.end) : ''
  }
  finish(): boolean {
    this.skip(L.TAIL)
    return this.done
  }
}

const isConjOnly = (t: Token | undefined): boolean => t?.n === 'و' || t?.n === 'ف'

// ───────────────────────────── Slots ─────────────────────────────

/** Colour, shade, material and finish words in any order. Stops at the first word that is none of them. */
function readLook(c: Cur): Look | null {
  const look: Look = {}
  let metallic: 'gold' | 'metal' | undefined
  for (;;) {
    const save = c.i
    c.skip(L.PREPOSITIONS, L.COLOR_WORD, L.TAIL)
    const color = c.take(L.COLORS)
    if (color) {
      const shade = c.take(L.SHADES)
      look.color = L.colorHex(color.value, shade?.value)
      metallic = L.colorMaterial(color.value)
      continue
    }
    const finish = c.take(L.FINISHES)
    if (finish) { look.roughness = finish.value; continue }
    const material = c.take(L.MATERIALS)
    if (material) { look.material = material.value; continue }
    c.i = save
    break
  }
  if (metallic && !look.material) look.material = metallic
  return isEmpty(look) ? null : look
}

/** "شوي", "وايد", "20 بالمية", "مرتين" → a factor around `base`. */
function readFactor(c: Cur, grow: boolean): number {
  const degree = c.take(L.DEGREE)
  if (degree) return degree.value === 'little' ? (grow ? 1.1 : 0.9) : grow ? 1.5 : 0.65
  const save = c.i
  c.skip(L.PREPOSITIONS)
  if (c.tok && /^(ب?مرتين|الضعف|للضعف|twice)$/.test(c.tok.n)) { c.i++; return grow ? 2 : 0.5 }
  if (c.tok && /^(ل?ل?نص|ل?ل?نصف|half)$/.test(c.tok.n) && !grow) { c.i++; return 0.5 }
  const num = parseNumber(c.t, c.i, c.end)
  if (num) {
    const after = c.t[c.i + num.len]
    if (after && c.i + num.len < c.end && /^(%|ب?ال?ميه|percent)$/.test(after.n) && num.value < 100) {
      c.i += num.len + 1
      return Number((grow ? 1 + num.value / 100 : 1 - num.value / 100).toFixed(3))
    }
    if (after && c.i + num.len < c.end && /^(مرات|اضعاف|times)$/.test(after.n)) {
      c.i += num.len + 1
      return grow ? num.value : Number((1 / num.value).toFixed(3))
    }
  }
  c.i = save
  return grow ? 1.25 : 0.8
}

function readLength(c: Cur): number | null {
  const two = c.take(L.TWO_METRES)
  let metres: number
  if (two) metres = 2
  else {
    const num = parseNumber(c.t, c.i, c.end)
    if (num) {
      const save = c.i
      c.i += num.len
      const unit = c.take(L.LENGTH_UNITS)
      if (!unit) { c.i = save; return null }
      metres = num.value * unit.value
    } else {
      const unit = c.take(L.LENGTH_UNITS)
      if (!unit || unit.value !== 1) return null
      metres = 1
    }
  }
  // "متر ونص"
  if (c.tok && /^و(نص|نصف|ربع)$/.test(c.tok.n)) metres += c.t[c.i++]!.n === 'وربع' ? 0.25 : 0.5
  return Number(metres.toFixed(3))
}

// ───────────────────────────── Verb handlers ─────────────────────────────

interface Ctx { env: GrammarEnv; domain: Domain; /** PolyBoard is in front, or was opened in this sentence. */ polyboard: boolean; /** The sentence has just put something into the cabinet: "وبعدين باب من قدام" needs no verb. */ cabinet: boolean; /** The program this sentence has opened so far. */ opened: string | null; object: string | true | null; pronoun: boolean; verb: boolean }
type Out = Command[] | null

const act = (lemma: Lemma, tool: ToolName, args: Record<string, unknown> = {}): Command => ({ type: 'action', tool, args, lemma })
const scene = (x: Ctx): boolean => x.domain === 'blender' || (x.object !== null && x.domain !== 'unreal' && x.domain !== 'minecraft' && x.domain !== 'design')

/** Words for things on the screen are never a misspelt program: "افتح الصورة" is not the Photos app. */
const COMMON: readonly Lexicon<unknown>[] = [L.FILE_WORD, L.FOLDER_WORD, L.WINDOW_WORD, L.PROJECT_WORD, L.SCENE_WORD, L.SITE_WORD, L.WEB_WORD, L.THINGS, L.PARTS, L.LIGHT_WORD, L.CAMERA_WORD, L.NEW_WORD, L.FOLDERS, L.SITES]

/** Every program LAMH knows by name, installed or not. */
export const NAMED_PROGRAMS: readonly NameCandidate[] = [...KNOWN_APPS, { name: 'TLauncher', aliases: ['تي لانشر', 'tea launcher', 't launcher'] }, { name: 'Minecraft Launcher', aliases: ['ماينكرافت لانشر'] }]

/** A program whose name was written the way it sounded: "Bully Board", "بليبارد". Takes the rest of the clause or nothing. */
function soundedApp(c: Cur, x: Ctx): string | null {
  if (!c.tok || c.tok.punct || COMMON.some((lex) => c.peek(lex))) return null
  const from = c.i
  while (c.tok && !c.tok.punct && !c.peek(L.TAIL) && c.i - from < 4) c.i++
  const match = bestName(c.rest(from, c.i), [...NAMED_PROGRAMS, ...(x.env.programs?.() ?? [])])
  if (match?.sure) return match.name
  c.i = from
  return null
}

const openApp = (name: string, x: Ctx, lemma: Lemma): Command => {
  if (name === 'Blender' && x.env.hasTool('blender.open')) return act(lemma, 'blender.open')
  if (/^Unreal( Engine)?$/.test(name) && x.env.hasTool('unreal.open')) return act(lemma, 'unreal.open')
  return act(lemma, 'app.open', { name })
}

/** "… على يوتيوب" behind the name of a browser. */
function onSite(c: Cur): string | null {
  const save = c.i
  const word = c.take(L.PREPOSITIONS)
  const site = c.peek(L.SITES)
  if (site && (word || site.prep)) { c.i += site.len; return site.value }
  c.i = save
  return null
}

function openTarget(c: Cur, x: Ctx, lemma: Lemma): Command | null {
  c.skip(L.APP_WORD, L.PREPOSITIONS, L.TAIL)
  const appProject = c.i
  if (c.take(L.PROJECT_WORD)) {
    const project = c.peek(L.NEW_WORD) ? null : c
    const unrealNamed = c.take(L.APPS)
    if (project && (unrealNamed?.value === 'Unreal' || (!unrealNamed && x.domain === 'unreal'))) {
      const from = c.i
      while (c.tok && !c.tok.punct && !c.peek(L.TAIL)) c.i++
      const name = c.rest(from, c.i)
      return act(lemma, 'unreal.open', name ? { project: name } : {})
    }
    c.i = appProject
    return null
  }
  // "افتح بورد" is half a name, not "with Word".
  const app = c.peek(L.APPS)?.prep === 'ب' && lemma === 'open' && !c.peek(L.APPS)!.def ? null : c.take(L.APPS)
  if (app) {
    // "افتح كروم على يوتيوب"
    const page = /Chrome|Edge|Firefox/.test(app.value) ? onSite(c) : null
    return page ? act(lemma, 'browser.open', { url: page }) : openApp(app.value, x, lemma)
  }
  const folderWord = c.take(L.FOLDER_WORD)
  const folder = c.take(L.FOLDERS)
  if (folder) return act(lemma, 'file.open', { path: folder.value })
  if (folderWord) {
    if (c.tok && /^[a-z]:\\/.test(c.tok.n)) return act(lemma, 'file.open', { path: c.t[c.i++]!.raw })
    return null
  }
  const siteWord = c.take(L.SITE_WORD)
  const site = c.take(L.SITES)
  if (site) {
    // "افتح جوجل على يوتيوب" and "افتح يوتيوب على جوجل": Google is the browser, the other one is the page.
    const from = c.i
    const browser = (c.skip(L.PREPOSITIONS), c.take(L.APPS)?.value)
    if (browser && /Chrome|Edge|Firefox/.test(browser)) return act(lemma, 'browser.open', { url: site.value })
    c.i = from
    const other = onSite(c)
    if (other) return act(lemma, 'browser.open', { url: /google\.com\/?$/.test(other) ? site.value : other })
    const save = c.i
    c.skip(L.PREPOSITIONS)
    if (!c.take(L.WEB_WORD)) c.i = save
    return act(lemma, 'browser.open', { url: site.value })
  }
  const t = c.tok
  if (!t || t.punct) return null
  if (/^https?:\/\//.test(t.n)) { c.i++; return act(lemma, 'browser.open', { url: t.raw }) }
  if (/^[a-z]:\\/.test(t.n)) { c.i++; return act(lemma, 'file.open', { path: t.raw }) }
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|net|org|io|dev|ai|app|jo|om|sa|ae|eg|edu|gov|me|co|tv)(\/|$)/.test(t.n)) { c.i++; return act(lemma, 'browser.open', { url: `https://${t.raw}` }) }
  if (!siteWord) {
    const sounded = soundedApp(c, x)
    if (sounded) return openApp(sounded, x, lemma)
  }
  // A product name we do not know, but written in Latin letters: the host's app search decides.
  if (!siteWord && lemma === 'open' && /^[a-z]/.test(t.n) && !t.n.includes('.')) {
    const from = c.i
    while (c.tok && /^[a-z0-9]/.test(c.tok.n) && !c.peek(L.TAIL)) c.i++
    return { ...act(lemma, 'app.open', { name: c.rest(from, c.i) }), openEnded: true } as Command
  }
  return null
}

function open(c: Cur, x: Ctx, lemma: Lemma): Out {
  const out: Command[] = []
  for (;;) {
    const cmd = openTarget(c, x, lemma)
    if (!cmd) return null
    out.push(cmd)
    if (c.finish()) return out
    // "افتح كروم وبلندر": only continue when the next word is joined with و.
    if (isConjOnly(c.tok)) c.i++
    else if (!c.tok?.n.startsWith('و') || !(c.peek(L.APPS)?.conj || c.peek(L.SITES)?.conj || c.peek(L.FOLDERS)?.conj)) return null
  }
}

const ALL = /^(?:كله|كلها|كلهم|الكل|كلشي|everything|all)$/
/** "سكره" is what this sentence has just opened, otherwise the window in front. */
function closeIt(c: Cur, x: Ctx): Out {
  const from = c.i
  c.skip(L.TAIL)
  const every = !!c.tok && ALL.test(c.tok.n)
  if (every) c.i++
  // "سكر كل البرامج", "سكر كل شي"
  else if (c.tok?.n === 'كل') { c.i++; if (c.tok && /^(?:شي|شيء|حاجه|اشي)$/.test(c.tok.n)) c.i++; else if (!c.take(L.APP_WORD) && !c.take(L.WINDOW_WORD) && !(c.tok && /^(?:ال)?(?:برامج|تطبيقات|نوافذ|شبابيك)$/.test(c.tok.n) && ++c.i)) { c.i = from; return null } return c.finish() ? [act('close', 'app.close', { name: 'all' })] : ((c.i = from), null) }
  else if (!x.pronoun) return null
  if (c.finish()) return [act('close', 'app.close', { name: every && !x.opened ? 'all' : x.opened ?? 'window' })]
  c.i = from
  return null
}

function close(c: Cur, x: Ctx): Out {
  const it = closeIt(c, x)
  if (it) return it
  const out: Command[] = []
  for (;;) {
    c.skip(L.APP_WORD, L.WINDOW_WORD, L.TAIL)
    const from = c.i
    // A page is closed by what it is called: "أغلق يوتيوب".
    const name = c.take(L.APPS)?.value ?? (c.take(L.SITES) || c.take(L.WEB_WORD) ? c.rest(from, c.i) : soundedApp(c, x))
    if (!name) return null
    out.push(act('close', 'app.close', { name }))
    if (c.finish()) return out
    if (isConjOnly(c.tok)) c.i++
    else if (!c.peek(L.APPS)?.conj) return null
  }
}

function newPath(c: Cur): string | null {
  // "اسمه X على سطح المكتب" | "على سطح المكتب اسمه X" | "X"
  let folder: string | null = null
  const readFolder = (): boolean => {
    const save = c.i
    c.skip(L.PREPOSITIONS)
    c.take(L.FOLDER_WORD)
    const f = c.take(L.FOLDERS)
    if (!f) { c.i = save; return false }
    folder = f.value
    return true
  }
  c.take(L.NEW_WORD)
  readFolder()
  c.take(L.NAMED_WORD)
  const from = c.i
  while (c.tok && !c.tok.punct && !(c.peek(L.PREPOSITIONS) && c.i > from) && !c.peek(L.TAIL)) c.i++
  const name = c.rest(from, c.i)
  if (!name || /[\\/:*?"<>|]/.test(name)) return null
  if (!folder) readFolder()
  return folder ? `${folder}/${name}` : null
}

function lighting(c: Cur, x: Ctx, lemma: Lemma): Out {
  c.skip(L.PREPOSITIONS, L.COLOR_WORD, L.TAIL)
  const mood = c.take(L.MOODS)
  if (!mood || !c.finish() || !scene(x)) return null
  return [x.object ? { type: 'amend', target: 'lighting', patch: { preset: mood.value }, tool: 'blender.lighting' } : act(lemma, 'blender.lighting', { preset: mood.value })]
}

function render(c: Cur, x: Ctx): Out {
  c.skip(L.PREPOSITIONS, L.TAIL)
  const quality = c.take(L.QUALITY)
  c.skip(L.PREPOSITIONS)
  const app = c.take(L.APPS)
  if (app && app.value !== 'Blender') return null
  if (!c.finish() || !(scene(x) || app)) return null
  return [act('render', 'blender.render', quality ? { quality: quality.value } : {})]
}

function camera(c: Cur, x: Ctx): Out {
  const angle = c.take(L.ANGLES)
  if (!c.finish() || !scene(x)) return null
  return [act('set', 'blender.camera', angle ? { angle: angle.value } : {})]
}

const TABLE_SIZE = [1.6, 0.9, 0.75] as const
const DIMENSION_KINDS: ReadonlySet<string> = new Set(['cube', 'sphere', 'cylinder', 'cone', 'plane', 'torus', 'monkey'])

function make(c: Cur, x: Ctx): Out {
  c.skip(L.TAIL)
  if (c.peek(L.FOLDER_WORD) && !c.peek(L.FILE_WORD)) {
    c.take(L.FOLDER_WORD)
    const path = newPath(c)
    return path && c.finish() ? [act('make', 'file.mkdir', { path })] : null
  }
  if (c.take(L.RENDER_WORD)) return render(c, x)
  if (c.take(L.LIGHT_WORD)) return lighting(c, x, 'make')
  if (c.take(L.CAMERA_WORD)) return camera(c, x)
  if (c.peek(L.PROJECT_WORD) || c.peek(L.SCENE_WORD)) {
    c.i++
    if (!c.take(L.NEW_WORD)) return null
    c.skip(L.PREPOSITIONS)
    const app = c.take(L.APPS)
    return c.finish() && (app ? app.value === 'Blender' : x.domain === 'blender') ? [act('make', 'blender.new')] : null
  }
  if (x.domain === 'unreal' || ((x.domain === 'minecraft' || x.domain === 'design') && !c.t.some((_, i) => L.APPS.match(c.t, i)?.value === 'Blender'))) return null
  c.skip(L.MODEL_WORD, L.TAIL)
  const thing = c.take(L.THINGS)
  if (!thing) return null
  const looks: { main: Look; second?: Look } = { main: {} }
  let shape: string | undefined
  let size: [number, number, number] | undefined
  let part: 'main' | 'second' = 'main'
  let topOnly = false
  for (;;) {
    c.skip(L.PREPOSITIONS, L.TAIL)
    if (c.done) break
    if (isConjOnly(c.tok)) { c.i++; continue }
    const dim = c.take(L.DIMENSIONS)
    if (dim) {
      const metres = readLength(c)
      if (metres === null) return null
      size ??= [...TABLE_SIZE]
      size[dim.value] = metres
      continue
    }
    const partWord = c.take(L.PARTS)
    if (partWord) {
      part = partWord.value === 'legs' || partWord.value === 'accent' ? 'second' : 'main'
      if (partWord.value === 'top') topOnly = true
      continue
    }
    const app = c.peek(L.APPS)
    if (app?.value === 'Blender') { c.i += app.len; continue }
    const shapeWord = thing.value.type === 'table' ? c.take(L.SHAPES) : null
    if (shapeWord) { shape = shapeWord.value; continue }
    const look = readLook(c)
    if (!look) return null
    if (part === 'main') Object.assign(looks.main, look)
    else looks.second = { ...looks.second, ...look }
  }
  const { main, second } = looks
  if (thing.value.type === 'table') {
    // A table "of wood" is wood throughout; a colour or material given to the legs then overrides only the legs.
    const inherit = topOnly ? {} : second?.material || second?.color ? (second.material ? {} : pick(main, 'material')) : main
    const legs = { ...inherit, ...second }
    return [act('make', 'blender.create_table', {
      ...(shape && { shape }), ...(size && { size }), ...(!isEmpty(main) && { top: main }), ...(!isEmpty(legs) && { legs })
    })]
  }
  if (thing.value.type === 'furniture') {
    if (size) return null
    return [act('make', 'blender.create_furniture', { kind: thing.value.kind, ...(!isEmpty(main) && { main }), ...(second && { accent: second }) })]
  }
  if (second || size || !DIMENSION_KINDS.has(thing.value.kind)) return null
  return [act('make', 'blender.add_object', { kind: thing.value.kind, ...main })]
}

const pick = (look: Look, key: keyof Look): Look => (look[key] === undefined ? {} : { [key]: look[key] })

/** The thing in the scene by its name: "الطاولة", "الصاروخ". */
function madeThing(c: Cur): string | null {
  const designed = c.peek(DESIGNED)
  const plain = c.peek(L.THINGS)
  if (designed && designed.len >= (plain?.len ?? 0)) { c.i += designed.len; return designed.value }
  if (!plain) return null
  c.i += plain.len
  return plain.value.type === 'table' ? 'table' : plain.value.kind
}

/** "خليها حمرا", "غير لون الأرجل للذهبي", "الأرجل سودا", "خلي السطح خشب والأرجل معدن", "خليها أكبر". */
function setLook(c: Cur, x: Ctx, lemma: Lemma): Out {
  c.skip(L.TAIL)
  if (c.take(L.LIGHT_WORD)) return lighting(c, x, lemma)
  if (c.take(L.RENDER_WORD)) return render(c, x)
  if (c.take(L.CAMERA_WORD)) return camera(c, x)
  if (c.peek(L.WINDOW_WORD)) {
    c.take(L.WINDOW_WORD)
    const cmp = c.take(L.COMPARE)
    return cmp && c.finish() ? [act(lemma, 'window.state', { state: cmp.value > 1 ? 'maximize' : 'restore' })] : null
  }
  if (!scene(x)) return null
  if ((x.pronoun || !x.verb) && c.peek(L.MOODS) && !c.peek(L.COLORS)) {
    const out = x.pronoun ? lighting(c, x, lemma) : null
    if (out) return out
  }
  const out: Command[] = []
  for (;;) {
    c.skip(L.TAIL, L.PREPOSITIONS)
    if (isConjOnly(c.tok)) c.i++
    c.skip(L.COLOR_WORD, L.SIZE_WORD, L.PREPOSITIONS)
    let target: string | null = null
    const part = c.take(L.PARTS)
    if (part) target = part.value
    else {
      const kind = madeThing(c)
      if (kind) {
        // Another thing that stands in the scene is meant by its name.
        target = typeof x.object === 'string' && !sameThing(x.object, kind) ? kind.replaceAll('_', ' ') : 'all'
      }
    }
    // "سطح الطاولة", "أرجل الكرسي": the owner adds nothing.
    if (part && part.value !== 'all') madeThing(c)
    if (!target && out.length) return null
    c.skip(L.COLOR_WORD, L.SIZE_WORD, L.PREPOSITIONS)
    const cmp = c.take(L.COMPARE)
    if (cmp) {
      out.push({ type: 'amend', target: target ?? 'all', patch: { scale: readFactor(c, cmp.value > 1) }, tool: 'blender.transform' })
    } else {
      const look = readLook(c)
      if (!look) return null
      out.push({ type: 'amend', target: target ?? 'all', patch: look, tool: 'blender.set_look' })
    }
    if (c.finish()) return out
    if (!isConjOnly(c.tok) && !c.peek(L.PARTS)) return null
  }
}

function resize(c: Cur, x: Ctx, lemma: Lemma): Out {
  c.skip(L.TAIL)
  if (c.take(L.WINDOW_WORD)) {
    const app = c.take(L.APPS)
    if (!c.finish()) return null
    return [act(lemma, 'window.state', { ...(app && { name: app.value }), state: lemma === 'grow' ? 'maximize' : 'minimize' })]
  }
  if (!scene(x) || x.object === null) return null
  c.skip(L.SIZE_WORD, L.PREPOSITIONS)
  const part = c.take(L.PARTS)
  const kind = part ? null : madeThing(c)
  if (!part && !kind && !x.pronoun && c.t[c.i - 1] && !/(ها|ه)$/.test(c.t[c.i - 1]!.n)) return null
  const scale = lemma === 'double' ? 2 : lemma === 'halve' ? 0.5 : readFactor(c, lemma === 'grow')
  return c.finish() ? [{ type: 'amend', target: part?.value ?? (kind && typeof x.object === 'string' && !sameThing(x.object, kind) ? kind.replaceAll('_', ' ') : 'all'), patch: { scale }, tool: 'blender.transform' }] : null
}

function objectTarget(c: Cur, x: Ctx): string | null {
  c.skip(L.TAIL)
  const part = c.take(L.PARTS)
  if (part) return part.value
  if (madeThing(c)) return 'all'
  return x.pronoun ? 'all' : null
}

function rotate(c: Cur, x: Ctx): Out {
  if (!scene(x) || x.object === null) return null
  const target = objectTarget(c, x)
  c.skip(L.PREPOSITIONS)
  const num = parseNumber(c.t, c.i, c.end)
  if (!target || !num) return null
  c.i += num.len
  if (c.tok && /^(درجه|درجات|degrees?)$/.test(c.tok.n)) c.i++
  return c.finish() ? [{ type: 'amend', target, patch: { rotate: [0, 0, num.value] }, tool: 'blender.transform' }] : null
}

function move(c: Cur, x: Ctx, verb: string): Out {
  if (!scene(x) || x.object === null) return null
  const target = objectTarget(c, x)
  if (!target) return null
  let axis: [number, number, number] | null = /رفع/.test(verb) ? [0, 0, 1] : /نزل/.test(verb) ? [0, 0, -1] : null
  let metres: number | null = null
  while (!c.done) {
    c.skip(L.PREPOSITIONS, L.TAIL)
    const w = c.tok ? nounForms(c.tok.n).at(-1)!.stem : ''
    const dir = /^(يمين|right)$/.test(w) ? [1, 0, 0] : /^(يسار|شمال|left)$/.test(w) ? [-1, 0, 0] : /^(فوق|up)$/.test(w) ? [0, 0, 1] : /^(تحت|down)$/.test(w) ? [0, 0, -1] : null
    if (dir) { axis = dir as [number, number, number]; c.i++; continue }
    const len = readLength(c)
    if (len === null) break
    metres = len
  }
  if (!axis || !c.finish()) return null
  const by = metres ?? 0.5
  return [{ type: 'amend', target, patch: { move: axis.map((v) => v * by || 0) }, tool: 'blender.transform' }]
}

function search(c: Cur): Out {
  c.skip(L.TAIL)
  let site: 'google' | 'youtube' | undefined
  let onPc = false
  const place = (): boolean => {
    const save = c.i
    const prep = c.take(L.PREPOSITIONS)
    const s = c.peek(L.SITES)
    if (s && (prep || s.prep) && /google|youtube/.test(s.value)) { c.i += s.len; site = s.value.includes('youtube') ? 'youtube' : 'google'; return true }
    const pc = c.peek(L.PC_WORD)
    if (pc && (prep || pc.prep)) { c.i += pc.len; onPc = true; return true }
    const web = c.peek(L.WEB_WORD)
    if (web && (prep || web.prep)) { c.i += web.len; return true }
    c.i = save
    return false
  }
  place()
  c.skip(L.PREPOSITIONS)
  const file = c.take(L.FILE_WORD)
  let to = c.end
  while (to > c.i && c.t[to - 1]!.punct) to--
  const from = c.i
  // The place may also come last: "ابحث عن طاولات في يوتيوب".
  for (let k = Math.max(from + 1, to - 3); k < to; k++) {
    c.i = k
    if (place() && c.i >= to) { to = k; break }
  }
  // "ابحث عن كوب شاي أصممه": what it is for is not what is looked for.
  while (to > from + 1 && /^(?:عشان|علشان|حتي|لكي|كي)?$|^(?:ل|عشان)?[انت](?:صمم|عمل|سوي|بني|رسم|ساوي)(?:ه|ها|لي)$/.test(c.t[to - 1]!.n)) to--
  const query = c.rest(from, to)
  c.i = c.end
  // "ابحث عنه" looks for what was spoken of before, which the conversation knows.
  if (!query || (to - from === 1 && /^(?:عن|علي|الي)?(?:ه|ها|هم|هو|هي|هاي|هاد|هذا|هذه|هاذا|هادا)$/.test(c.t[from]!.n))) return null
  if (file || onPc) return [act('search', 'file.search', { query })]
  return [act('search', 'browser.search', { query, ...(site && { site }) })]
}

/** "شغل أغنية فيروز على يوتيوب": what is to be opened there has to be found first. */
function findOn(c: Cur): Out {
  let to = c.end
  while (to > c.i && c.t[to - 1]!.punct) to--
  const from = c.i
  for (let k = from + 1; k < to; k++) {
    c.i = k
    const site = onSite(c)
    if (!site || c.i < to || !/youtube/.test(site)) continue
    c.i = c.end
    return [act('search', 'browser.search', { query: c.rest(from, k), site: 'youtube' })]
  }
  c.i = from
  return null
}

function type(c: Cur): Out {
  const save = c.i
  if (c.tok && /^(كلمه|جمله|النص|نص)$/.test(c.tok.n)) c.i++
  // "اكتب لي قصيدة" asks for authorship, not for typing.
  else if (c.tok && /^(لي|لنا)$/.test(c.tok.n)) return null
  // "اكتب في الشات مرحبا": the place is not part of the words.
  const place = /^(?:في|ب|على|علي)$/.test(c.tok?.n ?? '') ? 1 : 0
  if (/^(?:ب)?(?:ال)?(?:شات|دردشه|محادثه|chat)$/.test(c.t[c.i + place]?.n ?? '') && c.i + place + 1 < c.end) c.i += place + 1
  if (c.peek(L.GENRE)) return null
  if (c.done) c.i = save
  const text = c.rest()
  c.i = c.end
  return text ? [act('type', 'input.type', { text })] : null
}

const MODIFIERS = new Set(['ctrl', 'alt', 'shift'])
function press(c: Cur): Out {
  if (c.tok && /^(على|ع|مفتاح|زر)$/.test(c.tok.n)) c.i++
  if (c.tok && /^(مفتاح|زر)$/.test(c.tok.n)) c.i++
  const keys: string[] = []
  while (!c.done && !c.peek(L.TAIL)) {
    const key = c.take(L.KEYS)
    if (!key) return null
    keys.push(key.value)
  }
  const last = keys.at(-1)
  // A lone letter or modifier is too easily a mis-heard word.
  if (!last || MODIFIERS.has(last) || (keys.length === 1 && last.length === 1) || !keys.slice(0, -1).every((k) => MODIFIERS.has(k))) return null
  return c.finish() ? [act('press', 'input.hotkey', { keys })] : null
}

function save(c: Cur, x: Ctx): Out {
  c.skip(L.TAIL)
  c.take(L.SAVE_OBJECT)
  if (!c.finish()) return null
  return [scene(x) && x.domain !== 'other' ? act('save', 'blender.save') : act('save', 'input.hotkey', { keys: ['ctrl', 's'] })]
}

function trash(c: Cur): Out {
  c.skip(L.TAIL)
  if (!c.take(L.FILE_WORD)) c.take(L.FOLDER_WORD)
  const t = c.tok
  if (!t || t.punct) return null
  if (/^[a-z]:\\/.test(t.n)) {
    c.i++
    return c.finish() ? [act('delete', 'file.trash', { path: t.raw })] : null
  }
  // A bare name is not enough to delete something: the folder must be said too.
  if (!/\.[a-z0-9]{1,5}$/.test(t.n)) return null
  c.i++
  c.skip(L.PREPOSITIONS)
  c.take(L.FOLDER_WORD)
  const folder = c.take(L.FOLDERS)
  return folder && c.finish() ? [act('delete', 'file.trash', { path: `${folder.value}/${t.raw}` })] : null
}

const hotkey = (lemma: Lemma, ...keys: string[]) => (c: Cur): Out => {
  c.take(L.SAVE_OBJECT)
  return c.finish() ? [act(lemma, 'input.hotkey', { keys })] : null
}

function scroll(c: Cur, down: boolean): Out {
  c.skip(L.PREPOSITIONS)
  if (!c.tok || !(down ? /^(ل?تحت|down|لاسفل|اسفل)$/ : /^(ل?فوق|up|لاعلي|اعلي)$/).test(c.tok.n)) return null
  c.i++
  const degree = c.take(L.DEGREE)
  const amount = degree?.value === 'little' ? 2 : degree?.value === 'much' ? 12 : 5
  return c.finish() ? [act('scrollDown', 'input.scroll', { amount: down ? amount : -amount })] : null
}

function handle(lemma: Lemma, c: Cur, x: Ctx): Out {
  switch (lemma) {
    case 'open': {
      const from = c.i
      const opened = open(c, x, lemma)
      if (opened) return opened
      c.i = from
      return findOn(c)
    }
    case 'go': return open(c, x, lemma)
    case 'close': return close(c, x)
    case 'make': return make(c, x)
    case 'set': case 'change': return setLook(c, x, lemma)
    case 'grow': case 'shrink': case 'double': case 'halve': return resize(c, x, lemma)
    case 'move': return move(c, x, c.t[c.i - 1]!.n)
    case 'rotate': return rotate(c, x)
    case 'search': return search(c)
    case 'type': return type(c)
    case 'press': return press(c)
    case 'save': return save(c, x)
    case 'copy': return hotkey('copy', 'ctrl', 'c')(c)
    case 'paste': return hotkey('paste', 'ctrl', 'v')(c)
    case 'cut': return hotkey('cut', 'ctrl', 'x')(c)
    case 'scrollDown': return scroll(c, true)
    case 'scrollUp': return scroll(c, false)
    case 'render': return render(c, x)
    case 'export': {
      c.skip(L.PREPOSITIONS, L.TAIL)
      c.take(L.SAVE_OBJECT)
      c.skip(L.PREPOSITIONS)
      const format = c.take(L.FORMATS)
      return format && c.finish() && scene(x) ? [act('export', 'blender.export', { format: format.value })] : null
    }
    case 'delete': {
      const at = c.i
      const file = trash(c)
      if (file || !scene(x) || !x.env.hasTool('blender.remove')) return file
      // "احذف الكاسة", "شيلها": the thing itself; of its parts the brain decides.
      c.i = at
      c.skip(L.TAIL)
      const kind = madeThing(c)
      if (!c.finish() || !(kind || x.pronoun)) return null
      return [act('delete', 'blender.remove', { target: !kind ? 'last' : (typeof x.object === 'string' && sameThing(x.object, kind) ? x.object : kind).replaceAll('_', ' ') })]
    }
    default: return null
  }
}

// ───────────────────────────── Clauses ─────────────────────────────

interface Head {
  i: number
  lemma: Lemma | null
  pronoun: boolean
  person: 'imperative' | 'present' | null
  negated: boolean
  /** "لا، ..." or "قصدي ...": replaces what was said before. */
  correction: boolean
  want: boolean
  polite: boolean
  question: boolean
}

const BUILD = { lemma: 'make', pronoun: false, person: 'imperative' } as const
function readHead(t: readonly Token[], from: number, end: number): Head {
  const h: Head = { i: from, lemma: null, pronoun: false, person: null, negated: false, correction: false, want: false, polite: false, question: false }
  for (;;) {
    const tok = t[h.i]
    if (h.i >= end || !tok) return h
    if (tok.punct || isConjOnly(tok)) { h.i++; continue }
    const replace = L.REPLACE.match(t, h.i, end)
    if (replace) { h.correction = true; h.i += replace.len; continue }
    const verb = matchVerb(tok)
    if (verb && verb.lemma !== 'go') break
    // "ابنِ لي صاروخاً": without its vowel the verb looks like "son".
    if (tok.n === 'ابن' && h.i + 1 < end && (/^(?:لي|لنا)$/.test(t[h.i + 1]!.n) || DESIGNED.match(t, h.i + 1, end) || L.THINGS.match(t, h.i + 1, end))) break
    // "روح افتح", "go open": a light verb in front of the real one.
    if (verb?.lemma === 'go') {
      if (h.i + 1 < end && matchVerb(t[h.i + 1])) { h.i++; continue }
      break
    }
    const preface = L.PREFACE.match(t, h.i, end)
    const negation = L.NEGATION.match(t, h.i, end)
    if (negation && (!preface || negation.len > preface.len)) {
      const next = h.i + negation.len
      const word = t[next]
      const nextVerb = matchVerb(word)
      const plainNo = tok.n === 'لا' || tok.n === 'ولا'
      // "لا تفتح" forbids; "لا، افتح" and "لا خلي" correct. The imperative cannot be negated, so the verb form decides.
      if (plainNo && (word?.n === 'لا' || word?.punct || (nextVerb?.person === 'imperative' && !word!.raw.startsWith('أ')))) {
        h.correction = true
        h.i = next
        continue
      }
      h.negated = true
      for (let k = next; k < Math.min(end, next + 4); k++) {
        const v = matchVerb(t[k])
        if (v) { h.lemma = v.lemma; break }
      }
      return h
    }
    if (preface) {
      if (preface.value === 'want') h.want = true
      if (preface.value === 'polite') h.polite = true
      h.i += preface.len
      continue
    }
    // Fused negation: "متفتحش", "لاتفتح".
    const fused = /^(?:لا|ما|م)([تبن].{2,}?)(ش?)$/.exec(tok.n)
    if (fused && (fused[2] || !tok.n.startsWith('م') || tok.n.startsWith('ما'))) {
      const v = matchVerb({ ...tok, n: fused[1]! })
      if (v?.person === 'present') { h.negated = true; h.lemma = v.lemma; return h }
    }
    if (L.QUESTION.match(t, h.i, end)) { h.question = true; return h }
    return h
  }
  const verb = matchVerb(t[h.i]) ?? BUILD
  h.lemma = verb.lemma
  h.pronoun = verb.pronoun
  h.person = verb.person
  // "دور على X" searches, "دورها" rotates.
  if (verb.lemma === 'rotate' && !verb.pronoun) {
    let k = h.i + 1
    if (t[k]?.n === 'لي') k++
    if (/^(علي|عن|ع)$/.test(t[k]?.n ?? '')) h.lemma = 'search'
  } else if (verb.lemma === 'rotate' && /لي$/.test(t[h.i]!.n)) h.lemma = 'search'
  return h
}

const REFERS_TO_SELF = /^[أ]/
const SOUNDED_VERBS: readonly [Lemma, string[]][] = [['open', ['افتح', 'فتح', 'شغل', 'شغلي']], ['close', ['سكر', 'سكري', 'اغلق', 'اغلط', 'اغلت', 'اقلق', 'قفل']]]

/** "ساكل بلندر": the verb was misheard, but it sounds like one and a program name follows, and nothing else. */
function soundedVerb(t: readonly Token[], from: number, end: number, text: string, x: Ctx): Out {
  const heard = t[from]!
  let i = from + 1
  while (i < end && t[i]!.n === heard.n) i++
  if (heard.punct || heard.quoted || i >= end || normalize(heard.n).length < 3 || !(L.APPS.match(t, i, end) || L.APP_WORD.match(t, i, end))) return null
  for (const [lemma, forms] of SOUNDED_VERBS) if (forms.some((f) => soundsLike(f, heard.n) >= 0.72)) return handle(lemma, new Cur(t, i, end, text), x)
  return null
}

function parseClause(t: readonly Token[], from: number, end: number, asked: boolean, text: string, x: Omit<Ctx, 'pronoun' | 'verb'>, previous: Lemma | null): { kind: 'commands'; commands: Command[]; correction: boolean } | { kind: 'negated'; lemma: Lemma | null } | { kind: 'empty' } | { kind: 'unknown' } {
  const h = readHead(t, from, end)
  // "لا تحفظ" answers the question whether to save; after "احفظ" in the same breath it takes that back.
  if (h.negated && h.lemma === 'save' && previous !== 'save' && x.env.hasTool('ui.answer') && answering([...t.slice(0, h.i), { ...t[h.i]!, n: 'press' }, ...t.slice(h.i)], h.i, end + 1, false)) return { kind: 'commands', commands: [act('press', 'ui.answer', { answer: 'dont_save' })], correction: false }
  if (h.negated) return { kind: 'negated', lemma: h.lemma }
  const catalog = x.env.hasTool('minecraft.catalog') ? catalogQuestion(t, from, end, x.domain === 'minecraft', x.domain === 'blender' || x.domain === 'unreal' || x.domain === 'design' || !!x.polyboard) : null
  if (catalog) return { kind: 'commands', commands: [{ ...act(catalog.lemma, catalog.tool, catalog.args), openEnded: true } as Command], correction: false }
  if (h.question) return { kind: 'unknown' }
  if (h.i >= end) return h.correction ? { kind: 'negated', lemma: null } : { kind: 'empty' }
  if (asked && !h.polite && (h.person !== 'present' || REFERS_TO_SELF.test(t[h.i]!.raw))) return { kind: 'unknown' }
  const ctx: Ctx = { ...x, pronoun: h.pronoun, verb: h.lemma !== null }
  const cur = (i: number) => new Cur(t, i, end, text)
  const head = h.lemma || !h.correction ? h : { ...h, lemma: previous }
  const first = h.lemma ? h.i + 1 : h.i
  let commands: Out = (minecraft(t, first, end, head, text, x.domain === 'minecraft') ?? unrealBuilding(t, first, end, head, text, x.domain === 'unreal') ?? bringing(t, h.lemma ? h.i : first, end, x.domain === 'blender' || x.object !== null))?.map(({ tool, args, lemma, openEnded }) => ({ ...act(lemma, tool, args), ...(openEnded && { openEnded }) }) as Command) ?? null
  const own = commands ? null : answering(t, h.i, end, from === h.i && !previous) ?? volume(t, from, end) ?? (x.polyboard ? cabinetry(t, h.i, end, h.want, x.cabinet) : null) ?? modelling(t, first, end, h.lemma, h.want, x.domain === 'blender', x.domain === 'blender' || x.domain === null || x.domain === 'other')
  if (own?.every((k) => x.env.hasTool(k.tool))) commands = own.map(({ tool, args, lemma, ...more }) => ({ ...act(lemma, tool, args), ...more }) as Command)
  if (commands) { /* said to the game, to a dialog or to the program in front */ }
  else if (h.lemma) commands = handle(h.lemma, cur(h.i + 1), ctx)
  else {
    // "ارجع لكروم" is navigation; bare "ارجع" was already taken as an interrupt.
    if (/^(ارجع|ارجعي)$/.test(t[h.i]!.n)) commands = open(cur(h.i + 1), ctx, 'go')
    if (!commands && h.correction && previous) commands = handle(previous, cur(h.i), ctx)
    if (!commands) commands = setLook(cur(h.i), ctx, 'set') ?? soundedVerb(t, h.i, end, text, ctx)
  }
  if (!commands || !commands.every((k) => x.env.hasTool(k.tool))) {
    const answer = x.env.hasTool('ui.answer') ? endsInAnswer(t, from, end) : null
    return answer ? { kind: 'commands', commands: answer.commands.map((k) => act(k.lemma, k.tool, k.args)), correction: false } : { kind: 'unknown' }
  }
  return { kind: 'commands', commands, correction: h.correction }
}

/** Does a new clause begin at i? */
function startsClause(t: readonly Token[], i: number, end: number): boolean {
  while (i < end && (t[i]!.punct || isConjOnly(t[i]))) i++
  if (i >= end || t[i]!.quoted) return false
  const next = L.NEXT.match(t, i, end)
  if (next && i + next.len < end) return startsClause(t, i + next.len, end)
  if (startsBringing(t, i, end) || matchVerb(t[i]) || L.INTERRUPTS.match(t, i, end) || L.REPLACE.match(t, i, end) || L.QUESTION.match(t, i, end)) return true
  if (L.NEGATION.match(t, i, end)) return true
  const preface = L.PREFACE.match(t, i, end)
  return preface ? i + preface.len >= end || startsClause(t, i + preface.len, end) : false
}

const STOPS: ReadonlySet<InterruptKind> = new Set(['stop', 'pause', 'cancel', 'takeover'])

const PRESSES = /^(?:و|ف)?(?:كبس|اكبس|اكبسلي|تكبس|اضغط|اضغطلي|تضغط|انقر|تنقر|دوس|تدوس|press|click|hit)$/
/** "اضغط على Cancel" names a button. Without "على" only the soft word is one: "اضغط... وقف!" still stops everything. */
function namesButton(t: readonly Token[], i: number, kind: InterruptKind): boolean {
  let k = i - 1
  while (k >= 0 && /^(?:علي|ع|زر|الزر|كبسه|on|the|button)$/.test(t[k]!.n)) k--
  return k >= 0 && PRESSES.test(t[k]!.n) && (k < i - 1 || kind === 'cancel')
}

/** Interrupt phrase at i, when what follows it leaves it an interrupt. Returns the index after it. */
function readInterrupt(t: readonly Token[], i: number, end: number): { word: L.InterruptWord; next: number } | null {
  let at = i
  let m = L.INTERRUPTS.match(t, at, end)
  for (;;) {
    while (at < end && (t[at]!.punct || isConjOnly(t[at]))) at++
    m = L.INTERRUPTS.match(t, at, end)
    if (m) {
      let k = at + m.len
      let word = m.value
      // Swallow "وقف وقف", "لحظة لحظة شوي".
      for (;;) {
        if (k >= end || t[k]!.punct) return t[k]?.n === '?' ? null : { word, next: k }
        const again = L.INTERRUPTS.match(t, k, end)
        if (again && again.value.kind === word.kind) { word = again.value.instant ? again.value : word; k += again.len; continue }
        const tail = L.INTERRUPT_TAIL.match(t, k, end)
        if (tail) { k += tail.len; continue }
        break
      }
      const other = L.INTERRUPTS.match(t, k, end)
      // "خلاص افتح كروم", "بس خلي الأرجل سودا": the soft words are only an opening here.
      if (word.instant && (other || startsClause(t, k, end))) return { word, next: k }
      if (!word.instant && other?.value.instant) return { word: other.value, next: k + other.len }
    }
    const skip = L.PREFACE.match(t, at, end)
    const no = !skip && t[at]?.n === 'لا' ? 1 : 0
    // "لا توقف" means "don't stop", while "لا، توقف" and "لا وقف" mean stop.
    if (no && !t[at + 1]?.punct && /^ت/.test(t[at + 1]?.n ?? '')) return null
    if ((!skip && !no) || at >= end) return null
    at += skip?.len ?? no
  }
}

export function parse(text: string, env: GrammarEnv): Parsed {
  const t = reword(tokenize(text), env.domain === 'minecraft')
  const items: Item[] = []
  let domain = env.domain
  let object = env.object
  let opened = null as string | null
  let cabinet = false
  let polyboard = /^polyboard/i.test(env.front ?? '')
  let previous: Lemma | null = null
  /** "لا،" or "مش هيك،" on its own: the next clause is the correction. */
  let correcting = false
  let p = 0
  while (p < t.length) {
    if (t[p]!.punct || (isConjOnly(t[p]) && p + 1 < t.length)) { p++; continue }
    let hard = p
    while (hard < t.length && !/^[.;?!:\n]$/.test(t[hard]!.n)) hard++
    const asked = t[hard]?.n === '?'
    const words = domain === 'minecraft' ? beforeBuild(t, p, hard) : hard
    const interrupt = t[p]!.quoted || (domain === 'minecraft' && finishesBuild(t, p, hard)) ? null : readInterrupt(t, p, words)
    if (interrupt && !namesButton(t, p, interrupt.word.kind) && !(asked && interrupt.next >= words) && (words === hard || STOPS.has(interrupt.word.kind))) {
      items.push({ type: 'interrupt', interrupt: interrupt.word.kind, instant: interrupt.word.instant, start: t[p]!.start, end: t[interrupt.next - 1]!.end, closed: interrupt.next < t.length })
      p = interrupt.next === words ? hard : interrupt.next
      if (STOPS.has(interrupt.word.kind)) previous = null
      continue
    }
    const base: Omit<Ctx, 'pronoun' | 'verb'> = { env, domain, object, opened, polyboard, cabinet }
    // A question is asked as a whole: "شو القلاع اللي بتعرف | تبنيها" is not two sentences.
    const wholeQuestion = env.hasTool('minecraft.catalog') && catalogQuestion(t, p, hard, domain === 'minecraft', domain === 'blender' || domain === 'unreal' || domain === 'design' || polyboard) !== null
    const run = (end: number) => parseClause(t, p, end, asked && end === hard, text, base, previous)
    const gaming = domain === 'minecraft' || t.some((_, i) => GAME.match(t, i, hard))
    const free = FREE_TEXT.has(readHead(t, p, hard).lemma ?? 'open')
    const making = readHead(t, p, hard).lemma === 'make'
    let end = hard
    for (let j = p + 1; j < hard && !wholeQuestion; j++) {
      const tok = t[j]!
      if (tok.quoted) continue
      const then = gaming ? L.NEXT.match(t, j, hard) : null
      if (then && parseClause(t, j + then.len, hard, false, text, base, previous).kind === 'commands') { end = j; break }
      // "وردة", "طاحونة ماء": the name of something to build is no verb and no "not".
      const name = (gaming ? kindAt(t, j, hard) : 0) || (making ? DESIGNED.match(t, j, hard)?.len ?? 0 : 0)
      if (name) { j += name - 1; continue }
      if (tok.punct) {
        if (startsClause(t, j + 1, hard)) { end = j; break }
        continue
      }
      const next = L.NEXT.match(t, j, hard)
      if (next && startsClause(t, j + next.len, hard)) { end = j; break }
      const verb = matchVerb(tok)
      if (verb?.conj || startsBringing(t, j, hard)) { end = j; break }
      if (/^و(لا|بدون|بلاش)$/.test(tok.n)) { end = j; break }
      if (free) continue
      if (polyboard && isSize(tok)) {
        // "سوي خزانة ارتفاع 200" and "جرار عمقه 35" are one order; other sizes go into the dialog that has just been opened.
        if ([2, 3, 4].some((n) => j + n <= hard && run(j + n).kind === 'commands')) continue
        if (run(j).kind === 'commands') { end = j; break }
      }
      const stop = L.INTERRUPTS.match(t, j, hard)
      if (stop?.value.instant && STOPS.has(stop.value.kind) && readInterrupt(t, j, hard) && !mentioned(t, p, j, stop.value.kind)) { end = j; break }
      if (verb || L.REPLACE.match(t, j, hard) || tok.n === 'لا' || L.NEGATION.match(t, j, hard)) {
        if (run(j).kind === 'commands') { end = j; break }
      }
    }
    const result = run(end)
    let after = end
    while (after < t.length && (t[after]!.punct || isConjOnly(t[after]))) after++
    const contested = after < t.length && (/^(لا|ولا|no)$/.test(t[after]!.n) || !!L.NEGATION.match(t, after) || !!L.REPLACE.match(t, after))
    const span = { start: t[p]!.start, end: t[end - 1]!.end, closed: after < t.length && !contested, contested }
    const corrects = correcting
    correcting = result.kind === 'negated' && result.lemma === null
    if (result.kind === 'unknown') items.push({ ...span, type: 'unknown' })
    else if (result.kind === 'negated') items.push({ ...span, type: 'negated', lemma: result.lemma })
    else if (result.kind === 'commands') {
      if ((result.correction || corrects) && previous) dropLast(items, result.commands)
      for (const command of result.commands) {
        if (command.type === 'action') {
          previous = command.lemma
          items.push({ ...span, ...command, freeText: FREE_TEXT.has(command.lemma) || command.openEnded === true })
          const program: string | null = command.tool === 'app.open' ? String(command.args.name) : command.tool === 'blender.open' ? 'Blender' : command.tool === 'unreal.open' ? 'Unreal Engine' : null
          cabinet = command.tool.startsWith('polyboard.')
          if (program) { opened = program; polyboard = /^polyboard/i.test(program) }
          if (command.tool.startsWith('blender.')) domain = 'blender'
          else if (command.tool.startsWith('unreal.')) domain = 'unreal'
          else if (command.tool.startsWith('minecraft.')) domain = 'minecraft'
          else if (command.tool === 'app.open' && DESIGN_PROGRAM.test(String(command.args.name))) domain = 'design'
          if (command.lemma === 'make' && /create_|add_object|\.make$/.test(command.tool)) object = createdKind(command) ?? object
        } else items.push({ ...span, ...command })
      }
    }
    p = end
  }
  return { tokens: t, items: dedupe(onlyWholeResume(inMinecraft(t, items, env))) }
}

/**
 * In the game "build" means one thing. Where the strict reading left words over, what is known is built by commands at once
 * instead of being thought about; other requests in the same sentence keep their place.
 */
function inMinecraft(t: readonly Token[], parsed: Item[], env: GrammarEnv): Item[] {
  // "غيّر الستايل، ابنيه قدامي": changing it is building it.
  const items = parsed.filter((k, i) => !(k.type === 'action' && k.tool === 'minecraft.build' && k.args.again && parsed.slice(0, i).some((p) => p.type === 'action' && /^minecraft\.(?:build|change)$/.test(p.tool))))
  const named = t.some((_, i) => GAME.match(t, i))
  if (!items.some((k) => k.type === 'unknown') || !(env.domain === 'minecraft' || named) || !env.hasTool('minecraft.build')) return items
  const out = items.flatMap((item): Item[] => {
    if (item.type !== 'unknown') return [item]
    const from = t.findIndex((w) => w.start >= item.start)
    const past = t.findIndex((w) => w.start >= item.end)
    const built = looseBuild(t, from, past < 0 ? t.length : past)
    return built ? built.map(({ tool, args, lemma }) => ({ start: item.start, end: item.end, closed: item.closed, contested: item.contested, ...act(lemma, tool, args), freeText: true }) as Item) : [item]
  })
  if (!out.some((k) => k.type === 'action' && k.tool === 'minecraft.build')) return out
  return out.filter((k) => k.type !== 'unknown' || !onlyTalk(t, t.findIndex((w) => w.start >= k.start), t.findLastIndex((w) => w.end <= k.end) + 1))
}

export function createdKind(command: { tool: string; args: Record<string, unknown> }): string | null {
  if (command.tool === 'blender.create_table') return 'table'
  if (command.tool === 'blender.make') return String(command.args.thing)
  return typeof command.args.kind === 'string' && command.tool.startsWith('blender.') ? command.args.kind : null
}

/**
 * "كمّل" brings paused work back only when it is all that was said. In "كمل الجدول اللي بلشت فيه" or "تابع الأخبار" the word
 * belongs to a request of its own.
 */
function onlyWholeResume(items: Item[]): Item[] {
  if (items.every((k) => k.type === 'interrupt')) return items
  const out: Item[] = []
  let start: number | null = null
  for (const item of items) {
    if (item.type === 'interrupt' && item.interrupt === 'resume') { start ??= item.start; continue }
    out.push(start !== null && item.type === 'unknown' ? { ...item, start } : item)
    start = null
  }
  return out
}

/** The stop word is the topic, not an order: "زر توقف", "لا توقف", "قال لي وقف", "شو يعني كنسل". */
function mentioned(t: readonly Token[], from: number, j: number, kind: InterruptKind): boolean {
  const before = t[j - 1]
  if (before && !before.punct && L.MENTION.match(t, j - 1, j)) return true
  if (before && /^(لا|ما|مش|مو|لم|عدم)$/.test(before.n) && /^ت/.test(t[j]!.n)) return true
  for (let k = from; k < j; k++) if (L.MENTION.match(t, k, j) || L.QUESTION.match(t, k, j)) return true
  const head = readHead(t, from, j)
  if (head.lemma || head.negated || head.i >= j) return false
  // The sentence so far is not a command. "هاي مش حلوة بس وقف" is still an order to stop; "كنت بدي كذا بس بطلت" is a story.
  return !((kind === 'stop' || kind === 'pause') && (/^(لا|و)$/.test(before?.n ?? '') || !!L.PREFACE.match(t, j - 1, j)))
}

/** "افتح كروم، لا، افتح ايدج": the correction replaces the last command of the same tool. */
function dropLast(items: Item[], commands: Command[]): void {
  const first = commands[0]!
  for (let k = items.length - 1; k >= 0; k--) {
    const item = items[k]!
    if (item.type === 'interrupt') return
    if (item.type === 'action' && first.type === 'action' && item.lemma === first.lemma) { items.splice(k, 1); return }
    if (item.type === 'amend' && first.type === 'amend' && item.target === first.target && item.tool === first.tool) { items.splice(k, 1); return }
  }
}

const ONCE: ReadonlySet<string> = new Set(['blender.open', 'unreal.open', 'app.open', 'browser.open', 'file.open'])

/** "روح على Unreal، افتح المشروع" is one opening said twice; and "لا تفتحه" withdraws an earlier command in the same breath. */
function dedupe(items: Item[]): Item[] {
  const out: Item[] = []
  for (const item of items) {
    if (item.type === 'negated' && item.lemma) {
      const at = out.findLastIndex((k) => k.type === 'action' && k.lemma === item.lemma)
      if (at >= 0) { out.splice(at, 1); out.push(item); continue }
    }
    if (item.type === 'action' && ONCE.has(item.tool)) {
      const twin = out.find((k) => k.type === 'action' && k.tool === item.tool && (JSON.stringify(k.args) === JSON.stringify(item.args) || (item.tool === 'unreal.open' && isEmpty(k.args))))
      if (twin?.type === 'action') { twin.args = { ...twin.args, ...item.args }; twin.end = item.end; twin.closed = item.closed; continue }
    }
    out.push(item)
  }
  return out
}
