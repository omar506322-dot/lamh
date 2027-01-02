/**
 * What people say to Minecraft. As strict as the rest of the grammar: every word has to be understood, otherwise the brain
 * takes over. "بيت" and "كبّره" mean something here only when the game (or its launcher) is in front, or was named.
 */
import type { Design } from '../minecraft/designs'
import { MATERIAL_WORDS } from '../minecraft/blocks'
import { TOPICS } from '../minecraft/topics'
import { book, coasterThemes, offered, type Book } from '../minecraft/encyclopedia'
import * as L from './lexicon'
import { Lexicon, type Lemma } from './lexicon'
import { normalize, parseNumber, tokenize, type Token } from './normalize'
import { PEACEFUL } from './reword'

interface MinecraftCommand { tool: 'minecraft.build' | 'minecraft.change' | 'minecraft.undo' | 'minecraft.command' | 'minecraft.world' | 'minecraft.play' | 'minecraft.go' | 'minecraft.catalog' | 'input.hotkey'; args: Record<string, unknown>; lemma: Lemma; openEnded?: boolean }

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
const TO_MODE: Record<'creative' | 'survival', [command: string, purpose: string]> = { creative: ['gamemode creative', 'حوّلتك إلى النمط الإبداعي'], survival: ['gamemode survival', 'حوّلتك إلى نمط النجاة'] }
const FLAT = new Lexicon<true>([[true, 'سوبر فلات|سوبرفلات|سوبر فلت|فلات|مسطح|مسطحة|ارض مسطحة|أرضه مسطحة|سهل مسطح|superflat|super flat|flat']])
const CHEATS = new Lexicon<true>([[true, 'غش|شيت|شيتات|شيتس|تشيت|تشيتس|cheats|cheat|أوامر|كوماند|كوماندز|commands']])
const WITH = /^(مع|وفيه|فيه|مفعل|مفعله|شغال|شغاله|بتشغيل|with)$/
const WITHOUT = /^(بدون|بلا|من غير|without)$/

const DESIGN = new Lexicon<Design>([
  ['cottage', 'بيت|بيوت|منزل|دار|بيتا|منزلا|كوخا|كوخ|house|home|cottage|cabin'],
  ['house', 'بيت حديث|بيت مودرن|بيت عصري|منزل حديث|فيلا|فيلا حديثة|modern house|villa'],
  ['castle', 'قلعة|قصر|حصن|قصرا|حصنا|castle|palace'], ['tower', 'برج|برجا|ابراج|tower'], ['bridge', 'جسر|جسرا|كبري|كوبري|bridge'], ['pyramid', 'هرم|هرما|pyramid'],
  ['pagoda', 'معبد|معبد ياباني|باغودا|pagoda|japanese temple'], ['mosque', 'مسجد|مسجدا|جامع|mosque'], ['lighthouse', 'منارة|فنار|lighthouse'], ['ship', 'سفينة|مركب|قارب|ship|boat'],
  ['garden', 'حديقة|جنينة|garden'], ['pool', 'مسبح|مسبحا|بركة|بركة سباحة|حمام سباحة|pool|swimming pool'], ['farm', 'مزرعة|farm'], ['fountain', 'نافورة|fountain'], ['statue', 'تمثال|تمثالا|statue'], ['wall', 'سور|سورا|wall']
])
/** Everything in the encyclopedia by its names; made again when a newer copy arrives. */
let known: { from: Book; kinds: Lexicon<string>; styles: Lexicon<string>; coasters: Lexicon<string> } | null = null
function names(): { kinds: Lexicon<string>; styles: Lexicon<string>; coasters: Lexicon<string> } {
  const from = book()
  if (known?.from !== from) known = { from, kinds: new Lexicon(offered(from).map((e) => [e.id, e.names.join('|')])), styles: new Lexicon([...from.styles.values()].map((s) => [s.id, s.names.join('|')])), coasters: new Lexicon(coasterThemes(from).map(([id, themes]) => [id, themes.join('|')])) }
  return known
}
/** An entry the ready designs would swallow although it is another thing. */
const RATHER: ReadonlySet<string> = new Set(['palace', 'university'])
/** How many words from here are the name of an entry; one after a name that began earlier counts as part of it. */
export function kindAt(t: readonly Token[], i: number, end: number): number {
  for (let back = Math.min(3, i); back > 0; back--) { const m = names().kinds.match(t, i - back, end); if (m && m.len > back) return m.len - back }
  return names().kinds.match(t, i, end)?.len ?? 0
}
const STYLE_WORD = new Lexicon<true>([[true, 'ستايل|ستايله|ستايلها|استايل|استايله|استايلها|اسطايل|ستيل|ستايلو|طراز|طرازه|طرازها|طابع|نمط|نمطه|نمطها|شكل|شكله|شكلها|تصميم|تصميمه|تصميمها|style|look|design']])
const OTHER = /^(?:ال)?(?:ثاني|تاني|اخر|اخري|مختلف|غيره|غير|جديد|another|different|other|new)$/
const THAT = /^(?:هذا|هاد|هذاك|هداك|هذه|هاي|هالـ?|this|that)$/
const OWNER = /^(?:تبع|تبعه|تبعها|حق|حقه|حقها|مال|بتاع|بتاعه|بتاعها|of|for)$/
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
const BACK_TO_GAME = new Lexicon<true>([[true, 'back to game|back to the game|باك تو جيم|باك تو قيم|باك تو غيم']])
const BECOMES = /^(?:يكون|تكون|يكونلي|يصير|تصير|بكون|يصبح|be|become)$/
const DESIGNS = /^(?:صمم|صممي|صمملي|design)$/
const TURN_ME = /^(خليني|حولني|صيرني|اعملني|سويني)$/

