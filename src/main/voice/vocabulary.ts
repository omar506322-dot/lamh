/** Words a recogniser should expect: the programs of this PC as they are written and as people say them in Arabic. */

const SPOKEN: [RegExp, string][] = [
  [/poly ?board/i, 'بولي بورد'], [/blender/i, 'بلندر'], [/unreal/i, 'أنريل'], [/minecraft/i, 'ماينكرافت'], [/t-?launcher/i, 'تي لانشر'],
  [/roblox/i, 'روبلوكس'], [/chrome/i, 'كروم'], [/edge/i, 'إيدج'], [/firefox/i, 'فايرفوكس'], [/discord/i, 'ديسكورد'], [/steam/i, 'ستيم'],
  [/whatsapp/i, 'واتساب'], [/telegram/i, 'تلغرام'], [/youtube/i, 'يوتيوب'], [/spotify/i, 'سبوتيفاي'], [/photoshop/i, 'فوتوشوب'], [/word/i, 'وورد'],
  [/excel/i, 'إكسل'], [/powerpoint/i, 'بوربوينت'], [/notepad/i, 'نوت باد'], [/visual studio|vs ?code/i, 'فيجوال ستوديو'], [/obs/i, 'أو بي إس'], [/vlc/i, 'في إل سي']
]
/** Said to this assistant all the time and written wrongly without help. */
const COMMON = ['كابينت', 'خزانة', 'درفة', 'جرار', 'رف', 'الارتفاع', 'العرض', 'العمق', 'سوي', 'خلي', 'حط']

export function expectedWords(names: readonly string[], language: string): string[] {
  const out = new Set<string>()
  const add = (w: string): void => { if (w.trim()) out.add(w.trim()) }
  for (const name of names) {
    add(name)
    if (language !== 'en') for (const [re, spoken] of SPOKEN) if (re.test(name)) add(spoken)
  }
  if (language !== 'en') COMMON.forEach(add)
  return [...out]
}
