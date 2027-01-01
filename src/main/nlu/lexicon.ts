import type { InterruptKind } from '@shared/contracts'
import { normalize, nounForms, type Token } from './normalize'

const stripAl = (w: string): string => (w.startsWith('ال') && w.length > 4 ? w.slice(2) : w)

export interface Match<T> { value: T; len: number; conj: boolean; prep: string; def: boolean }

/** Phrase table: longest phrase wins; the first word may carry clitics, later words may carry ال. */
export class Lexicon<T> {
  private readonly index = new Map<string, { rest: string[]; value: T }[]>()

  constructor(entries: Iterable<readonly [T, string]>, private readonly clitics = true) {
    for (const [value, phrases] of entries)
      for (const phrase of phrases.split('|')) {
        const [head, ...rest] = normalize(phrase).split(' ')
        if (!head) continue
        const list = this.index.get(head) ?? []
        if (!this.index.has(head)) this.index.set(head, list)
        list.push({ rest: rest.map(stripAl), value })
      }
    for (const list of this.index.values()) list.sort((a, b) => b.rest.length - a.rest.length)
  }

  match(tokens: readonly Token[], i: number, end = tokens.length): Match<T> | null {
    const token = tokens[i]
    if (!token || i >= end || token.punct) return null
    let best: Match<T> | null = null
    const plain = this.clitics ? nounForms(token.n) : [{ stem: token.n, conj: false, prep: '', def: false }]
    // "عالماً جديداً" in standard Arabic is "عالم جديد".
    const forms = this.clitics ? [...plain, ...plain.flatMap((f) => (/^.{3,}ا$/.test(f.stem) ? [{ ...f, stem: f.stem.slice(0, -1) }] : []))] : plain
    for (const form of forms) {
      for (const entry of this.index.get(form.stem) ?? []) {
        const len = entry.rest.length + 1
        if (i + len > end || (best && best.len >= len)) continue
        if (entry.rest.every((w, k) => stripAl(tokens[i + 1 + k]!.n) === w)) best = { value: entry.value, len, conj: form.conj, prep: form.prep, def: form.def }
      }
    }
    return best
  }
}

// ───────────────────────────── Things that open ─────────────────────────────

/** Canonical application names as Windows shows them, with the spellings speech recognition produces. */
export const APPS = new Lexicon<string>([
  ['Blender', 'بلندر|بليندر|بلاندر|بلندار|بلنددر|البلندر|بليندار|blender|بلندا|اللندر|لندر|بلندرا'],
  ['Unreal', 'انريل|أن ريل|ان ريال|انرييل|أنريل|انريل انجن|أن ريل إنجن|انريل انجين|آنريل|unreal|unreal engine|unreal editor'],
  ['Chrome', 'كروم|قوقل كروم|جوجل كروم|غوغل كروم|كرووم|chrome|google chrome'],
  ['Edge', 'ايدج|إيدج|مايكروسوفت ايدج|edge|microsoft edge'],
  ['Firefox', 'فايرفوكس|فاير فوكس|فيرفوكس|firefox'],
  ['Excel', 'اكسل|إكسل|اكسيل|ايكسل|مايكروسوفت اكسل|excel|microsoft excel'],
  ['Word', 'وورد|ورد|مايكروسوفت وورد|word|microsoft word'],
  ['PowerPoint', 'باوربوينت|بوربوينت|باور بوينت|بور بوينت|powerpoint|power point'],
  ['Outlook', 'اوتلوك|آوتلوك|outlook'],
  ['Teams', 'تيمز|مايكروسوفت تيمز|teams'],
  ['Photoshop', 'فوتوشوب|فوتو شوب|فوطوشوب|photoshop|adobe photoshop'],
  ['Illustrator', 'اليستريتور|اليستراتور|illustrator'],
  ['Premiere Pro', 'بريمير|بريمير برو|premiere|premiere pro'],
  ['After Effects', 'افتر افكتس|افتر افكت|after effects'],
  ['DaVinci Resolve', 'دافنشي|دافنشي ريزولف|davinci|davinci resolve'],
  ['Visual Studio Code', 'في اس كود|فيجوال ستوديو كود|فيجوال كود|vs code|vscode|visual studio code'],
  ['Visual Studio', 'فيجوال ستوديو|visual studio'],
  ['Discord', 'ديسكورد|دسكورد|discord'],
  ['WhatsApp', 'واتساب|واتس اب|واتس آب|وتساب|whatsapp'],
  ['Telegram', 'تيليجرام|تلجرام|تلغرام|تيليغرام|telegram'],
  ['Spotify', 'سبوتيفاي|سبوتفاي|spotify'],
  ['Steam', 'ستيم|steam'],
  ['OBS Studio', 'او بي اس|obs|obs studio'],
  ['VLC', 'في ال سي|vlc'],
  ['Zoom', 'زوم|zoom'],
  ['Notepad', 'مفكرة|المفكره|نوت باد|نوتباد|notepad'],
  ['Calculator', 'حاسبة|الآلة الحاسبة|كالكوليتر|calculator'],
  ['Paint', 'الرسام|بينت|paint'],
  ['Settings', 'الإعدادات|إعدادات ويندوز|settings'],
  ['File Explorer', 'مستكشف الملفات|اكسبلورر|file explorer|explorer'],
  ['Task Manager', 'مدير المهام|task manager'],
  ['Terminal', 'تيرمنال|الترمنال|terminal'],
  ['Unity', 'يونيتي|unity'],
  ['Roblox Studio', 'روبلوكس ستوديو|roblox studio'],
  ['Figma', 'فيجما|figma'],
  ['PolyBoard', 'بولي بورد|بوليبورد|بولي بوورد|polyboard|poly board|polybord'],
  ['OptiCut', 'اوبتي كت|اوبتيكت|اوبتي كات|opticut|opti cut'],
  ['AutoCAD', 'اوتوكاد|اوتو كاد|autocad|auto cad'],
  ['Revit', 'ريفيت|revit'],
  ['SketchUp', 'سكتش اب|سكتشاب|sketchup|sketch up'],
  ['3ds Max', 'ثري دي ماكس|3ds max|3d max'],
  ['SolidWorks', 'سوليد وركس|سوليدوركس|solidworks'],
  ['CorelDRAW', 'كورل درو|كوريل درو|كورل|coreldraw|corel draw'],
  ['InDesign', 'ان ديزاين|انديزاين|indesign'],
  ['Lightroom', 'لايت روم|لايتروم|lightroom'],
  ['TLauncher', 'تي لانشر|تيلانشر|تي لانتشر|تي لونشر|tlauncher|t launcher|tea launcher'],
  ['Minecraft Launcher', 'ماينكرافت لانشر|لانشر ماينكرافت|لانشر الماينكرافت|minecraft launcher'],
  ['Canva', 'كانفا|canva'],
  ['CapCut', 'كاب كت|كابكت|capcut'],
  ['QuickBooks', 'كويك بوكس|كويكبوكس|quickbooks'],
  ['Odoo', 'اودو|odoo']
])