/** How and where, said around the building: it is always built by commands, and always in front of the player. */
const BY_COMMANDS = /^(?:و)?ب(?:ال)?(?:كود|اكواد|كودات|اوامر|امر|كوماند|كوماندز|كوماندات|كوماندس|سكربت|شات|برمجه)$/
const BY_MEANS = /^(?:باستخدام|باستعمال|بواسطه|using|with)$/
const COMMANDS = /^(?:ال)?(?:كود|اكواد|كودات|اوامر|كوماند|كوماندز|code|codes|commands)$/
const NOT_BY = /^و?(?:مو|مش|مب|بدون|بلا|ليس|وليس|not|without)$/
const BY_HANDS = /^(?:ب)?(?:ال)?(?:بلوك|بلوكه|بلوكات|مكعب|مكعبا|شنطه|حقيبه|انفنتوري|ايد|ايدك|يد|يدك|يدوي|يدويا|ماوس|inventory|hand)$/
const SPOT = /^(?:من|في|ب|عند|علي|ع|من ?عند)$/
const PLACE = /^(?:ب|من|عال|بال)?(?:ال)?(?:نقطه|مكان|محل|موقع|مطرح|مكاني|محلي|وين|حيث)$/
const WHICH = /^(?:اللي|الي|يلي|الذي|التي|ما|انا|هاد|هاي|هذا|هذه|نفس)$/
const STANDING = /^(?:واقف|واقفه|موجود|موجوده|قاعد|بقف|اقف)$/
const IN_IT = /^(?:فيه|فيها|عليه|عليها|عنده|عندها|هلا|الان|هسا)$/

/** "من النقطة اللي أنا واقف فيها", "بالأكواد", "مش بلوكة بلوكة": true of every build, so the words are left out. */
function withoutManner(words: Token[]): Token[] {
  const out: Token[] = []
  for (let i = 0; i < words.length; ) {
    const n = (k: number): string => words[k]?.n ?? ''
    let k = i
    if (SPOT.test(n(k))) k++
    if (PLACE.test(n(k))) {
      k++
      const from = k
      while (WHICH.test(n(k))) k++
      if (STANDING.test(n(k))) { k++; while (IN_IT.test(n(k))) k++; i = k; continue }
      // "مكان ما أنا" says the same without "standing".
      if (k > from && n(k - 1) === 'انا') { while (IN_IT.test(n(k))) k++; i = k; continue }
    }
    if (BY_COMMANDS.test(n(i)) || ((BY_MEANS.test(n(i)) || n(i) === 'ب') && COMMANDS.test(n(i + 1)))) { i += BY_COMMANDS.test(n(i)) ? 1 : 2; continue }
    if (NOT_BY.test(n(i)) && BY_HANDS.test(n(i + 1))) { i += 2; while (BY_HANDS.test(n(i))) i++; continue }
    out.push(words[i++]!)
  }
  return out
}

interface MinecraftHead { lemma: Lemma | null; pronoun: boolean; want: boolean }

