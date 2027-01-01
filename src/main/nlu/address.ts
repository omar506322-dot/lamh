/**
 * Was this said to LAMH? The microphone hears a room: videos, songs, a phone call, half a sentence. A request has a form
 * (an order, a wish, a question, an answer to what LAMH just asked or did, or its name); everything else is left alone.
 */
import * as L from './lexicon'
import { matchVerb, type Lexicon } from './lexicon'
import { parseNumber, tokenize, type Token } from './normalize'

export interface Situation {
  /** LAMH asked the user something a moment ago and has no answer yet. */
  asked?: boolean
  /** LAMH did or said something for the user a moment ago. */
  followUp?: boolean
  /** How loud the PC itself plays, 0..1. What is heard then may come from a video. */
  pcSound?: number
  /** Window in front, to tell a cabinet's door from the door of the room. */
  activeApp?: string | null
}
export type Address = { addressed: true; why: 'name' | 'request' | 'question' | 'answer' | 'follow-up' } | { addressed: false; why: 'fragment' | 'narration' | 'audience' | 'someone else' | 'pc sound' }

const LOUD = 0.02
const set = (words: string): ReadonlySet<string> => new Set(tokenize(words).map((t) => t.n))

const NAME = /^(?:يا)?(?:لمح|لامح|لمحه|lamh|lamah|lamih|نكسورا|نيكسورا|nexora)$/

/** Orders a PC can follow, by stem. Orders to people ("جيب", "ناول", "كول") are missing on purpose. */
const ORDERS = ('احذف امسح شيل ضيف اضف زيد نقص قلل كبر صغر وسع ضيق عدل غير بدل خلي خل حط حطي ضع اضبط ظبط زبط صلح رتب نظم سمي اختار اختر حدد علم انقر اضغط اكبس كبس دوس اسحب انقل حرك لف دور دوري اقلب اعكس قص انسخ الصق اكتب اطبع ارسم صمم اعمل سوي ساوي اصنع انشئ ابني ابن ركب جهز حضر ' +
  'وطي ولع اختصر حول رجع نزل حمل ارفع ابعث ابعت ارسل شارك احفظ خزن صدر استورد افتح شغل طفي سكر اغلق قفل وقف ابدا ابلش بلش كمل تابع اكمل ارجع ترجم لخص اشرح فسر احسب عد جمع اجمع اقسم قارن حلل افحص شيك تاكد اقرا اقرالي ابحث فتش لاقي جد جيبلي اعطيني عطيني هات فرجيني ورجيني وريني اعرض اظهر اخفي خبي احكيلي قولي قلي جاوب اجب ' +
  'ذكرني سجل صور لون ادهن قسم وزع كرر جرب استخدم استعمل ثبت الغي اعد عيد ادخل دخل املا عبي نفذ انتقل اذهب نقي فلتر افرز افصل ادمج ضم وصل اربط فك اقفل نظف فضي ' +
  'delete remove add make create write type open close show hide move copy paste rename select click press set change turn put resize translate summarize explain calculate find search play run start build draw save send read list convert sort check fix give tell')
const ORDER_STEMS: ReadonlySet<string> = set(ORDERS)
/** "خليها", "حطلي", "امسحهم": an order with what it is about attached. */
const SUFFIXES = ['يلي', 'يها', 'يه', 'لها', 'له', 'لنا', 'لي', 'ني', 'ها', 'هم', 'ه', 'ي']
const hasStem = (word: string, depth = 0): boolean => ORDER_STEMS.has(word) || (depth < 2 && SUFFIXES.some((x) => word.endsWith(x) && word.length - x.length >= 2 && hasStem(word.slice(0, -x.length), depth + 1)))
function isOrder(t: Token): boolean {
  if (t.quoted) return false
  if (OPENERS.has(t.n)) return false
  const verb = matchVerb(t)
  if (verb?.person === 'imperative') return true
  if (/^[a-z]/.test(t.n)) return ORDER_STEMS.has(t.n)
  if (FOR_ME.test(t.n)) return true
  return hasStem(t.n) || (/^و.{3}/.test(t.n) && hasStem(t.n.slice(1)))
}
/** "تحط الارتفاع": what is wanted of the listener, when the wish in front of it was misheard. */
const isWished = (t: Token): boolean => /^ت.{2,}/.test(t.n) && isOrder({ ...t, n: t.n.slice(1) })
/** Work that is asked of a computer, not of the person next to you. */
const DESK_WORK = /^(?:ترجم|لخص|احسب|ابحث|دور|فتش|ذكر)ي?(?:لي|ني)/
const FOR_ME = /^(?:طلع|جيب|شوف)(?:لي|لنا|يلي)$/
/** "شوف", "اسمع", "تخيل" open a story as often as a request, and "روح" sends people to bed. */
const OPENERS = set('خذ خد خذي خدي شوف شوفي شوفلي اسمع اسمعي تخيل تخيلي قول صدقني تعال تعالي طلع اطلع روح روحي look listen')