export const SITES = new Lexicon<string>([
  ['https://www.youtube.com', 'يوتيوب|اليوتيوب|يوتوب|youtube'],
  ['https://www.google.com', 'قوقل|جوجل|غوغل|google'],
  ['https://mail.google.com', 'جيميل|جي ميل|gmail'],
  ['https://github.com', 'جيت هب|جيتهب|github'],
  ['https://www.wikipedia.org', 'ويكيبيديا|wikipedia'],
  ['https://x.com', 'تويتر|twitter'],
  ['https://www.facebook.com', 'فيسبوك|فيس بوك|facebook'],
  ['https://www.instagram.com', 'انستقرام|انستغرام|انستجرام|انستا|instagram'],
  ['https://www.linkedin.com', 'لينكد ان|لينكدان|linkedin'],
  ['https://chatgpt.com', 'شات جي بي تي|chatgpt'],
  ['https://claude.ai', 'كلود|claude'],
  ['https://www.tiktok.com', 'تيك توك|تكتوك|تيكتوك|tiktok'],
  ['https://www.netflix.com', 'نتفلكس|نتفليكس|netflix'],
  ['https://maps.google.com', 'خرائط جوجل|خرائط غوغل|جوجل ماب|جوجل مابس|google maps'],
  ['https://translate.google.com', 'ترجمة جوجل|مترجم جوجل|ترجمة غوغل|google translate'],
  ['https://drive.google.com', 'جوجل درايف|غوغل درايف|google drive'],
  ['https://www.reddit.com', 'ريديت|reddit'],
  ['https://www.twitch.tv', 'تويتش|twitch'],
  ['https://www.amazon.com', 'امازون|أمازون|amazon'],
  ['https://www.pinterest.com', 'بنترست|بينتريست|pinterest']
])

export const FOLDERS = new Lexicon<string>([
  ['desktop', 'سطح المكتب|ديسكتوب|desktop'],
  ['downloads', 'تنزيلات|تحميلات|داونلودز|downloads'],
  ['documents', 'مستندات|وثائق|documents'],
  ['pictures', 'صور|pictures'],
  ['music', 'مجلد الموسيقى|موسيقى|music'],
  ['videos', 'فيديوهات|فيديو|videos']
])

export const FOLDER_WORD = new Lexicon<true>([[true, 'مجلد|فولدر|حافظة|ملف|folder|directory']])

// ───────────────────────────── Verbs ─────────────────────────────