/** "كمّل البناء" finishes the build that was left; the bare "كمّل" goes on with whatever was paused. */
export const finishesBuild = (t: readonly Token[], i: number, end: number): boolean => GO_ON.test(t[i]!.n) && !!(BUILDING.match(t, i + 1, end) ?? DESIGN.match(t, i + 1, end) ?? names().kinds.match(t, i + 1, end))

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
  let words: Token[] = []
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
  // "كسر" breaks nothing anywhere else.
  if (!head.lemma && BREAK.test(words[0]?.n ?? '')) head = { lemma: 'delete', pronoun: /(?:ه|ها|هم)$/.test(words[0]!.n), want: false }, words = words.slice(1), from++
  if (words[0]?.n === 'تراجع' && words[1]?.n === 'عن' && (BUILDING.match(words, 2) ?? DESIGN.match(words, 2))?.len === words.length - 2) return [{ tool: 'minecraft.undo', args: {}, lemma: 'make' }]
  // Another program in the same sentence, or a word in quotation marks, is not for this table.
  if (words.some((w, i) => w.quoted || (L.APPS.match(words, i) && !kindAt(words, i, words.length)))) return null
  const { lemma } = head
  // "عالم مع أوامر" means the commands themselves.
  if ((lemma === 'make' || head.want) && !words.some((_, i) => WORLD.match(words, i))) words = withoutManner(words)
  const w = new Words(words, text)
  const verb = lemma ? t[from - 1]!.n : w.at?.n ?? ''
  const own = (test: RegExp): boolean => { if (lemma || !test.test(verb)) return test.test(verb); w.i++; return true }

  // Said about cheats after the end of what looks like a whole sentence: "عالم كرييتف | بدون غش".
  if (WITHOUT.test(t[end]?.n ?? '') && CHEATS.match(t, end + 1)) return null

  // "ابنِ لي بيتاً بمكان مفتوح": first there, then the building.
  if (lemma === 'make' || (head.want && !lemma)) {
    const at = words.findIndex((_, i) => WAYS.match(words, i)?.value === 'open' && !kindAt(words, i, words.length))
    if (at >= 0) {
      const rest = [...words.slice(0, at), ...words.slice(at + WAYS.match(words, at)!.len)]
      while (/^(في|ب|علي|ع|in|on|at)$/.test(rest[at - 1]?.n ?? '')) rest.splice(at - 1, 1)
      const left = new Words(rest, text)
      const built = left.done || (left.take(BUILDING) && left.done) ? [{ tool: 'minecraft.build' as const, args: { design: 'house' }, lemma: 'make' as const, openEnded: true }] : build(new Words(rest, text), head, verb)
      return built && [{ tool: 'minecraft.go', args: { to: 'open' }, lemma: 'move', openEnded: true }, ...built]
    }
  }

  // The button of the pause menu, by its name or its meaning.
  if (w.take(BACK_TO_GAME) && w.done) return [{ tool: 'input.hotkey', args: { keys: ['escape'] }, lemma: 'press' }]
  w.i = 0
  // "صمّم", and nothing more: what it can build is the answer.
  if (w.done && !head.pronoun && (BUILDS.test(verb) || DESIGNS.test(verb))) return [{ tool: 'minecraft.catalog', args: {}, lemma: 'make', openEnded: true }]
  w.i = 0
  return world(w, head, verb, own) ?? play(w, head, verb, named, inGame, own) ?? rules(w, head) ?? sky(w, head, own) ?? going(w, head, verb, own) ?? goOn(w, own) ?? take(w, head) ?? change(w, head, own, t, from) ?? build(w, head, verb)
}

