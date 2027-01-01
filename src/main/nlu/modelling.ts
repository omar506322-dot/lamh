/** What is wished for in Blender and needs no thinking: a person, or a real thing from the free library. */
import { THINGS_BUILT } from '@shared/blender/things'
import type { ToolArgs } from '@shared/tool-catalog'
import * as L from './lexicon'
import { Lexicon } from './lexicon'
import type { Lemma } from './lexicon'
import { parseNumber, type Token } from './normalize'

type Human = ToolArgs<'blender.create_human'>
interface ModelCommand { tool: 'blender.create_human' | 'blender.find_model' | 'blender.make'; args: Record<string, unknown>; lemma: Lemma; openEnded: true }

const PERSON = new Lexicon<Human>([
  [{}, 'إنسان|انسان|شخص|شخصية|كاركتر|كركتر|بشري|آدمي|human|person|character'], [{ gender: 'male' }, 'رجل|رجال|زلمة|راجل|شاب|man|guy'],
  [{ gender: 'female' }, 'امرأة|مرأة|امراه|مره|ست|بنت|فتاة|صبية|شابة|woman|girl|lady'],
  [{ gender: 'male', age: 9 }, 'ولد|طفل|صبي|boy|child|kid'], [{ gender: 'female', age: 9 }, 'طفلة|بنوتة|بنت صغيرة|little girl'],
  [{ gender: 'male', age: 72 }, 'ختيار|عجوز|شيخ|رجل كبير|رجل عجوز|old man'], [{ gender: 'female', age: 70 }, 'ختيارة|عجوزة|امرأة عجوز|امرأة كبيرة|old woman']
])
const TRAIT = new Lexicon<Human>([
  [{}, 'واقعي|واقعية|حقيقي|حقيقية|كامل|كاملة|محترم|حلو|حلوة|مرتب|جميل|جميلة|رهيب|خرافي|طبيعي|طبيعية|ثلاثي الأبعاد|عالي الدقة|بشري|بشرية|realistic|real|3d|full|body'],
  [{ gender: 'male' }, 'ذكر|male'], [{ gender: 'female' }, 'أنثى|انثى|female'],
  [{ build: 'muscular' }, 'معضل|معضلة|عضلات|بعضلات|مفتول|muscular|strong'], [{ build: 'athletic' }, 'رياضي|رياضية|athletic'],
  [{ build: 'slim' }, 'نحيف|نحيفة|ضعيف|ضعيفة|slim|thin'], [{ build: 'heavy' }, 'سمين|سمينة|ناصح|ناصحة|بدين|بدينة|fat|heavy'],
  [{ height: 192 }, 'طويل|طويلة|tall'], [{ height: 160 }, 'قصير|قصيرة|short'],
  [{ skin: 'dark' }, 'أسمر|أسمراني|سمراء|سمرا|أسود|سوداء|dark'], [{ skin: 'light' }, 'أبيض|بيضاء|أشقر|شقراء|light'],
  [{ outfit: 'formal' }, 'بدلة|ببدلة|رسمي|رسمية|ملابس رسمية|suit|formal'], [{ outfit: 'work' }, 'عامل|عاملة|ملابس عمل|worker'], [{ outfit: 'sport' }, 'ملابس رياضية|sportswear'],
  [{ hair: 'long' }, 'شعر طويل|شعرها طويل|long hair'], [{ hair: 'curly' }, 'شعر مجعد|كيرلي|curly hair'], [{ hair: 'none' }, 'أصلع|اصلع|bald'],
  [{ hat: true }, 'قبعة|طاقية|hat'], [{ pose: 'walk' }, 'يمشي|بمشي|ماشي|تمشي|walking'], [{ pose: 'wave' }, 'يلوح|بلوح|يسلم|تلوح|waving'], [{ pose: 'stand' }, 'واقف|واقفة|standing'],
  [{ age: 75 }, 'عجوز|ختيار|كبير بالعمر|كبير في السن|old'], [{ age: 24 }, 'شاب|شابة|young']
])
/** What people ask for, in the words the library knows. */
const REAL = new Lexicon<string>([
  ['tree', 'شجرة|شجر|tree'], ['potted plant', 'نبتة|نبات|زرعة|زريعة|plant'], ['sofa', 'كنبة|كنباية|أريكة|صوفا|sofa|couch'], ['armchair', 'فوتيه|كرسي فخم|armchair'],
  ['wooden cabinet', 'خزانة|كابينت|كابينة|cabinet'], ['rock', 'صخرة|حجر|rock|stone'], ['barrel', 'برميل|barrel'], ['wall clock', 'ساعة|ساعة حائط|clock'],
  ['book set', 'كتاب|كتب|books|book'], ['television', 'تلفزيون|تلفاز|شاشة تلفزيون|television|tv'], ['laptop', 'لابتوب|laptop'], ['guitar', 'جيتار|غيتار|guitar'],
  ['antique sword', 'سيف|sword'], ['wooden ladder', 'سلم|ladder'], ['ceramic vase', 'مزهرية|فازة|vase'], ['street lamp', 'عمود إنارة|عمود إضاءة|street lamp'], ['apple', 'تفاحة|apple'],
  ['horse statue', 'حصان|تمثال حصان|horse'], ['wooden crate', 'صندوق خشب|صندوق|crate'], ['desk lamp', 'لمبة مكتب|desk lamp'], ['chandelier', 'ثريا|chandelier'], ['fire extinguisher', 'طفاية|طفاية حريق'],
  ['camera', 'كاميرا تصوير|كاميرا قديمة'], ['drill', 'دريل|مثقاب|drill'], ['pillow', 'مخدة|pillow'], ['bench', 'مقعد|بنش|bench'], ['nightstand', 'كومودينا|كومدينو|nightstand'], ['boots', 'حذاء|بوط|boots']
])
/** Real things with a design of their own in the library. */
export const DESIGNED = new Lexicon<string>(Object.entries(THINGS_BUILT).map(([name, { words }]) => [name, words] as const))
/** One word for several designs: "كبّر الكاسة" after a tea glass, "لوّن الوردة" after a daisy. */
const FAMILIES = ['tea_glass|coffee_cup|mug|glass|goblet', 'flower|rose', 'football|basketball|sphere', 'boat|ship', 'car|truck', 'rocket|ufo', 'teapot|dallah', 'torus|donut|ring', 'planet|sphere', 'house|castle|skyscraper'].map((f) => f.split('|'))
export const sameThing = (made: string, named: string): boolean => made === named || FAMILIES.some((f) => f.includes(made) && f.includes(named))

