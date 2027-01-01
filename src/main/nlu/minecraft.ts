/**
 * What people say to Minecraft. As strict as the rest of the grammar: every word has to be understood, otherwise the brain
 * takes over. "بيت" and "كبّره" mean something here only when the game (or its launcher) is in front, or was named.
 */
import type { Design } from '../minecraft/designs'
import { MATERIAL_WORDS } from '../minecraft/blocks'
import * as L from './lexicon'
import { Lexicon, type Lemma } from './lexicon'
import { parseNumber, type Token } from './normalize'
import { PEACEFUL } from './reword'

export interface MinecraftCommand { tool: 'minecraft.build' | 'minecraft.change' | 'minecraft.undo' | 'minecraft.command' | 'minecraft.world' | 'minecraft.play' | 'minecraft.go'; args: Record<string, unknown>; lemma: Lemma; openEnded?: boolean }

const PROGRAM = /^(minecraft|tlauncher|prismlauncher|multimc|polymc|atlauncher|sklauncher|lunar ?client|badlion ?client|curseforge|modrinth)/i
/** "process — title". A web page about the game is not the game. */
export function isMinecraft(app: string): boolean {
  const [program = '', title = ''] = app.split(' — ')
  return PROGRAM.test(program) || (/^(javaw?|java-runtime)/i.test(program) && /minecraft|launcher|lunar client|badlion|feather|forge|fabric/i.test(title))
}

export const GAME = new Lexicon<true>([[true, 'ماينكرافت|ماين كرافت|ماينكرفت|ماين كرفت|ماينكرافد|ماين كرافد|ماينكراف|ماين كراف|منكرافت|منكرفت|مينكرافت|مين كرافت|مانكرافت|مان كرافت|ماينقرافت|ماينكرافات|مايكرافت|ماي كرافت|مايين كرافت|minecraft|mine craft|mincraft|maincraft']])
const THIS_GAME = new Lexicon<true>([[true, 'لعبة|جيم|قيم|game|the game']])
const ENTER = new Lexicon<true>([[true, 'enter the game|enter game|انتر ذا جيم|انتر ذا قيم|انتر ذه جيم|انتر ذا غيم|انتر دا جيم|انتر جيم|دخول اللعبة|زر دخول اللعبة|زر enter the game|start the game|play']])
const WORLD = new Lexicon<true>([[true, 'عالم|عالمي|عالمنا|عوالم|وورلد|ورلد|ماب|world|map']])
const LAST = new Lexicon<true>([[true, 'آخر|أخير|آخر واحد|اللي كنت فيه|اللي كنت العب فيه|last|latest']])
const MENU = new Lexicon<true>([[true, 'قائمة|قائمة رئيسية|قايمة|قايمة رئيسية|شاشة رئيسية|منيو|main menu|menu|title screen']])
const MODE_WORD = new Lexicon<true>([[true, 'نمط|وضع|مود|طور|نظام|mode']])
const MODES = new Lexicon<'creative' | 'survival' | 'hardcore'>([
  ['creative', 'إبداعي|إبداع|ابداعيه|كرييتف|كريتف|كرييتيف|كريتيف|كرياتيف|كرياتف|كريايتف|كريييتف|creative'],
  ['survival', 'نجاة|بقاء|سرفايفل|سيرفايفل|سرفايفال|سيرفايفال|سرفايفر|survival'],
  ['hardcore', 'هاردكور|هارد كور|hardcore']
])
const FLAT = new Lexicon<true>([[true, 'سوبر فلات|سوبرفلات|سوبر فلت|فلات|مسطح|مسطحة|ارض مسطحة|أرضه مسطحة|سهل مسطح|superflat|super flat|flat']])
const CHEATS = new Lexicon<true>([[true, 'غش|شيت|شيتات|شيتس|تشيت|تشيتس|cheats|cheat|أوامر|كوماند|كوماندز|commands']])
const WITH = /^(مع|وفيه|فيه|مفعل|مفعله|شغال|شغاله|بتشغيل|with)$/
const WITHOUT = /^(بدون|بلا|من غير|without)$/