const UNREAL: Partial<Record<MinecraftCommand['tool'], [tool: 'unreal.build' | 'unreal.rebuild' | 'unreal.undo', allowed: RegExp]>> = {
  'minecraft.build': ['unreal.build', /^(design|size|floors|walls|roof|trim|floor|base|accent)$/],
  // "كبّره" may mean any object of the level, so only what a building alone has is settled here.
  'minecraft.change': ['unreal.rebuild', /^(floors|addFloors|walls|roof|trim|floor|base|accent)$/],
  'minecraft.undo': ['unreal.undo', /^$/]
}
interface UnrealCommand { tool: 'unreal.build' | 'unreal.rebuild' | 'unreal.undo' | 'unreal.import'; args: Record<string, unknown>; lemma: Lemma; openEnded?: boolean }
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
  const out = found?.map(({ tool, args: said, ...rest }): UnrealCommand | null => {
    const { kind, ...others } = said
    const args: Record<string, unknown> = kind === 'palace' ? { design: 'castle', ...others } : said
    const [to, allowed] = UNREAL[tool] ?? []
    return to && Object.keys(args).every((k) => allowed!.test(k)) && !(Number(args.floors) > 8) && (to !== 'unreal.build' || (args.design && args.design !== 'pixel_art')) ? { ...rest, tool: to, args } : null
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
  /** A ready design or an entry of the encyclopedia, whichever name is longer; "short" leaves the words behind it to be a style. */
  thing(short = false): { design: Design } | { kind: string } | null {
    const end = short ? this.i + 1 : undefined
    const design = DESIGN.match(this.t, this.i, end)
    const kind = names().kinds.match(this.t, this.i, end)
    if (kind && (!design || kind.len > design.len || (kind.len === design.len && RATHER.has(kind.value)))) { this.i += kind.len; return { kind: kind.value } }
    if (design) { this.i += design.len; return { design: design.value } }
    return short ? this.thing() : null
  }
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

const TOPIC = new Lexicon<string>(TOPICS.map((x) => [x.id, x.words]))
/** Said between the building and what it is about: "محل بيع قمح", "مطعم عن القمح", "بيت خاص بالقطط". */
const ABOUT = /^(?:ال|ل|ب)?(?:بيع|يبيع|تبيع|يقدم|عن|ثيمه|ثيم|موضوعه|موضوعها|فكرته|خاص|خاصه|مخصص|متخصص|تبع|حق|بتاع|كله|كلها|كلو|selling|about|for|themed)$/
const PLAIN_THINGS: ReadonlySet<string> = new Set(['statue', 'pixel_art', 'ship', 'bridge', 'wall', 'pyramid'])
const HOUSES: ReadonlySet<string> = new Set(['houses', 'shops', 'civic', 'castles', 'towers', 'skyscrapers', 'industry', 'gardens', 'fun'])
const mayBeAbout = (thing: Record<string, unknown>): boolean => (thing.design ? !PLAIN_THINGS.has(String(thing.design)) : HOUSES.has(book().entries.get(String(thing.kind))?.group ?? ''))
/** What the building is about; "وقمح" is something else beside it. */
function topic(w: Words): string | null {
  const start = w.i
  while (ABOUT.test(w.at?.n ?? '')) w.i++
  const m = TOPIC.match(w.t, w.i)
  if (!m || m.conj) { w.i = start; return null }
  w.i += m.len
  return m.value
}
/** "a wheat restaurant": before the building, and only right before it. */
function topicFirst(w: Words): string | null {
  const start = w.i
  if (!/^[a-z]/.test(w.at?.n ?? '')) return null
  const about = topic(w)
  const at = w.i
  const thing = about ? w.thing() : null
  w.i = thing && mayBeAbout(thing) ? at : start
  return w.i === at && about ? about : null
}
/** The building inside a few words that are not an order: what a model wrote as the purpose of its build. */
export function buildingIn(text: string): Record<string, unknown> | null {
  const [found] = things(tokenize(text), 0, true).found
  return found ?? null
}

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
    add(...TO_MODE[mode.value])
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
    if (mode && mode.value !== 'hardcore' && !about && (me || sort || head.lemma) && w.done) return say(TO_MODE[mode.value])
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
    if (!to && (w.take(BUILDING) ?? w.thing())) { to = 'build'; continue }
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
  if (own(GO_ON)) { w.skip(); if ((w.take(BUILDING) || w.thing()) && w.done) return [{ tool: 'minecraft.build', args: { resume: true }, lemma: 'make' }] }
  w.i = start
  return null
}

const BREAK = /^(?:و|ف)?(?:كسر|كسري|كسره|كسرها|كسرهم|كسرلي|اكسر|اكسره|اكسرها|اكسرهم|اكسرلي|هدم|اهدم|اهدمه|اهدمها|اهدمهم|دمر|دمره|دمرها|دمرهم|فجر|نظف|خرب|destroy|demolish)$/
const ALL_OF = /^(?:ب|ل)?(?:ال)?(?:كل|كلو|كله|كلها|كلهم|كلشي|كلشيء|جميع|كافه|all|everything)$/
const THINGS_BUILT = /^(?:ال)?(?:شي|اشي|شيء|اشياء|اشيا|شغلات|مباني|مبان|بنايات|ابنيه|بيوت|بناء|بنا|buildings|builds|things|of|the)$/
const THAT_WHICH = /^(?:اللي|الي|يلي|الذي|التي|ما|مما|that|which|you)$/
const YOU_BUILT = /^(?:انت|هو|قد|بنيته|بنيتها|بنيتهم|بنيتهن|بنيتو|بنيت|بنيتوا|سويته|سويتها|سويتهم|سويتو|سويت|عملته|عملتها|عملتهم|عملتو|عملت|صنعته|built|made|هون|هنا|هان|لي|بالعالم|you|كله|كلو|كلها|كلهم)$/
/** "كل شي بنيته": all of it. "اللي بنيته": what was built last. */
function everything(w: Words): 'all' | 'last' | null {
  const start = w.i
  let [all, built] = [false, false]
  for (; w.i < w.t.length; w.i++) {
    const { n } = w.at!
    if (ALL_OF.test(n)) all = true
    else if (/^(?:بنيت|سويت|عملت|صنعت|built|made)/.test(n)) built = true
    else if (!THINGS_BUILT.test(n) && !THAT_WHICH.test(n) && !YOU_BUILT.test(n) && !w.at!.punct) { w.i = start; return null }
  }
  if (all) return 'all'
  w.i = start
  return built ? 'last' : null
}

function take(w: Words, head: MinecraftHead): MinecraftCommand[] | null {
  if (head.lemma !== 'delete') return null
  const start = w.i
  const all = everything(w)
  if (all) return [{ tool: 'minecraft.undo', args: all === 'all' ? { all: true } : { whole: true }, lemma: 'delete', ...(all === 'all' && { openEnded: true }) }]
  w.skip()
  const what = w.take(BUILDING) ?? w.thing()
  if (what) { w.take(SIZES); topic(w) }
  // The name goes along, so that only that one is taken away.
  if ((what || head.pronoun) && w.done) return [{ tool: 'minecraft.undo', args: { whole: true, ...(what && ('kind' in what ? { kind: what.kind } : 'design' in what ? { kind: what.design } : {})) }, lemma: 'delete' }]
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
  if (n) { w.i += n.len; if (w.take(STOREY) && Number.isInteger(n.value) && n.value >= 1 && n.value <= 40) return n.value; w.i = start; return null }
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
  // "حوّل" goes to a window everywhere else; here it turns what stands into something else.
  const lemma = head.lemma === 'go' && /^(?:حول|بدل)/.test(t[from - 1]?.n ?? '') ? 'change' : head.lemma
  const done = (args: Record<string, unknown>, relative = false): MinecraftCommand[] => [{ tool: 'minecraft.change', args, lemma: lemma ?? 'set', ...(relative && { openEnded: true }) }]
  const thing = (): boolean => { w.skip(); return !!(w.take(BUILDING) ?? w.thing()) }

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
  // "حوّل الأفعوانية إلى مائية", "خلي الأفعوانية خشبية": another track, not other colours.
  if (lemma === 'change' || lemma === 'set') {
    w.skip()
    const coaster = (): string | null => { w.skip(); const m = names().kinds.match(w.t, w.i); if (!m || (m.value !== 'roller_coaster' && !coasterThemes().some(([id]) => id === m.value))) return null; w.i += m.len; return m.value }
    const first = coaster()
    const to = coaster() ?? (first ? w.take(names().coasters)?.value : null) ?? ((head.pronoun || lemma === 'set') && first !== 'roller_coaster' ? first : null)
    if (to && w.done && (first || head.pronoun)) return done({ style: to })
    w.i = start
  }
  // "خليه محل قمح", "أريد أن يكون مطعم قمح", "حوّل المطعم إلى محل عسل": another building in the same place.
  if (['change', 'set', 'make'].includes(lemma ?? '') || head.want) {
    w.skip()
    if (w.at?.n === 'ان') w.i++
    const being = BECOMES.test(w.at?.n ?? '') && !!++w.i
    let to = being || head.pronoun || lemma === 'change' ? w.thing() : null
    let about = to && mayBeAbout(to) ? topic(w) : being || head.pronoun ? topic(w) : null
    w.skip()
    const second = to && lemma === 'change' && !w.done ? w.thing() : null
    if (second) { to = second; about = mayBeAbout(second) ? topic(w) : null }
    if (w.done && (to || about) && (second || being || head.pronoun)) return done({ ...(to && { kind: 'kind' in to ? to.kind : to.design }), ...(about && { about }) }, true)
    w.i = start
  }
  // "غيّر ستايل البيت [إلى ياباني]", "أريد ستايلاً آخر", "خلي شكله ياباني".
  if ((lemma ? ['change', 'set', 'make'].includes(lemma) : head.want || w.at?.n === 'another') && !(lemma === 'make' && !head.want && !STYLE_WORD.match(w.t, w.i))) {
    w.skip()
    if (THAT.test(w.at?.n ?? '')) w.i++
    let other = OTHER.test(w.at?.n ?? '')
    if (other) w.i++
    if (w.take(STYLE_WORD)) {
      const owner = (): void => { w.skip(); while (OWNER.test(w.at?.n ?? '')) { w.i++; w.skip() } }
      owner()
      let coaster = false
      const style = (): string | null => { w.skip(); const s = (coaster ? names().coasters.match(w.t, w.i) : null) ?? names().styles.match(w.t, w.i) ?? names().coasters.match(w.t, w.i); if (s) w.i += s.len; return s?.value ?? null }
      let to = style()
      const named = to ? null : w.take(BUILDING) ?? w.thing(true)
      const what = !!named
      coaster = !!named && 'kind' in named && named.kind === 'roller_coaster'
      owner()
      w.take(STYLE_WORD)
      to ??= style()
      if (!to && OTHER.test(w.at?.n ?? '')) { w.i++; other = true; owner(); if (!what && !(w.take(BUILDING) ?? w.thing(true)) && !w.done) other = false }
      // "بدي شكل البيت" asks for nothing.
      if (w.done && (to || other || lemma === 'change') && (lemma !== 'make' || to || other || what)) return done({ style: to ?? 'another' }, !to)
    }
    w.i = start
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
      w.take(BUILDING) ?? w.thing()
      w.take(L.COLOR_WORD)
      w.skip()
      const m = material(w)
      if (!m) return back()
      args[part.value] = m
      continue
    }
    if (!Object.keys(args).length && (w.take(BUILDING) ?? w.thing(true))) { if (!lemma) return back(); w.skip() } else if (!pronoun || !lemma) return back()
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
    w.take(STYLE_WORD)
    const style = lemma ? w.take(names().styles) : null
    if (style && !args.style) { args.style = style.value; continue }
    return back()
  }
  return Object.keys(args).length ? done(args, relative) : back()
}

