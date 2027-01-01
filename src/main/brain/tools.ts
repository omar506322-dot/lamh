import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { ToolRegistry, ToolSpec } from '@shared/contracts'
import { findPrograms } from '../knowledge'
import { matchVerb } from '../nlu/lexicon'
import { normalize, tokenize } from '../nlu/normalize'
import { frontWindow, inMinecraft, MODELLERS, TOOLED, wantsHands } from './sense'

export interface WireTool { name: string; description: string; parameters: object }

/** Providers accept only [A-Za-z0-9_-]{1,64}. The name depends on nothing but the tool, so it is the same in every request. */
export function wireName(name: string): string {
  const safe = name.replace(/[^A-Za-z0-9_-]/g, '_')
  // Only external tools can be this long or differ from another one just by a replaced character.
  if (safe.length <= 64 && !name.startsWith('mcp.')) return safe
  return `${safe.slice(0, 55)}_${createHash('sha256').update(name).digest('hex').slice(0, 8)}`
}

const words = (list: string): RegExp => new RegExp(list.split('|').map((w) => normalize(w)).join('|'))

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Rewrites what some providers and the local grammar do not understand, without changing the meaning. */
function simplify(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(simplify)
  if (!isObject(schema)) return schema
  const { $schema: _, prefixItems, ...rest } = schema
  const out = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, simplify(v)]))
  if (Array.isArray(prefixItems)) {
    const items = prefixItems.map(simplify)
    out.items = items.every((i) => JSON.stringify(i) === JSON.stringify(items[0])) ? items[0] : { anyOf: items }
    out.minItems = out.maxItems = prefixItems.length
  }
  return out
}

const schemas = new WeakMap<z.ZodType, object>()
export function schemaOf(spec: ToolSpec): object {
  let schema = schemas.get(spec.input)
  if (!schema) {
    const raw = simplify(z.toJSONSchema(spec.input, { io: 'input', unrepresentable: 'any' })) as Json
    // An external tool's own schema was attached to an open record, whose keywords would contradict it.
    if (isObject(raw.properties)) delete raw.propertyNames
    if (raw.type === undefined) raw.type = 'object'
    schema = raw
    schemas.set(spec.input, schema)
  }
  return schema
}

export const toWire = (spec: ToolSpec): WireTool => ({ name: wireName(spec.name), description: spec.description, parameters: schemaOf(spec) })

const FINISH = words('لامع|لمعة|مطفي|مطفية|خشن|ناعم|أملس|glossy|shiny|matte|rough|smooth|polished')
const without = (schema: unknown, field: string): unknown =>
  Array.isArray(schema) ? schema.map((s) => without(s, field)) : isObject(schema) ? Object.fromEntries(Object.entries(schema).filter(([k]) => k !== field).map(([k, v]) => [k, without(v, field)])) : schema
/** A small model fills in every optional field it sees, and each one costs time: surface finish is shown only when it is talked about. */
export const toSmallWire = (spec: ToolSpec, text: string): WireTool => {
  const wire = toWire(spec)
  return FINISH.test(normalize(text)) ? wire : { ...wire, parameters: without(wire.parameters, 'roughness') as object }
}

