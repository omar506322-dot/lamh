/**
 * Decides from the wording alone, before any model runs, whether something to be built exists in the real world and is
 * looked up first, or comes from the user's imagination and is built at once.
 */
import { COLORS, FINISHES, MATERIALS, matchVerb, MODEL_WORD, MOODS, PARTS, PREFACE, SHADES, SHAPES, THINGS } from '../nlu/lexicon'
import { normalize, type Token, tokenize } from '../nlu/normalize'

export type Subject =
  /** Look it up now. */
  | { kind: 'real'; subject: string }
  /** Something is being made whose name the lists do not know: the model may look it up. */
  | { kind: 'open'; subject?: string }
  /** Plain or invented, or nothing is being made. */
  | { kind: 'plain' }

const PLAIN: Subject = { kind: 'plain' }
const words = (list: string): Set<string> => new Set(list.split('|').map(normalize))
const phrase = (list: string): RegExp => new RegExp(`(?:^| )[وفبل]?(?:ال)?(?:${list.split('|').map((w) => normalize(w).replace(/^ال/, '')).join('|')})(?= |$)`)

const IMAGINED = new RegExp(['من خيال', 'خيالي', 'من عندك', 'من راسك', 'من مخك', 'على ذوقك', 'ع ذوقك', 'زي ما بدك', 'متل ما بدك', 'مثل ما تبي', 'على كيفك', 'اخترع', 'ابتكر', 'من تاليفك', 'فاجئني', 'فاجاني', 'imagin', 'surprise me', 'made up', 'your own'].map(normalize).join('|'))
/** The user says so themselves. */
const ASKED = new RegExp(['الحقيقي', 'الاصلي', 'نسخه من', 'نسخه طبق', 'المشهور', 'دور على صور', 'شوف صور', 'شوف كيف شكل', 'اتطلع على صور', 'replica', 'real life', 'look it up'].map(normalize).join('|'))
const LIKE = words('زي|متل|مثل|بشكل|شكل|بستايل|ستايل|بطراز|طراز|نمط|like|style')
/** These make text, folders or pictures of the screen, not things. */
const NOT_BUILT = phrase('ملف|مجلد|فولدر|رندر|ريندر|تقرير|ايميل|رسالة|مقال|بحث|قائمة|جدول|موعد|تذكير|حساب|فاتورة|نسخة احتياطية|سكرين شوت|سكرينشوت|file|folder|report|email|render|screenshot|list')

