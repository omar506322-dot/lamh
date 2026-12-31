/** Which paths the assistant may touch. Everything is judged after links and short names are resolved. */
import { existsSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, join, normalize, parse, sep } from 'node:path'
import type { Assessment } from './danger'
import { fold } from './text'

export interface FileRoots {
  home: string
  desktop: string
  documents: string
  downloads: string
  pictures: string
  music: string
  videos: string
  /** NEXORA's own data folder: refused to every tool, and home of the backups and the list of files NEXORA created. */
  data: string
  /** Further folders of NEXORA to refuse, e.g. where it is installed. */
  protect?: string[]
  /** Folders file.search looks through; the user folders above by default. */
  search?: string[]
}

export function defaultRoots(home = homedir()): Omit<FileRoots, 'data'> {
  const folder = (name: string) => join(home, name)
  return { home, desktop: folder('Desktop'), documents: folder('Documents'), downloads: folder('Downloads'), pictures: folder('Pictures'), music: folder('Music'), videos: folder('Videos') }
}

const FOLDER_NAMES: Record<string, keyof FileRoots> = {}
const name = (key: keyof FileRoots, spellings: string) => {
  for (const s of spellings.split('|')) FOLDER_NAMES[fold(s)] = key
}
name('desktop', 'desktop|سطح المكتب|المكتب')
name('documents', 'documents|my documents|المستندات|مستندات|الوثائق')
name('downloads', 'downloads|التنزيلات|تنزيلات|التحميلات')
name('pictures', 'pictures|الصور|صور')
name('music', 'music|الموسيقى|موسيقى')
name('videos', 'videos|الفيديو|فيديو|الفيديوهات|مقاطع الفيديو')
name('home', '~|home|المجلد الرئيسي')

/** `open` only shows something, `read` takes its content, `change` creates, overwrites, moves or deletes. */
export type Access = 'open' | 'read' | 'change'
export type PathCheck = { path: string } | { refuse: string }

const SECRET_FOLDERS = /^(\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.docker|\.password-store|\.claude|\.codex|\.gemini|\.config|\.git)$/i
const SECRET_FILES =
  /^(\.env(\..+)?|\.npmrc|\.netrc|_netrc|\.pypirc|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)(\..*)?|login data.*|cookies(-journal)?|web data|key[34]\.db|logins\.json|signons\.sqlite|local state|wallet\.dat|credentials(\.(json|xml|ini|csv|txt))?|secrets?\.(json|ya?ml|toml|env|txt)|ntuser\.dat.*|sam|passwords?\.(txt|csv|xlsx?|docx?))$/i
const SECRET_EXTENSIONS = /^\.(pem|key|pfx|p12|ppk|jks|keystore|kdbx?|1pux|opvault|agilekeychain|psafe3|enpassdb|rdg|ovpn)$/i
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(\..*)?$/i
const EXECUTABLE = /^\.(exe|com|scr|pif|cpl|bat|cmd|ps1|psm1|psd1|vbs|vbe|js|jse|mjs|cjs|wsf|wsh|hta|jar|py|pyw|rb|pl|sh|bash|reg|inf|lnk|url|scf|library-ms|search-ms|settingcontent-ms|msc|gadget|application|appref-ms|chm|hlp|iso|img|vhdx?|xll|xlam|docm|xlsm|pptm|dll|sys|diagcab|rdp|website)$/i
const INSTALLER = /^\.(msi|msix|msixbundle|appx|appxbundle|appinstaller|msp|msu)$/i

const lower = (p: string) => p.toLowerCase().replace(/[\\/]+$/, '')
const isInside = (p: string, folder: string) => lower(p) === lower(folder) || lower(p).startsWith(lower(folder) + sep)

const SYSTEM = 'هذا مجلد من مجلدات النظام، ولا أعمل داخله.'
const SECRET = 'هذا المكان يحفظ كلمات مرور أو مفاتيح دخول، ولا أفتحه.'
const OWN = 'هذه بيانات LAMH الداخلية، ولا أعدلها.'

/** Follows every link in the part that exists; the rest is appended as it is. */
function canonical(path: string): string {
  let existing = path
  const rest: string[] = []
  while (!existsSync(existing)) {
    const up = dirname(existing)
    if (up === existing) return path
    rest.unshift(basename(existing))
    existing = up
  }
  return join(realpathSync.native(existing), ...rest)
}