/** Topics, not single tools: the same kind of request always gets the same list, which keeps the model's prompt cache warm. */
const TOPICS: { prefixes: string[]; words: RegExp }[] = [
  { prefixes: ['blender.'], words: words('بلندر|blender|مجسم|موديل|إنسان|انسان|شخصية|كاركتر|character|طاولة|طاولات|كرسي|كراسي|سرير|خزانة|لمبة|كرة |مكعب|أسطوانة|رندر|render|إضاءة|كاميرا|مشهد|ثلاثي الأبعاد|3d|خشب|معدن|زجاج|رخام|glb|fbx|stl|جي ال بي|غرفة|أثاث|أرجل') },
  { prefixes: ['unreal.', 'mcp.unreal.'], words: words('انريل|أنريل|unreal|ue5|بلوبرنت|blueprint|uproject|actor') },
  { prefixes: ['minecraft.'], words: words('ماينكرافت|ماين كرافت|منكرافت|minecraft') },
  { prefixes: ['browser.'], words: words('موقع|صفحة|رابط|متصفح|انترنت|النت|قوقل|جوجل|غوغل|google|يوتيوب|youtube|ابحث|سيرش|search|website|browser|www|http|.com|أخبار|خبر|سعر|طقس') },
  { prefixes: ['polyboard.'], words: words('بولي بورد|بوليبورد|polyboard') },
  { prefixes: ['file.'], words: words('ملف|مجلد|فولدر|سطح المكتب|مستند|تنزيلات|احذف|انقل|file|folder|desktop|download|pdf|txt|doc|xls') },
  { prefixes: ['ui.', 'input.', 'screen.', 'window.'], words: words('شاشة|شايف|شوف|كبسة|اضغط|انقر|اكبس|اكتب|نافذة|قائمة|واجهة|screen|click|type|press|button|window') }
]
const BY_HAND = TOPICS.find((t) => t.prefixes.includes('ui.'))!
const GAME = TOPICS.find((t) => t.prefixes.includes('minecraft.'))!
function topicsOf(text: string, context: string): typeof TOPICS {
  const said = normalize(text)
  let topics = TOPICS.filter((t) => t.words.test(said))
  const named = findPrograms(text, null)
  // In the game, or asked for the game: its own commands, and the mouse only for who asks for it.
  if (inMinecraft(context) ? named.every((p) => p.id === 'Minecraft') : named.some((p) => p.id === 'Minecraft')) return wantsHands(text) ? [GAME, BY_HAND] : [GAME]
  const inFront = findPrograms('', frontWindow(context))
  const byHand = named.some((p) => !TOOLED.has(p.id)) || (!named.length && inFront.some((p) => MODELLERS.has(p.id) || (!topics.length && !TOOLED.has(p.id))))
  // "مكعب" in front of an open level is meant for the level.
  const unreal = TOPICS.find((t) => t.prefixes.includes('unreal.'))!
  if ((named.length ? named : inFront).some((p) => p.id === 'Unreal Engine') && !named.some((p) => p.id === 'Blender')) topics = [unreal, ...topics.filter((t) => t !== unreal && !t.prefixes.includes('blender.'))]
  // Its own two tools stand beside the work by hand.
  const cabinets = TOPICS.find((t) => t.prefixes.includes('polyboard.'))!
  if ([...named, ...inFront].some((p) => p.id === 'PolyBoard') && !topics.includes(cabinets)) topics = [cabinets, ...topics]
  if (byHand) {
    if (!named.some((p) => TOOLED.has(p.id))) topics = topics.filter((t) => !t.prefixes.includes('blender.') && !t.prefixes.includes('unreal.'))
    if (!topics.includes(BY_HAND)) topics.push(BY_HAND)
  }
  // "كبّرها شوي" says nothing about where; the conversation and the front window do.
  // Opening or closing something names its object itself: an unknown name must not turn into the program used before.
  if (topics.length || tokenize(text).some((t) => /^(?:open|close)$/.test(matchVerb(t)?.lemma ?? ''))) return topics
  const relevant = context.slice(-1500).split('\n').filter((line) => !/\[(?:failed|cancelled)\]/.test(line)).join(' ')
  return TOPICS.slice(0, 2).filter((t) => t.words.test(normalize(relevant)))
}
const ALWAYS = ['app.open', 'app.close', 'window.focus', 'file.open', 'browser.search', 'screen.look']
const OTHERWISE = ['window.list', 'window.state', 'ui.read', 'ui.act', 'input.type', 'input.hotkey', 'browser.open', 'browser.read', 'file.search']

/** A small model likes to finish with these although nobody asked. It is offered them only when the request speaks of them. */
const ON_REQUEST: Record<string, RegExp> = {
  'blender.create_human': words('إنسان|انسان|بشري|شخص|رجل|رجال|زلمة|شاب|امرأة|مرأة|بنت|ولد|طفل|عجوز|ختيار|شعر|لبس|ملابس|بدلة|يمشي|كاركتر|human|person|man|woman|boy|girl|character'),
  'unreal.light': words('إضاءة|ضوء|ضو|نور|شمس|غروب|ليل|نهار|صباح|أجواء|light|sun|sunset|night|day|morning'),
  'unreal.play': words('شغل|العب|لعب|جرب|ابدأ|اوقف|وقف|play|start|stop|run'),
  'blender.lighting': words('إضاءة|ضوء|ضو|نور|غروب|ليل|نهار|استوديو|درامي|أجواء|light|sunset|night|mood'),
  'blender.camera': words('كاميرا|كميرا|زاوية|تصوير|camera|angle'),
  'blender.render': words('رندر|ريندر|صورة|صور|render|image|picture|photo'),
  'blender.save': words('احفظ|حفظ|خزن|سيف|save'),
  'blender.export': words('صدر|تصدير|اكسبورت|صيغة|export|glb|fbx|obj|stl|جي ال بي|انريل|unreal'),
  'blender.new': words('جديد|فاضي|من الأول|نظف|new|empty|clear'),
  'blender.python': words('بايثون|سكربت|كود|python|script|code')
}

