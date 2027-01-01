/** Spoken and written names of applications, and how to recognise each one among installed programs and open windows. */
import type { AppInfo, WindowInfo } from '@shared/contracts'
import { fold, words } from './text'

export interface KnownApp {
  /** Name in replies. */
  name: string
  aliases: string[]
  /** Executables without .exe, lower case; the first one is searched for. */
  exe: string[]
  /** Package or application id prefixes: Store apps are listed under a translated name. */
  ids: string[]
  /** Its process runs other programs as well (Java); only windows with such a title are its own. */
  title?: { process: RegExp; is: RegExp }
  /** Where it lies when it is in no Start menu; %NAME% stands for a folder of Windows. */
  paths?: string[]
  /** Names of the programs that do the same job, tried in this order when it is not installed. */
  fallbacks?: string[]
}

const app = (name: string, aliases: string, exe: string, ids = '', more: Pick<KnownApp, 'title' | 'paths' | 'fallbacks'> = {}): KnownApp => ({
  name,
  aliases: [...new Set([name, ...aliases.split('|')].map(fold))],
  exe: exe.split(','),
  ids: ids.split(' ').filter(Boolean),
  ...more
})
const JAVA = /^(javaw?|java-runtime.*)$/

export const KNOWN_APPS: KnownApp[] = [
  app('Blender', 'بلندر|بليندر|بلاندر|بلنددر', 'blender-launcher,blender'),
  app('Unreal Engine', 'unreal|unreal editor|انريل|انريل انجن|انرييل|ان ريل', 'unrealeditor'),
  app('Google Chrome', 'chrome|كروم|قوقل كروم|جوجل كروم|غوغل كروم', 'chrome', 'Chrome'),
  app('Microsoft Edge', 'edge|ايدج|مايكروسوفت ايدج', 'msedge', 'MSEdge'),
  app('Firefox', 'فايرفوكس|فاير فوكس|mozilla firefox', 'firefox'),
  app('Excel', 'اكسل|اكسيل|ايكسل|microsoft excel|مايكروسوفت اكسل', 'excel', 'Microsoft.Office.EXCEL'),
  app('Word', 'وورد|ورد|microsoft word|مايكروسوفت وورد', 'winword', 'Microsoft.Office.WINWORD'),
  app('PowerPoint', 'باوربوينت|بوربوينت|باور بوينت|power point|microsoft powerpoint', 'powerpnt', 'Microsoft.Office.POWERPNT'),
  app('Outlook', 'اوتلوك|microsoft outlook', 'outlook,olk', 'Microsoft.Office.OUTLOOK Microsoft.OutlookForWindows'),
  app('OneNote', 'ون نوت|وان نوت', 'onenote', 'Microsoft.Office.ONENOTE'),
  app('Microsoft Teams', 'teams|تيمز|مايكروسوفت تيمز', 'ms-teams', 'MSTeams_'),
  app('Photoshop', 'adobe photoshop|فوتوشوب|فوتو شوب|فوطوشوب', 'photoshop'),
  app('Illustrator', 'adobe illustrator|اليستريتور|اليستراتور', 'illustrator'),
  app('Premiere Pro', 'premiere|adobe premiere pro|بريمير|بريمير برو', 'adobe premiere pro'),
  app('After Effects', 'adobe after effects|افتر افكتس|افتر افكت', 'afterfx'),
  app('DaVinci Resolve', 'davinci|resolve|دافنشي|دافنشي ريزولف', 'resolve'),
  app('Visual Studio Code', 'vs code|vscode|في اس كود|فيجوال ستوديو كود|فيجوال كود', 'code', 'Microsoft.VisualStudioCode'),
  app('Visual Studio', 'فيجوال ستوديو', 'devenv', 'VisualStudio.'),
  app('Discord', 'ديسكورد|دسكورد', 'discord'),
  app('WhatsApp', 'واتساب|واتس اب|وتساب', 'whatsapp,whatsapp.root', '5319275A.WhatsAppDesktop'),
  app('Telegram', 'تيليجرام|تلجرام|تلغرام|تيليغرام|telegram desktop', 'telegram', 'TelegramMessengerLLP.'),
  app('Spotify', 'سبوتيفاي|سبوتفاي', 'spotify', 'SpotifyAB.'),
  app('Steam', 'ستيم', 'steam,steamwebhelper'),
  app('Epic Games Launcher', 'epic games|epic|ايبك|ايبك قيمز|ايبك جيمز', 'epicgameslauncher'),
  app('OBS Studio', 'obs|او بي اس', 'obs64'),
  app('VLC', 'vlc media player|في ال سي', 'vlc'),
  app('Zoom', 'زوم|zoom workplace', 'zoom'),
  app('المفكرة', 'مفكره|notepad|نوت باد|نوتباد', 'notepad', 'Microsoft.WindowsNotepad'),
  app('الحاسبة', 'حاسبه|اله حاسبه|الاله الحاسبه|calculator|calc|كالكوليتر', 'calculatorapp', 'Microsoft.WindowsCalculator'),
  app('الرسام', 'رسام|paint|ms paint|بينت', 'mspaint', 'Microsoft.Paint'),
  app('الإعدادات', 'اعدادات|اعدادات ويندوز|settings|windows settings', 'systemsettings', 'windows.immersivecontrolpanel'),
  app('مستكشف الملفات', 'file explorer|explorer|windows explorer|اكسبلورر|الملفات', 'explorer', 'Microsoft.Windows.Explorer'),
  app('مدير المهام', 'اداره المهام|task manager|taskmgr', 'taskmgr'),
  app('الطرفية', 'الوحده الطرفيه|terminal|windows terminal|تيرمنال|ترمنال|الترمنال', 'windowsterminal', 'Microsoft.WindowsTerminal'),
  app('الصور', 'photos|معرض الصور', 'photos', 'Microsoft.Windows.Photos'),
  app('الكاميرا', 'camera|كاميرا', 'windowscamera', 'Microsoft.WindowsCamera'),
  app('أداة القص', 'snipping tool|القطاعه|اداه القطاعه', 'snippingtool', 'Microsoft.ScreenSketch'),
  app(
    'Minecraft', 'ماينكرافت|ماين كرافت|ماينكرفت|ماينكرافد|منكرافت|مينكرافت|مين كرافت|mine craft|مايكرافت', 'minecraft,minecraft.windows', '',
    { title: { process: JAVA, is: /^minecraft\b(?!.*launcher)/ }, fallbacks: ['Minecraft for Windows', 'Minecraft Launcher', 'TLauncher', 'Prism Launcher', 'SKlauncher', 'Lunar Client', 'CurseForge'] }
  ),
  app('Minecraft for Windows', 'minecraft bedrock|bedrock|بيدروك|ماينكرافت بيدروك|بدروك', 'minecraft.windows', 'Microsoft.MinecraftUWP_'),
  app('Minecraft Launcher', 'ماينكرافت لانشر|لانشر ماينكرافت|minecraft java|ماينكرافت جافا', 'minecraftlauncher,minecraft', 'Microsoft.4297127D64EC6_'),
  app('TLauncher', 'تي لانشر|تلانشر|t launcher|تي لونشر|tea launcher', 'tlauncher', '', { title: { process: JAVA, is: /^tlauncher/ }, paths: ['%APPDATA%/.minecraft/TLauncher.exe'] }),
  app('Prism Launcher', 'prism|بريزم|بريزم لانشر', 'prismlauncher'),
  app('SKlauncher', 'sk launcher|اس كي لانشر', 'sklauncher', '', { title: { process: JAVA, is: /^sklauncher/ } }),
  app('Lunar Client', 'lunar|لونار|لونار كلاينت', 'lunar client'),
  app('CurseForge', 'كيرس فورج|curse forge', 'curseforge'),
  app('Unity', 'unity hub|يونيتي', 'unity hub,unity'),
  app('Roblox Studio', 'روبلوكس ستوديو', 'robloxstudiobeta'),
  app('Figma', 'فيجما', 'figma'),
  app('PolyBoard', 'بولي بورد|بوليبورد|بولي بوورد|poly board|polybord', 'polyboard,polyboard_'),
  app('OptiCut', 'اوبتي كت|اوبتيكت|اوبتي كات|opti cut', 'opticoupe'),
  app('AutoCAD', 'اوتوكاد|اوتو كاد|auto cad', 'acad'),
  app('Revit', 'ريفيت', 'revit'),
  app('SketchUp', 'سكتش اب|سكتشاب|sketch up', 'sketchup'),
  app('3ds Max', 'ثري دي ماكس|3d max', '3dsmax'),
  app('SolidWorks', 'سوليد وركس|سوليدوركس', 'sldworks'),
  app('CorelDRAW', 'كورل درو|كوريل درو|كورل|corel draw', 'coreldrw'),
  app('InDesign', 'ان ديزاين|انديزاين', 'indesign'),
  app('Lightroom', 'لايت روم|لايتروم', 'lightroom'),
  app('Canva', 'كانفا', 'canva'),
  app('CapCut', 'كاب كت|كابكت', 'capcut'),
  app('QuickBooks', 'كويك بوكس|كويكبوكس', 'qbw'),
  app('Odoo', 'اودو', 'odoo'),
  app('Claude', 'كلود', 'claude', 'Claude_'),
  app('ChatGPT', 'شات جي بي تي|تشات جي بي تي', 'chatgpt', 'OpenAI.')
]