export type Lemma =
  | 'open' | 'close' | 'go' | 'make' | 'set' | 'change' | 'grow' | 'shrink' | 'double' | 'halve' | 'move' | 'rotate' | 'search' | 'type' | 'press'
  | 'save' | 'copy' | 'paste' | 'cut' | 'selectAll' | 'scrollDown' | 'scrollUp' | 'render' | 'export' | 'delete' | 'minimize' | 'maximize' | 'play'

export interface Verb { lemma: Lemma; person: 'imperative' | 'present'; pronoun: boolean; conj: boolean }

const VERB_STEMS: Record<Lemma, string> = {
  open: 'افتح فتّح شغّل بطّل لنّش open launch start run',
  close: 'اغلق غلق سكّر اقفل قفّل صك بند طفي اطفي close quit exit',
  go: 'روح انتقل اذهب حوّل ادخل خش سير بدّل switch go',
  make: 'اعمل سوّي سو ساوي أنشئ صمّم ابني اصنع أضف ضيف حط ارسم create make add build',
  // "دع" is how Whisper likes to write "خلي".
  set: 'خلي خل اجعل صير دع',
  change: 'غيّر عدّل اضبط زبّط ظبّط change set',
  grow: 'كبّر وسّع enlarge',
  shrink: 'صغّر صغرن shrink',
  double: 'ضاعف دبّل double',
  halve: 'نصّف halve',
  move: 'حرّك ارفع نزّل move',
  rotate: 'لف دوّر اقلب rotate',
  search: 'ابحث فتّش بحّث سيرش search google',
  type: 'اكتب type write',
  press: 'اضغط انقر اكبس كبّس دوس press',
  save: 'احفظ خزّن save',
  copy: 'انسخ copy',
  paste: 'الصق لصّق paste',
  cut: 'قص',
  selectAll: '',
  scrollDown: 'انزل',
  scrollUp: 'اطلع',
  render: 'ارندر رندر render',
  export: 'صدّر اكسبورت export',
  delete: 'احذف امسح شيل ازل delete remove',
  minimize: 'minimize',
  maximize: 'maximize',
  play: 'play'
}

const VERB_FORMS = new Map<string, { lemma: Lemma; person: Verb['person'] }>()
// Listed words first: "انزل" is "scroll down", not the first person of نزّل.
for (const [lemma, stems] of Object.entries(VERB_STEMS) as [Lemma, string][]) for (const raw of stems.split(' ').filter(Boolean)) if (!VERB_FORMS.has(normalize(raw))) VERB_FORMS.set(normalize(raw), { lemma, person: 'imperative' })
for (const [lemma, stems] of Object.entries(VERB_STEMS) as [Lemma, string][]) {
  for (const raw of stems.split(' ').filter(Boolean)) {
    const s = normalize(raw)
    const add = (form: string, person: Verb['person']) => { if (!VERB_FORMS.has(form)) VERB_FORMS.set(form, { lemma, person }) }
    add(s, 'imperative')
    if (/^[a-z]/.test(s)) continue
    if (!s.endsWith('ي')) add(s + 'ي', 'imperative')
    const base = s.startsWith('ا') && s.length >= 4 ? s.slice(1) : s
    for (const prefix of ['ت', 'بت', 'ن']) {
      add(prefix + base, 'present')
      if (!base.endsWith('ي')) add(prefix + base + 'ي', 'present')
    }
    // "بدي أسوي": first person. Not for كبر/صغر, where it would be the comparative "أكبر".
    if (base === s && lemma !== 'grow' && lemma !== 'shrink') add('ا' + s, 'present')
  }
}

const SUFFIXES = ['هالي', 'هولي', 'لياها', 'لياه', 'لي', 'لنا', 'له', 'لها', 'ها', 'هم', 'هن', 'ه']
const POINTS_AT_OBJECT = /^(ها|هم|هن|ه|هالي|هولي|لياها|لياه)$/

/** `conjOnly` words such as "سيارة" never match because the whole word must be a listed form. */
export function matchVerb(token: Token | undefined): Verb | null {
  if (!token || token.punct || token.quoted) return null
  const lookup = (w: string, conj: boolean): Verb | null => {
    const hit = VERB_FORMS.get(w)
    if (hit) return { ...hit, pronoun: false, conj }
    for (const suffix of SUFFIXES) {
      if (!w.endsWith(suffix) || w.length - suffix.length < 2) continue
      const stem = VERB_FORMS.get(w.slice(0, -suffix.length))
      if (stem) return { ...stem, pronoun: POINTS_AT_OBJECT.test(suffix), conj }
    }
    return null
  }
  // "واعمل" loses its silent alef in Whisper's spelling. Without the "و" it stays what it is: work.
  if (token.n === 'وعمل') return { lemma: 'make', person: 'imperative', pronoun: false, conj: true }
  return lookup(token.n, false) ?? (/^[وف]./.test(token.n) ? lookup(token.n.slice(1), true) : null)
}