const DESIGN = new Lexicon<Design>([
  ['cottage', 'بيت|بيوت|منزل|دار|بيتا|منزلا|كوخا|كوخ|house|home|cottage|cabin'],
  ['house', 'بيت حديث|بيت مودرن|بيت عصري|منزل حديث|فيلا|فيلا حديثة|modern house|villa'],
  ['castle', 'قلعة|قصر|حصن|قصرا|حصنا|castle|palace'], ['tower', 'برج|برجا|ابراج|tower'], ['bridge', 'جسر|جسرا|كبري|كوبري|bridge'], ['pyramid', 'هرم|هرما|pyramid'],
  ['pagoda', 'معبد|معبد ياباني|باغودا|بيت ياباني|pagoda|japanese temple'], ['mosque', 'مسجد|مسجدا|جامع|mosque'], ['lighthouse', 'منارة|فنار|lighthouse'], ['ship', 'سفينة|مركب|قارب|ship|boat'],
  ['garden', 'حديقة|جنينة|garden'], ['pool', 'مسبح|مسبحا|بركة|بركة سباحة|حمام سباحة|pool|swimming pool'], ['farm', 'مزرعة|farm'], ['fountain', 'نافورة|fountain'], ['statue', 'تمثال|تمثالا|statue'], ['wall', 'سور|سورا|wall']
])
/** The houses of the game's own villages. */
const VILLAGE = new Lexicon<true>([[true, ['نفس', 'مثل', 'زي', 'متل', 'شبه', 'like', ''].flatMap((l) => ['بيوت القرويين', 'بيت القرويين', 'بيوت القرية', 'بيوت القروي', 'القرويين', 'القرية', 'قروي', 'villagers', 'villager', 'village'].map((h) => `${l} ${h}`.trim())).join('|')]])
type Art = 'heart' | 'star' | 'creeper' | 'sword' | 'diamond' | 'smile' | 'flower' | 'cat'
const ART = new Lexicon<Art>([['heart', 'قلب|heart'], ['star', 'نجمة|star'], ['creeper', 'كريبر|creeper'], ['sword', 'سيف|sword'], ['diamond', 'الماسة|ماسة|diamond'], ['smile', 'سمايل|وجه مبتسم|ابتسامة|smile'], ['flower', 'وردة|زهرة|flower'], ['cat', 'بسة|قطة|cat']])
const PIXELS = new Lexicon<true>([[true, 'رسمة|بكسل ارت|بيكسل ارت|بكسل|رسمة بكسل|pixel art']])
const BUILDING = new Lexicon<true>([[true, 'بناء|بنا|بناية|مبنى|عمارة|البناء تبعك|اللي بنيته|build|building']])
type Size = 'small' | 'medium' | 'large' | 'huge'
const SIZES = new Lexicon<Size>([
  ['small', 'صغير|صغيرة|صغيور|صغيرون|small|little|tiny'], ['medium', 'وسط|متوسط|متوسطة|medium'], ['large', 'كبير|كبيرة|big|large'],
  ['huge', 'ضخم|ضخمة|عملاق|عملاقة|كبير كتير|كبير كثير|كبيرة كتير|كبيرة كثير|كبير جدا|كبيرة جدا|huge|giant']
])
type Part = 'roof' | 'walls' | 'floor' | 'trim' | 'base'
const PARTS = new Lexicon<Part>([
  ['roof', 'سقف|سطح|روف|سقوف|roof'], ['walls', 'حيطان|حيطانه|حيط|جدران|جدار|حوائط|walls'], ['floor', 'أرضية|أرض|بلاط|floor'], ['trim', 'أطراف|أعمدة|عواميد|حواف|زوايا|trim'], ['base', 'قاعدة|أساس|base']
])
const COLOR: Record<string, string> = { gold: 'gold', silver: 'iron', bronze: 'copper', copper: 'copper', beige: 'sandstone', navy: 'blue', sky: 'light_blue', turquoise: 'cyan', maroon: 'red', olive: 'green', honey: 'acacia', walnut: 'dark_oak' }
const SHADED: Record<string, string> = { 'gray.light': 'light_gray', 'green.light': 'lime', 'blue.light': 'light_blue', 'brown.dark': 'dark_oak', 'brown.light': 'oak', 'purple.light': 'magenta' }
const MATERIAL = new Lexicon<string>(MATERIAL_WORDS)
const STOREY = new Lexicon<true>([[true, 'طابق|طوابق|طبقة|طبقات|دور|أدوار|floors|floor|storeys|stories']])
const TWO_STOREYS = new Lexicon<true>([[true, 'طابقين|دورين|طبقتين|two floors']])
const TALLER = new Lexicon<number>([[1.35, 'أعلى|أطول|عالي|taller|higher'], [0.75, 'أوطى|أقصر|واطي|shorter|lower']])
const EXTRA = new Lexicon<true>([[true, 'ثاني|تاني|كمان|زيادة|فوق|another|more']])
const HERE = new Lexicon<true>([[true, 'قدامي|أمامي|هون|هنا|هان|عندي|بهالمكان|بهاد المكان|here|in front of me|a|an|the|my|it']])