/** What exists and what Wikipedia calls it. A brand alone means its best-known car, not its logo or its company. */
const KNOWN: [RegExp, string][] = ([
  ['برج ايفل|برج ايفيل|ايفل تاور|eiffel tower|eiffel', 'Eiffel Tower'], ['برج خليفة|burj khalifa', 'Burj Khalifa'], ['برج العرب|burj al arab', 'Burj Al Arab'],
  ['برج بيزا|برج بيزا المائل|tower of pisa|leaning tower', 'Leaning Tower of Pisa'], ['بيغ بن|بيج بن|ساعة لندن|big ben', 'Big Ben'], ['برج الساعة|ساعة مكة', 'The Clock Towers'],
  ['تمثال الحرية|statue of liberty', 'Statue of Liberty'], ['تاج محل|taj mahal', 'Taj Mahal'], ['الكولوسيوم|كولوسيوم|colosseum', 'Colosseum'],
  ['الاهرامات|اهرامات الجيزة|الهرم الاكبر|هرم خوفو|pyramids of giza', 'Great Pyramid of Giza'], ['ابو الهول|sphinx', 'Great Sphinx of Giza'],
  ['قبة الصخرة|dome of the rock', 'Dome of the Rock'], ['المسجد الاقصى|al aqsa', 'Al-Aqsa Mosque'], ['الكعبة|kaaba', 'Kaaba'], ['المسجد النبوي', "Prophet's Mosque"],
  ['البتراء|البترا|خزنة البتراء|petra', 'Al-Khazneh'], ['جرش', 'Jerash'], ['قلعة حلب', 'Citadel of Aleppo'], ['قلعة الكرك', 'Kerak Castle'], ['قلعة عجلون', 'Ajloun Castle'], ['ايا صوفيا|hagia sophia', 'Hagia Sophia'],
  ['سور الصين|سور الصين العظيم|great wall', 'Great Wall of China'], ['البيت الابيض|white house', 'White House'], ['دار الاوبرا سيدني|اوبرا سيدني|sydney opera', 'Sydney Opera House'],
  ['جسر البوابة الذهبية|golden gate', 'Golden Gate Bridge'], ['جسر لندن|tower bridge', 'Tower Bridge'], ['قصر الحمراء|alhambra', 'Alhambra'], ['برج القاهرة', 'Cairo Tower'], ['برج المملكة', 'Kingdom Centre'],
  ['تايتنك|تيتانيك|تايتانيك|titanic', 'Titanic'], ['مكوك الفضاء|مكوك فضاء|space shuttle', 'Space Shuttle'], ['محطة الفضاء|محطة الفضاء الدولية', 'International Space Station'],
  ['مرسيدس|مرسيدس بنز|mercedes', 'Mercedes-Benz S-Class'], ['جي كلاس|جي واجن|g class|g wagon', 'Mercedes-Benz G-Class'], ['بي ام|بي ام دبليو|bmw', 'BMW 3 Series'], ['تويوتا|toyota', 'Toyota Corolla'], ['لاند كروزر|land cruiser', 'Toyota Land Cruiser'],
  ['فيراري|ferrari', 'Ferrari F40'], ['لامبورغيني|لامبرغيني|لمبرجيني|lamborghini', 'Lamborghini Aventador'], ['بورش|بورشه|porsche', 'Porsche 911'], ['بوغاتي|بوجاتي|bugatti', 'Bugatti Chiron'], ['تسلا|تيسلا|tesla', 'Tesla Model S'],
  ['سايبر تراك|سايبرتراك|cybertruck', 'Tesla Cybertruck'], ['موستنج|موستانج|mustang', 'Ford Mustang'], ['جيب رانجلر|رانجلر|wrangler', 'Jeep Wrangler'], ['فولكس|فولكسفاجن|بيتل|beetle', 'Volkswagen Beetle'],
  ['سبايدرمان|سبايدر مان|الرجل العنكبوت|spider ?-?man', 'Spider-Man'], ['باتمان|batman', 'Batman'], ['سوبرمان|superman', 'Superman'], ['ماريو|سوبر ماريو|mario', 'Mario'], ['سونيك|sonic', 'Sonic the Hedgehog (character)'],
  ['بيكاتشو|بكاتشو|pikachu', 'Pikachu'], ['ميكي ماوس|mickey mouse', 'Mickey Mouse'], ['توم وجيري|tom and jerry', 'Tom and Jerry'], ['سبونج بوب|spongebob', 'SpongeBob SquarePants (character)'], ['هالو كيتي|hello kitty', 'Hello Kitty'],
  ['غودزيلا|جودزيلا|godzilla', 'Godzilla'], ['دارث فيدر|darth vader', 'Darth Vader'], ['ناروتو|naruto', 'Naruto Uzumaki'], ['غوكو|جوكو|goku', 'Goku']
] as [string, string][]).map(([names, title]) => [phrase(names), title])

const STYLES: [RegExp, string][] = ([
  ['ياباني|يابانية|japanese', 'Japanese'], ['صيني|صينية|chinese', 'Chinese'], ['كوري|كورية|korean', 'Korean'], ['مغربي|مغربية|moroccan', 'Moroccan'], ['اندلسي|اندلسية|moorish', 'Moorish'],
  ['عثماني|عثمانية|ottoman', 'Ottoman'], ['دمشقي|دمشقية|شامي قديم', 'Damascene'], ['فرعوني|فرعونية', 'ancient Egyptian'], ['روماني|رومانية|roman', 'Roman'], ['يوناني|يونانية|اغريقي|اغريقية|greek', 'Greek'],
  ['قوطي|قوطية|gothic', 'Gothic'], ['فيكتوري|فيكتورية|victorian', 'Victorian'], ['اسكندنافي|اسكندنافية|scandinavian', 'Scandinavian'], ['فايكنج|viking', 'Viking'], ['نجدي|نجدية', 'Najdi'], ['يمني|يمنية', 'Yemeni'], ['هندي|هندية', 'Indian'], ['سويسري|سويسرية|swiss', 'Swiss']
] as [string, string][]).map(([names, title]) => [phrase(names), title])
const BUILDINGS: [RegExp, string][] = ([
  ['بيت|دار|منزل|فيلا|كوخ|house|home', 'house'], ['قصر|palace', 'palace'], ['قلعة|حصن|castle', 'castle'], ['معبد|temple|باغودا', 'temple'], ['مسجد|جامع|mosque', 'mosque'], ['كنيسة|كاتدرائية|church', 'church'],
  ['حديقة|جنينة|garden', 'garden'], ['برج|tower', 'tower'], ['جسر|bridge', 'bridge'], ['بوابة|باب|gate', 'gate'], ['سفينة|مركب|ship', 'ship'], ['سوق|market', 'market']
] as [string, string][]).map(([names, title]) => [phrase(names), title])