// ───────────────────────────── Colours, materials, light ─────────────────────────────

const PALETTE: Record<string, [hex: string, words: string, metal?: 'gold' | 'metal']> = {
  black: ['#0f0f10', 'أسود|سوداء|سودا|سوده|سود|اسوداني|black'],
  white: ['#f5f5f2', 'أبيض|بيضاء|بيضا|بيض|white'],
  red: ['#c1121f', 'أحمر|حمراء|حمرا|حمر|red'],
  blue: ['#1d4ed8', 'أزرق|زرقاء|زرقا|زرق|blue'],
  green: ['#2e8b3d', 'أخضر|خضراء|خضرا|خضر|green'],
  yellow: ['#f2c811', 'أصفر|صفراء|صفرا|صفر|yellow'],
  brown: ['#7b4a24', 'بني|بنية|بنّي|قهوائي|brown'],
  gray: ['#808080', 'رمادي|رمادية|رصاصي|رصاصية|سكني|gray|grey'],
  orange: ['#f57c00', 'برتقالي|برتقالية|برتقاني|orange'],
  purple: ['#6a1b9a', 'بنفسجي|بنفسجية|موف|purple'],
  pink: ['#ec7fa9', 'وردي|وردية|زهري|زهرية|بمبي|pink'],
  gold: ['#d4af37', 'ذهبي|ذهبية|دهبي|دهبية|golden', 'gold'],
  silver: ['#c0c0c0', 'فضي|فضية|silver', 'metal'],
  bronze: ['#a9713a', 'برونزي|برونزية|bronze', 'metal'],
  copper: ['#b87333', 'نحاسي|نحاسية|copper', 'metal'],
  beige: ['#d9c7a3', 'بيج|كريمي|كريمية|beige'],
  navy: ['#14213d', 'كحلي|كحلية|navy'],
  sky: ['#7ec8f2', 'سماوي|سماوية|لبني'],
  turquoise: ['#30b8ae', 'تركواز|تركوازي|فيروزي|فيروزية|turquoise'],
  maroon: ['#6d1a2d', 'عنابي|عنابية|خمري|خمرية|نبيتي|ماروني|maroon'],
  olive: ['#6b7332', 'زيتي|زيتية|زيتوني|زيتونية|olive'],
  honey: ['#c98a2b', 'عسلي|عسلية'],
  walnut: ['#5a3a22', 'جوزي|جوزية|walnut']
}
export const COLORS = new Lexicon<string>(Object.entries(PALETTE).map(([name, [, words]]) => [name, words] as const))
export const SHADES = new Lexicon<'dark' | 'light'>([
  ['dark', 'غامق|غامقة|غامج|داكن|داكنة|dark'],
  ['light', 'فاتح|فاتحة|light']
])
const SPECIAL: Record<string, string> = { 'brown.dark': '#3b2314', 'brown.light': '#b08050' }

/** "brown", "brown.dark" → sRGB hex. */
export function colorHex(name: string, shade?: 'dark' | 'light'): string {
  const base = PALETTE[name]
  if (!base) throw new Error(`unknown colour ${name}`)
  if (!shade) return base[0]
  const special = SPECIAL[`${name}.${shade}`]
  if (special) return special
  const mix = (v: number) => Math.round(shade === 'dark' ? v * 0.55 : v + (255 - v) * 0.45)
  return '#' + [1, 3, 5].map((k) => mix(parseInt(base[0].slice(k, k + 2), 16)).toString(16).padStart(2, '0')).join('')
}
/** "ذهبي" is only convincing as metal, so metallic colours bring their material along. */
export const colorMaterial = (name: string): 'gold' | 'metal' | undefined => PALETTE[name]?.[2]

export type Material = 'wood' | 'metal' | 'gold' | 'glass' | 'plastic' | 'marble' | 'fabric' | 'leather' | 'concrete' | 'emission'
export const MATERIALS = new Lexicon<Material>([
  ['wood', 'خشب|خشبي|خشبية|خشبيه|wood|wooden'],
  ['metal', 'معدن|معدني|معدنية|حديد|ستيل|ستانلس|metal|steel'],
  ['gold', 'ذهب|دهب|gold'],
  ['glass', 'زجاج|زجاجي|زجاجية|قزاز|ازاز|glass'],
  ['plastic', 'بلاستيك|بلاستيكي|بلاستيكية|plastic'],
  ['marble', 'رخام|رخامي|رخامية|marble'],
  ['fabric', 'قماش|قماشي|قماشية|fabric'],
  ['leather', 'جلد|جلدي|جلدية|leather'],
  ['concrete', 'اسمنت|خرسانة|باطون|concrete'],
  ['emission', 'مضيء|مضيئة|منور|منورة|glowing']
])
export const FINISHES = new Lexicon<number>([
  [0.9, 'مطفي|مطفية|مطفأ|مطفأة|مط|matte'],
  [0.45, 'نص لمعة|نصف لامع|ساتان|satin'],
  [0.1, 'لامع|لامعة|لماع|لماعة|بيلمع|glossy|shiny']
])