/** "برنامج الاكسل" → اكسل */
const bare = (name: string) => fold(name).replace(/^(برنامج|تطبيق|app|the|application) /, '')
const withoutArticle = (s: string) => s.replace(/^ال(?=\S{3})/, '')

export function findKnownApp(name: string): KnownApp | null {
  const wanted = bare(name)
  return (
    KNOWN_APPS.find((a) => a.aliases.includes(wanted)) ??
    KNOWN_APPS.find((a) => a.aliases.some((alias) => withoutArticle(alias) === withoutArticle(wanted))) ??
    null
  )
}

const exeOf = (path: string | undefined) => path?.split(/[\\/]/).pop()?.replace(/\.exe$/i, '').toLowerCase()

/** What to ask the host for; a known application is looked up in every way it may be registered. */
export function searchQueries(name: string, known: KnownApp | null): string[] {
  return known ? [...new Set([...known.ids, known.exe[0]!, known.name])].filter(Boolean) : [bare(name)]
}

export type AppChoice = { kind: 'one'; app: AppInfo } | { kind: 'many'; apps: AppInfo[] } | { kind: 'none'; similar: AppInfo[] }

/** Decides between search hits. A name that only resembles the request is offered, never opened. */
export function chooseApp(name: string, known: KnownApp | null, hits: AppInfo[]): AppChoice {
  const unique = [...new Map(hits.map((h) => [h.appId, h])).values()]
  const wanted = bare(name)
  let exact: AppInfo[]
  if (known) {
    // Web apps that live inside a browser share its executable name but not its id.
    const native = unique.filter((h) => !h.appId.includes('._crx_'))
    // The id is certain; the executable is not: any shortcut that opens a folder points at explorer.exe.
    exact = native.filter((h) => known.ids.some((id) => h.appId.toLowerCase().startsWith(id.toLowerCase())))
    if (exact.length === 0) exact = native.filter((h) => known.exe.includes(exeOf(h.path ?? undefined) ?? '') || known.aliases.includes(fold(h.name)))
    if (exact.length === 0) exact = native.filter((h) => known.aliases.some((a) => a.length > 3 && nameWithoutVersion(h.name) === a))
  } else {
    exact = unique.filter((h) => fold(h.name) === wanted || nameWithoutVersion(h.name) === wanted || exeOf(h.path ?? undefined) === wanted)
    if (exact.length === 0) {
      const all = unique.filter((h) => words(wanted).every((w) => words(h.name).includes(w)))
      if (all.length === 1) exact = all
      else if (all.length > 1) return { kind: 'many', apps: all.slice(0, 5) }
    }
  }
  if (exact.length === 0) return { kind: 'none', similar: unique.slice(0, 3) }
  // Same program registered twice, or several versions: the newest is what a person means without saying a number.
  const names = new Set(exact.map((h) => nameWithoutVersion(h.name)))
  if (exact.length === 1 || names.size === 1 || known) return { kind: 'one', app: [...exact].sort((a, b) => compareVersions(versionIn(b), versionIn(a)))[0]! }
  return { kind: 'many', apps: exact.slice(0, 5) }
}

