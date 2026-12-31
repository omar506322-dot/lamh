/** Rewrites text the way a person would read it aloud in Arabic: numbers, times, units, product names, markup. */

const ONES = ['صفر', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة', 'أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر', 'ثمانية عشر', 'تسعة عشر']
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون']
const HUNDREDS = ['', 'مئة', 'مئتان', 'ثلاثمئة', 'أربعمئة', 'خمسمئة', 'ستمئة', 'سبعمئة', 'ثمانمئة', 'تسعمئة']
/** Numbers 3..10 before a feminine noun. */
const FEMININE = ['', '', '', 'ثلاث', 'أربع', 'خمس', 'ست', 'سبع', 'ثماني', 'تسع', 'عشر']

function below1000(n: number): string {
  const parts: string[] = []
  if (n >= 100) parts.push(HUNDREDS[Math.floor(n / 100)]!)
  const r = n % 100
  if (r > 0 && r < 20) parts.push(ONES[r]!)
  else if (r >= 20) parts.push(r % 10 ? `${ONES[r % 10]} و${TENS[Math.floor(r / 10)]}` : TENS[r / 10]!)
  return parts.join(' و')
}

export function integerToArabic(n: number): string {
  if (n === 0) return ONES[0]!
  if (n < 0) return `سالب ${integerToArabic(-n)}`
  const parts: string[] = []
  for (const [size, one, two, few, many] of [
    [1e9, 'مليار', 'ملياران', 'مليارات', 'مليار'],
    [1e6, 'مليون', 'مليونان', 'ملايين', 'مليون'],
    [1e3, 'ألف', 'ألفان', 'آلاف', 'ألف']
  ] as const) {
    const k = Math.floor(n / size)
    n %= size
    if (k === 1) parts.push(one)
    else if (k === 2) parts.push(two)
    else if (k >= 3 && k <= 10) parts.push(`${ONES[k]} ${few}`)
    else if (k > 10) parts.push(`${below1000(k)} ${many}`)
  }
  if (n > 0) parts.push(below1000(n))
  return parts.join(' و')
}

const digits = (s: string): string => [...s].map((d) => ONES[Number(d)]!).join(' ')

export function numberToArabic(raw: string): string {
  const s = raw.replace(/,/g, '')
  const [int = '0', frac] = s.split('.')
  // Phone numbers, codes and anything with a leading zero are read digit by digit.
  const whole = int.length > 12 || (int.length > 1 && int.startsWith('0')) ? digits(int) : integerToArabic(Number(int))
  if (!frac) return whole
  return `${whole} فاصلة ${frac.length <= 2 && !frac.startsWith('0') ? integerToArabic(Number(frac)) : digits(frac)}`
}

const HOURS = ['', 'الواحدة', 'الثانية', 'الثالثة', 'الرابعة', 'الخامسة', 'السادسة', 'السابعة', 'الثامنة', 'التاسعة', 'العاشرة', 'الحادية عشرة', 'الثانية عشرة']

function counted(n: number, one: string, two: string, few: string, many: string, feminine: boolean): string {
  if (n === 1) return one
  if (n === 2) return two
  if (n >= 3 && n <= 10) return `${feminine ? FEMININE[n] : ONES[n]} ${few}`
  return `${integerToArabic(n)} ${many}`
}

export function timeToArabic(h: number, m: number, suffix?: string): string {
  const pm = suffix ? /^(p|م)/i.test(suffix) : h >= 12
  const show = suffix !== undefined || h > 12 || h === 0
  const hour = (x: number): string => HOURS[((x + 11) % 12) + 1]!
  let t: string
  if (m === 0) t = hour(h)
  else if (m === 15) t = `${hour(h)} والربع`
  else if (m === 30) t = `${hour(h)} والنصف`
  else if (m === 45) t = `${hour(h + 1)} إلا ربعاً`
  else t = `${hour(h)} و${counted(m, 'دقيقة', 'دقيقتان', 'دقائق', 'دقيقة', true)}`
  return show ? `${t} ${pm ? 'مساءً' : 'صباحاً'}` : t
}

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']

/** one, two, few (3-10), many, feminine */
type Unit = [string, string, string, string, boolean]
const same = (u: string): Unit => [`${u} واحد`, `${ONES[2]} ${u}`, u, u, false]
const UNITS: Record<string, Unit> = {
  '%': ['واحد في المئة', 'اثنان في المئة', 'في المئة', 'في المئة', false],
  tb: same('تيرابايت'), gb: same('جيجابايت'), mb: same('ميجابايت'), kb: same('كيلوبايت'),
  ghz: same('جيجاهرتز'), hz: same('هرتز'), fps: same('إطار في الثانية'), px: same('بكسل'),
  km: same('كيلومتر'), cm: same('سنتيمتر'), mm: same('مليمتر'), kg: same('كيلوغرام'),
  m: ['متر واحد', 'متران', 'أمتار', 'متراً', false],
  ms: same('ملي ثانية'),
  s: ['ثانية واحدة', 'ثانيتان', 'ثوانٍ', 'ثانية', true],
  min: ['دقيقة واحدة', 'دقيقتان', 'دقائق', 'دقيقة', true],
  h: ['ساعة واحدة', 'ساعتان', 'ساعات', 'ساعة', true],
  '°c': ['درجة مئوية', 'درجتان مئويتان', 'درجات مئوية', 'درجة مئوية', true],
  '$': ['دولار واحد', 'دولاران', 'دولارات', 'دولاراً', false],
  '€': same('يورو')
}

/** Longest names first, so "Unreal Engine" wins over "Unreal". */
const NAMES: [string, string][] = (
  [
    ['Visual Studio Code', 'فيجوال ستوديو كود'], ['Visual Studio', 'فيجوال ستوديو'], ['VS Code', 'في إس كود'], ['Unreal Engine', 'أنريل إنجن'],
    ['Task Manager', 'مدير المهام'], ['File Explorer', 'مستكشف الملفات'], ['Blender', 'بلندر'], ['Unreal', 'أنريل'], ['Chrome', 'كروم'],
    ['Google', 'جوجل'], ['Windows', 'ويندوز'], ['Microsoft', 'مايكروسوفت'], ['PowerPoint', 'باوربوينت'], ['Excel', 'إكسل'], ['Word', 'وورد'],
    ['Edge', 'إيدج'], ['Firefox', 'فايرفوكس'], ['Notepad', 'نوتباد'], ['Photoshop', 'فوتوشوب'], ['YouTube', 'يوتيوب'], ['GitHub', 'جيت هب'],
    ['Python', 'بايثون'], ['JavaScript', 'جافا سكريبت'], ['NEXORA', 'نيكسورا'], ['SKYDIVE', 'سكاي دايف'], ['OpenAI', 'أوبن إيه آي'],
    ['ChatGPT', 'تشات جي بي تي'], ['Gemini', 'جيميناي'], ['Claude', 'كلود'], ['Discord', 'ديسكورد'], ['Steam', 'ستيم'], ['Spotify', 'سبوتيفاي'],
    ['WhatsApp', 'واتساب'], ['Telegram', 'تيليجرام'], ['Outlook', 'أوتلوك'], ['Gmail', 'جيميل'], ['Wi-Fi', 'واي فاي'], ['WiFi', 'واي فاي'],
    ['Bluetooth', 'بلوتوث'], ['NVIDIA', 'إنفيديا'], ['Cycles', 'سايكلز'], ['Eevee', 'إيفي'], ['RAM', 'رام'], ['OK', 'أوكي']
  ] as [string, string][]
).sort((a, b) => b[0].length - a[0].length)
const NAME_RE = new RegExp(`(?<![A-Za-z])(${NAMES.map(([n]) => n.replace(/[-]/g, '\\-')).join('|')})(?![A-Za-z])`, 'gi')
const NAME_MAP = new Map(NAMES.map(([n, a]) => [n.toLowerCase(), a]))

const LETTERS: Record<string, string> = {
  A: 'إيه', B: 'بي', C: 'سي', D: 'دي', E: 'إي', F: 'إف', G: 'جي', H: 'إتش', I: 'آي', J: 'جيه', K: 'كيه', L: 'إل', M: 'إم',
  N: 'إن', O: 'أو', P: 'بي', Q: 'كيو', R: 'آر', S: 'إس', T: 'تي', U: 'يو', V: 'في', W: 'دبليو', X: 'إكس', Y: 'واي', Z: 'زد'
}

export function toSpeakable(input: string): string {
  return (
    input
      .replace(/```[\s\S]*?(```|$)/g, ' ')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/https?:\/\/(?:www\.)?([^\s/]+)\S*/g, (_, host: string) => host.replace(/\./g, ' دوت '))
      // Nobody wants a full path read out: the last part names the file.
      .replace(/\b[A-Za-z]:[\\/](?:[^\s\\/]+[\\/])*([^\s\\/]*)/g, '$1')
      .replace(/^\s*(?:[-*•]|#{1,6}|\d+[.)])\s+/gm, '')
      .replace(/[*_`~|<>{}[\]]/g, ' ')
      .replace(/[\p{Extended_Pictographic}\u200d\ufe0f\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
      .replace(/٫/g, '.')
      .replace(/٪/g, '%')
      .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (all, y: string, mo: string, d: string) => {
        const name = MONTHS[Number(mo) - 1]
        return name ? `${integerToArabic(Number(d))} ${name} ${integerToArabic(Number(y))}` : all
      })
      .replace(/(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)(?:\s*(am|pm|ص|م)(?![\p{L}]))?/giu, (_, h: string, m: string, s?: string) => timeToArabic(Number(h), Number(m), s))
      .replace(/\$\s?(\d[\d,]*(?:\.\d+)?)/g, '$1$$')
      .replace(/(\d+)\s?[x×]\s?(\d+)/g, '$1 في $2')
      .replace(/(\d)\s*-\s*(\d)/g, '$1 إلى $2')
      .replace(/(\d[\d,]*(?:\.\d+)?)\s?(%|°c|ghz|hz|tb|gb|mb|kb|fps|px|km|cm|mm|kg|ms|min|[smh$€])(?![A-Za-z])/gi, (_, n: string, u: string) => {
        const unit = UNITS[u.toLowerCase()]!
        const v = Number(n.replace(/,/g, ''))
        return Number.isInteger(v) ? counted(v, unit[0], unit[1], unit[2], unit[3], unit[4]) : `${numberToArabic(n)} ${unit[3]}`
      })
      .replace(NAME_RE, (n) => NAME_MAP.get(n.toLowerCase())!)
      .replace(/\b([A-Z]{2,5})\b/g, (w) => [...w].map((c) => LETTERS[c]!).join(' '))
      .replace(/\b(\w+)\.(blend|png|jpg|txt|pdf|docx|xlsx|glb|fbx|obj|stl|py|mp4)\b/gi, '$1')
      .replace(/_/g, ' ')
      .replace(/\d[\d,]*(?:\.\d+)?/g, (n) => ` ${numberToArabic(n.replace(/,+$/, ''))}${n.endsWith(',') ? ',' : ''} `)
      .replace(/&/g, ' و')
      .replace(/\+/g, ' زائد ')
      .replace(/=/g, ' يساوي ')
      .replace(/[ \t]+/g, ' ')
      .replace(/ ([،,.؟!؛:])/g, '$1')
      .trim()
  )
}