const TIMES = new Lexicon<[command: string, purpose: string]>([
  [['time set day', 'جعلت الوقت نهاراً'], 'نهار|صبح|صباح|day|morning'], [['time set noon', 'جعلت الوقت ظهراً'], 'ظهر|noon'],
  [['time set night', 'جعلت الوقت ليلاً'], 'ليل|مسا|night'], [['time set 12000', 'جعلت الوقت غروباً'], 'غروب|مغرب|sunset']
])
const WEATHER = new Lexicon<[command: string, purpose: string]>([
  [['weather clear', 'جعلت الجو صحواً'], 'صحو|صافي|مشمس|شمس|clear|sunny'], [['weather rain', 'جعلت السماء تمطر'], 'مطر|تمطر|ممطر|شتا|تشتي|rain|rainy'], [['weather thunder', 'جعلت الجو عاصفاً'], 'عاصفة|رعد|برق|thunder|storm']
])
const SKY = new Lexicon<true>([[true, 'وقت|جو|طقس|دنيا|سما|time|weather']])
const RAIN = new Lexicon<true>([[true, 'مطر|شتا|rain']])

/** Words that act as a verb only here; the common grammar does not know them. */
const LEAVE = /^(اطلع|اطلعي|اخرج|اخرجي|طلعني|رجعني|ارجع|ارجعي|exit|leave|quit)$/
const ENTERING = /^(ادخل|ادخلي|فوت|فوتي|خش|خشي|ابدا|ابدي|بلش|العب|دخلني|فوتني|enter|play|start)$/
const MORE = /^(زيد|زيدي|زيده|زيدها|زيدله|زيدلي|زيدلها|زود|ضيف|ضيفي|اضف|ضيفله|add)$/
const LESS = /^(نقص|نقصي|قلل|شيل|احذف)$/
const GO_ON = /^(كمل|كملي|كمللي|اكمل|تابع|تابعي|continue|finish)$/
const HALT = /^(وقف|وقفي|اوقف|بطل|stop)$/
/** "علّيه" is written like "on it", so it counts only with a degree behind it. */
const RAISE = /^(علي|عليه|عليها)$/
const LENGTHEN = /^(طوله|طولها|علي|ارفعه|ارفعها)$/
const DRAW = /^(ارسم|ارسمي|ارسملي|ارسمي لي|draw)$/
/** Orders to move. "اطلع" and "ارجع" alone could as well mean leaving, so they need a direction or a place. */
const MOVING = /^(طير|طيري|طيرلي|طيرني|طيرنا|حلق|روح|روحي|وديني|ودينا|خذني|خدني|خذنا|امشي|امش|مشيني|اركض|اطلع|اطلعي|طلعني|انزل|انزلي|نزلني|تقدم|ارجع|ارجعي|رجعني|تحرك|انتقل|انقلني|اصعد|fly|go|move|walk|take)$/
const FLYING = /^(طير|طيري|طيرلي|طيرني|طيرنا|حلق|fly)$/
const WALKING = /^(امشي|امش|مشيني|اركض|تقدم|walk)$/
type Way = 'open' | 'build' | 'surface' | 'up' | 'down' | 'forward' | 'back' | 'left' | 'right'
const WAYS = new Lexicon<Way>([
  ['open', 'مكان فاضي|مكان مفتوح|مكان واسع|مكان خالي|مكان فارغ|مكان كبير|مكان مسطح|مكان نظيف|مكان حلو|مكان تاني|مكان ثاني|محل فاضي|محل واسع|منطقة فاضية|منطقة مفتوحة|منطقة واسعة|منطقة فارغة|أرض فاضية|أرض واسعة|أرض فارغة|أرض مفتوحة|أرض خالية|سهل|سهول|صحراء|صحرا|empty place|open place|empty area|open area|open field|plains'],
  ['surface', 'أرض|سطح|سطح الأرض|ground|surface'],
  ['up', 'فوق|أعلى|لفوق|up|higher'], ['down', 'تحت|أسفل|لتحت|down|lower'], ['forward', 'قدام|لقدام|أمام|الأمام|forward|ahead'], ['back', 'ورا|لورا|وراء|خلف|الخلف|back|backwards'],
  ['left', 'يسار|شمال|اليسار|الشمال|left'], ['right', 'يمين|اليمين|right']
])
const STEPS = new Lexicon<true>([[true, 'بلوك|بلوكات|مكعب|مكعبات|خطوة|خطوات|متر|أمتار|blocks|block|steps']])
const SINGLE = new Lexicon<true>([[true, 'سنجل بلاير|سنقل بلاير|سينجل بلاير|سنجل|لعب فردي|لاعب واحد|لعب لحالي|single player|singleplayer']])
const TURN_ME = /^(خليني|حولني|صيرني|اعملني|سويني)$/

export interface MinecraftHead { lemma: Lemma | null; pronoun: boolean; want: boolean }

/** "كمّل البناء" finishes the build that was left; the bare "كمّل" goes on with whatever was paused. */
export const finishesBuild = (t: readonly Token[], i: number, end: number): boolean => GO_ON.test(t[i]!.n) && !!(BUILDING.match(t, i + 1, end) ?? DESIGN.match(t, i + 1, end))

