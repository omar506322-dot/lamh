import { normalize } from '../nlu/normalize'
import { bestName } from '../nlu/sounds'
import { FIELDS, PROGRAMS, type Field, type Program } from './library'

const plain = (s: string): string => ` ${normalize(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
const SPOKEN = PROGRAMS.map((program) => ({
  program,
  // Arabic prefixes stick to the name: "بالفوتوشوب", "للاكسل".
  said: new RegExp(` (?:و)?(?:بال|لل|ال|ب|ل|ع)?(?:${program.names.split('|').map((n) => plain(n).trim()).join('|')}) `)
}))
const BY_SOUND = PROGRAMS.map((p) => ({ name: p.id, aliases: p.names.split('|') }))
/** "كان في", "يكون فيها" and "خزانة" sound like Canva and are ordinary words. */
const ORDINARY = /(?:^| )(?:كان|كانت|كون|[اينت]كون|كم|(?:ال)?خزانه|(?:ال)?رفوف)(?: |$)/
/** "Bully Board", "بليبارد": a name the recogniser wrote its own way. */
function soundedProgram(said: string): Program | undefined {
  const words = said.trim().split(' ')
  for (let i = 0; i < words.length; i++) for (const n of [2, 1, 3]) {
    const heard = words.slice(i, i + n).join(' ')
    if (i + n > words.length || heard.length < 5 || ORDINARY.test(heard)) continue
    const match = bestName(heard, BY_SOUND)
    if (match?.sure && match.margin > 0.2) return PROGRAMS.find((p) => p.id === match.name)
  }
  return undefined
}
/** Words that name the field without naming a program. */
const TOPICS: [Field, RegExp][] = [
  ['accounting', /محاسب|فاتور|فواتير|قيود|قيد يومي|ميزاني|ميزان مراجع|ضريب|رواتب|كشف حساب|accounting|invoice|ledger|payroll/],
  ['design', /تصميم|صمم|لوغو|لوجو|شعار|بوستر|اعلان|مونتاج|الوان|design|logo|poster|banner/],
  ['games', /لعبه|العاب|جيم|game/]
]

/** Programs named in the request first, then the one in front. */
export function findPrograms(text: string, activeApp: string | null): Program[] {
  const said = plain(text)
  const named = SPOKEN.filter((s) => s.said.test(said)).map((s) => s.program)
  if (!named.length) {
    const sounded = soundedProgram(said)
    if (sounded) named.push(sounded)
  }
  const [process = '', title = ''] = activeApp?.split(' — ') ?? []
  const front = PROGRAMS.filter((p) => p.process?.test(process) || p.title?.test(title))
  return [...new Set([...named, ...front])].slice(0, 2)
}

/** Short background for the brain, or an empty string when the request touches none of it. */
export function knowledgeFor(text: string, activeApp: string | null): string {
  const programs = findPrograms(text, activeApp)
  const said = plain(text)
  const fields = new Set([...programs.map((p) => p.field), ...TOPICS.filter(([, words]) => words.test(said)).map(([f]) => f)])
  return [
    ...[...fields].slice(0, 2).map((f) => FIELDS[f]),
    ...programs.map((p) => [`${p.id}: ${p.know}`, p.keys && `Default shortcuts: ${p.keys}.`, p.careful && `Ask the user before: ${p.careful}.`].filter(Boolean).join(' '))
  ].join('\n')
}