export type Mood = 'sunset' | 'day' | 'night' | 'studio' | 'dramatic' | 'soft'
export const MOODS = new Lexicon<Mood>([
  ['sunset', 'غروب|وقت الغروب|المغرب|مغرب|شمس الغروب|sunset|golden hour'],
  ['day', 'نهار|نهاري|نهارية|ظهر|صباح|مشمس|مشمسة|day|daylight'],
  ['night', 'ليل|ليلي|ليلية|مسا|night'],
  ['studio', 'ستوديو|استوديو|studio'],
  ['dramatic', 'درامي|درامية|دراما|سينمائي|سينمائية|dramatic|cinematic'],
  ['soft', 'ناعم|ناعمة|هادي|هادية|هادئ|هادئة|خفيفة|soft']
])

// ───────────────────────────── Scene vocabulary ─────────────────────────────

export type Part = 'top' | 'legs' | 'accent' | 'all'
export const PARTS = new Lexicon<Part>([
  ['legs', 'أرجل|رجلين|رجلي|رجول|ارجول|رجل|قوائم|سيقان|legs|leg'],
  ['top', 'سطح|سطح الطاولة|وجه الطاولة|الوجه|ظهر الطاولة|top|table top|tabletop'],
  ['accent', 'الإطار|إطار|القاعدة|فريم|frame'],
  ['all', 'كلها|كله|كل شي|كل شيء|الكل|كاملة|everything|it all|all']
])
export type Thing =
  | { type: 'table' }
  | { type: 'furniture'; kind: 'chair' | 'shelf' | 'bed' | 'lamp' }
  | { type: 'primitive'; kind: 'cube' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'plane' | 'monkey' }
export const THINGS = new Lexicon<Thing>([
  [{ type: 'table' }, 'طاولة|طاوله|طربيزة|ترابيزة|تربيزة|طاولي|ميز|table'],
  [{ type: 'furniture', kind: 'chair' }, 'كرسي|كرسى|chair'],
  [{ type: 'furniture', kind: 'shelf' }, 'رف|رفوف|shelf'],
  [{ type: 'furniture', kind: 'bed' }, 'سرير|تخت|bed'],
  [{ type: 'furniture', kind: 'lamp' }, 'مصباح|لمبة|لمبه|أباجورة|اباجوره|لمبادير|lamp'],
  [{ type: 'primitive', kind: 'cube' }, 'مكعب|cube|box'],
  [{ type: 'primitive', kind: 'sphere' }, 'كرة|كورة|sphere|ball'],
  [{ type: 'primitive', kind: 'cylinder' }, 'اسطوانة|أسطوانة|cylinder'],
  [{ type: 'primitive', kind: 'cone' }, 'مخروط|cone'],
  [{ type: 'primitive', kind: 'torus' }, 'حلقة|torus|donut'],
  [{ type: 'primitive', kind: 'plane' }, 'أرضية|plane|floor'],
  [{ type: 'primitive', kind: 'monkey' }, 'قرد|monkey']
])
export const MODEL_WORD = new Lexicon<true>([[true, 'موديل|مجسم|نموذج|تصميم|شكل|ثلاثي الابعاد|3d|model']])
export const SHAPES = new Lexicon<'rectangular' | 'round' | 'square'>([
  ['round', 'مستديرة|مدورة|دائرية|دائري|round'],
  ['square', 'مربعة|مربع|square'],
  ['rectangular', 'مستطيلة|مستطيل|rectangular']
])
export const DIMENSIONS = new Lexicon<0 | 1 | 2>([[0, 'طول|عرض الواجهة|length|width'], [1, 'عرض|عمق|depth'], [2, 'ارتفاع|علو|height']])
export const LENGTH_UNITS = new Lexicon<number>([[1, 'متر|امتار|م|meter|meters|metre|metres|m'], [0.01, 'سم|سنتي|سانتي|سنتيمتر|سانتيمتر|cm']])
export const TWO_METRES = new Lexicon<2>([[2, 'مترين|متران']])