/** "وقف البناء" stops like a bare "وقف": where the words before "the build" end, when it closes the sentence. */
export function beforeBuild(t: readonly Token[], from: number, end: number): number {
  for (let j = from + 1; j < end; j++) if (!t[j]!.quoted && BUILDING.match(t, j, end)?.len === end - j) return j
  return end
}

/** `from` is the word after the verb, or the first word when there is no verb the grammar knows. */
export function minecraft(t: readonly Token[], from: number, end: number, head: MinecraftHead, text: string, inGame: boolean): MinecraftCommand[] | null {
  // "ابنِ قلعة": elsewhere the same letters are somebody's son.
  if (!head.lemma && /^(?:ابن|ابنلي|شيد|شيدلي)$/.test(t[from]?.n ?? '')) { from++; head = { ...head, lemma: 'make' } }
  // Where the game was named adds nothing more once it is known.
  let named = false
  const words: Token[] = []
  for (let i = from; i < end; i++) {
    const game = GAME.match(t, i, end)
    if (game) {
      if (/^(في|علي|ع|جوا|داخل|لعبه|in|to|on)$/.test(words.at(-1)?.n ?? '')) words.pop()
      named = true
      i += game.len - 1
      continue
    }
    words.push(t[i]!)
  }
  if (!named && !inGame) return null
  if (words[0]?.n === 'تراجع' && words[1]?.n === 'عن' && (BUILDING.match(words, 2) ?? DESIGN.match(words, 2))?.len === words.length - 2) return [{ tool: 'minecraft.undo', args: {}, lemma: 'make' }]
  // Another program in the same sentence, or a word in quotation marks, is not for this table.
  if (words.some((w, i) => w.quoted || L.APPS.match(words, i))) return null
  const w = new Words(words, text)
  const { lemma } = head
  const verb = lemma ? t[from - 1]!.n : w.at?.n ?? ''
  const own = (test: RegExp): boolean => { if (lemma || !test.test(verb)) return test.test(verb); w.i++; return true }

  // Said about cheats after the end of what looks like a whole sentence: "عالم كرييتف | بدون غش".
  if (WITHOUT.test(t[end]?.n ?? '') && CHEATS.match(t, end + 1)) return null

  // "ابنِ لي بيتاً بمكان مفتوح": first there, then the building.
  if (lemma === 'make' || (head.want && !lemma)) {
    const at = words.findIndex((_, i) => WAYS.match(words, i)?.value === 'open')
    if (at >= 0) {
      const rest = [...words.slice(0, at), ...words.slice(at + WAYS.match(words, at)!.len)]
      while (/^(في|ب|علي|ع|in|on|at)$/.test(rest[at - 1]?.n ?? '')) rest.splice(at - 1, 1)
      const left = new Words(rest, text)
      const built = left.done || (left.take(BUILDING) && left.done) ? [{ tool: 'minecraft.build' as const, args: { design: 'house' }, lemma: 'make' as const, openEnded: true }] : build(new Words(rest, text), head, verb)
      return built && [{ tool: 'minecraft.go', args: { to: 'open' }, lemma: 'move', openEnded: true }, ...built]
    }
  }

  return world(w, head, verb, own) ?? play(w, head, verb, named, inGame, own) ?? rules(w, head) ?? sky(w, head, own) ?? going(w, head, verb, own) ?? goOn(w, own) ?? take(w, head) ?? change(w, head, own, t, from) ?? build(w, head, verb)
}

const UNREAL: Partial<Record<MinecraftCommand['tool'], [tool: 'unreal.build' | 'unreal.rebuild' | 'unreal.undo', allowed: RegExp]>> = {
  'minecraft.build': ['unreal.build', /^(design|size|floors|walls|roof|trim|floor|base|accent)$/],
  // "كبّره" may mean any object of the level, so only what a building alone has is settled here.
  'minecraft.change': ['unreal.rebuild', /^(floors|addFloors|walls|roof|trim|floor|base|accent)$/],
  'minecraft.undo': ['unreal.undo', /^$/]
}
export interface UnrealCommand { tool: 'unreal.build' | 'unreal.rebuild' | 'unreal.undo' | 'unreal.import'; args: Record<string, unknown>; lemma: Lemma; openEnded?: boolean }
/** The same buildings, put up in an open Unreal level: "ابنِ قلعة" in front of the editor, or "… في Unreal" anywhere. */
export function unrealBuilding(t: readonly Token[], from: number, end: number, head: MinecraftHead, text: string, inFront: boolean): UnrealCommand[] | null {
  const words: Token[] = t.slice(0, from)
  let named = false
  for (let i = from; i < end; i++) {
    const app = t[i]!.quoted ? null : L.APPS.match(t, i, end)
    if (app?.value !== 'Unreal') { words.push(t[i]!); continue }
    if (words.length > from && /^(في|علي|ع|جوا|داخل|in|on)$/.test(words.at(-1)!.n)) words.pop()
    named = true
    i += app.len - 1
  }
  if (!named && !inFront) return null
  const found = minecraft(words, from, words.length, head, text, true)
  const out = found?.map(({ tool, args, ...rest }): UnrealCommand | null => {
    const [to, allowed] = UNREAL[tool] ?? []
    return to && Object.keys(args).every((k) => allowed!.test(k)) && (to !== 'unreal.build' || (args.design && args.design !== 'pixel_art')) ? { ...rest, tool: to, args } : null
  })
  return out?.every((c) => c !== null) ? (out as UnrealCommand[]) : null
}