function build(w: Words, head: MinecraftHead, verb: string): MinecraftCommand[] | null {
  if (head.lemma !== 'make' && !(head.want && !head.lemma)) return null
  // "ابنيه": the last one, here. "سوّيه" alone may mean anything.
  if (head.pronoun && BUILDS.test(verb) && w.done) return [{ tool: 'minecraft.build', args: { again: true }, lemma: 'make', openEnded: true }]
  const args: Record<string, unknown> = {}
  const materials: Record<string, string> = {}
  let part: Part | null = null
  for (;;) {
    if (w.done) break
    const long = names().kinds.match(w.t, w.i)
    if (long && long.len > 1 && !args.kind && !args.design && long.len >= (DESIGN.match(w.t, w.i)?.len ?? 0) + 1) { args.kind = long.value; w.i += long.len; continue }
    if (!args.design && w.take(PIXELS)) { args.design = 'pixel_art'; continue }
    if (args.design === 'pixel_art') { const art = w.take(ART); if (art) { args.art = art.value; continue } }
    // "ارسم كريبر" needs no "pixel art": what is drawn here can only be a picture.
    const drawn = !args.design && DRAW.test(verb) ? w.take(ART) : null
    if (drawn) { args.design = 'pixel_art'; args.art = drawn.value; continue }
    if (args.design && w.take(VILLAGE)) { args.design = 'cottage'; continue }
    // Before the names: "كبيرة" alone could be read as "like a well".
    const size = w.take(SIZES)
    if (size) { if (part) return null; args.size = size.value; continue }
    const styled = w.i
    if ((args.design || args.kind) && w.take(STYLE_WORD)) {
      w.skip()
      const style = w.take(names().styles)
      if (!style || args.style) { w.i = styled; return null }
      args.style = style.value
      continue
    }
    if (!args.design && !args.kind && !args.about) { const first = topicFirst(w); if (first) { args.about = first; continue } }
    if ((args.design || args.kind) && !args.about && mayBeAbout(args)) { const about = topic(w); if (about) { args.about = about; continue } }
    const thing = w.thing()
    if (thing) {
      if (args.design || args.kind) return null
      Object.assign(args, thing)
      continue
    }
    if (!args.design && !args.kind && w.take(L.SHAPES)) return null
    const high = inBlocks(w)
    if (high) { args.blocks = high; continue }
    const floors = storeys(w)
    if (floors) { args.floors = floors; continue }
    w.take(L.COLOR_WORD)
    const named = w.take(PARTS)
    if (named) { part = named.value; continue }
    const m = material(w)
    if (!m) {
      const style = args.design || args.kind ? w.take(names().styles) : null
      if (!style || args.style || part) return null
      args.style = style.value
      continue
    }
    const place = part ?? 'walls'
    if (materials[place]) return null
    materials[place] = m
    part = null
  }
  if ((!args.design && !args.kind) || part) return null
  if (args.design === 'pixel_art' && !args.art) return null
  // "سور" is the thing itself here, and its colour is that of its stones.
  return [{ tool: 'minecraft.build', args: { ...args, ...materials }, lemma: 'make' }]
}