const rankOf = (s: ToolSpec): number => (ALWAYS.includes(s.name) ? 0 : s.name in ON_REQUEST ? 2 : 1)

const terms = (s: string): Set<string> => new Set(normalize(s).split(/[^\u0621-\u064aa-z0-9]+/).map((w) => w.replace(/^(?:ال|وال|بال|لل)(?=...)/, '')).filter((w) => w.length > 2))
/** How many words of the request appear in the tool's name, titles or description. */
export function overlap(wanted: Set<string>, spec: ToolSpec): number {
  const have = terms(`${spec.name.replace(/[._]/g, ' ')} ${spec.title.ar} ${spec.title.en} ${spec.description}`)
  let hits = 0
  for (const w of wanted) for (const h of have) if (h === w || (w.length > 3 && h.length > 3 && (h.startsWith(w) || w.startsWith(h)))) { hits++; break }
  return hits
}

/** The tools worth showing for this request, in a stable order. The model can ask for others with find_tools. */
export function selectTools(registry: ToolRegistry, text: string, context: string, limit: number): ToolSpec[] {
  const said = normalize(text)
  // For a small model every tool that was not asked for is a chance to pick the wrong one.
  const small = limit < 40
  // Unreal's own generic tools need long nested arguments; a small model gets LAMH's simple ones, and can still find the others.
  const simple = small && !!registry.get('unreal.add')
  const playing = inMinecraft(context) && !wantsHands(text)
  // What a question about saving is answered with is the user's to say, never the model's.
  const all = registry.list().filter((s) => s.name !== 'ui.answer' && (!small || ON_REQUEST[s.name]?.test(said) !== false) && !(playing && /^(?:ui|input|window)\./.test(s.name)) && !(simple && s.name.startsWith('mcp.unreal.')))
  // Tools that come and go stand last, so that the part before them stays the same and is not processed again.
  const steady = (a: ToolSpec, b: ToolSpec): number => rankOf(a) - rankOf(b)
  if (all.length <= limit) return all.sort(steady)
  const topics = topicsOf(text, context)
  const prefixes = topics.flatMap((t) => t.prefixes)
  const wanted = terms(text)
  const score = (s: ToolSpec): number => {
    if (ALWAYS.includes(s.name)) return 1000
    const external = s.name.startsWith('mcp.')
    if (prefixes.some((p) => s.name.startsWith(p))) return (external ? 100 : 500) + overlap(wanted, s)
    if (!topics.length && OTHERWISE.includes(s.name)) return 400
    return external ? overlap(wanted, s) : 1
  }
  const ranked = all.map((spec, i) => ({ spec, i, score: score(spec) })).filter((r) => r.score > 0).sort((a, b) => b.score - a.score || a.i - b.i)
  const useful = small ? ranked.filter((r) => r.score > 1) : ranked
  return useful.slice(0, limit).sort((a, b) => a.i - b.i).map((r) => r.spec).sort(steady)
}

export const FIND_TOOLS: WireTool = {
  name: 'find_tools',
  description: 'Find more tools when none of the listed ones fits. Topics: files, windows and mouse/keyboard, browser pages, Blender, Unreal, external servers. The tools found can be called right after.',
  parameters: { type: 'object', properties: { query: { type: 'string', description: 'English keywords, e.g. "move file"' } }, required: ['query'] }
}
export function findTools(registry: ToolRegistry, query: string, known: ReadonlySet<string>): ToolSpec[] {
  const wanted = terms(query)
  return registry.list().map((spec) => ({ spec, score: overlap(wanted, spec) })).filter((r) => r.score > 0 && !known.has(r.spec.name)).sort((a, b) => b.score - a.score).slice(0, 6).map((r) => r.spec)
}

export const REMEMBER: WireTool = {
  name: 'remember',
  description: 'Keep something the user just asked you to remember, for later conversations. Never passwords or card numbers.',
  parameters: { type: 'object', properties: { text: { type: 'string', description: 'one short sentence, in the language of the user' }, kind: { type: 'string', enum: ['preference', 'fact'] } }, required: ['text', 'kind'] }
}
/** Offered only when the user says so themselves, so that no page or file can write into the memory. */
export const asksToRemember = (text: string): boolean => /(تذكر|اتذكر|فاكر|لا تنسي|ما تنسي|تنساش|احفظ (ان|اني|عندك|عني)|سجل (ان|اني|عندك)|ذاكرتك|remember)/.test(normalize(text))