const BRING = /^(?:و|ف)?(?:استورد|انقل|نقل|صدر|ودي|حول|دخل|ارسل|ابعث|جيب|هات|import|bring|send|export|move)(ه|ها|هم|لي|لي?ه|لي?ها)?$/
const MODEL = /^(?:ال)?(?:مجسم|موديل|نموذج|تصميم|شكل|مشهد|شغل|it|this|model)$/
/** "… وانقلها إلى أنريل" begins something new, although "move" alone is no verb of the grammar. */
export const startsBringing = (t: readonly Token[], i: number, end: number): boolean => {
  if (!BRING.test(t[i]?.n ?? '') || t[i]!.quoted) return false
  for (let j = i + 1; j < Math.min(end, i + 7); j++) if (L.APPS.match(t, j, end)?.value === 'Unreal') return true
  return false
}
/** "انقله إلى أنريل": what is open in Blender goes into the level. A file or a folder that is named goes the usual way. */
export function bringing(t: readonly Token[], from: number, end: number, fromBlender: boolean): UnrealCommand[] | null {
  const verb = BRING.exec(t[from]?.n ?? '')
  if (!verb) return null
  let object = !!verb[1]?.match(/(?:ه|ها|هم)$/)
  let blender = false
  let to = false
  for (let i = from + 1; i < end; i++) {
    const app = t[i]!.quoted ? null : L.APPS.match(t, i, end)
    if (app?.value === 'Unreal') { to = true; i += app.len - 1 }
    else if (app?.value === 'Blender') { blender = true; i += app.len - 1 }
    else if (MODEL.test(t[i]!.n) && !object) object = true
    else if (!/^(?:من|الي|ل|في|علي|ع|جوا|داخل|هذا|هاد|هاي|هذه|اللي|الذي|from|to|into|in|the)$/.test(t[i]!.n)) return null
  }
  // Without Blender in front or in the sentence, "انقله" may be about anything.
  return to && (blender || (object && fromBlender)) ? [{ tool: 'unreal.import', args: {}, lemma: 'make' }] : null
}

/** A cursor that gives up on the first word nobody asked for. */
class Words {
  i = 0
  constructor(readonly t: readonly Token[], readonly text: string) {}
  get at(): Token | undefined { return this.t[this.i] }
  take<T>(lex: Lexicon<T>): { value: T } | null { const m = lex.match(this.t, this.i); if (m) this.i += m.len; return m }
  has(lex: Lexicon<unknown>): boolean { return this.t.some((_, i) => lex.match(this.t, i)) }
  skip(): void {
    for (;;) {
      const tok = this.at
      if (!tok) return
      if (tok.n === ',' || tok.n === 'و') { this.i++; continue }
      if (!(this.take(L.PREPOSITIONS) || this.take(HERE) || this.take(L.TAIL))) return
    }
  }
  get done(): boolean { this.skip(); return !this.at }
  rest(): string {
    const [a, b] = [this.t[this.i], this.t.at(-1)]
    this.i = this.t.length
    return a && b ? this.text.slice(a.start, b.end).trim() : ''
  }
}
type Own = (test: RegExp) => boolean