// ───────────────────────────── Nothing but a building can be meant ─────────────────────────────

const BUILDS = /^(?:و|ف)?(?:ابن|ابني|ابنو|ابنوا|ابنيه|ابنيها|ابنيهم|ابنيلي|ابنيلنا|ابنيلو|ابنيلها|ابنلي|ابنولي|تبني|تبنيه|تبنيها|تبنيلي|يبني|يبنيه|يبنيلي|نبني|شيد|شيدلي|عمر|عمرلي|عمرها|عمره|build|construct)$/
const HEIGHT = /^(?:و|ب)?(?:طول|طوله|طولها|بطول|ارتفاع|ارتفاعه|ارتفاعها|علوه|علوها|height|tall|high|long)$/
/** "طوله عشر بلوكات": how high or how long it has to be. */
function inBlocks(w: Words): number | null {
  const start = w.i
  if (!HEIGHT.test(w.at?.n ?? '')) return null
  w.i++
  const n = parseNumber(w.t, w.i)
  if (n && Number.isInteger(n.value) && n.value >= 3 && n.value <= 150) {
    w.i += n.len
    w.take(STEPS)
    if (/^(?:تقريبا|حوالي|about)$/.test(w.at?.n ?? '')) w.i++
    return n.value
  }
  w.i = start
  return null
}
/** Between the verb and the thing, and around it, these change nothing. */
const SAYS_NOTHING = /^(?:لي|لنا|الي|اياه|اياها|هاد|هاي|هذا|هذه|هذاك|واحد|واحده|شي|اشي|شيء|كل|كله|كلها|كامل|كامله|متكامل|متكامله|احلي|اجمل|افضل|احسن|اكبر|حلو|حلوه|جميل|جميله|مرتب|مرتبه|فخم|فخمه|اسطوري|اسطوريه|خرافي|رهيب|كتير|كثير|جدا|يعني|انه|انها|يكون|تكون|a|an|the|some|nice|cool|beautiful|whole|complete)$/
const LOOKS_LIKE = /^(?:و)?(?:شكل|بشكل|زي|متل|مثل|نفس|شبه|كانه|كانها|like)$/
const TALL = /^(?:طويل|طويله|عالي|عاليه|واسع|واسعه|عريض|عريضه|tall|long|wide)$/
const AND_ANOTHER = /^(?:و.+|و|مع|ومع|جنبه|جنبها|حواليه|حواليها|حوله|حولها|وفيه|وفيها|and|with|plus)$/
const MOST_AT_ONCE = 4
/** Parts and shapes of the building itself. They are worth thinking about, as long as something can think. */
const MADE_OF = /^(?:و|ب|ول|ل)?(?:ال)?(?:قبه|قباب|دائري|دائريه|مدور|مدوره|مثلث|مثلثه|درج|بلكونه|بلكون|شلال|نهر|قبو|سرداب|ايدين|رجلين|جناحين|بينهم|بينهما|تحته|تحتها|عرضه|عرضها|dome|round|waterfall|river)$/

/**
 * The strict reading gave up, but somebody in the game says "build" and names a thing that is known. What is understood is
 * built: thinking about the rest would only keep them waiting. Null when it is not sure that a thing of its own is asked for,
 * and when its parts are described, unless nothing else could build it (`anyway`).
 */