const UI = set('زر الزر كبسه خانه الخانه حقل الحقل مربع قائمه القائمه القوائم نافذه النافذه شاشه الشاشه الشاشات تبويب التبويب تاب ايقونه الايقونه ايقونات سطح ملف الملف الملفات ملفات مجلد المجلد فولدر صوره الصوره الصور جدول الجدول عمود العمود صف الصف خليه الخليه خلايا نص النص سطر السطر فقره الفقره جمله الجمله كلمه الكلمه لقطه خط الخط عنوان العنوان صفحه الصفحه موقع رابط لينك برنامج البرنامج تطبيق التطبيق البرامج جهاز الجهاز الكمبيوتر كمبيوتر لابتوب ماوس الماوس كيبورد المؤشر الصوت صوت سطوع الواي واي بلوتوث النت انترنت التحديث اعدادات الاعدادات مشروع المشروع كابينت كبينت كابينه الكابينت خزانه الخزانه خزاين دولاب الدولاب درج الدرج ادراج رف الرف رفوف ضلفه طاوله كرسي بيت ارتفاع الارتفاع عرض العرض طول الطول عمق العمق سماكه مقاس المقاس مقاسات قياس قياسات سم ملم متر لون اللون شكل مكعب مجسم موديل رندر كاميرا اضاءه سيرفر عالم العالم بلوك ايميل الايميل رساله الرساله فاتوره الفاتوره تقرير التقرير المستند مستند سلايد شريحه مفكره حاسبه button menu window screen file folder field height width depth table cell page tab icon image text document project')
const EVIDENCE: readonly Lexicon<unknown>[] = [L.APPS, L.SITES, L.FILE_WORD, L.FOLDER_WORD, L.WINDOW_WORD, L.PC_WORD, L.WEB_WORD, L.PROJECT_WORD, L.THINGS, L.DIMENSIONS, L.LENGTH_UNITS, L.RENDER_WORD, L.CAMERA_WORD, L.MATERIALS]
/** Names a thing on a PC, a program or a number. */
const concrete = (t: readonly Token[]): boolean => t.some((w, i) => UI.has(w.n) || UI.has(w.n.replace(/^[وبلف](?=.{3})/, '')) || UI.has(w.n.replace(/^(?:لل|بال|عال|وال|هال|بهال|عهال)(?=.{2})/, 'ال')) || !!parseNumber(t, i) || EVIDENCE.some((lex) => lex.match(t, i)))