function world(w: Words, head: MinecraftHead, verb: string, own: Own): MinecraftCommand[] | null {
  const start = w.i
  const back = (): null => { w.i = start; return null }
  const lemma = head.lemma ?? 'go'
  if (own(LEAVE) || (head.lemma === 'close' && w.has(WORLD))) {
    let out = false
    for (;;) {
      w.skip()
      if (w.take(MENU) || w.take(WORLD)) { out = true; continue }
      break
    }
    return out && w.done ? [{ tool: 'minecraft.world', args: { action: 'leave' }, lemma }] : back()
  }
  // "سوّي single player": into the world that was played last.
  if (w.has(SINGLE) && (head.lemma || ENTERING.test(verb) || head.want)) {
    own(ENTERING)
    w.skip()
    w.take(MODE_WORD)
    if (w.take(SINGLE) && w.done) return [{ tool: 'minecraft.world', args: { action: 'open' }, lemma }]
    return back()
  }
  if (!w.has(WORLD)) return back()
  own(ENTERING)
  const making = head.lemma === 'make' || (!head.lemma && head.want)
  if (!making && !['open', 'go', 'play'].includes(head.lemma ?? '') && !ENTERING.test(verb)) return back()
  const args: Record<string, unknown> = {}
  let fresh = making
  let seen = false
  let last = false
  let from = -1
  for (;;) {
    if (w.done) break
    if (w.take(WORLD)) { seen = true; from = w.i; continue }
    if (w.take(LAST)) { last = true; continue }
    if (w.take(L.NEW_WORD)) { fresh = true; continue }
    if (w.take(MODE_WORD)) continue
    const mode = w.take(MODES)
    if (mode) { args.mode = mode.value; fresh = true; continue }
    if (w.take(FLAT)) { args.type = 'flat'; fresh = true; continue }
    if (WITH.test(w.at!.n)) { w.i++; continue }
    if (WITHOUT.test(w.at!.n) && CHEATS.match(w.t, w.i + 1)) { w.i++; w.take(CHEATS); args.cheats = false; continue }
    if (w.take(CHEATS)) { args.cheats = true; continue }
    if (w.at!.n === PEACEFUL) { w.i++; args.monsters = false; fresh = true; continue }
    if (/^و?(?:يكون|تكون|بكون|خليه|خليها|يعني|مفتوح)$/.test(w.at!.n)) { w.i++; continue }
    const named = w.take(L.NAMED_WORD)
    // "افتح عالم القلعة": right after the word, the rest is its name.
    if (seen && (named || (!fresh && !last && w.i === from))) { const name = w.rest(); if (!name || name.length > 32) return back(); args.name = name; continue }
    return back()
  }
  if (!seen) return back()
  // A half-heard sentence would leave a wrong world behind, so this waits for its end.
  return [{ tool: 'minecraft.world', args: { action: fresh ? 'create' : 'open', ...args }, lemma, openEnded: true }]
}

function play(w: Words, head: MinecraftHead, verb: string, named: boolean, inGame: boolean, own: Own): MinecraftCommand[] | null {
  const start = w.i
  if (!inGame) return null
  const entering = own(ENTERING) || ['open', 'go', 'play'].includes(head.lemma ?? '')
  let meant = named && entering
  w.skip()
  if (w.take(ENTER) || (entering && w.take(THIS_GAME))) { w.take(THIS_GAME); meant = true }
  if (meant && w.done && (entering || !head.lemma || head.lemma === 'press' || head.lemma === 'make')) return [{ tool: 'minecraft.play', args: {}, lemma: head.lemma ?? 'play' }]
  if (/^(العب|play)$/.test(verb) && w.done) return [{ tool: 'minecraft.play', args: {}, lemma: 'play', openEnded: true }]
  w.i = start
  return null
}

const FILLS = /^و?(?:يكون|تكون|بكون|خليه|خليها|العالم|عالم)$/
/** "وبدون وحوش ويكون سرفايفل": the rules of the world that is open. */
function rules(w: Words, head: MinecraftHead): MinecraftCommand[] | null {
  const start = w.i
  const out: MinecraftCommand[] = []
  const add = (command: string, purpose: string): void => { out.push({ tool: 'minecraft.command', args: { command, purpose }, lemma: head.lemma ?? 'set' }) }
  let peaceful = false
  while (!w.done) {
    if (w.at!.n === PEACEFUL) { w.i++; peaceful = true; add('difficulty peaceful', 'جعلت العالم بلا وحوش'); continue }
    if (FILLS.test(w.at!.n)) { w.i++; continue }
    if (w.take(MODE_WORD)) continue
    const mode = w.take(MODES)
    if (!mode || mode.value === 'hardcore') { w.i = start; return null }
    add(`gamemode ${mode.value}`, mode.value === 'creative' ? 'حوّلتك إلى النمط الإبداعي' : 'حوّلتك إلى نمط النجاة')
  }
  if (peaceful) return out
  w.i = start
  return null
}

function sky(w: Words, head: MinecraftHead, own: Own): MinecraftCommand[] | null {
  const start = w.i
  const say = ([command, purpose]: [string, string]): MinecraftCommand[] => [{ tool: 'minecraft.command', args: { command, purpose }, lemma: head.lemma ?? 'set' }]
  if (own(HALT)) { if (w.take(RAIN) && w.done) return say(['weather clear', 'وقفت المطر']); w.i = start; return null }
  const me = own(TURN_ME)
  if (me || head.lemma === 'make' || head.lemma === 'open' || head.lemma === 'set' || head.lemma === 'change' || head.lemma === 'go' || !head.lemma) {
    w.skip()
    const about = !!w.take(SKY)
    w.skip()
    const sort = !!w.take(MODE_WORD)
    w.skip()
    const mode = w.take(MODES)
    if (mode && mode.value !== 'hardcore' && !about && (me || sort || head.lemma) && w.done) return say([`gamemode ${mode.value}`, mode.value === 'creative' ? 'حوّلتك إلى النمط الإبداعي' : 'حوّلتك إلى نمط النجاة'])
    const what = !me && !sort && !mode ? w.take(TIMES) ?? w.take(WEATHER) : null
    if (what && head.lemma && (about || head.pronoun || head.lemma === 'set') && w.done) return say(what.value)
  }
  w.i = start
  return null
}