const ANIMALS: [RegExp, string][] = ([
  ['اسد|lion', 'Lion'], ['نمر|tiger', 'Tiger'], ['فيل|elephant', 'Elephant'], ['زرافة|giraffe', 'Giraffe'], ['حصان|horse', 'Horse'], ['جمل|camel', 'Dromedary'], ['نسر|صقر|eagle|falcon', 'Falcon'], ['قطة|قط|بسة|cat', 'Cat'], ['كلب|dog', 'Dog'],
  ['ديناصور|تي ريكس|dinosaur|t-?rex', 'Tyrannosaurus'], ['حوت|whale', 'Blue whale'], ['قرش|shark', 'Great white shark'], ['دلفين|dolphin', 'Bottlenose dolphin'], ['بطريق|penguin', 'Emperor penguin'], ['باندا|panda', 'Giant panda'], ['بومة|owl', 'Owl'], ['سلحفاة|turtle', 'Turtle']
] as [string, string][]).map(([names, title]) => [phrase(names), title])

/** "قلعة كذا": a name after one of these is the name of a real one, unless it only describes it. */
const NAMED_HEADS = words('برج|قلعة|حصن|قصر|جسر|مسجد|جامع|كنيسة|كاتدرائية|معبد|تمثال|ملعب|استاد|متحف|سد|ميدان|دوار|بوابة|باب|منارة|سفينة|سيارة|طيارة|طائرة|دبابة|قطار|صاروخ|مبنى|عمارة|شخصية|شعار|علم|tower|castle|palace|bridge|mosque|cathedral|temple|statue|stadium|museum|ship|car|plane|tank|rocket|building')
const DESCRIBES = words([
  'كبير|كبيرة|صغير|صغيرة|طويل|طويلة|قصير|قصيرة|عالي|عالية|واسع|واسعة|ضخم|ضخمة|عملاق|عملاقة|بسيط|بسيطة|حلو|حلوة|جميل|جميلة|مرتب|مرتبة|فخم|فخمة|حديث|حديثة|مودرن|قديم|قديمة|عصري|عصرية|كلاسيك|كلاسيكي|كلاسيكية|جديد|جديدة|مخيف|مخيفة|مهجور|مهجورة',
  'طاير|طايرة|طائر|طائرة|عايم|عايمة|سحري|سحرية|مسحور|مسحورة|غريب|غريبة|مجنون|مجنونة|سري|سرية|مائل|مائلة|عريض|عريضة|رفيع|رفيعة|ملون|ملونة|مضيء|مضيئة|مدور|مدورة|مربع|مربعة|شوي|شوية|كتير|كثير|جدا|هيك|واحد|واحدة|تاني|تانية|ثاني|حراسة|مراقبة|رملي|رملية|سباق|شحن|ركاب|حربي|حربية|فضاء|اطفال|العاب',
  'قروي|قروية|قرويين|قرويون|قرية|villager|villagers|بيت|بيوت|فيلا|كوخ|شجرة|شجر|جبل|نهر|بحر|بحيرة|شلال|جزيرة|مزرعة|حديقة|مسبح|بركة|غرفة|مطبخ|صالون|حمام|مكتب|كنبة|خزانة|باب|شباك|نافذة|شبابيك|سقف|حيط|حيطان|جدار|درج|دور|طابق|طوابق|ادوار|سور|مشهد|شارع|رصيف|كاسة|فنجان|صحن|مزهرية|ساعة|شمعة|صندوق|قرية|مدينة|ممر|نفق|سجادة|طاولات|كراسي|وردة|ورد|قلم|كتاب|كتب|تفاحة|ثلج|غيمة|نجمة|قلب',
  'big|small|tall|little|huge|modern|old|simple|nice|beautiful|floating|flying|magic|house|tree|room|garden|pool|scene|mountain|river|village|cottage|farm|with|and|a|an|the|of|in'
].join('|'))
const ENDS = words('في|فيه|فيها|فيهم|مع|معه|معها|من|على|عليه|عليها|عند|جنب|جنبه|جنبها|حد|حواليه|حواليها|حولها|حوله|قدام|قدامه|ورا|تحت|فوق|بس|بعدين|ثم|لون|لونه|لونها|حجم|حجمه|طول|طوله|عرض|عرضه|ارتفاع|ارتفاعه|ابعاد|مقاس|with|near|next|then|on')
const THEN = words('بعدين|ثم|then')
const PROGRAM = /^(?:و)?(?:ب|بال|في|عال|ع)?(?:ماين|ماينكرافت|ماينكرافد|منكرافت|كرافت|كرافد|بلندر|بليندر|انريل|رسام|الرسام|فوتوشوب|اوتوكاد|سكتش|بولي|بوليبورد|minecraft|blender|unreal|paint|photoshop|autocad|sketchup|polyboard)$/

