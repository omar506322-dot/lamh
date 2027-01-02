import type { InterruptKind, LiveIntent, Task } from '@shared/contracts'
import { THING_NAMES } from '@shared/blender/things'
import { catalog } from '@shared/tool-catalog'
import { createdKind, DESIGN_PROGRAM, parse, type Domain, type GrammarEnv, type Item } from './grammar'
import { answering } from './desk'
import { INTERRUPTS, NO, PREFACE, QUESTION, YES, matchVerb } from './lexicon'
import { isMinecraft } from './minecraft'
import { normalize, tokenize, type Token } from './normalize'

export interface NluContext {
  activeTask: Task | null
  /** Process name or window title of the application in front. */
  activeApp: string | null
  awaitingApproval: boolean
  /** The tool that waits for the answer. */
  asked?: string
  /** Kind of the last created object ("table", "chair", "cube") or any name; decides what "خليها" refers to. */
  lastObject: string | null
  assistantSpeaking: boolean
  /** What the assistant is saying or has just said; used only to ignore its own echo. */
  assistantText: string
}

export interface LiveIntentEngine {
  setContext(patch: Partial<NluContext>): void
  onPartial(utteranceId: string, text: string): LiveIntent[]
  onFinal(utteranceId: string, text: string): LiveIntent[]
}

/** Ambiguous stop words (خلاص، بس، ارجع) must stay the whole utterance for this long; recognisers revise about every 300 ms. */
const SOFT_MS = 250
/** The echo of the assistant's last words can arrive this long after it stopped speaking. */
const ECHO_TAIL_MS = 1200

type ActionItem = Extract<Item, { type: 'action' }>
type AmendItem = Extract<Item, { type: 'amend' }>
interface Emitted { key: string; item: ActionItem | AmendItem; settled: boolean; revisions: number }
interface Utterance {
  env: GrammarEnv
  text: string
  since: number
  emitted: Emitted[]
  interrupts: InterruptKind[]
  counters: Map<string, number>
  done: boolean
}

const HALTING: ReadonlySet<InterruptKind> = new Set(['stop', 'pause', 'cancel', 'takeover', 'undo'])
const KINDS = ['table', 'chair', 'shelf', 'bed', 'lamp', 'cube', 'sphere', 'cylinder', 'cone', 'torus', 'plane', 'monkey']
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const payload = (item: ActionItem | AmendItem): Record<string, unknown> => (item.type === 'action' ? item.args : item.patch)

function domainOf(app: string | null): Domain {
  if (!app) return null
  if (isMinecraft(app)) return 'minecraft'
  if (DESIGN_PROGRAM.test(app)) return 'design'
  return /blender/i.test(app) ? 'blender' : /unreal|ue5|ue4/i.test(app) ? 'unreal' : 'other'
}

/** Waiting for the end of the sentence is felt here; that the words stayed the same for a moment, or went on to something else, is enough. */
const SWIFT: ReadonlySet<string> = new Set(['app.close', 'ui.answer', 'minecraft.build', 'blender.make', 'polyboard.add', 'polyboard.remove'])

/** Relative changes (scale, move, rotate) cannot be applied twice, so they wait for the final text. */
const mayStartEarly = (item: ActionItem | AmendItem, settled: boolean): boolean => {
  const risk = catalog[item.tool].risk
  if (SWIFT.has(item.tool)) return settled && !/save|^(?:yes|no|close)$/.test(String(payload(item).answer ?? ''))
  return (risk === 'read' || risk === 'reversible') && item.tool !== 'blender.transform' && item.tool !== 'input.scroll'
}

/** Is `heard` the assistant's own sentence coming back through the microphone? Words must appear in the same order. */
export function isEcho(heard: Token[], spoken: Token[]): boolean {
  const a = heard.filter((t) => !t.punct).map((t) => t.n)
  const b = spoken.filter((t) => !t.punct).map((t) => t.n)
  if (!a.length || !b.length) return false
  if (a.length === 1) {
    // A missed "وقف" costs more than a needless pause, so a lone stop word always counts as the user's.
    const word = INTERRUPTS.match(heard, 0)
    if (word && (word.value.kind === 'stop' || word.value.kind === 'pause')) return false
    return b.includes(a[0]!)
  }
  let row = new Array<number>(b.length + 1).fill(0)
  for (const w of a) {
    const next = [0]
    for (let j = 0; j < b.length; j++) next.push(w === b[j] ? row[j]! + 1 : Math.max(row[j + 1]!, next[j]!))
    row = next
  }
  return row[b.length]! / a.length >= 0.75
}