/** Famous ones that a design of the library stands for, with the colour everybody knows them in. */
const FAMOUS = new Lexicon<{ thing: string; name: string; color: string; second?: string }>([
  [{ thing: 'car', name: 'فيراري', color: '#c4161c' }, 'فيراري|فراري|سيارة فيراري|ferrari'], [{ thing: 'car', name: 'لامبورغيني', color: '#f2b705' }, 'لامبورغيني|لامبرغيني|لمبرجيني|لامبو|سيارة لامبورغيني|lamborghini'],
  [{ thing: 'car', name: 'بورش', color: '#c9ccd1' }, 'بورش|بورشه|سيارة بورش|porsche'], [{ thing: 'car', name: 'بوغاتي', color: '#123a8c' }, 'بوغاتي|بوجاتي|سيارة بوغاتي|bugatti'],
  [{ thing: 'rocket', name: 'فالكون 9', color: '#f3f4f6', second: '#1f2328' }, 'فالكون|فالكون 9|صاروخ فالكون|صاروخ فالكون 9|falcon 9|falcon'], [{ thing: 'ship', name: 'تيتانيك', color: '#17191d' }, 'تيتانيك|تايتنك|تايتانيك|سفينة تيتانيك|سفينة التايتنك|titanic']
])
const IMAGINED = new Lexicon<true>([[true, 'من خيالك|من خيالي|من عندك|من راسك|من مخك|على ذوقك|ع ذوقك|على كيفك|زي ما بدك|بدون صور|بدون بحث|from your imagination|without pictures']])
const SIZE = new Lexicon<'small' | 'large'>([['large', 'كبير|كبيرة|ضخم|ضخمة|عملاق|عملاقة|big|large|huge'], ['small', 'صغير|صغيرة|صغنون|صغيرون|small|little|tiny']])
/** Said without a program in front, these still mean a model; "حط قلب" and "ارسم نجمة" may be meant for what is open. */
const BUILDS = /^(?:و|ف)?(?:سوي|سويلي|ساوي|ساويلي|سو|اعمل|اعملي|اعمللي|اعملنا|ابن|ابني|ابنيلي|ابنيلنا|ابنولي|صمم|صممي|صمملي|صمميلي|اصنع|اصنعي|اصنعلي|انشئ|انشئلي|build|design|model|sculpt)$/
/** "ابني بيت" with no program named may be meant for Minecraft or Unreal: that is not guessed. */
const BUILDINGS = /^(?:house|castle|mosque|skyscraper|lighthouse|pyramid|windmill|well|ship|tent)$/
const LIFELIKE = /^(?:واقعي[ها]?|حقيقي[ها]?|realistic|lifelike)$/
const PLAIN = /^(?:لي|لنا|واحد|واحده|شي|اشي|ل|في|ب|من|مع|عنده|عندها|له|لها|ذو|ذات|لابس|لابسه|يلبس|و|,|a|an|the|me|with|in|of|عمره|عمرها|سنه|سنوات|سنين)$/

/** "3 متر", "ارتفاع 20 سم": a length without a unit is not guessed. */
function length(t: readonly Token[], i: number, end: number): { cm: number; len: number } | null {
  const number = parseNumber(t, i, end)
  const unit = number && L.LENGTH_UNITS.match(t, i + number.len, end)
  if (number && unit) return { cm: number.value * unit.value * 100, len: number.len + unit.len }
  const two = L.TWO_METRES.match(t, i, end)
  return two ? { cm: 200, len: two.len } : null
}