/** A presenter speaking to viewers. */
const AUDIENCE = /(?:^| )(?:اشترك|اشتركوا|تشتركوا|لايك|لايكات|الجرس|متابعين|متابعيني|تابعونا|تابعوني|شباب|حلقتنا|حلقه|الحلقه|بالوصف|الوصف|التعليقات|بالتعليقات|كومنت|مشاهدين|المشاهدين|اعزائي|subscribe|subscribers|viewers)(?= |$)/
const PLURAL_ORDER = /^(?:ا|ت)?[\u0621-\u064a]{3,}وا(?:ها|ه|لي|لنا)?$/
/** Joins two halves of a sentence, so a line that begins or ends with it is a piece of something else. */
const BEGINS_PIECE = set('اللي الي التي الذي الذين لانه لانها لانو لان وكان وكانت كان كانت وقال وقالت قال قالت بينما وبعدين فلما ولما لما وانا وهو وهي وهم وصار فصار حتي وحتي بحيث علي_اساس زي وزي مثل ومثل كل because which that when while and but')
const ENDS_PIECE = set('و في علي من عن الي اللي التي الذي انه انو ان لانه لان لما عشان علشان مشان بس يعني بعدين كان او ثم مع هذا هاي the a an and or of to in on with because that')
/** Told, not asked: the past and the third person. */
const STORY = set('كنت كان كانت كانوا قال قالت قالوا قلت قلتله قلتلها حكي حكالي حكت راح راحت رحت رحنا اجا اجت اجو اجينا صار صارت طلع طلعت طلعنا شفت شفنا شافني اكلت شربت نمت مبارح امبارح البارح زمان وقتها حبيت عشت تركتني تركني نسيت said went told was were yesterday')
const PERSONAL = /^(?:و?كيفك|كيف حالك|كيف الحال|كيف صحتك|شلونك|اشلونك|شو اخبارك|شو مالك|وين رايح|وين رايحه|وين كنت|وين رحت|وينك|شو اكلت|شو طبختي|شو طابخ|شو طابخه|شو بدك تاكل|متي بترجع|متي راجع|متي جاي|ايمتي جاي|ليش زعلان|ليش زعلانه|ليش تاخرت|مين معك|مين اجا|مين عندك|مين عالباب|مين علي الباب|كم عمرك|شو لابس)/
const PERSONAL_WISH = /^(?:اروح|انام|اكل|اطلع|اشرب|اتزوج|ارجع|اسافر|اتحمم|البس|ارتاح|اموت|احكي معك|اقوم|انزل|مي|ميه|مويه|قهوه|شاي|اكله|سيجاره|مصاري|فلوس|حمام|دوا|غدا|عشا)(?: |$)/
/** Things of the room, unless a design is open in which they are parts. */
const ROOM = /(?:^| )(?:ال)?(?:باب|شباك|شبابيك|ضو|مكيف|تلاجه|غاز|مي|ميه|سياره|تلفزيون|ريموت|تلفون|موبايل|ولد|غرفه|مطبخ|سوق|غسيل|صحون|اكل|قلبك|قلبي|عيونك)(?= |$)/
/** Orders to a player. To anybody else they are said at home, so a game has to be in front. */
const GAME_ORDERS = set('طير طيرني طيري حلق امشي امش اركض نط اقفز انزل نزلني اطلع طلعني تقدم ارجع احفر ازرع اضرب اصعد خذني خدني وديني روح fly walk jump dig')
const GAME = /minecraft|javaw/i
/** "ممتاز", "تمام": said after something was done. It asks for nothing more. */
const PRAISE = set('ممتاز تمام نعم ايوه ايوا اه اوكي اوك ok okay حلو شكرا يسلمو تسلم كويس منيح مظبوط مزبوط صح برافو عظيم رائع جيد حسنا ماشي طيب خلص خلاص يعطيك العافيه كتير جدا الله عليك great good perfect thanks nice yes')
const DESIGN = /blender|unreal|polyboard|sketchup|autocad|3ds|revit|solidworks|minecraft|javaw|roblox/i
const CORRECTION = /^(?:لا|لأ|مش|مو|غلط|قصدي|كمان|اكثر|اقل|اكبر|اصغر|اعلي|اطول|اقصر|اعرض|اغمق|افتح|ارفع|شوي|ما|طيب|تمام|حلو|ممتاز|شكرا|يسلمو|يعطيك|هيك|هذا|هاي|هاد|هذه|الاول|الاولي|الثاني|الثانيه|التاني|التانيه|الاخير|نفس|برضه|برضو|والباقي|thanks|thank|more|less|no|wrong|bigger|smaller|again)$/