export const LIGHT_WORD = new Lexicon<true>([[true, 'إضاءة|الاضائة|اضاءه|اضواء|ضوء|نور|جو|أجواء|lighting|light|mood']])
export const CAMERA_WORD = new Lexicon<true>([[true, 'كاميرا|كميرا|زاوية التصوير|camera']])
export const ANGLES = new Lexicon<'front' | 'side' | 'top' | 'three_quarter' | 'low'>([
  ['top', 'من فوق|من أعلى|فوق|علوية|from the top|from above'],
  ['front', 'من قدام|من الأمام|أمامية|قدام|from the front'],
  ['side', 'من الجنب|من الجانب|جانبية|جنب|from the side'],
  ['low', 'من تحت|من الأسفل|منخفضة|from below'],
  ['three_quarter', 'مايلة|مائلة|ثلاثة أرباع|three quarter']
])
export const RENDER_WORD = new Lexicon<true>([[true, 'رندر|ريندر|الرندرنق|رندرنج|render']])
export const QUALITY = new Lexicon<'preview' | 'realistic'>([
  ['realistic', 'واقعي|واقعية|حقيقي|جودة عالية|عالي الجودة|realistic'],
  ['preview', 'سريع|تجريبي|معاينة|preview|quick']
])
export const FORMATS = new Lexicon<'glb' | 'fbx' | 'obj' | 'stl'>([['glb', 'glb|جي ال بي'], ['fbx', 'fbx|اف بي اكس'], ['obj', 'obj|او بي جي'], ['stl', 'stl|اس تي ال']])
export const COLOR_WORD = new Lexicon<true>([[true, 'لون|ألوان|مادة|خامة|color|colour|material']])
export const SIZE_WORD = new Lexicon<true>([[true, 'حجم|مقاس|size']])
export const COMPARE = new Lexicon<number>([[1.25, 'أكبر|اكبر|bigger|larger'], [0.8, 'أصغر|smaller']])
export const DEGREE = new Lexicon<'little' | 'much'>([
  ['little', 'شوي|شوية|شويه|قليلا|حبتين|سنة صغيرة|a bit|a little|slightly'],
  ['much', 'كثير|كتير|وايد|واجد|اوي|قوي|جدا|بزاف|a lot|much']
])
export const PROJECT_WORD = new Lexicon<true>([[true, 'مشروع|بروجكت|project']])
export const NEW_WORD = new Lexicon<true>([[true, 'جديد|جديدة|new']])
export const SCENE_WORD = new Lexicon<true>([[true, 'مشهد|سين|scene']])
export const NAMED_WORD = new Lexicon<true>([[true, 'اسمه|اسمها|باسم|بإسم|سميه|named|called']])
export const FILE_WORD = new Lexicon<true>([[true, 'ملف|ملفات|فايل|file|files']])
export const WINDOW_WORD = new Lexicon<true>([[true, 'نافذة|شاشة|الويندو|window']])
export const SITE_WORD = new Lexicon<true>([[true, 'موقع|صفحة|رابط|website|site|page']])
export const APP_WORD = new Lexicon<true>([[true, 'برنامج|تطبيق|the|app|application|program|برنامج ال']])
export const WEB_WORD = new Lexicon<true>([[true, 'انترنت|النت|نت|الويب|متصفح|المتصفح|web|internet|browser']])
export const PC_WORD = new Lexicon<true>([[true, 'جهاز|جهازي|كمبيوتر|كمبيوتري|حاسوب|لابتوب|computer|pc']])
export const SAVE_OBJECT = new Lexicon<true>([[true, 'ملف|مشروع|شغل|عمل|مشهد|شغلي|file|project|it|the file|the project']])
export const GENRE = new Lexicon<true>([[true, 'قصيدة|رسالة|ايميل|إيميل|بريد|مقال|مقالة|كود|سكربت|قصة|تقرير|ملخص|خطاب|موضوع|شعر|بوست|تغريدة|رد|email|poem|essay|letter|code|script|story']])
export const PREPOSITIONS = new Lexicon<string>([['على', 'على|ع|on|onto|to'], ['في', 'في|بـ|ب|in|inside'], ['من', 'من|from|of'], ['ل', 'ل|إلى|الى|لـ'], ['عن', 'عن|about|for']], false)

export const KEYS = new Lexicon<string>([
  ['enter', 'انتر|إنتر|ادخال|enter'], ['escape', 'اسكيب|اسكب|escape|esc'], ['tab', 'تاب|tab'], ['space', 'مسافة|سبيس|space'],
  ['delete', 'ديليت|delete'], ['backspace', 'باك سبيس|باكسبيس|backspace'], ['ctrl', 'كنترول|كونترول|ctrl|control'], ['alt', 'الت|alt'], ['shift', 'شفت|شيفت|shift'],
  ['s', 'اس|s'], ['c', 'سي|c'], ['v', 'في|v'], ['z', 'زد|z'], ['a', 'ايه|a'], ['f', 'اف|f'], ['f5', 'f5'], ['f11', 'f11']
], false)

// ───────────────────────────── Talk around the command ─────────────────────────────