/** `from` is the word after the verb. `inBlender`: Blender is in front; otherwise it, or a "مجسم", has to be said. `free`: no program in front has models of its own. */
export function modelling(t: readonly Token[], from: number, end: number, lemma: Lemma | null, want: boolean, inBlender: boolean, free: boolean): ModelCommand[] | null {
  if (lemma !== 'make' && !(want && !lemma)) return null
  let meant = inBlender
  let person: Human | null = null
  let thing: string | null = null
  let designed: string | null = null
  let wish: Record<string, unknown> = {}
  /** "كاسة شاي وصاروخ": what was named before the last one. */
  const earlier: Record<string, unknown>[] = []
  let named: Record<string, unknown> = {}
  const traits: Human = {}
  let lifelike = false
  for (let i = from; i < end; i++) {
    const tok = t[i]!
    if (tok.quoted) return null
    // Before the programs: "وردة" sounds like Word.
    const famous = FAMOUS.match(t, i, end)
    const made = DESIGNED.match(t, i, end)
    const known = famous && famous.len >= (made?.len ?? 0) ? famous : null
    const hit = known ?? made
    const next = designed !== null && /^و/.test(tok.n)
    if (hit && !person && !thing && (!designed || next || (known && known.value.thing === designed && !wish.name)) && hit.len >= Math.max(PERSON.match(t, i, end)?.len ?? 0, REAL.match(t, i, end)?.len ?? 0)) {
      if (next && designed) { earlier.push({ thing: designed, ...wish }); wish = {} }
      designed = known ? known.value.thing : made!.value
      if (known) { const { thing: _, ...look } = known.value; named = look; wish = { name: look.name, ...wish } }
      i += hit.len - 1
      continue
    }
    const app = L.APPS.match(t, i, end)
    if (app) { if (app.value !== 'Blender') return null; meant = true; i += app.len - 1; continue }
    const model = L.MODEL_WORD.match(t, i, end)
    if (model) { meant ||= free; i += model.len - 1; continue }
    if (designed) {
      const free = IMAGINED.match(t, i, end)
      if (free) { wish.imagined = true; i += free.len - 1; continue }
      const size = SIZE.match(t, i, end)
      if (size) { wish.size = size.value; i += size.len - 1; continue }
      const dimension = L.DIMENSIONS.match(t, i, end)
      const tall = dimension?.value === 2 ? length(t, i + dimension.len, end) : null
      if (tall) { wish.height_cm = tall.cm; i += dimension!.len + tall.len - 1; continue }
      const color = L.COLORS.match(t, i, end)
      if (color) {
        const shade = L.SHADES.match(t, i + color.len, end)
        const hex = L.colorHex(color.value, shade?.value)
        if (wish.color) { if (wish.second) return null; wish.second = hex } else wish.color = hex
        i += color.len + (shade?.len ?? 0) - 1
        continue
      }
      const material = L.MATERIALS.match(t, i, end)
      if (material) { wish.material = material.value; i += material.len - 1; continue }
      if (L.COLOR_WORD.match(t, i, end)) continue
    }
    // "make a big red car": in English the colour comes first.
    if (!designed && !person && !thing && /[a-z]/.test(tok.n)) {
      const color = L.COLORS.match(t, i, end)
      const size = SIZE.match(t, i, end)
      if (color) { wish.color = L.colorHex(color.value); i += color.len - 1; continue }
      if (size) { wish.size = size.value; i += size.len - 1; continue }
    }
    const number = parseNumber(t, i, end)
    if (number && person && number.value >= 3 && number.value <= 90) { traits.age = number.value; i += number.len - 1; continue }
    const who = PERSON.match(t, i, end)
    const trait = TRAIT.match(t, i, end)
    if (who && !person && !thing && who.len >= (trait?.len ?? 0)) { person = who.value; i += who.len - 1; continue }
    if (trait) { lifelike ||= LIFELIKE.test(tok.n); Object.assign(traits, trait.value); i += trait.len - 1; continue }
    const real = REAL.match(t, i, end)
    if (real && !thing && !person) { thing = real.value; i += real.len - 1; continue }
    if (tok.punct || PLAIN.test(tok.n) || L.PREPOSITIONS.match(t, i, end) || L.TAIL.match(t, i, end)) continue
    return null
  }
  if (designed) {
    if (person || thing || Object.keys(traits).length || !(meant || (free && !BUILDINGS.test(designed) && BUILDS.test(t[from - 1]?.n ?? '')))) return null
    return [...earlier, { thing: designed, ...(wish.name ? named : {}), ...wish }].map((args) => ({ tool: 'blender.make' as const, args, lemma: 'make' as const, openEnded: true as const }))
  }
  if (Object.keys(wish).length) return null
  // "اعمل لي رجلاً واقعياً" has one meaning even when no program is named.
  if (!meant && !(free && person && lifelike)) return null
  if (person) return [{ tool: 'blender.create_human', args: { ...person, ...traits }, lemma: 'make', openEnded: true }]
  // "طويلة" of a tree is nothing the library can do; then the brain decides.
  return thing && !Object.keys(traits).length ? [{ tool: 'blender.find_model', args: { query: thing }, lemma: 'make', openEnded: true }] : null
}