export function addressee(text: string, s: Situation = {}): Address {
  const all = tokenize(text)
  const words = all.filter((t) => !t.punct)
  const yes = (why: Extract<Address, { addressed: true }>['why']): Address => ({ addressed: true, why })
  const no = (why: Extract<Address, { addressed: false }>['why']): Address => ({ addressed: false, why })
  if (!words.length) return no('fragment')
  // "لمح البصر" is a phrase, not a call.
  if (words.some((t, i) => NAME.test(t.n) && words[i + 1]?.n !== 'البصر' && (i < 3 || i === words.length - 1))) return yes('name')

  // Openings such as "طيب", "يلا" and "ممكن" say nothing about who is meant; what follows them does.
  let from = 0
  let want = false
  let polite = false
  let opener = false
  for (;;) {
    const opening = L.PREFACE.match(words, from)
    if (!opening || from + opening.len > words.length) break
    if (opening.value === 'want') want = true
    if (opening.value === 'polite') polite = true
    if (OPENERS.has(words[from]!.n)) opener = true
    from += opening.len
  }
  const rest = words.slice(from)
  const line = rest.map((t) => t.n).join(' ')
  const loud = (s.pcSound ?? 0) > LOUD
  const evidence = concrete(words)
  // "رجعها زي ما كانت", "صلح الخطأ اللي طلع": the past inside a request only says which one.
  const story = words.filter((t, i) => STORY.has(t.n) && !(i > 1 && /^(?:ما|اللي|الي|التي|الذي)$/.test(words[i - 1]!.n))).length
  const first = rest[0]
  // "حسنا بوليبورد، حط ارتفاع الخزانة 275": the order comes after a name or a word that was misheard.
  const later = all.some((t, i) => i > 0 && !t.punct && ((isOrder(t) && (all[i - 1]!.punct || (/^و/.test(t.n) && isOrder({ ...t, n: t.n.slice(1) })))) || (i < 3 && isWished(t))))
  // "ما في مشكلة" states and "what a goal" exclaims.
  const question = !!first && (!!L.QUESTION.match(rest, 0) || /^ب(?:كم|شو|ايش)$/.test(first.n)) && !(first.n === 'ما' && !/^(?:هو|هي|معني|اسم|سبب|الفرق|افضل)$/.test(rest[1]?.n ?? '')) && !/^what an? /.test(line)
  const order = !!first && (isOrder(first) || (words.length <= 12 && GAME.test(s.activeApp ?? '') && GAME_ORDERS.has(first.n)) || (evidence && (opener || OPENERS.has(first.n) || later)))
  const polished = words.some((_, i) => /^(?:لو سمحت|من فضلك|بليز|please)/.test(words.slice(i, i + 2).map((t) => t.n).join(' ')))

  const full = words.map((t) => t.n).join(' ')
  if (AUDIENCE.test(full) || (first && PLURAL_ORDER.test(first.n) && !isOrder(first))) return no('audience')

  if (!s.asked && words.every((t) => PRAISE.has(t.n))) return no('fragment')
  if (s.asked && words.length <= (loud ? 4 : 10) && !(story && !evidence)) return yes('answer')
  if (!first) return s.followUp && !loud ? yes('follow-up') : no('fragment')
  if (BEGINS_PIECE.has(words[0]!.n) && !order) return no(story ? 'narration' : 'fragment')

  const room = ROOM.test(full) && !DESIGN.test(s.activeApp ?? '') && !EVIDENCE.slice(0, 5).some((lex) => words.some((_, i) => lex.match(words, i)))
  if (order && !story) {
    if (room) return no('someone else')
    if (loud && !evidence && !DESK_WORK.test(first!.n)) return no('pc sound')
    return yes('request')
  }
  if (order) return evidence && !loud ? yes('request') : no('narration')
  if (want || polite || polished) {
    if (PERSONAL_WISH.test(line) || room || story) return no('someone else')
    // "بدي" and "ممكن" alone, or with the end missing, ask for nothing yet.
    if (rest.length === 1 && ENDS_PIECE.has(first.n)) return no('fragment')
    if (loud && !evidence) return no('pc sound')
    return yes('request')
  }
  // A question that trails off or ends on a second question word was put together from noise.
  const last = words.at(-1)!
  if (question) {
    if (PERSONAL.test(line)) return no('someone else')
    const tail = words.length > 2 && L.QUESTION.match([last], 0) && !/^(?:هو|هي)$/.test(last.n)
    const mark = all.findIndex((t) => t.n === '?')
    const cut = mark > 0 && !!all[mark - 1] && all.filter((t, i) => i > 0 && i < mark && !t.punct).some((t, i, l) => i === l.length - 1 && !!L.QUESTION.match([t], 0))
    if (rest.length < 2 && !s.followUp) return no('fragment')
    if (tail || cut || ENDS_PIECE.has(last.n)) return no('fragment')
    if (story > 1) return no('narration')
    if (loud) return no('pc sound')
    return yes('question')
  }
  if (loud) return no('pc sound')
  // "نفتح بولي بورد": an order in the form of "let us", or "تفتح ..." with its wish unheard.
  if (first && !story && !room && rest.length > 1 && rest.length <= 6 && /^[نت]/.test(first.n) && matchVerb(first)?.person === 'present') return yes('request')
  // An order with a verb this file does not list: "زحزح الطاولة لليمين". What is told about things starts with the thing.
  const second = rest[1]
  if (!story && rest.length <= 6 && second && /^(?:ال|هال|بال|لل)/.test(second.n) && concrete(rest.slice(1)) && !/^(?:ال|هال|هذ|هاي|هاد|في|علي|من|عن|مع|ب?هال|كل|بعض|عند|انا|انت|هو|هي|لا|مش)/.test(first.n)) return yes('request')
  if (s.followUp && words.length <= 14 && !(story && !evidence) && (CORRECTION.test(first.n) || evidence)) return yes('follow-up')
  if (story) return no('narration')
  // "شهد تطبيق Polyboard": the verb was misheard, but only a program is spoken of and nothing is told about it.
  if (words.length <= 4 && words.some((_, i) => L.APP_WORD.match(words, i) || L.APPS.match(words, i))) return yes('request')
  return no(words.length < 4 || ENDS_PIECE.has(last.n) ? 'fragment' : 'narration')
}