export function looseBuild(t: readonly Token[], from: number, end: number, anyway = false): MinecraftCommand[] | null {
  const words = withoutManner(t.slice(from, end).filter((w) => !GAME.match([w], 0)))
  if (words.some((w) => w.quoted)) return null
  // The last verb that is followed by a thing: "من كل اللي بتقدر تبنيها، ابنيها على شكل مدينة".
  for (let v = words.length - 1; v >= 0; v--) {
    const verb = words[v]!.n
    const sure = BUILDS.test(verb)
    if (!sure && !(L.matchVerb(words[v])?.lemma === 'make' && !/^(?:و|ف)?(?:حط|ضيف|اضف|add|put)/.test(verb))) continue
    // "قال لي ابني بيت", "شو رأيك نعمل قلعة", "لا تبني".
    if (/^(?:لا|ما|مش|مو|لم|dont|never)$/.test(words[v - 1]?.n ?? '') || words.slice(0, v).some((_, i) => L.QUESTION.match(words, i) || L.MENTION.match(words, i))) return null
    const { found, described } = things(words, v + 1, sure)
    if (found.length && described && !anyway) return null
    if (found.length) return found.map((args) => ({ tool: 'minecraft.build', args, lemma: 'make', openEnded: true }))
    if (sure && /(?:يه|يها|يهم|ها|ه)$/.test(verb) && v === words.length - 1) return [{ tool: 'minecraft.build', args: { again: true }, lemma: 'make', openEnded: true }]
  }
  return null
}
function things(words: readonly Token[], from: number, sure: boolean): { found: Record<string, unknown>[]; described: boolean } {
  const nothing = { found: [], described: false }
  const w = new Words(words, '')
  w.i = from
  const out: Record<string, unknown>[] = []
  let part: Part | null = null
  /** Something unknown stands before the thing: "ابني حارس للقلعة" asks for no castle, "… على شكل قلعة" does. */
  let strange = false
  let whole = false
  let linked = false
  let like = false
  let described = false
  const before: Record<string, unknown> = {}
  while (!w.done) {
    const tok = w.at!
    const at = w.i
    const now = out.at(-1) ?? before
    const size = w.take(SIZES)
    if (size) { now.size ??= size.value; continue }
    const last = out.at(-1)
    if (!last) { const first = topicFirst(w); if (first) { before.about = first; continue } }
    if (last && !last.about && mayBeAbout(last)) { const about = topic(w); if (about) { last.about = about; continue } }
    // "وحديقة" carries its "and" with it.
    const bare = /^و./.test(tok.n) ? { ...tok, n: tok.n.slice(1).replace(/^ال/, '') } : null
    let thing = w.thing()
    if (!thing && bare) { const rest = new Words([bare, ...words.slice(at + 1)], ''); thing = rest.thing(); if (thing) w.i = at + rest.i }
    if (thing) {
      const named = bookEntry(thing)
      described ||= out.length > 0 && MADE_OF.test(tok.n)
      if (!out.length) {
        if (strange) return nothing
        out.push({ ...thing, ...before })
        whole = named === 'compounds'
      } else if (like && out.length === 1) {
        // "بيت على شكل قلعة": what it looks like is what is built.
        const { kind: _, design: __, ...looks } = out[0]!
        out[0] = { ...looks, ...thing }
      } else if (!whole && named !== 'compounds' && (linked || AND_ANOTHER.test(tok.n)) && out.length < MOST_AT_ONCE && !out.some((o) => (o.kind ?? o.design) === ('kind' in thing ? thing.kind : thing.design))) out.push({ ...thing })
      linked = like = false
      part = null
      continue
    }
    linked = AND_ANOTHER.test(tok.n)
    if (TALL.test(tok.n)) { w.i++; now.size ??= 'large'; continue }
    const style = names().styles.match(words, w.i)
    if (style) { w.i += style.len; now.style ??= style.value; continue }
    const high = inBlocks(w)
    if (high) { now.blocks ??= high; continue }
    const floors = storeys(w)
    if (floors) { now.floors ??= floors; continue }
    const named = w.take(PARTS)
    // "ابني سقف للبيت" is about the house that stands.
    if (named) { if (!out.length) return nothing; part = named.value; continue }
    const m = material(w)
    if (m) { now[part ?? 'walls'] ??= m; part = null; continue }
    w.i = at + 1
    described ||= MADE_OF.test(tok.n) && !saidByName(out[0], tok.n)
    if (LOOKS_LIKE.test(tok.n)) { strange = false; like = true }
    else if (!out.length && !SAYS_NOTHING.test(tok.n) && !STYLE_WORD.match(words, at)) strange = true
    if (strange && !sure) return nothing
  }
  return { found: out, described }
}
/** A round house with a dome needs no thinking about "بقبة". */
const saidByName = (of: Record<string, unknown> | undefined, word: string): boolean => !!of?.kind && !!book().entries.get(String(of.kind))?.names.some((n) => normalize(n).includes(word.replace(/^[وب]?(?:ال)?/, '')))
const bookEntry = (thing: { design: Design } | { kind: string }): string | null => ('kind' in thing ? book().entries.get(thing.kind)?.group ?? null : null)

/** "Build" is said, whatever it is that should be built. */
export const asksToBuild = (t: readonly Token[]): boolean => t.some((w) => BUILDS.test(w.n) || L.matchVerb(w)?.lemma === 'make')
/** Talk around the request: it holds no order of its own. */
export const onlyTalk = (t: readonly Token[], from: number, end: number): boolean =>
  t.slice(from, end).every((w) => { const v = L.matchVerb(w); return !v || v.lemma === 'make' || v.person === 'present' })

// ───────────────────────────── "What can you build?" ─────────────────────────────