const nameWithoutVersion = (name: string) => fold(name).replace(/\s+v?\d+(\.\d+)*$/, '').replace(/^(microsoft|adobe) /, '')
const versionIn = (a: AppInfo) => /\d+(\.\d+)*/.exec(a.name)?.[0] ?? a.version ?? ''
export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0)
  return 0
}

const BROWSERS = new Set(['chrome', 'msedge', 'firefox', 'brave', 'opera', 'opera_gx', 'vivaldi', 'arc', 'chromium'])
export const isBrowser = (process: string): boolean => BROWSERS.has(process.toLowerCase())

export function windowBelongsTo(w: WindowInfo, known: KnownApp | null, installed?: AppInfo): boolean {
  const process = w.processName.toLowerCase()
  if (known?.title?.process.test(process)) return known.title.is.test(fold(w.title))
  if (known?.exe.includes(process)) return true
  const exe = exeOf(installed?.path ?? undefined)
  return !!exe && exe === process
}

type Listed = WindowInfo & { kind?: string; blocked?: boolean }

const FRONT = new Set(['active', 'active window', 'current', 'current window', 'front', 'foreground', 'this', 'this window', 'window', 'the window', 'dialog', 'النافذه', 'النافذه النشطه', 'النشطه', 'الحاليه', 'النافذه الحاليه', 'هاي', 'هاد', 'هذا', 'هذه', 'هذه النافذه', 'قدامي', 'اللي قدامي', 'المربع'])
/** "active", "النافذة", nothing at all: whatever is in front. */
export const meansFront = (name: string | undefined): boolean => !name?.trim() || FRONT.has(fold(name))

