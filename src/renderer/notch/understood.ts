import type { Lang, LiveIntent } from '@shared/contracts'
import { catalog, type ToolName } from '@shared/tool-catalog'

export interface Understood { key: string; text: string; colour?: string; stable: boolean }

const targets: Record<string, Record<Lang, string>> = {
  top: { ar: 'السطح', en: 'Top' }, legs: { ar: 'الأرجل', en: 'Legs' }, accent: { ar: 'التفاصيل', en: 'Accent' }, all: { ar: 'اللون', en: 'Colour' },
  last: { ar: 'اللون', en: 'Colour' }, selected: { ar: 'المحدد', en: 'Selected' }, lighting: { ar: 'الإضاءة', en: 'Lighting' }
}
const words: Record<string, string> = { wood: 'خشب', metal: 'معدن', gold: 'ذهب', glass: 'زجاج', plastic: 'بلاستيك', marble: 'رخام', fabric: 'قماش', leather: 'جلد', concrete: 'إسمنت', emission: 'مضيء', sunset: 'غروب', day: 'نهار', night: 'ليل', studio: 'استوديو', dramatic: 'درامية', soft: 'ناعمة', realistic: 'واقعي', preview: 'معاينة' }

/** Finds the first colour and the first readable value in an intent's arguments, wherever they are nested. */
function details(args: unknown): { colour?: string; word?: string } {
  const found: { colour?: string; word?: string } = {}
  const walk = (v: unknown, key = '') => {
    if (typeof v === 'string') {
      if (/^#[0-9a-f]{6}$/i.test(v)) found.colour ??= v
      else if (key !== 'target' && v.length <= 28) found.word ??= v
    } else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k)
  }
  walk(args)
  return found
}

/** One small card per thing NEXORA has understood so far, while the user is still talking. */
export function understood(intent: LiveIntent, lang: Lang): Understood | null {
  if (intent.kind === 'action') {
    const entry = catalog[intent.tool as ToolName]
    if (!entry) return null
    const d = details(intent.args)
    const word = d.word && (lang === 'ar' ? words[d.word] ?? d.word : d.word)
    return { key: intent.key, text: word ? `${entry.title[lang]}: ${word}` : entry.title[lang], colour: d.colour, stable: intent.stable }
  }
  if (intent.kind === 'amend') {
    const d = details(intent.patch)
    const word = d.word && (lang === 'ar' ? words[d.word] ?? d.word : d.word)
    const target = targets[intent.target]?.[lang] ?? intent.target
    return { key: intent.key, text: word ? `${target}: ${word}` : target, colour: d.colour, stable: intent.stable }
  }
  return null
}
