/** What a person would notice before acting: what is in front, whether the request is about it, and whether an answer is blind. */
import type { HostClient, WindowInfo } from '@shared/contracts'
import { findKnownApp } from '../host/apps'
import { findPrograms } from '../knowledge'
import { APP_WORD, APPS, DIMENSIONS, matchVerb, THINGS } from '../nlu/lexicon'
import { NAMED_PROGRAMS } from '../nlu/grammar'
import { asksToBuild, isMinecraft } from '../nlu/minecraft'
import { normalize, parseNumber, tokenize } from '../nlu/normalize'
import { bestName, soundsLike } from '../nlu/sounds'

/** Programs with tools of their own. Every other one is worked by hand: read its window, then buttons and shortcuts. */
export const TOOLED = new Set(['Blender', 'Unreal Engine'])
/** In front of these, "خزانة" or "كاميرا" means the open design, not a new object in Blender. */
export const MODELLERS = new Set(['PolyBoard', 'OptiCut', '3ds Max', 'Maya', 'Cinema 4D', 'ZBrush', 'SketchUp', 'AutoCAD', 'Revit', 'SolidWorks'])

/** The window in front, as the conversation reports it in the context. */
export const frontWindow = (context: string): string | null => {
  const quoted = /^Window in front[^\n]*?: (".*")$/m.exec(context)?.[1]
  try { return quoted ? (JSON.parse(quoted) as string) : null } catch { return null }
}

/** The game itself is in front, not its launcher, whose buttons are pressed like those of any program. */
export const inMinecraft = (context: string): boolean => { const front = frontWindow(context); return !!front && isMinecraft(front) && !/launcher/i.test(front) }
/** Is the thing that is wished for built in Blender? When Blender is named or in front; and something real also when no other place for it is open. */
export function buildsInBlender(request: string, context: string, real: boolean): boolean {
  const named = findPrograms(request, null)
  if (named.length) return named.some((p) => p.id === 'Blender')
  const front = frontWindow(context)
  const here = findPrograms('', front)
  if (here.some((p) => p.id === 'Blender')) return true
  return real && !here.some((p) => TOOLED.has(p.id) || MODELLERS.has(p.id)) && !/minecraft|ماينكرافت/i.test(context)
}

const HANDS = /^(?:ui|input)\./
/**
 * In the game everything is built by typing commands. A model without an answer opens the inventory and places single
 * blocks, so there the mouse and the keys are only for who asks for them, and never for building.
 */
export function byHandInGame(tool: string, request: string, context: string): string | null {
  return HANDS.test(tool) && inMinecraft(context) && !wantsHands(request)
    ? 'Nothing was pressed: in Minecraft nothing is built or searched with the mouse, the keys or the inventory. Use minecraft_build with a kind, a design or your own parts; it types the commands. For moving use minecraft_go, for worlds minecraft_world, for anything else minecraft_command.' : null
}
export const wantsHands = (request: string): boolean => (PRESSES.test(normalize(request)) || GAME_KEYS.test(normalize(request))) && !asksToBuild(tokenize(request))

const SHELL = /^(?:lamh|electron|explorer|textinputhost|shellexperiencehost|searchhost|applicationframehost)$/i
/**
 * The windows as they are this moment. A dialog counts as the thing being worked on: its owner is the program, and it is
 * where "حط الارتفاع" goes.
 */
export async function windowsNow(host: HostClient | undefined, waitMs = 500): Promise<{ front: WindowInfo | null; text: string }> {
  const none = { front: null, text: '' }
  if (!host?.connected) return none
  const late = new Promise<null>((r) => setTimeout(r, waitMs, null).unref?.())
  const got = await Promise.race([host.call('windows.list', {}).catch(() => null), late])
  if (!got?.windows) return none
  const all = got.windows.filter((w) => w.title && !/^(?:lamh|electron)$/i.test(w.processName))
  const front = all.find((w) => w.active) ?? null
  const siblings = front ? all.filter((w) => w !== front && w.pid === front.pid) : []
  const others = all.filter((w) => w !== front && !siblings.includes(w) && !SHELL.test(w.processName)).slice(0, 6)
  const name = (w: WindowInfo): string => JSON.stringify(w.title.slice(0, 80))
  return {
    front,
    text: [
      front && siblings.length ? `The window in front, ${name(front)}, belongs to the same program as ${siblings.slice(0, 3).map(name).join(', ')}: a dialog that waits for the user's values.` : '',
      others.length ? `Other open windows: ${others.map((w) => `${name(w)}${w.minimized ? ' (minimised)' : ''}`).join(', ')}` : ''
    ].filter(Boolean).join('\n')
  }
}