/** A clear yes or no and nothing else; anything mixed or questioned is null. */
export function readApproval(tokens: Token[]): boolean | null {
  if (tokens.some((t) => t.n === '?')) return null
  let yes = false
  let no = false
  for (let i = 0; i < tokens.length; ) {
    if (tokens[i]!.punct) { i++; continue }
    if (tokens[i]!.quoted) return null
    const n = NO.match(tokens, i)
    const y = YES.match(tokens, i)
    if (n && (!y || n.len >= y.len)) { no = true; i += n.len; continue }
    if (y) { yes = true; i += y.len; continue }
    const filler = PREFACE.match(tokens, i)
    if (filler?.value !== 'filler') return null
    i += filler.len
  }
  return yes === no ? null : yes
}

/** Said around a yes: "يلا احذف وأنا أوافق", "قلت لك موافق", "تمام". */
const FINE = /^(?:ok|okay|اوكي|اوك|تمام|يلا|يالله|اه|ايه|اها|ايوا|ماشي|مية مية|بالضبط|صح|اكيد)$/
const DO_IT = /^(?:و|ف)?(?:احذف|احذفه|احذفها|احذفهم|احذفو|حذف|الحذف|امسح|امسحه|امسحها|المسح|شيل|شيله|شيلها|شيلهم|اكسر|اكسره|اكسرها|كسر|كسره|كسرها|كسرهم|اهدم|اهدمه|اهدمها|هدم|ازل|ازله|ازلها|delete|remove|نفذ|نفذه|نفذها|سوي|سويه|سويها|اعمل|اعمله|اعملها|كمل)$/
const AROUND = /^(?:و?انا|خلص|يا|لك|الك|قلت|قلتلك|بقلك|حكيت|حكيتلك|اقول|بقول|كبست|ضغطت|علي|كل|كلو|كله|كلها|شي|اشي|شيء|كلشي|اللي|الي|يلي|بنيته|بنيتها|سويته|عملته|انت|هذا|هاد|هاي|هذه|هذي|البناء|المبني|الامر|الطلب|كم|مره|please)$/
const REMOVES = /undo|trash|remove|delete/
/** A yes inside a few words that say nothing else. Every word has to be known: what is negated, asked or new is no yes. */
export function agrees(tokens: Token[], asked: string | undefined): boolean {
  let yes = false
  for (let i = 0; i < tokens.length; ) {
    const t = tokens[i]!
    if (t.n === '?' || t.quoted || NO.match(tokens, i)) return false
    const said = YES.match(tokens, i) ?? (/^و/.test(t.n) ? YES.match([{ ...t, n: t.n.slice(1) }], 0) : null)
    if (said) { yes = true; i += said.len; continue }
    if (FINE.test(t.n)) yes = true
    else if (DO_IT.test(t.n)) yes ||= REMOVES.test(asked ?? '')
    else if (!t.punct && !AROUND.test(t.n)) { const filler = PREFACE.match(tokens, i); if (filler?.value !== 'filler') return false; i += filler.len; continue }
    i++
  }
  return yes
}

export interface EngineOptions {
  now: () => number
  hasTool: (name: string) => boolean
  /** Names of the installed programs; may be empty until they are known. */
  programs?: () => readonly string[]
}