const ASKING = new Lexicon<true>([[true, 'ايش|شو|وش|شنو|شنهو|ماذا|أعطيني|اعطيني|عطيني|أعطني|ما هي|ما هو|ما|كم|هل|قل لي|قلي|قولي|احكيلي|خبرني|عددلي|عدد|اعرض|ورجيني|what|which|tell me|show me|how many|list']])
const ABLE = new Lexicon<true>([[true, 'تقدر|بتقدر|تستطيع|بتستطيع|تعرف|بتعرف|تعرفه|تعرفها|بتعرفه|بتعرفها|فيك|بإمكانك|ممكن|يمكنك|يمكن|قادر|عندك|لديك|حافظ|تحفظ|can|know|do|have|able|could']])
const TO_BUILD = new Lexicon<true>([[true, 'تبني|تبنيه|تبنيها|تبنيهم|تبنيلي|بتبني|بتبنيه|بتبنيها|بتبنيلي|تبني لي|بناؤه|بناؤها|بناءه|بناءها|تعمر|بتعمر|build|building|make']])
const SORTS = new Lexicon<true>([[true, 'نوع بناء|أنواع بناء|أنواع الأبنية|بناء|نوع|انواع|أشياء|شي|شيء|شغلات|أبنية|مباني|بنايات|مبان|عمارات|اشكال|تصاميم|kinds|kind|things|buildings|types|sorts']])
const STYLES = new Lexicon<true>([[true, 'ستايل|ستايلات|استايل|استايلات|ستايلز|طراز|طرز|أنماط|نمط|styles|style']])
const GROUPS = new Lexicon<string>([
  ['houses', 'بيوت|منازل|بيت|houses|homes'], ['shops', 'محلات|مطاعم|دكاكين|متاجر|shops|restaurants'], ['civic', 'مباني عامة|مدارس|مستشفيات'], ['castles', 'قلاع|قلعة|حصون|قصور|castles|palaces'],
  ['towers', 'أبراج|برج|towers'], ['skyscrapers', 'ناطحات|ناطحات سحاب|skyscrapers'], ['worship', 'مساجد|جوامع|كنائس|معابد|mosques|temples'], ['bridges', 'جسور|جسر|أسوار|بوابات|كباري|bridges|walls|gates'],
  ['monuments', 'معالم|آثار|تماثيل|اهرامات|monuments|statues'], ['ships', 'سفن|سفينة|قوارب|مراكب|ships|boats'], ['aircraft', 'طائرات|طيارات|صواريخ|planes|rockets'], ['vehicles', 'سيارات|مركبات|قطارات|cars|vehicles|trains'],
  ['nature', 'أشجار|شجر|طبيعة|trees'], ['animals', 'حيوانات|حيوان|animals'], ['characters', 'شخصيات|characters'], ['pixel', 'رسومات|رسمات|بكسل ارت|pixel art'], ['gardens', 'حدائق|مزارع|gardens|farms'],
  ['coasters', 'أفعوانيات|الأفعوانيات|أفعوانية|الأفعوانية|للأفعوانية|رولر كوستر|roller coasters|roller coaster'], ['fun', 'ملاعب|ألعاب|ملاهي|stadiums|rides'], ['industry', 'مصانع|factories'], ['objects', 'ديكور|ديكورات|أثاث|decorations'], ['compounds', 'قرى|جزر|أطلال|villages|islands|ruins']
])
const LINKS = /^(?:اللي|الي|يلي|التي|الذي|ان|انك|عليها|عليه|انت|انه|كل|كلها|غير|ثاني|ثانيه|مختلفه|مختلف|من|في|ب|علي|لي|لنا|هي|هو|حتي|يا|all|the|a|of|you|to|in|me|are|there|that|different)$/

/** "إيش تقدر تبني؟", "شو القلاع اللي بتعرف تبنيها", "كم ستايل عندك": every word has to belong to the question. */
export function catalogQuestion(t: readonly Token[], from: number, end: number, inGame: boolean, elsewhere: boolean): MinecraftCommand | null {
  let [asks, able, builds, sorts, named] = [false, false, false, false, false]
  let styles = false
  let group: string | undefined
  for (let i = from; i < end; ) {
    if (t[i]!.quoted) return null
    const game = GAME.match(t, i, end)
    if (game) { named = true; i += game.len; continue }
    const step = (lex: Lexicon<unknown>): number => lex.match(t, i, end)?.len ?? 0
    let n = 0
    if ((n = step(TO_BUILD))) builds = true
    else if ((n = step(STYLES))) styles = true
    else if ((n = GROUPS.match(t, i, end)?.len ?? 0)) { const g = GROUPS.match(t, i, end)!.value; if (group && group !== g) return null; group = g }
    else if ((n = step(SORTS))) sorts = true
    else if ((n = step(ABLE))) able = true
    else if ((n = step(ASKING))) asks = true
    else if (LINKS.test(t[i]!.n) || t[i]!.punct) n = 1
    else if (!(n = step(L.TAIL))) return null
    i += n
  }
  if (!asks && !able) return null
  // Away from the game only what is surely about building counts, and never in front of another program that builds.
  if (!named && (elsewhere || (!inGame && !builds))) return null
  if (!(builds || (able && (styles || sorts || group)) || (asks && (styles || group) && inGame))) return null
  return { tool: 'minecraft.catalog', args: { ...(styles && group !== 'coasters' ? { styles: true } : group ? { group } : {}) }, lemma: 'make' }
}