const words = (list: string): RegExp => new RegExp(`(?:^| )(?:و|ب|ل|ف)?(?:ال|لل)?(?:${list.split('|').map((w) => normalize(w)).join('|')})`)
const ON_SCREEN = words('زر|كبسة|خانة|خانات|حقل|حقول|قائمة|قوائم|نافذة|مربع|تبويب|تاب|أيقونة|اضغط|اكبس|انقر|كبس|دوس|علّم|اختار|اختر|حدد|عبي|املا|شاشة|شايف|قدامك|قدامي|button|field|menu|dialog|tab|click|select|screen')
const NOW = words('هلأ|هلق|هسا|حاليا|الآن|now')
const OWN_TOOLS = words('ابحث|دور على|دورلي|يوتيوب|موقع|رابط|مجلد|فولدر|سطح المكتب|search|website|folder|desktop')

/**
 * Must the window be read before anything is answered? Yes when the request is about what can be seen, or when a program is
 * in front that has no tools of its own and something is to be done.
 */
export function concernsWindow(text: string, front: string | null, action: boolean): boolean {
  if (!front) return false
  const said = normalize(text)
  const tokens = tokenize(text)
  const verb = tokens.map((t) => matchVerb(t)).find((v) => v && v.lemma !== 'go')
  if (verb && ['open', 'close', 'search', 'play'].includes(verb.lemma) && tokens.filter((t) => !t.punct).length <= 5 && !ON_SCREEN.test(said)) return false
  const [here] = findPrograms('', front)
  const named = findPrograms(text, null)
  // Asked for another program: its window is not the one in front.
  if (named.length && !named.some((p) => p.id === here?.id)) return false
  if (here && TOOLED.has(here.id)) return false
  if (isMinecraft(front) && !/launcher/i.test(front)) return false
  const sized = tokens.some((_, i) => DIMENSIONS.match(tokens, i) && tokens.slice(i + 1, i + 5).some((_, k) => parseNumber(tokens, i + 1 + k)))
  if (ON_SCREEN.test(said) || sized) return true
  // "قديش العرض هلأ؟"
  if (!action && tokens.some((_, i) => DIMENSIONS.match(tokens, i)) && ((here && MODELLERS.has(here.id)) || NOW.test(said))) return true
  return action && !!here && MODELLERS.has(here.id) && !OWN_TOOLS.test(said)
}