const bare = (w: string): string => w.replace(/^(?:وال|بال|فال|ال|لل)(?=..)/, '')
const listed = (set: Set<string>, w: string): boolean => set.has(w) || set.has(bare(w)) || (/^[وبف]..../.test(w) && set.has(bare(w.slice(1))))
/** Colour, material, size, part, furniture or number: says how it looks, not what it is called. */
function describes(tokens: Token[], i: number): number {
  const t = tokens[i]!
  if (t.punct || /^\d/.test(t.n) || PROGRAM.test(t.n) || listed(DESCRIBES, t.n) || listed(ENDS, t.n) || listed(LIKE, t.n) || matchVerb(t)) return 1
  for (const l of [COLORS, SHADES, MATERIALS, FINISHES, MOODS, PARTS, THINGS, SHAPES, MODEL_WORD, PREFACE]) {
    const hit = l.match(tokens, i)
    if (hit) return hit.len
  }
  return 0
}

/** What is to be made, in the words of the user: "تمثال ديك" in "ابني لي تمثال ديك كبير وخلي الإضاءة ليلية". */
function nameIn(rest: Token[]): string | null {
  const name: string[] = []
  for (let i = 0; i < rest.length && name.length < 4; i++) {
    const t = rest[i]!
    const belongs = !t.punct && (!describes(rest, i) || listed(NAMED_HEADS, t.n))
    if (!name.length && (matchVerb(t) || THINGS.match(rest, i))) return null
    if (belongs) name.push(name.length ? t.raw : t.raw.replace(/^(?:لل|ال|بال)(?=...)/, ''))
    else if (name.length) break
  }
  return name.length ? name.join(' ') : null
}

export function subjectOf(text: string): Subject {
  const said = normalize(text)
  const tokens = tokenize(text)
  const verb = tokens.findIndex((t) => matchVerb(t)?.lemma === 'make')
  const like = tokens.findIndex((t) => listed(LIKE, t.n))
  const from = verb >= 0 ? verb + 1 : like >= 0 && tokens.some((t) => ['set', 'change'].includes(matchVerb(t)?.lemma ?? '')) ? like + 1 : -1
  if (from < 0 || IMAGINED.test(said)) return PLAIN
  const rest = tokens.slice(from)
  const plain = rest.filter((t) => !t.punct).map((t) => t.n).join(' ')
  if (!plain || NOT_BUILT.test(rest.slice(0, 2).map((t) => t.n).join(' '))) return PLAIN

  const known = KNOWN.find(([name]) => name.test(plain))
  if (known) return { kind: 'real', subject: known[1] }
  const style = STYLES.find(([name]) => name.test(plain))
  const building = BUILDINGS.find(([name]) => name.test(plain))
  if (style && building) return { kind: 'real', subject: `traditional ${style[1]} ${building[1]}` }
  const animal = ANIMALS.find(([name]) => name.test(plain))
  if (animal) return { kind: 'real', subject: animal[1] }

  // A head noun and the words that name it: "قلعة بودروم", "ملعب ويمبلي".
  const head = rest.findIndex((t) => listed(NAMED_HEADS, t.n))
  if (head >= 0) {
    const name: string[] = []
    for (let i = head + 1; i < rest.length && name.length < 4; i++) {
      // "العظيم" or "الأبيض" inside a name belongs to it; before the name begins it is only a description.
      if (rest[i]!.punct || PROGRAM.test(rest[i]!.n) || listed(ENDS, rest[i]!.n) || describes(rest, i)) break
      name.push(rest[i]!.raw)
    }
    if (name.length) return { kind: 'real', subject: [rest[head]!.raw, ...name].join(' ') }
  }
  let unknown = false
  // What comes after "وبعدين" is another request.
  for (let i = 0; i < rest.length && !listed(THEN, rest[i]!.n); ) {
    const len = describes(rest, i)
    if (!len && !listed(NAMED_HEADS, rest[i]!.n)) unknown = true
    i += len || 1
  }
  if (!unknown) return PLAIN
  if (ASKED.test(said)) {
    const at = rest.findIndex((t, i) => !describes(rest, i) || listed(NAMED_HEADS, t.n))
    const name: string[] = []
    for (let i = at; i < rest.length && name.length < 4 && !rest[i]!.punct && !listed(ENDS, rest[i]!.n) && !PROGRAM.test(rest[i]!.n); i++) if (!ASKED.test(rest[i]!.n)) name.push(rest[i]!.raw)
    if (name.length) return { kind: 'real', subject: name.join(' ') }
  }
  const name = nameIn(rest)
  return name ? { kind: 'open', subject: name } : { kind: 'open' }
}