/** Words allowed before a command without changing its meaning. Anything else in front makes the clause "not a command". */
export const PREFACE = new Lexicon<'filler' | 'want' | 'polite'>([
  ['want', 'بدي|بدنا|بدي اياك|بدي ياك|ودي|أبي|أبغى|أبيك|أبغاك|بغيت|بغيتك|باغي|باغية|أباك|أبا|أريد|أريدك|أريد منك|عايز|عاوز|عايزك|عاوزك|عايزة|عاوزة|حاب|حابب|i want to|i want you to|i need to|بدي منك|يلزمني'],
  ['polite', 'ممكن|لو ممكن|بتقدر|تقدر|تقدري|فيك|فيكي|هل يمكنك|يمكنك|هل بإمكانك|هل ممكن|هل تستطيع|هل تقدر|can you|could you|would you'],
  ['filler', 'لو سمحت|لو سمحتي|من فضلك|من فضلكم|رجاء|رجاءا|بليز|الله يخليك|الله يسعدك|الله يعافيك|تكفى|معلش|please|يا لمح|لمح|lamh|يا نكسورا|يا نيكسورا|نكسورا|نيكسورا|nexora|hey|طيب|اوكي|اوك|أوكي|ok|okay|so|يلا|يالله|هلا|هلأ|هلق|هسا|هسه|الحين|الآن|دلوقتي|دلوقت|دحين|توا|now|اه|آه|ايوا|ايوه|نعم|تمام|ماشي|زين|اممم|امم|مم|يعني|ثم|بعدين|وبعدين|بعدها|بعد كذا|بعد كده|then|and|also|كمان|برضه|برضو|أيضا|كذلك|أن|انك|انه|ان|تعال|قوم|خلينا|قلتلك|قلت لك|حكيتلك|بقولك|بقول لك|اقولك|اسمع|شوف|لي|لنا|عفوا|سوري|sorry|actually|no|خلاص|بس']
], false)

/** Allowed after a complete command. */
export const TAIL = new Lexicon<true>([[true,
  'لو سمحت|لو سمحتي|من فضلك|رجاء|بليز|الله يخليك|الله يسعدك|تكفى|معلش|please|يا لمح|لمح|lamh|يا نكسورا|يا نيكسورا|نكسورا|نيكسورا|هلا|هلأ|هلق|هسا|هسه|الحين|الآن|دلوقتي|دلوقت|دحين|now|بسرعة|فورا|على طول|لي|لنا|طيب|يلا|كمان|برضه|برضو|بعدين|ثم|for me|لو تكرمت|تمام|أوكي|يا غالي|يا حبيبي']], false)

export const QUESTION = new Lexicon<true>([[true,
  'كيف|كيفية|شلون|اشلون|ازاي|إزاي|كيفاش|ليش|ليه|لماذا|لم|متى|امتى|ايمتى|وين|اين|أين|فين|شو|ايش|إيش|وش|شنو|شنهو|ماذا|ما هو|ما هي|ما معنى|ما|مين|منو|من هو|كم|هل|بتعرف|تعرف|أي|how|what|why|when|where|who|which|is|are|do|does|did|should']], false)

export const NEGATION = new Lexicon<true>([[true, 'لا|ولا|ما|مش|مو|مب|موب|مهو|ماني|بلاش|بدون|من غير|اوعى|اوعي|إياك|ما بدي|مابي|مابغى|ما أبي|ما أبغى|dont|do not|never|not']], false)

export const REPLACE = new Lexicon<true>([[true, 'قصدي|أقصد|اقصد|بل|أو لا|i mean']], false)
export const NEXT = new Lexicon<true>([[true, 'ثم|بعدين|وبعدين|وبعدها|بعدها|then|and then|and|و']], false)

// ───────────────────────────── Interrupts ─────────────────────────────