function going(w: Words, head: MinecraftHead, verb: string, own: Own): MinecraftCommand[] | null {
  const start = w.i
  if (!own(MOVING)) return null
  let to: Way | null = null
  let blocks: number | undefined
  for (;;) {
    if (w.done) break
    const way = w.take(WAYS)
    if (way) { if (to) { w.i = start; return null } to = way.value; continue }
    if (!to && (w.take(BUILDING) ?? w.take(DESIGN))) { to = 'build'; continue }
    const n = parseNumber(w.t, w.i)
    if (n && Number.isInteger(n.value) && n.value > 0 && n.value <= 500) { blocks = n.value; w.i += n.len; w.take(STEPS); continue }
    if (w.take(L.DEGREE)) continue
    w.i = start
    return null
  }
  // "طير" alone may still go on with "لمكان فاضي", "لقدام" with "عشرين خطوة".
  const alone = !to || (!blocks && /^(?:up|down|forward|back|left|right)$/.test(to))
  to ??= FLYING.test(verb) ? 'up' : WALKING.test(verb) ? 'forward' : null
  if (!to) { w.i = start; return null }
  return [{ tool: 'minecraft.go', args: { to, ...(blocks && { blocks }) }, lemma: head.lemma ?? 'move', ...(alone && { openEnded: true }) }]
}

function goOn(w: Words, own: Own): MinecraftCommand[] | null {
  const start = w.i
  if (own(GO_ON)) { w.skip(); if ((w.take(BUILDING) || w.take(DESIGN)) && w.done) return [{ tool: 'minecraft.build', args: { resume: true }, lemma: 'make' }] }
  w.i = start
  return null
}

function take(w: Words, head: MinecraftHead): MinecraftCommand[] | null {
  if (head.lemma !== 'delete') return null
  const start = w.i
  w.skip()
  const what = w.take(BUILDING) ?? w.take(DESIGN)
  if (what) w.take(SIZES)
  if ((what || head.pronoun) && w.done) return [{ tool: 'minecraft.undo', args: { whole: true }, lemma: 'delete' }]
  w.i = start
  return null
}

function material(w: Words): string | null {
  const said = w.take(MATERIAL)
  // "حجر أسود" and "خشب غامق" are names of their own and were taken whole.
  if (said) { const shade = w.take(L.SHADES); return (shade && SHADED[`${said.value}.${shade.value}`]) || said.value }
  const color = w.take(L.COLORS)
  if (!color) return null
  const shade = w.take(L.SHADES)
  return (shade && SHADED[`${color.value}.${shade.value}`]) || (COLOR[color.value] ?? color.value)
}
/** Storeys in any wording: "طابقين", "3 طوابق", "طابق". */
function storeys(w: Words): number | null {
  if (w.take(TWO_STOREYS)) return 2
  const n = parseNumber(w.t, w.i)
  const start = w.i
  if (n) { w.i += n.len; if (w.take(STOREY) && Number.isInteger(n.value) && n.value >= 1 && n.value <= 8) return n.value; w.i = start; return null }
  return w.take(STOREY) ? 1 : null
}
function factor(w: Words, bigger: boolean): number {
  w.skip()
  const degree = w.take(L.DEGREE)
  if (degree) return degree.value === 'little' ? (bigger ? 1.2 : 0.85) : bigger ? 1.8 : 0.6
  if (/^(مرتين|بمرتين|الضعف|للضعف|twice)$/.test(w.at?.n ?? '')) { w.i++; return 2 }
  if (/^(للنص|لنص|النص|نص|half)$/.test(w.at?.n ?? '')) { w.i++; return 0.5 }
  return bigger ? 1.4 : 0.7
}

