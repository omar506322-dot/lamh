/**
 * Arabic letters to the IPA symbols the Piper voice was trained on (eSpeak's inventory).
 * sherpa-onnx 2.x no longer ships eSpeak, so a Piper voice only accepts phonemes and we have to supply them.
 * Written Arabic omits short vowels: frequent words come from a vowelled lexicon, the rest are guessed by syllable shape.
 */

const CONSONANT: Record<string, string> = {
  ب: 'b', ت: 't', ث: 'θ', ج: 'dʒ', ح: 'ħ', خ: 'x', د: 'd', ذ: 'ð', ر: 'r', ز: 'z', س: 's', ش: 'ʃ', ص: 'sˤ', ض: 'dˤ', ط: 'tˤ', ظ: 'ðˤ',
  ع: 'ʕ', غ: 'ɣ', ف: 'f', ق: 'q', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', و: 'w', ي: 'j', ء: 'ʔ', أ: 'ʔ', إ: 'ʔ', ؤ: 'ʔ', ئ: 'ʔ',
  پ: 'p', چ: 'tʃ', ڤ: 'v', گ: 'ɡ'
}
const SUN = new Set([...'تثدذرزسشصضطظلن'])
const SHORT: Record<string, string> = { '\u064e': 'a', '\u064f': 'u', '\u0650': 'i', '\u064b': 'an', '\u064c': 'un', '\u064d': 'in' }
const SHADDA = '\u0651'
const SUKUN = '\u0652'

/** Vowelled forms of the words the assistant says most, space separated. */
const LEXICON = new Map(
  `تَمَّ فَتْح فَتَحْتُ أَفْتَحُ سَأَفْتَح إِغْلاق أَغْلَقْتُ سَأُغْلِق حَفِظْتُ حِفْظ سَأَحْفَظ المَلَفّ مَلَفّ المِلَفّات المَشْرُوع مَشْرُوع سَطْح المَكْتَب مَكْتَب مُجَلَّد المُجَلَّد
  بْلِنْدَر كْرُوم وِينْدُوز مُتَصَفِّح المُتَصَفِّح نافِذَة النَّافِذَة بَرْنامَج البَرْنامَج شاشَة الشَّاشَة حاضِر الآن لَحْظَة مِنْ فَضْلِك هَلْ تُرِيد تُرِيدُ أَنْ أُرِيد أَحْذِف سَأَحْذِف حَذْف
  طاوِلَة الطَّاوِلَة خَشَبِيَّة خَشَب مَعْدَنِيَّة مَعْدَن أَرْجُل بِأَرْجُل الأَرْجُل سَوْداء بَيْضاء أَسْوَد أَبْيَض أَحْمَر أَزْرَق أَخْضَر ذَهَبِيّ لَوْن اللَّوْن رُخام كُرْسِيّ
  أَنْشَأْتُ سَأُنْشِئ إِنْشاء غَيَّرْتُ سَأُغَيِّر تَغْيِير الإِضاءَة إِضاءَة الغُرُوب كامِيرا الكامِيرا رِنْدَر الرِّنْدَر جُودَة عالِيَة المَشْهَد مَشْهَد
  لَمْ لَنْ لا نَعَمْ لَكِنْ ثُمَّ فِي عَلَى إِلَى عَنْ مَعَ هَذا هَذِهِ ذَلِكَ أَنا أَنْتَ هُوَ هِيَ كَيْفَ ماذا مَتَى أَيْنَ لِماذا كَمْ كُلّ بَعْدَ قَبْلَ عِنْدَ مُنْذُ أَيْضاً جِدّاً فَقَطْ
  أَجِد أَجِدْهُ وَجَدْتُ مَفْتُوح مَوْجُود جاهِز انْتَهَيْت اِنْتَهَى بَدَأْتُ سَأَبْدَأ تَوَقَّفْتُ أَوْقَفْتُ خَطَأ مُشْكِلَة حَدَثَ حَدَثَتْ مُوافَقَة مُوافَقَتَك أَحْتاج أَسْتَطِيع يُمْكِنُنِي مُساعَدَتُك أُساعِدُك
  مَرْحَباً أَهْلاً شُكْراً عَفْواً صَباح الخَيْر مَساء السَّاعَة ساعَة دَقِيقَة دَقائِق ثانِيَة اليَوْم غَداً أَمْس صُورَة الصُّورَة نَصّ النَّصّ بَحْث البَحْث عَنْهُ أَخْبار الطَّقْس نَتائِج النَّتائِج مَوْقِع المَوْقِع صَفْحَة الصَّفْحَة رابِط
  صِفْر واحِد اِثْنان ثَلاثَة أَرْبَعَة خَمْسَة سِتَّة سَبْعَة ثَمانِيَة تِسْعَة عَشْرَة عَشَر عِشْرُون ثَلاثُون أَرْبَعُون خَمْسُون سِتُّون سَبْعُون ثَمانُون تِسْعُون مِئَة مِئَتان أَلْف أَلْفان آلاف مِلْيُون فاصِلَة المِئَة
  الواحِدَة الثَّانِيَة الثَّالِثَة الرَّابِعَة الخامِسَة السَّادِسَة السَّابِعَة الثَّامِنَة التَّاسِعَة العاشِرَة وَالنِّصْف وَالرُّبْع إِلَّا رُبْعاً مَساءً صَباحاً`
    .split(/\s+/)
    .map((w) => [w.replace(/[\u064b-\u0652]/g, ''), w] as const)
)