export interface InterruptWord {
  kind: InterruptKind
  /** Fires on the first partial that contains it. Otherwise it must survive a second look, because the word often opens an ordinary sentence. */
  instant: boolean
}
const I = (kind: InterruptKind, instant = true): InterruptWord => ({ kind, instant })
export const INTERRUPTS = new Lexicon<InterruptWord>([
  // The first two are "وقف" as Whisper hears it when it is said fast: the ق is hardly there.
  [I('stop'), 'وف|واف|وقف|وقفي|وقفه|وقفها|وقفوا|أوقف|اوقفي|توقف|توقفي|توقفوا|قف|قفي|ستوب|ستب|لا تكمل|ما تكمل|لا تكملي|لا تكمله|متكملش|ماتكملش|لا تستمر|لا تتابع|stop|halt|freeze|stop it|stop everything|وقف كل شي|كفاية|كفايه كده|كفاية كده|كفاية خلاص|كافي|يكفي|اسكت|اسكتي|بس بس|خلاص خلاص|خلاص وقف|بس وقف|حسبك'],
  [I('stop', false), 'خلاص|بس|خلص|بطل|enough'],
  [I('pause'), 'استنى|استني|استنا|استنه|استن|تستنى|استناني|استنى علي|اصبر|اصبري|صبر|صبرك|اصبر علي|لحظة|لحظه|لحظات|لحظة وحدة|ثانية|ثانيه|ثواني|دقيقة|دقيقه|انتظر|انتظري|انتظرني|انطر|نطر|انطرني|تريا|ترياني|اتريا|مهلا|على مهلك|شوي شوي|وقف شوي|وقف لحظة|wait|hold on|pause|one second|one moment|wait a second|wait a minute|just a second|hang on'],
  [I('cancel'), 'ألغ|ألغي|الغيها|الغيه|الغها|الغه|كنسل|كنسلي|كنسلها|كنسله|انسى الموضوع|انسى الموضوع كله|سيبك منها|سيبك منه|فكك منها|هونت|بطلت|cancel|cancel it|cancel that|never mind|nevermind|forget it'],
  [I('undo', false), 'ارجع|ارجعي|رجع'],
  [I('undo'), 'تراجع|تراجع خطوة|تراجع عن ذلك|تراجع عن هذا|تراجع عنه|تراجع عنها|تراجع عن آخر خطوة|تراجع عن البناء|ارجع خطوة|ارجع خطوه لورا|ارجع حطوة|ارجع حطوة لورة|ارجع خطوة لورة|ارجع لورا|ارجع زي ما كان|ارجع زي ما كانت|رجعها|رجعه|رجعها زي ما كانت|رجعه زي ما كان|رجع زي ما كان|رجعها زي أول|تراجع عن آخر خطوة|تراجع عن الخطوة الأخيرة|ارجع عن آخر خطوة|تراجع|تراجعي|undo|undo that|go back'],
  [I('takeover'), 'اترك التحكم|اترك لي التحكم|اتركلي التحكم|سيب التحكم|سيبلي التحكم|أعطني التحكم|اعطيني التحكم|عطني التحكم|عطيني التحكم|هات التحكم|اديني التحكم|خلي التحكم الي|اترك الماوس|سيب الماوس|هات الماوس|عطني الماوس|اعطني الماوس|اعطيني الماوس|اديني الماوس|خليني أنا|انا بكمل|انا بكملها|هد الماوس|give me control|let me drive|i got it|let me do it'],
  [I('replan'), 'غير الخطة|غيري الخطة|بدل الخطة|خطة ثانية|خطة تانية|غيرت رأيي|change the plan|change of plan'],
  [I('resume'), 'كمل|كملي|كملها|كمله|اكمل|أكمل|أكملي|تابع|تابعي|استمر|استمري|واصل|واصلي|كمل شغلك|كمل شغل|خذ التحكم|خد التحكم|امسك التحكم|continue|resume|go on|keep going|carry on|take control']
], false)

/** After an interrupt word these keep it an interrupt ("وقف كل شي هلأ"). Any other noun makes it an ordinary request ("وقف الموسيقى"). */
export const INTERRUPT_TAIL = new Lexicon<true>([[true,
  'شوي|شوية|شويه|لحظة|ثانية|دقيقة|واحدة|كل شي|كل شيء|كل حاجة|كله|كلها|كلشي|المهمة|مهمة|الشغل|شغل|العمل|عمل|التنفيذ|الرندر|رندر|هون|هنا|هناك|عندك|مكانك|الي بتعمله|اللي بتعمله|هالشي|هذا|هاد|ده|كده|كذا|الموضوع|العملية|الطلب|من وين وقفت|من وين ما وقفت|من مكانك|من محلك|من عندك|يا لمح|لمح|انت|عنها|خلاص|وقف|توقف|بس|لا|يا زلمة|يا رجل|everything|it|that|this|now|please|the task|a second|a minute|working|the render']], false)
/** If one of these comes right before, the interrupt word is being talked about, not said. */
export const MENTION = new Lexicon<true>([[true, 'كلمة|زر|كبسة|علامة|إشارة|محطة|اسمه|اسمها|عن|يعني ايش|معنى|قال|قالت|قالوا|قالي|حكى|حكالي|يقول|مكتوب|the|word|button|said|says']], false)

// ───────────────────────────── Approval ─────────────────────────────

export const YES = new Lexicon<true>([[true, 'نعم|أيوه|ايوا|أكيد|بالتأكيد|طبعا|موافق|موافقة|أوافق|وافق|وافقت|أكد|أؤكد|تفضل|اوكي|أوكي|ماشي|نفذ|نفذها|سويها|اعملها|يس|yes|yeah|sure|approve|approved|confirm|go ahead|do it']], false)
export const NO = new Lexicon<true>([[true, 'لا|لأ|لاء|كلا|أكيد لا|مش موافق|مو موافق|مب موافق|غير موافق|ما بوافق|ما أوافق|لا أوافق|ارفض|أرفض|ارفضها|مرفوض|رفض|لا تنفذ|لا تسويها|لا تعملها|الا هاي|no|nope|reject|deny|refuse']], false)