/** Open windows a spoken name may mean, best first; the list is in z-order, so equal matches prefer the most recent. */
export function matchWindows<W extends Listed>(name: string, windows: W[]): W[] {
  const known = findKnownApp(name)
  const wanted = bare(name)
  const score = (w: W) => {
    if (w.kind === 'popup') return 0
    if (windowBelongsTo(w, known)) return 4
    const title = fold(w.title)
    const process = fold(w.processName)
    if (title === wanted || process === wanted) return 3
    // As window.list writes it: "PolyBoard_ — PolyBoard 7.09a – Pro-PP Version", "title (process)".
    if (title.length >= 3 && wanted.includes(title) && (wanted.length - title.length < 4 || wanted.includes(process))) return 3
    // A page about an application is not the application: a known name never falls back to titles of other programs.
    if (known) return 0
    if (words(wanted).length > 0 && words(wanted).every((t) => words(title).includes(t))) return 2
    return wanted.length >= 3 && title.includes(wanted) ? 1 : 0
  }
  return windows.map((w) => ({ w, s: score(w) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.w)
}

/** The window to work in: of a program with an open dialog, the dialog. */
export function windowInUse<W extends Listed>(name: string, windows: W[]): W | undefined {
  const matches = matchWindows(name, windows)
  const exact = matches.find((w) => fold(w.title) === bare(name))
  if (exact && !exact.blocked) return exact
  const main = matches.find((w) => (w.kind ?? 'window') === 'window') ?? matches[0]
  if (!main) return undefined
  const sameProgram = windows.filter((w) => w.pid === main.pid && w.kind !== 'popup')
  // z-order: the first dialog is the one that is asking.
  return sameProgram.find((w) => w.active) ?? (main.blocked ? sameProgram.find((w) => w.kind === 'dialog' && !w.blocked) : undefined) ?? main
}
