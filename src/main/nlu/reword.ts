/** Turns of phrase the grammar would trip over, put into the words it knows. Every token keeps its place in the sentence. */
import { normalize, type Token } from './normalize'

const words = (list: string): string => list.split('|').map(normalize).join('|')
const OPENING = `(?:(?:${words('لا|طيب|اوكي|اوك|يا|يلا|هيا|لسا|لسه|هلا|هسا|و')}) )*`
const ASKING = `(?:(?:${words('ليش|ليه|لماذا|لم|شو|كيف')}) )?`
const ENDED = words('وقفت|توقفت|وقفتي|توقفتي|سكت|سكتت|بطلت|فصلت|علقت|ما خلصت|ما خلصتها|ما خلصته|لم تنته|لم تكمل|ما كملت|ما اكملت|لا توقف|لا تتوقف|ما توقف|ما توقفش|لا توقفي')
const GO_ON = words('كمل|كملي|كمله|كملها|اكمل|اكملي|تابع|تابعي|استمر|واصل|كمل شغلك|كمل شغل|continue|go on|keep going')
/** "ليش وقفت؟ كمّل": the complaint in front changes nothing about the order behind it. */
const COMPLAINT = new RegExp(`^(${OPENING}${ASKING}(?:${ENDED})(?: (?:${words('يا لمح|لمح|انت|هيك|هون|هنا|فجاه|كمان|مره ثانيه')}))* )(?:${GO_ON})(?= |$)`)
/** The same as the recogniser writes it when it is said fast: "ليش وقف كامل؟". */
const COMPLAINT_HEARD = new RegExp(`^${OPENING}(?:${words('ليش|ليه|لماذا')}) (?:${words('وقف|وقفت|توقف|توقفت')}) (?:${words('كامل|كمال|كمله|كملو|كميل|كمل')})$`)
const MORE_DOWN = new RegExp(`^(?:${words('كمان شوي|شوي كمان|كمان|شوي')}) (?:${words('بنزل|انزل|نزل|تحت|لتحت')})$`)
const DOWN_MORE = new RegExp(`^(?:${words('انزل|نزل|نزلي|انزلي')}) (?:${words('كمان شوي|شوي كمان|كمان|شوي|شويه|كمان شويه')})$`)
const UP_MORE = new RegExp(`^(?:${words('اطلع|طلع|ارفع')}) (?:${words('كمان شوي|شوي كمان')})$`)

const MONSTERS = new RegExp(`^(?:${words('وحوش|الوحوش|وحش|زومبي|زومبيات|اعداء|موبز|monsters|mobs')})$`)
const WITHOUT = /^و?(?:بدون|بلا|من غير)$/
/** One word for "بدون وحوش", so that "بدون" cannot cut the sentence in two. */
export const PEACEFUL = 'بلاوحوش'
const FLAT_OR_NEW = new RegExp(`^(?:${words('مسطح|فلات|سوبر|جديد|كرييتف|كريتف|كرييتيف|سرفايفل|سيرفايفل|creative|survival|flat|superflat|new')})$`)
/** "العالم اللي بتسويه خليه لي …": an order to make one. The recogniser writes "خليه" as "خريج". */
const WORLD_TO_MAKE = new RegExp(`^(?:${words('العالم')}) (?:${words('اللي|الي|الذي')}) (?:${words('بتسويه|تسويه|بدك تسويه|بتعمله|تعمله|بدك تعمله|بتنشئه')})(?: (?:${words('خليه|خريج|خليها|يكون|بدي اياه|اعمله|سويه')}))*(?: ${normalize('لي')})?(?= )`)

const plain = (t: readonly Token[]): string => t.filter((k) => !k.punct).map((k) => k.n).join(' ')
/** How many tokens the first `count` words take, marks between them included. */
function upTo(t: readonly Token[], count: number): number {
  let i = 0
  for (let seen = 0; i < t.length && (seen < count || t[i]!.punct); i++) if (!t[i]!.punct) seen++
  return i
}

export function reword(t: Token[], inMinecraft: boolean): Token[] {
  if (t.some((k) => k.quoted)) return t
  const said = plain(t)
  if (COMPLAINT_HEARD.test(said)) return [{ ...t.findLast((k) => !k.punct)!, n: normalize('كمل') }]
  const complaint = COMPLAINT.exec(said)
  // The mark of the question belongs to the complaint, wherever the recogniser has put it.
  if (complaint) return t.slice(upTo(t, complaint[1]!.trim().split(' ').length)).filter((k) => k.n !== '?')
  const way = MORE_DOWN.test(said) || DOWN_MORE.test(said) ? ['انزل', 'لتحت'] : UP_MORE.test(said) ? ['اطلع', 'لفوق'] : null
  if (way && !inMinecraft && t.length >= 2) return [{ ...t[0]!, n: normalize(way[0]!) }, { ...t[1]!, n: normalize(way[1]!) }, { ...t[1]!, n: normalize('شوي'), end: t.at(-1)!.end }]
  // Said twice to make it clear: "سكر سكر ماينكرافت".
  let out = t.filter((k, i) => !(i > 0 && k.n === t[i - 1]!.n && /^(?:سكر|سكري|اغلق|قفل|افتح|افتحي|وقف)$/.test(k.n)))
  if (!inMinecraft) return out
  const order = WORLD_TO_MAKE.exec(plain(out))
  if (order) {
    const n = upTo(out, order[0].split(' ').length)
    out = [{ ...out[0]!, n: normalize('سوي') }, { ...out[1]!, n: normalize('عالم'), end: out[n - 1]!.end }, ...out.slice(n)]
  }
  const joined: Token[] = []
  for (let i = 0; i < out.length; i++) {
    const [a, b] = [out[i]!, out[i + 1]]
    if (b && WITHOUT.test(a.n) && MONSTERS.test(b.n)) { joined.push({ ...a, n: PEACEFUL, raw: `${a.raw} ${b.raw}`, end: b.end }); i++ }
    // "عالم" loses its long vowel easily.
    else if (b && a.n === normalize('علم') && FLAT_OR_NEW.test(b.n)) joined.push({ ...a, n: normalize('عالم') })
    else joined.push(a)
  }
  return joined
}