/** English letters outside the product table are only approximated. */
const LATIN: Record<string, string> = {
  a: 'a', b: 'b', c: 'k', d: 'd', e: 'ɛ', f: 'f', g: 'ɡ', h: 'h', i: 'ɪ', j: 'dʒ', k: 'k', l: 'l', m: 'm', n: 'n', o: 'ɔ', p: 'p', q: 'k',
  r: 'ɹ', s: 's', t: 't', u: 'ʌ', v: 'v', w: 'w', x: 'ks', y: 'i', z: 'z'
}

interface Sound { ipa: string; vowel: boolean }
const c = (ipa: string): Sound => ({ ipa, vowel: false })
const v = (ipa: string): Sound => ({ ipa, vowel: true })

function wordToSounds(word: string): Sound[] {
  const text = /[\u064b-\u0652]/.test(word) ? word : (LEXICON.get(word) ?? withPrefix(word))
  const chars = [...text]
  const out: Sound[] = []
  let i = 0
  const joined = /^[وفبك]ال../.test(text) && !/^وال[يا]?$/.test(text)
  if (joined || (chars[0] === 'ا' && chars[1] === 'ل' && chars.length > 3)) {
    // After a conjunction or preposition the article loses its glottal stop: "wal-", "bil-".
    if (joined) out.push(c(CONSONANT[chars[0]!]!), v(chars[0] === 'ب' ? 'i' : 'a'))
    else out.push(c('ʔ'), v('a'))
    i = joined ? 3 : 2
    if (chars[i] === SUKUN) i++
    const next = chars[i]!
    if (SUN.has(next)) {
      // Assimilation: the l takes the sound of the sun letter, which is then doubled (written or not).
      if (!chars.slice(i + 1, i + 3).includes(SHADDA)) out.push(c(CONSONANT[next]!))
    } else out.push(c('l'))
  }
  for (; i < chars.length; i++) {
    const ch = chars[i]!
    const prev = out.at(-1)
    const last = i === chars.length - 1
    const marks: string[] = []
    while (i + 1 < chars.length && /[\u064b-\u0652]/.test(chars[i + 1]!)) marks.push(chars[++i]!)
    const mark = marks.map((m) => SHORT[m]).find(Boolean)
    const tanwinAlef = chars[i + 1] === 'ا' && i + 1 === chars.length - 1 && mark === 'an'

    if (ch === 'آ') out.push(c('ʔ'), v('aː'))
    else if (ch === 'ا' || ch === 'ى') {
      if (mark === 'an') out.push(v('an'))
      else if (!prev) out.push(c('ʔ'), v(mark ?? 'i'))
      else if (prev.vowel) prev.ipa = prev.ipa === 'an' ? 'an' : 'aː'
      else out.push(v('aː'))
    } else if (ch === 'ة') {
      if (!prev?.vowel) out.push(v('a'))
      if (mark) out.push(c('t'), v(mark))
    } else if ((ch === 'و' || ch === 'ي') && !mark && !marks.includes(SHADDA) && prev && !isLong(chars[i + 1])) {
      const own = ch === 'و' ? 'u' : 'i'
      if (prev.vowel && prev.ipa === own) prev.ipa = `${own}ː`
      else if (prev.vowel) out.push(c(CONSONANT[ch]!))
      else out.push(v(`${own}ː`))
    } else if (CONSONANT[ch]) {
      const s = CONSONANT[ch]!
      out.push(c(s))
      if (marks.includes(SHADDA)) out.push(c(s))
      if (mark) out.push(v(mark))
      else if (!marks.includes(SUKUN) && !last && needsVowel(chars, i, prev, text !== word || marks.length > 0)) out.push(v(ch === 'إ' ? 'i' : 'a'))
      if (tanwinAlef) i++
    }
  }
  return out
}