export function createPathGuard(roots: Omit<FileRoots, 'data'> & { data?: string }, env: NodeJS.ProcessEnv = process.env) {
  const real = (p: string) => {
    try {
      return canonical(normalize(p))
    } catch {
      return normalize(p)
    }
  }
  const own = [roots.data, ...(roots.protect ?? [])].filter((p): p is string => !!p).map(real)
  const usersFolder = dirname(real(roots.home))
  const home = real(roots.home)
  const system = [env.SystemRoot ?? 'C:\\Windows', env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.ProgramData, env.APPDATA, env.LOCALAPPDATA, join(roots.home, 'AppData')]
    .filter((p): p is string => !!p)
    .map(real)
  const userFolders = (['home', 'desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'] as const).map((k) => real(roots[k]))

  /** Turns what a person or a model writes into an absolute path, without judging it. */
  function expand(input: string): string | null {
    const text = input.trim().replace(/^["'«]+|["'»]+$/g, '').replace(/\//g, '\\')
    if (!text || text.includes('\0') || text.startsWith('\\')) return null
    if (/^[a-z]:\\/i.test(text)) return normalize(text)
    if (/^[a-z]:/i.test(text) || text.includes('%')) return null
    const [first = '', ...rest] = text.split('\\')
    const root = FOLDER_NAMES[fold(first)]
    return root ? join(roots[root] as string, ...rest) : join(roots.documents, text)
  }

  function judge(path: string, access: Access): string | null {
    const parts = path.slice(parse(path).root.length).split(sep).filter(Boolean)
    if (!/^[a-z]:\\/i.test(path)) return 'لا أتعامل مع مجلدات الشبكة أو مسارات الأجهزة.'
    if (parts.some((p) => /[<>:"|?*\u0000-\u001f]/.test(p) || /[. ]$/.test(p) || RESERVED.test(p))) return 'اسم الملف فيه رموز لا يقبلها ويندوز.'
    if (own.some((o) => isInside(path, o))) return OWN
    if (system.some((s) => isInside(path, s))) return SYSTEM
    if (/^(\$recycle\.bin|system volume information|recovery|boot|efi|\$winreagent|perflogs|windows\.old)$/i.test(parts[0] ?? '')) return SYSTEM
    if (isInside(path, usersFolder) && lower(path) !== lower(usersFolder) && !isInside(path, home) && !/^public$/i.test(parts[1] ?? '')) return 'هذا مجلد مستخدم آخر.'
    if (parts.some((p) => SECRET_FOLDERS.test(p)) || SECRET_FILES.test(parts.at(-1) ?? '') || SECRET_EXTENSIONS.test(extname(path))) return SECRET
    if (access === 'change') {
      if (parts.length === 0) return 'لا أغيّر جذر القرص نفسه.'
      if ([...userFolders, ...own, ...system].some((f) => isInside(f, path))) return 'هذا مجلد أساسي، ولا أنقله ولا أحذفه.'
    }
    return null
  }

  return {
    check(input: string, access: Access): PathCheck {
      const written = expand(input)
      if (!written) return { refuse: 'لم أفهم مسار الملف. أعطني مساراً كاملاً أو اسم مجلد مثل سطح المكتب.' }
      let path: string
      try {
        path = canonical(written)
      } catch {
        return { refuse: 'لا أستطيع الوصول إلى هذا المسار.' }
      }
      // Both spellings: a link must not lead into a forbidden place, nor a forbidden name hide behind a link.
      const refuse = judge(written, access) ?? judge(path, access)
      return refuse ? { refuse } : { path }
    },
    /** For names found by walking, where links are never followed. */
    allows: (path: string): boolean => judge(path, 'read') === null
  }
}
export type PathGuard = ReturnType<typeof createPathGuard>

export const isExecutable = (path: string): boolean => EXECUTABLE.test(extname(path)) || INSTALLER.test(extname(path))

const CONFIGURATION = new Set('makefile gnumakefile justfile rakefile dockerfile vagrantfile package.json composer.json pyproject.toml setup.cfg cmakelists.txt desktop.ini autorun.inf _vimrc _netrc'.split(' '))
/** Files that other programs run or obey without being asked: .bashrc, .gitconfig, .vscode/tasks.json, a Makefile. */
export const isObeyed = (path: string): boolean => path.split(/[\\/]/).some((part) => /^\.[^.]/.test(part)) || CONFIGURATION.has(basename(path).toLowerCase())

/** Opening a program or a script is running it, whatever its icon says. */
export function assessOpening(path: string): Assessment | null {
  const ext = extname(path.trim().replace(/["'. ]+$/, ''))
  if (INSTALLER.test(ext)) return { risk: 'sensitive', category: 'install_software', reason: 'تشغيل ملف تثبيت' }
  if (EXECUTABLE.test(ext)) return { risk: 'sensitive', category: 'run_code', reason: 'تشغيل برنامج أو سكربت' }
  return null
}
