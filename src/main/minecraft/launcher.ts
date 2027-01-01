/** Launchers: recognising one, and pressing the button that starts the game. */
import type { ToolContext, WindowInfo } from '@shared/contracts'
import { pause, Trouble } from './hands'
import { find, plain, type Line, type Sight } from './sight'

const PROGRAM = /^(tlauncher.*|minecraft ?launcher|prismlauncher|multimc|polymc|atlauncher|sklauncher.*|curseforge|modrinth ?app|theseus_gui|lunar ?client|badlion ?client|feather ?launcher|gdlauncher.*)$/i
const TITLE = /^(tlauncher|legacy launcher|minecraft launcher|prism launcher|multimc|polymc|atlauncher|sklauncher|curseforge|modrinth app|lunar client$|badlion client$|feather launcher|gdlauncher)/i
const BROWSER = /^(chrome|msedge|firefox|brave|opera|vivaldi|explorer|notepad|discord)$/i
export const isLauncher = (w: WindowInfo): boolean => !BROWSER.test(w.processName) && (PROGRAM.test(w.processName) || TITLE.test(w.title.trim()))

const START = ['Enter the game', 'Play', 'Launch', 'Launch game', 'Start game', 'Start', 'دخول اللعبة', 'الدخول الى اللعبة', 'ادخل اللعبة', 'لعب', 'العب', 'تشغيل', 'ابدأ اللعبة', 'Войти в игру', 'Играть']
const FETCH = ['Install', 'Reinstall', 'Update', 'Download', 'تثبيت', 'تنزيل', 'تحديث', 'Установить']
const area = (l: { at: { width: number; height: number } }): number => l.at.width * l.at.height

/** The start button: the largest writing of that kind, since a list of versions may repeat the word in small. */
export function startButton(lines: Line[]): { start?: ReturnType<typeof find>[number]; fetch?: string } {
  const start = find(lines, START, false).sort((a, b) => area(b) - area(a))[0] ?? find(lines, START.filter((s) => s.includes(' '))).sort((a, b) => area(b) - area(a))[0]
  const fetch = find(lines, FETCH, false)[0]
  return { ...(start && { start }), ...(!start && fetch && { fetch: fetch.line.text }) }
}

/** Presses the start button and makes sure that something came of it. */
export async function startGame(sight: Sight, launched: () => Promise<boolean>, ctx: ToolContext, waitMs: number): Promise<{ label: string; running: boolean }> {
  let before = await sight.read(ctx)
  let { start, fetch } = startButton(before)
  // Opened a moment ago, it still draws its window: the button comes when it is done.
  for (const until = Date.now() + waitMs; !start && !fetch && Date.now() < until;) {
    await pause(Math.min(500, waitMs / 4), ctx.signal)
    before = await sight.read(ctx)
    ;({ start, fetch } = startButton(before))
  }
  if (!start) {
    throw new Trouble(fetch
      ? `يحتاج المشغّل إلى تنزيل هذا الإصدار أولاً (كُتب على الزر «${fetch.slice(0, 30)}»)، ولم أضغطه من دون إذنك. إن أردت التنزيل فاضغطه، أو اختر إصداراً منزّلاً.`
      : 'المشغّل مفتوح أمامي، لكني لا أجد زر تشغيل اللعبة. اختر الحساب والإصدار ثم أعد الطلب.', 'menu')
  }
  await sight.click(start.at, ctx)
  const label = start.line.text.trim()
  const was = new Set(before.map((l) => plain(l.text)))
  for (const until = Date.now() + waitMs; ;) {
    await pause(Math.min(700, waitMs / 4), ctx.signal)
    if (await launched()) return { label, running: true }
    // The launcher hides, or writes something it did not write before: the press was taken.
    let lines: Line[]
    try { lines = await sight.read(ctx) } catch (e) { if (ctx.signal.aborted) throw e; return { label, running: false } }
    const news = lines.filter((l) => plain(l.text).length > 2 && !was.has(plain(l.text)))
    if (!lines.length || !startButton(lines).start || news.length >= 2) return { label, running: false }
    if (Date.now() > until) throw new Trouble(`ضغطت «${label}»، لكن المشغّل لم يستجب. تأكد من اختيار الحساب والإصدار.`, 'silent')
  }
}