export function createLiveIntentEngine({ now, hasTool, programs }: EngineOptions): LiveIntentEngine {
  const ctx: NluContext = { activeTask: null, activeApp: null, awaitingApproval: false, lastObject: null, assistantSpeaking: false, assistantText: '' }
  let spoken: Token[] = []
  let quietSince = -Infinity
  const utterances = new Map<string, Utterance>()

  const objectInScene = (): string | true | null => {
    if (ctx.lastObject) {
      const known = THING_NAMES.find((k) => k === ctx.lastObject) ?? KINDS.find((k) => ctx.lastObject!.toLowerCase().includes(k))
      return known ?? true
    }
    const made = ctx.activeTask?.steps.findLast((s) => createdKind(s) && s.status !== 'cancelled' && s.status !== 'failed')
    return made ? createdKind(made) : null
  }

  const open = (id: string): Utterance => {
    let u = utterances.get(id)
    if (!u) {
      // The surroundings are frozen for the whole utterance: re-reading a longer partial must not change the meaning of its beginning.
      u = { env: { hasTool, domain: domainOf(ctx.activeApp), front: ctx.activeApp, object: objectInScene(), ...(programs && { programs }) }, text: '', since: now(), emitted: [], interrupts: [], counters: new Map(), done: false }
      utterances.set(id, u)
      if (utterances.size > 32) utterances.delete(utterances.keys().next().value!)
    }
    return u
  }

  const newKey = (u: Utterance, id: string, name: string): string => {
    const n = (u.counters.get(name) ?? 0) + 1
    u.counters.set(name, n)
    return `${id}:${name}#${n}`
  }

  function process(id: string, said: string, final: boolean): LiveIntent[] {
    // "سكر تي لانشر" is written as "سكرتي لانشر".
    const text = said.replace(/(سكر|سكّر|افتح|شغل|شغّل)تي لا?(?=نشر)/g, '$1 تي لا')
    const u = open(id)
    if (u.done) return []
    if (final) u.done = true
    const at = now()
    const tokens = tokenize(text)
    const words = tokens.map((t) => t.n).join(' ')
    const unchanged = words === u.text
    if (!unchanged) { u.text = words; u.since = at }
    if (!tokens.length) return []
    if ((ctx.assistantSpeaking || at - quietSince < ECHO_TAIL_MS) && isEcho(tokens, spoken)) return []

    const out: LiveIntent[] = []
    const parsed = parse(text, u.env)
    // "الصوت لا يكفي" is no order to stop.
    const items = parsed.items.filter((k) => !(k.type === 'interrupt' && /^(?:ب|ت|ي)?كفي$/.test(normalize(text.slice(k.start, k.end))) && /(?:^|\s)(?:لا|ما|مش|مو)\s*$/.test(text.slice(0, k.start))))
    // While something waits for a yes, "موافق" answers that, and does not press a button in some other window as well.
    if (!final && ctx.awaitingApproval && items.some((k) => k.type === 'action' && k.tool === 'ui.answer')) return []
    if (final && ctx.awaitingApproval) {
      const answer = readApproval(tokens) ?? (agrees(tokens, ctx.asked) || null)
      const forbids = items.length > 0 && items.every((k) => (k.type === 'negated' && k.lemma) || (k.type === 'action' && k.tool === 'ui.answer' && /^(?:no|cancel|dont_save)$/.test(String(k.args.answer))))
      if (answer !== null || forbids) return [{ kind: 'approval', approved: answer ?? false, confidence: 0.95, utteranceId: id, text }]
    }

    // ── Interrupts first ──
    const interrupts = items.filter((k): k is Extract<Item, { type: 'interrupt' }> => k.type === 'interrupt')
      // "خلاص، افتح كروم": a soft stop word in front of a request is only an opening.
      .filter((k) => k.instant || k.interrupt !== 'stop' || !k.closed)
    const held = final || (unchanged && at - u.since >= SOFT_MS)
    const pendingSoft = interrupts.some((k) => !k.instant && !held)
    // "كمّل" waits for the end of the sentence: only there is it certain that nothing follows.
    const confirmed = interrupts.filter((k) => (k.interrupt === 'resume' ? final : k.instant || held))
    for (const k of confirmed.slice(u.interrupts.length)) {
      if (u.interrupts.at(-1) === k.interrupt) continue
      u.interrupts.push(k.interrupt)
      if (HALTING.has(k.interrupt)) for (const e of u.emitted) e.settled = true
      out.push({ kind: 'interrupt', interrupt: k.interrupt, confidence: k.instant ? 0.95 : 0.8, utteranceId: id, text: text.slice(k.start, k.end) })
    }
    const last = u.interrupts.at(-1)
    if (final && !interrupts.length && (last === 'stop' || last === 'pause') && items.some((k) => k.type === 'unknown') && tokens.some((_, i) => INTERRUPTS.match(tokens, i)?.value.kind === last)) {
      // "وقف" was acted on at once, but the sentence turned out to be "وقف الموسيقى": give the work back.
      out.push({ kind: 'interrupt', interrupt: 'resume', confidence: 0.7, utteranceId: id, text })
    }
    if (pendingSoft) return out

    const cut = items.findLastIndex((k) => k.type === 'interrupt' && HALTING.has(k.interrupt) && confirmed.includes(k))
    const live = items.slice(cut + 1)

    // ── Match what is said now with what was already started ──
    const free = u.emitted.filter((e) => !e.settled)
    const matched = new Map<Item, Emitted>()
    const claim = (test: (e: Emitted, k: ActionItem | AmendItem) => boolean) => {
      for (const k of live) {
        if ((k.type !== 'action' && k.type !== 'amend') || matched.has(k)) continue
        const at = free.findIndex((e) => e.item.type === k.type && e.item.tool === k.tool && test(e, k))
        if (at >= 0) matched.set(k, free.splice(at, 1)[0]!)
      }
    }
    claim((e, k) => same(payload(e.item), payload(k)) && (k.type !== 'amend' || (e.item as AmendItem).target === k.target))
    claim((e, k) => k.type !== 'amend' || (e.item as AmendItem).target === k.target)

    const revise = (e: Emitted, target: string, patch: Record<string, unknown>, span: Item) =>
      out.push({ kind: 'amend', key: `${e.key}~${++e.revisions}`, target, patch, confidence: 0.9, stable: true, utteranceId: id, text: text.slice(span.start, span.end) })

    // ── Emit, in spoken order ──
    let blocked = false
    let tail = -1
    for (const k of live) {
      if (k.type === 'interrupt' || k.type === 'negated') continue
      if (k.type === 'unknown') {
        if (!final && !k.closed) break
        blocked = true
        // "لا، ..." belongs to the request it opens.
        if (tail < 0) tail = live.slice(0, live.indexOf(k)).every((p) => p.type === 'negated') ? live[0]!.start : k.start
        continue
      }
      const e = matched.get(k)
      // A complete request starts on the first partial that holds it, while the user is still talking; what follows amends
      // or retracts it. Open-ended text (a search, a note) has no end until the next clause or the end of the sentence.
      const stable = final || (!k.contested && (k.closed || !(k.type === 'action' && k.freeText)))
      if (e) {
        const before = payload(e.item)
        const patch = Object.fromEntries(Object.entries(payload(k)).filter(([name, v]) => !same(v, before[name])))
        // A cabinet is corrected by taking back and doing again, so it is done once, when the words stand still.
        const settled = !k.tool.startsWith('polyboard.') || final || held || (k.type === 'action' && k.closed)
        if (stable && settled && Object.keys(patch).length) {
          revise(e, k.type === 'amend' ? k.target : 'args', patch, k)
          e.item = k
        }
        continue
      }
      if (blocked) continue
      if (!stable || (!final && !mayStartEarly(k, held || k.closed))) { blocked = true; continue }
      const common = { confidence: final ? 0.95 : 0.85, stable: true, utteranceId: id, text: text.slice(k.start, k.end) }
      if (k.type === 'action') {
        const key = newKey(u, id, k.tool)
        u.emitted.push({ key, item: k, settled: false, revisions: 0 })
        out.push({ kind: 'action', key, tool: k.tool, args: k.args, complete: true, ...common })
        const made = createdKind(k)
        if (made) ctx.lastObject = made
      } else {
        const key = newKey(u, id, `amend.${k.target}`)
        u.emitted.push({ key, item: k, settled: false, revisions: 0 })
        out.push({ kind: 'amend', key, target: k.target, patch: k.patch, ...common })
      }
    }

    // ── Started actions that are no longer in the sentence ──
    const started: string[] = []
    for (const e of free) {
      if (e.item.type !== 'action') continue
      const { item } = e
      const extended = live.find((k) => k.type === 'unknown' && k.start <= item.start && item.start < k.end)
      if (extended) {
        started.push(`${catalog[item.tool].title.ar}${typeof item.args.name === 'string' ? ` ${item.args.name}` : ''}`)
        continue
      }
      const forbidden = live.some((k) => k.type === 'negated' && k.lemma === item.lemma)
      if (final || forbidden) {
        e.settled = true
        out.push({ kind: 'amend', key: `${e.key}~${++e.revisions}`, target: 'retract', patch: {}, confidence: 0.85, stable: true, utteranceId: id, text })
      }
    }

    // ── The rest belongs to the brain, once ──
    if (final) {
      const commands = live.some((k) => k.type === 'action' || k.type === 'amend')
      if (tail < 0 && !commands && !u.interrupts.length) {
        const chat = live.some((k) => k.type === 'negated') || tokens.some((_, i) => YES.match(tokens, i) || NO.match(tokens, i))
        if (chat) tail = 0
      }
      // "أوكي" and nothing else, with a dialog on the screen, means its button.
      const button = !commands && !u.interrupts.length && hasTool('ui.answer') ? answering(tokens, 0, tokens.length, true)?.[0] : null
      if (button?.args.ifAsked) {
        out.push({ kind: 'action', key: newKey(u, id, button.tool), tool: button.tool, args: button.args, complete: true, confidence: 0.95, stable: true, utteranceId: id, text })
        return out
      }
      const rest = tail < 0 ? '' : text.slice(tail).trim()
      const restTokens = tokenize(rest)
      // "وقف، بدي أشوف" needs no answer; "وقف، كيف أعمل كذا؟" does.
      const explains = cut >= 0 && !restTokens.some((t, i) => matchVerb(t) || QUESTION.match(restTokens, i))
      if (rest && !explains) {
        out.push({ kind: 'delegate', key: `${id}:delegate`, text: started.length ? `(بدأ تنفيذه: ${started.join('، ')}) ${rest}` : rest, utteranceId: id })
      }
    }
    return out
  }

  return {
    setContext(patch) {
      if (patch.assistantSpeaking === false && ctx.assistantSpeaking) quietSince = now()
      Object.assign(ctx, patch)
      if (patch.assistantText !== undefined) spoken = tokenize(patch.assistantText)
    },
    onPartial: (id, text) => process(id, text, false),
    onFinal: (id, text) => process(id, text, true)
  }
}