/** "I see nothing", "it is not open", "read the window first": never an answer without having looked in this turn. */
const BLIND = new RegExp([
  /(?:مش|مو|ما|لا|لم|ماني|منيش)\s*(?:عم\s*)?(?:ب)?(?:شايف|شايفه|شايفة|قادر اشوف|قادر أشوف|قدرت اشوف|قدرت أشوف|أرى|ارى|بشوف|ظاهر|ظاهرة|يظهر|مبين|مبيّن|لاقي|لقيت|أجد|اجد|أستطيع رؤية|استطيع رؤية|أستطيع الوصول|استطيع الوصول|يمكنني الوصول|يمكنني رؤية)/,
  /(?:ما في|لا يوجد|لا توجد|ما فيه|مفيش)\s+(?:ولا\s+)?(?:إشي|اشي|شي|شيء|أي شيء|نافذة|نافذه|حقل|زر|خانة|عنصر|واجهة|برنامج مفتوح)/,
  /(?:مش|مو|غير|ليس|ليست|ما هو)\s+(?:مفتوح|مفتوحة|مفتوحه|ظاهر|ظاهرة)/,
  /(?:افتح|افتحلي|افتحها|وريني|فرجيني)\s*(?:لي\s*)?(?:النافذة|البرنامج|الشاشة)\s*(?:أول|اول|حتى|عشان)/,
  /\b(?:can(?:'|no)t see|don't see|do not see|cannot see|not open|no window|nothing (?:is )?(?:visible|open|on))/i
].map((r) => r.source).join('|'), 'i')
export const isBlind = (answer: string): boolean => BLIND.test(answer)

const WINDOW_ONLY = words('نافذة|مربع|الشباك|dialog|window')
/** A kind of program, not a name: the choice is left open. */
const KIND = /^(?:متصفح|محرر|ايميل|بريد|موسيقي|اغاني|العاب|لعبه|شات|browser|editor|music|mail)$/
const PLURALS = /(?:كل|جميع|all|every)/
/**
 * The program a call names must be the one the user named. A small model that does not know "قائش" or "Bully Board" reaches
 * for a program it does know; opening the wrong one is worse than asking. Returns what to tell the model, or null.
 */
export function wrongProgram(tool: string, args: Record<string, unknown>, request: string, context: string): string | null {
  // "ابني لي شعار روبلوكس" in Blender once ended with blocks in a game that was not even open.
  if (/^minecraft\.(?:build|go|change)$/.test(tool) && !inMinecraft(context) && !mentions(tokenize(request), 'Minecraft') && buildsInBlender(request, context, true)) return 'The user did not mention Minecraft and is not in it. Nothing was run. Build it in Blender: blender_make when the thing is in its list, otherwise your own design with blender_compose.'
  // Taken out by its own tool a part is counted, checked and can be brought back; the delete key takes whatever is marked.
  const deletes = (tool === 'input.hotkey' && Array.isArray(args.keys) && args.keys.length === 1 && /^del/i.test(String(args.keys[0]))) || (tool === 'ui.act' && args.action === 'invoke' && /^(?:delete|remove|حذف|إزالة)$/i.test(String(args.label ?? '').trim()))
  if (deletes && findPrograms('', frontWindow(context)).some((p) => p.id === 'PolyBoard')) return 'Nothing was pressed. Use polyboard_remove with the kind of part, and row, nth or side when only one of several is meant.'
  const called = tool === 'blender.open' || tool.startsWith('blender.') ? 'Blender' : tool === 'unreal.open' ? 'Unreal Engine' : (tool === 'app.open' || tool === 'app.close') && typeof args.name === 'string' ? args.name : null
  if (!called) return null
  const tokens = tokenize(request)
  const front = findPrograms('', frontWindow(context))
  if (tool.startsWith('blender.') && tool !== 'blender.open') {
    const design = front.find((p) => MODELLERS.has(p.id))
    return design && !mentions(tokens, 'Blender') ? `The user works in ${design.id}, not in Blender, and did not mention Blender. Nothing was run. Read the ${design.id} window with ui_read and do it there.` : null
  }
  if (tool === 'app.close' && !mentions(tokens, called) && WINDOW_ONLY.test(normalize(request)) && /a dialog that waits/.test(context)) return 'The user means only the dialog in front, not the whole program. Nothing was closed. Press its Cancel button with ui_act, or the esc key.'
  const at = tokens.findIndex((t) => ['open', 'close', 'go'].includes(matchVerb(t)?.lemma ?? ''))
  if (mentions(tokens, called)) return null
  const known = findKnownApp(called)?.name ?? called
  // Another program is clearly meant.
  for (let i = at < 0 ? 0 : at + 1; i < tokens.length; i++) {
    for (let n = Math.min(3, tokens.length - i); n > 0; n--) {
      const span = tokens.slice(i, i + n)
      if (span.some((t) => t.punct || matchVerb(t))) continue
      const heard = span.map((t) => t.n).join(' ')
      const meant = APPS.match(span, 0)?.value ?? (normalize(heard).length > 3 ? bestName(heard, NAMED_PROGRAMS) : null)
      const name = typeof meant === 'string' ? meant : meant?.sure ? meant.name : null
      if (name && (findKnownApp(name)?.name ?? name) !== known) return `The user said "${heard}", which is ${name}, not ${called}. Nothing was run. Use ${name}.`
    }
  }
  // A name nobody knows is not a reason to start another program, least of all a heavy one.
  if (at >= 0 && tool !== 'app.close') {
    const named = tokens.slice(at + 1).filter((t, i) => !t.punct && !matchVerb(t) && !APP_WORD.match(tokens, at + 1 + i))
    const object = named.slice(0, 3).map((t) => t.raw).join(' ')
    const heavy = known === 'Blender' || known === 'Unreal Engine'
    const oneName = named.length === 1 && !!findKnownApp(called) && !/^ال/.test(named[0]!.n) && !KIND.test(named[0]!.n)
    if (object && !PLURALS.test(object) && (heavy || oneName)) return `The user did not name ${called}. They said "${object}". Nothing was run. Call app_open with exactly that name; if it is not installed, tell the user so and ask which program they mean.`
  }
  return null
}

function mentions(tokens: ReturnType<typeof tokenize>, program: string): boolean {
  const known = findKnownApp(program)
  const names = known ? [known.name, ...known.aliases] : [program]
  const said = normalize(tokens.map((t) => t.n).join(' '))
  if (names.some((n) => normalize(n).length > 2 && said.includes(normalize(n)))) return true
  for (let i = 0; i < tokens.length; i++) for (let n = 1; n <= 3 && i + n <= tokens.length; n++) {
    const heard = tokens.slice(i, i + n).map((t) => t.n).join(' ')
    if (heard.length > 3 && names.some((name) => soundsLike(heard, name) >= 0.72)) return true
  }
  return false
}

/** "تطبيق PolyBoard", "شهد تطبيق Polyboard": a program and nothing to do in it. Open it and stop. */
export function onlyProgram(request: string): boolean {
  const tokens = tokenize(request).filter((t) => !t.punct)
  if (tokens.length > 4 || tokens.some((t) => { const v = matchVerb(t); return v && v.lemma !== 'open' })) return false
  let named = false
  let rest = 0
  for (let i = 0; i < tokens.length;) {
    const app = APPS.match(tokens, i)
    const word = app ?? APP_WORD.match(tokens, i)
    const verb = matchVerb(tokens[i]!)
    named ||= !!app
    if (!word && !verb) rest++
    i += word?.len ?? 1
  }
  return named && rest <= 1
}

const DESKTOP = words('سطح المكتب|ديسكتوب|دسكتوب|ايقونه|ايقونات|الايقون|desktop|icon')
export const meansDesktop = (request: string): boolean => DESKTOP.test(normalize(request))
/** Task Manager, closing and switching windows, the Start menu: a model in trouble likes to press them. */
const SYSTEM_KEYS: [(keys: string[]) => boolean, RegExp][] = [
  [(k) => k.includes('esc') || k.includes('escape') ? k.includes('ctrl') : k.includes('delete') && k.includes('alt'), words('مدير المهام|ادارة المهام|تاسك|قائمة ابدا|ستارت|task manager|start menu')],
  [(k) => k.includes('alt') && k.includes('f4'), words('سكر|اغلق|قفل|اقفل|طفي|اطفي|اخرج|اطلع|انهي|close|quit|exit')],
  [(k) => k.includes('win') || k.includes('meta') || (k.includes('alt') && k.includes('tab')), words('نافذه|نوافذ|شاشه|ويندوز|ابدا|ستارت|بدل|ارجع|روح|انتقل|سجل|تسجيل|صور|لقطه|صغر|كبر|سطح المكتب|الصوت|اقفل|قفل|window|screen|switch|start|record|lock|desktop')]
]
/** Whole rooms and other names for the same pieces. */
const MORE_FURNITURE = words('غرفه|صالون|صاله|مكتب|مطبخ|اثاث|فرش|مقعد|كنبه|كنبايه|ستول|خزانه|مكتبه|دولاب|اضاءه|اناره|ثريا|نور|ضوء|room|office|furniture|seat|stool|sofa|desk|bookcase|light|كراسي|طاولات|اسره|مصابيح|لمبات')
const GAME_KEYS = words('شنطه|شنطة|حقيبة|انفنتوري|inventory|خزنة|اكتب|type')
const PRESSES = words('اضغط|اكبس|كبس|دوس|انقر|زر|مفتاح|اختصار|كنترول|كونترول|الت|ctrl|alt|win|press|shortcut')

const COMMITS = /(?:^|[^\p{L}])(?:ok|apply|create|export|save|finish|confirm|submit|موافق|حسنا|تطبيق|حفظ|إنشاء|تصدير)(?=$|[^\p{L}])/iu
const TO_COMMIT = words('اوكي|اوك|موافق|احفظ|حفظ|خزن|طبق|خلص|انهي|اكسبورت|تصدير|صدر|اكد|اكبس|كبس|اضغط|انقر|دوس|سكر|جديد|اعمل|سوي|ساوي|انشئ|ضيف|export|save|ok|apply|create|new|make|add')
const RELATIVE = words('زيد|نقص|قلل|كبر|صغر|ضعف|نص|اكثر|اقل|زيادة|اطول|اقصر|اعرض|ضيق|وسع|نفس|مثل|زي|متل|more|less|same|double|half')
const SAVES = words('احفظ|احفظه|احفظها|احفظلي|حفظ|الحفظ|واحفظ|خزن|سيف|save')
const NAMES = words('سمي|سميه|اسم|اكتب|اختار|اختر|نوع|طريقة|خيار|صيغة|لون|مادة|name|type|choose|select|write')
/**
 * "Do what was asked and nothing more", held by rule: a small model likes to fill in the other fields as well and to press
 * OK at the end. Returns what to tell the model, or null.
 */
const TAKES_AWAY = /(?:^|\s)(?:و|ف)?(?:احذف|حذف|امسح|مسح|شيل|ازل|ازال|كسر|اكسر|هدم|اهدم|دمر|فجر|نظف|خرب|تراجع|رجع|ارجع|الغ|الغي|undo|remove|delete|destroy|back)|(?:ما|مش|مو|لا) (?:بدي|عجب|اريد|حلو)|غلط|خطا/
export function unasked(tool: string, args: Record<string, unknown>, request: string): string | null {
  const said = normalize(request)
  // "اطبع المشروع" is Ctrl+P; saving over a project is not for the model to decide.
  if (tool === 'input.hotkey' && Array.isArray(args.keys) && args.keys.map((k) => String(k).toLowerCase()).sort().join('+') === 'ctrl+s') return SAVES.test(said) ? null : 'Not pressed: Ctrl+S saves the file, and the user did not ask for that. Printing is Ctrl+P.'
  if (tool === 'input.hotkey' && Array.isArray(args.keys)) {
    const keys = args.keys.map((k) => String(k).toLowerCase())
    const system = SYSTEM_KEYS.find(([pressed]) => pressed(keys))
    if (system && !system[1].test(said) && !PRESSES.test(said)) return 'Not pressed: this shortcut belongs to Windows and the user did not ask for it. Go on with the request itself, with the tools made for it.'
  }
  // "زيد عمق المسبح" once took the whole building away.
  if (/^(?:minecraft|blender|unreal|polyboard)\.undo$/.test(tool) && !TAKES_AWAY.test(said)) return 'Nothing was undone: the user did not ask to remove or undo anything. Do what they asked with the other tools, or say in one sentence what you cannot do.'
  // A cup is not a lamp: the ready pieces of furniture are only for who asked for one.
  if (tool === 'blender.create_furniture' || tool === 'blender.create_table') {
    const kind = tool === 'blender.create_table' ? 'table' : String(args.kind)
    const words = tokenize(request)
    const named = words.flatMap((_, i) => { const t = THINGS.match(words, i)?.value; return t ? [t.type === 'furniture' ? t.kind : t.type] : [] })
    return named.some((n) => n === kind) || MORE_FURNITURE.test(said) ? null : `Nothing was made: the user did not ask for a ${kind}. Make exactly the thing they named: with blender_make when it is in its list, otherwise model it with blender_compose, or look for it with blender_find_model by its English name.`
  }
  if (tool !== 'ui.act') return null
  const tokens = tokenize(request)
  const numbers = tokens.flatMap((_, i) => parseNumber(tokens, i)?.value ?? [])
  if (args.action === 'invoke') return (numbers.length || NAMES.test(said)) && COMMITS.test(String(args.label ?? '')) && !TO_COMMIT.test(said) ? 'Not pressed: the user asked for the values only and may want to check them first. Leave the window open; you are done if every value is in.' : null
  if (args.action !== 'setValue' || !numbers.length || RELATIVE.test(said)) return null
  const value = /^-?\d+(?:[.,]\d+)?(?=\s*(?:mm|cm|m|in|مم|ملم|سم|م)?\s*$)/i.exec(String(args.value ?? '').trim())?.[0]
  if (value === undefined) return NAMES.test(said) ? null : 'The user gave no text for this field, so it stays as it was. Set only what was asked for.'
  const wanted = Number(value.replace(',', '.'))
  // The same length in another unit is still what was said.
  return numbers.some((n) => [1, 10, 100, 1000, 0.1, 0.01, 0.001].some((k) => Math.abs(n * k - wanted) < 1e-6)) ? null : `The user did not say ${value}, so this field stays as it was. Set only what was asked for.`
}