function change(w: Words, head: MinecraftHead, own: Own, t: readonly Token[], from: number): MinecraftCommand[] | null {
  const start = w.i
  const back = (): null => { w.i = start; return null }
  const lemma = head.lemma
  const done = (args: Record<string, unknown>, relative = false): MinecraftCommand[] => [{ tool: 'minecraft.change', args, lemma: lemma ?? 'set', ...(relative && { openEnded: true }) }]
  const thing = (): boolean => { w.skip(); return !!(w.take(BUILDING) ?? w.take(DESIGN)) }

  // "اعمل طابقين" alone does not say of what, so only verbs of adding count.
  const more = own(MORE) || (lemma === 'make' && t[from - 1]!.n === 'حط')
  if (more || own(LESS) || lemma === 'delete') {
    w.skip()
    const n = storeys(w)
    if (n === null) return back()
    w.take(EXTRA)
    thing()
    return w.done ? done({ addFloors: more ? n : -n }, true) : back()
  }
  if (lemma === 'grow' || lemma === 'shrink' || lemma === 'double' || lemma === 'halve') {
    const what = thing()
    if (!what && !head.pronoun) return back()
    const scale = lemma === 'double' ? 2 : lemma === 'halve' ? 0.5 : factor(w, lemma === 'grow')
    return w.done ? done({ scale }, true) : back()
  }
  if (!lemma && w.at) {
    const [verb, degree] = [w.at.n, L.DEGREE.match(w.t, w.i + 1)]
    if ((RAISE.test(verb) && degree) || LENGTHEN.test(verb)) {
      w.i += 1 + (degree?.len ?? 0)
      return w.done ? done({ taller: degree?.value === 'little' ? 1.15 : degree ? 1.7 : 1.35 }, true) : back()
    }
  }
  // "make it bigger", "make the roof red": the one English verb that both builds and changes.
  const english = lemma === 'make' && t[from - 1]!.n === 'make'
  const pronoun = head.pronoun || (english && w.at?.n === 'it')
  if (english && !pronoun) { w.skip(); if (!PARTS.match(w.t, w.i)) return back() }
  if (lemma && lemma !== 'set' && lemma !== 'change' && !english) return back()

  // "خلي السقف أحمر والحيطان حجر", "خليه أكبر", "السقف أحمر".
  const args: Record<string, unknown> = {}
  let relative = false
  for (;;) {
    if (w.done) break
    w.take(L.COLOR_WORD)
    w.skip()
    const part = w.take(PARTS)
    w.skip()
    if (part) {
      w.take(BUILDING) ?? w.take(DESIGN)
      w.take(L.COLOR_WORD)
      w.skip()
      const m = material(w)
      if (!m) return back()
      args[part.value] = m
      continue
    }
    if (!Object.keys(args).length && (w.take(BUILDING) ?? w.take(DESIGN))) { if (!lemma) return back(); w.skip() } else if (!pronoun || !lemma) return back()
    const cmp = w.take(L.COMPARE)
    if (cmp) { args.scale = factor(w, cmp.value > 1); relative = true; continue }
    const tall = w.take(TALLER)
    if (tall) { args.taller = tall.value; relative = true; w.skip(); const d = w.take(L.DEGREE); if (d) args.taller = d.value === 'little' ? (tall.value > 1 ? 1.15 : 0.9) : tall.value > 1 ? 1.7 : 0.6; continue }
    const floors = storeys(w)
    if (floors) { args.floors = floors; continue }
    const size = w.take(SIZES)
    if (size) { args.size = size.value; continue }
    const m = material(w)
    if (m) { args.walls = m; continue }
    return back()
  }
  return Object.keys(args).length ? done(args, relative) : back()
}

function build(w: Words, head: MinecraftHead, verb: string): MinecraftCommand[] | null {
  if (head.lemma !== 'make' && !(head.want && !head.lemma)) return null
  const args: Record<string, unknown> = {}
  const materials: Record<string, string> = {}
  let part: Part | null = null
  for (;;) {
    if (w.done) break
    if (!args.design && w.take(PIXELS)) { args.design = 'pixel_art'; continue }
    if (args.design === 'pixel_art') { const art = w.take(ART); if (art) { args.art = art.value; continue } }
    // "ارسم كريبر" needs no "pixel art": what is drawn here can only be a picture.
    const drawn = !args.design && DRAW.test(verb) ? w.take(ART) : null
    if (drawn) { args.design = 'pixel_art'; args.art = drawn.value; continue }
    if (args.design && w.take(VILLAGE)) { args.design = 'cottage'; continue }
    const design = w.take(DESIGN)
    if (design) { if (args.design) return null; args.design = design.value; continue }
    if (!args.design && w.take(L.SHAPES)) return null
    const floors = storeys(w)
    if (floors) { args.floors = floors; continue }
    const size = w.take(SIZES)
    if (size) { if (part) return null; args.size = size.value; continue }
    w.take(L.COLOR_WORD)
    const named = w.take(PARTS)
    if (named) { part = named.value; continue }
    const m = material(w)
    if (!m) return null
    const place = part ?? 'walls'
    if (materials[place]) return null
    materials[place] = m
    part = null
  }
  if (!args.design || part) return null
  if (args.design === 'pixel_art' && !args.art) return null
  // "سور" is the thing itself here, and its colour is that of its stones.
  return [{ tool: 'minecraft.build', args: { ...args, ...materials }, lemma: 'make' }]
}