const isLong = (ch: string | undefined): boolean => ch === 'ا' || ch === 'و' || ch === 'ي' || ch === 'ى' || ch === 'ة'

/** Conjunctions and prepositions are written attached: try the lexicon without them. */
function withPrefix(word: string): string {
  for (const [p, vowelled] of [['و', 'وَ'], ['ف', 'فَ'], ['ب', 'بِ'], ['ل', 'لِ']] as const) {
    const rest = LEXICON.get(word.slice(1))
    if (word.startsWith(p) && rest) return vowelled + rest
  }
  const definite = word.startsWith('ال') ? LEXICON.get(word.slice(2)) : undefined
  return definite ? `ال${definite}` : word
}

function needsVowel(chars: string[], i: number, prev: Sound | undefined, vowelled: boolean): boolean {
  if (vowelled || isLong(chars[i + 1])) return false
  // After a vowel this consonant can close the syllable, provided the next one starts another.
  return !prev?.vowel || (i + 2 < chars.length && !isLong(chars[i + 2]) && i + 2 === chars.length - 1)
}

/** eSpeak marks the stressed vowel; without a mark the voice is flat. */
function stress(sounds: Sound[]): string {
  const vowels = sounds.flatMap((s, i) => (s.vowel ? [i] : []))
  if (!vowels.length) return sounds.map((s) => s.ipa).join('')
  const heavy = (i: number): boolean => sounds[i]!.ipa.length > 1 || (sounds[i + 1]?.vowel === false && sounds[i + 2]?.vowel === false)
  const candidates = vowels.length > 1 && !sounds[vowels.at(-1)!]!.ipa.includes('ː') ? vowels.slice(0, -1) : vowels
  const at = candidates.findLast(heavy) ?? candidates[0]!
  return sounds.map((s, i) => (i === at ? `ˈ${s.ipa}` : s.ipa)).join('')
}

export function toPhonemes(text: string): string {
  return text
    .replace(/؟/g, '?')
    .replace(/،/g, ',')
    .replace(/؛/g, ';')
    .replace(/ـ/g, '')
    .split(/([\s,.?!;:]+)/)
    .map((token) => {
      if (/^[\s,.?!;:]*$/.test(token)) return token.replace(/\s+/g, ' ')
      if (/[A-Za-z]/.test(token)) return [...token.toLowerCase()].map((ch) => LATIN[ch] ?? '').join('')
      return stress(wordToSounds(token.replace(/[^\u0621-\u0652\u067e\u0686\u06a4\u06af]/g, '')))
    })
    .join('')
    .trim()
}

export const toCodepoints = (text: string): number[] => [...toPhonemes(text)].map((ch) => ch.codePointAt(0)!)
