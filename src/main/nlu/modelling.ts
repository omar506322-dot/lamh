/** What is wished for in Blender and needs no thinking: a person, or a real thing from the free library. */
import type { ToolArgs } from '@shared/tool-catalog'
import * as L from './lexicon'
import { Lexicon } from './lexicon'
import type { Lemma } from './lexicon'
import { parseNumber, type Token } from './normalize'

type Human = ToolArgs<'blender.create_human'>
export interface ModelCommand { tool: 'blender.create_human' | 'blender.find_model'; args: Record<string, unknown>; lemma: Lemma; openEnded: true }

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
const LIFELIKE = /^(?:واقعي[ها]?|حقيقي[ها]?|realistic|lifelike)$/
const PLAIN = /^(?:لي|لنا|واحد|واحده|شي|اشي|ل|في|ب|من|مع|عنده|عندها|له|لها|ذو|ذات|لابس|لابسه|يلبس|و|,|a|an|the|me|with|in|of|عمره|عمرها|سنه|سنوات|سنين)$/

/** `from` is the word after the verb. `inBlender`: Blender is in front; otherwise it, or a "مجسم", has to be said. `free`: no program in front has models of its own. */
export function modelling(t: readonly Token[], from: number, end: number, lemma: Lemma | null, want: boolean, inBlender: boolean, free: boolean): ModelCommand[] | null {
  if (lemma !== 'make' && !(want && !lemma)) return null
  let meant = inBlender
  let person: Human | null = null
  let thing: string | null = null
  const traits: Human = {}
  let lifelike = false
  for (let i = from; i < end; i++) {
    const tok = t[i]!
    if (tok.quoted) return null
    const app = L.APPS.match(t, i, end)
    if (app) { if (app.value !== 'Blender') return null; meant = true; i += app.len - 1; continue }
    const model = L.MODEL_WORD.match(t, i, end)
    if (model) { meant ||= free; i += model.len - 1; continue }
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
  // "اعمل لي رجلاً واقعياً" has one meaning even when no program is named.
  if (!meant && !(free && person && lifelike)) return null
  if (person) return [{ tool: 'blender.create_human', args: { ...person, ...traits }, lemma: 'make', openEnded: true }]
  // "طويلة" of a tree is nothing the library can do; then the brain decides.
  return thing && !Object.keys(traits).length ? [{ tool: 'blender.find_model', args: { query: thing }, lemma: 'make', openEnded: true }] : null
}
