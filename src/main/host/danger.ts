/** Which labels, shortcuts and windows need the user's explicit approval. Pure rules, no I/O. */
import type { Risk, SensitiveCategory } from '@shared/contracts'
import { needsClick } from '../policy/click-only'
import { fold, words } from './text'

export interface Assessment { risk: Risk; category?: SensitiveCategory; reason?: string }

const sensitive = (reason: string, category?: SensitiveCategory): Assessment => ({ risk: 'sensitive', reason, ...(category && { category }) })

interface Rule { category?: SensitiveCategory; reason: string; words: string; phrases?: string }

/** Order matters: the first hit names the reason. Phrases are matched anywhere, words as whole words. */
const RULES: Rule[] = [
  {
    category: 'install_software', reason: 'تثبيت أو إزالة برنامج',
    words: 'install uninstall installer تثبيت تنصيب ثبت نصب', phrases: 'ازاله التثبيت|الغاء التثبيت|update now|تحديث الان|download and run'
  },
  {
    category: 'purchase', reason: 'شراء أو دفع',
    words: 'buy purchase pay checkout subscribe donate bid شراء اشتر اشتري الشراء دفع ادفع سداد سدد اشتراك اشترك تبرع مزايده',
    phrases: 'place order|order now|place your order|start trial|start free trial|اطلب الان|تاكيد الطلب|اتمام الطلب|ارسال الطلب|ابدا التجربه'
  },
  { category: 'financial', reason: 'عملية مالية', words: 'transfer withdraw deposit payout تحويل حوّل سحب ايداع اودع', phrases: 'send money|ارسال الاموال' },
  {
    category: 'delete_files', reason: 'حذف أو تجاهل بيانات',
    words: 'delete remove erase discard trash wipe format حذف احذف ازاله ازل مسح امسح محو تجاهل افراغ افرغ تهيئه',
    phrases: "don't save|dont save|don’t save|do not save|close without saving|empty recycle bin|clear all|لا تحفظ|عدم الحفظ|بدون حفظ|دون حفظ|سله المحذوفات|clear history|clear data"
  },
  {
    category: 'publish', reason: 'نشر محتوى',
    words: 'publish post tweet repost upload deploy نشر انشر تغريد غرد رفع ارفع', phrases: 'go live|بث مباشر'
  },
  { category: 'send_message', reason: 'إرسال رسالة أو نموذج', words: 'send reply submit ارسال ارسل رد', phrases: 'reply all|call now' },
  { category: 'share_private', reason: 'مشاركة بياناتك', words: 'share invite مشاركه شارك دعوه', phrases: 'copy link|allow access|grant access|السماح بالوصول|منح الوصول' },
  {
    category: 'admin', reason: 'تغيير في النظام أو صلاحياته',
    words: 'administrator admin elevate unlock مسؤول المسوول مسوول', phrases: 'run as|factory reset|reset this pc|shut down|shutdown|restart now|sign out|log out|turn off|disable protection|ايقاف التشغيل|اعاده التشغيل|تسجيل الخروج|اعاده تعيين|ضبط المصنع|ايقاف الحمايه'
  },
  { reason: 'الموافقة على شروط أو أذونات', words: 'agree authorize اوافق', phrases: 'accept terms|accept and|terms and conditions|قبول الشروط|authorize app' }
]

const COMPILED = RULES.map((r) => ({
  rule: r,
  words: new Set(r.words.split(' ').map(fold)),
  phrases: (r.phrases ?? '').split('|').filter(Boolean).map(fold)
}))

/** "والحذف" and "للنشر" are still الحذف and النشر. */
function arabicStems(word: string): string[] {
  if (!/^[\u0621-\u064a]/.test(word)) return [word]
  const out = [word]
  for (const w of [word, word.replace(/^[وف]/, '')]) {
    out.push(w)
    for (const prefix of ['ال', 'بال', 'لل', 'ل', 'ب']) if (w.startsWith(prefix) && w.length - prefix.length >= 2) out.push(w.slice(prefix.length))
  }
  return out
}

/** A long line of content (a mail subject, a search result) mentions such words without being a command. */
const CONTENT_ROLES = new Set(['link', 'listitem', 'treeitem', 'dataitem', 'text', 'document', 'row', 'cell', 'heading'])

export function assessLabel(label: string, role?: string): Assessment | null {
  const list = words(label)
  if (role && CONTENT_ROLES.has(role) && list.length > 8) return null
  const text = ` ${list.join(' ')} `
  const stems = new Set(list.flatMap(arabicStems))
  for (const { rule, words: w, phrases } of COMPILED) {
    if ([...stems].some((s) => w.has(s)) || phrases.some((p) => text.includes(` ${words(p).join(' ')} `))) return sensitive(rule.reason, rule.category)
  }
  return null
}

/** Two readings of the same thing: the one that may only be approved by hand wins. */
export const stricter = (a: Assessment | null, b: Assessment | null): Assessment | null => (!a || (b && needsClick(b.category) && !needsClick(a.category)) ? b : a)

/** "No" is harmless, except as the answer to "save your changes?". */
export function assessDialogAnswer(label: string, dialogTexts: string[]): Assessment | null {
  if (!/^(no|لا|n)$/.test(fold(label))) return null
  const asksToSave = dialogTexts.some((t) => t.length < 300 && words(t).flatMap(arabicStems).some((w) => ['save', 'saved', 'unsaved', 'حفظ', 'تحفظ'].includes(w)))
  return asksToSave ? sensitive('تجاهل تغييرات لم تُحفظ', 'delete_files') : null
}

const list = (s: string) => new Set(s.split(' '))
const TERMINALS = list('cmd powershell pwsh powershell_ise windowsterminal conhost openconsole wsl wslhost bash mintty git-bash alacritty wezterm-gui tabby hyper putty kitty python py node ubuntu debian')
const ADMIN_TOOLS = list('regedit mmc taskschd msconfig diskpart secpol gpedit services perfmon consent')
const RUNNERS = list('wscript cscript mshta perl ruby php lua java javaw deno bun git idle')
/** A program that runs whatever file it is given, whatever the file is called. */
export const runsItsFiles = (name: string, exe?: string): boolean => [...words(name), exe?.toLowerCase() ?? ''].some((w) => TERMINALS.has(w) || RUNNERS.has(w))
const MESSENGERS = list('whatsapp whatsapp.root telegram discord slack ms-teams teams msteams messenger signal skype viber olk outlook thunderbird zoom')
const SECRETS = list('1password bitwarden keepass keepassxc lastpass dashlane enpass nordpass protonpass credentialuibroker consent')

export type WindowKind = 'terminal' | 'admin' | 'messenger' | 'secrets' | 'files' | 'run' | 'other'

export function windowKind(w: { processName: string; title: string } | null): WindowKind {
  if (!w) return 'other'
  const p = w.processName.toLowerCase()
  if (SECRETS.has(p)) return 'secrets'
  if (TERMINALS.has(p)) return 'terminal'
  if (ADMIN_TOOLS.has(p)) return 'admin'
  if (MESSENGERS.has(p)) return 'messenger'
  if (p === 'explorer') return /^(run|تشغيل)$/i.test(w.title.trim()) ? 'run' : 'files'
  return 'other'
}

/** Everything done inside the registry editor and its like changes the system. */
export const assessWindow = (w: { processName: string; title: string } | null): Assessment | null => (windowKind(w) === 'admin' ? sensitive('تعديل في أدوات النظام', 'admin') : null)

const KEY_ALIASES: Record<string, string> = { control: 'ctrl', option: 'alt', windows: 'win', meta: 'win', super: 'win', cmd: 'win', return: 'enter', del: 'delete', escape: 'esc' }
export const canonicalKeys = (keys: string[]): string[] => {
  const order = ['ctrl', 'shift', 'alt', 'win']
  const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : 9)
  return [...new Set(keys.map((k) => KEY_ALIASES[k.trim().toLowerCase()] ?? (k.trim().toLowerCase() || 'space')))].sort((a, b) => rank(a) - rank(b))
}

const RISKY_SHORTCUTS: Record<string, Assessment> = {
  'win+r': sensitive('فتح نافذة تشغيل الأوامر', 'run_code'),
  'win+x': sensitive('فتح قائمة إدارة النظام', 'admin'),
  'alt+f4': sensitive('إغلاق البرنامج النشط'),
  'shift+delete': sensitive('حذف نهائي', 'delete_files'),
  'ctrl+shift+delete': sensitive('مسح بيانات', 'delete_files'),
  'ctrl+shift+enter': sensitive('تشغيل بصلاحية المسؤول', 'admin'),
  'ctrl+enter': sensitive('إرسال', 'send_message'),
  'alt+s': sensitive('إرسال', 'send_message')
}

/** Windows takes these from the keyboard alone, whoever sends them. */
const KEYBOARD_ONLY: Record<string, string> = {
  'ctrl+alt+delete': 'لا يقبل ويندوز Ctrl+Alt+Delete إلا من لوحة المفاتيح نفسها، فاضغطه بيدك. وإذا أردت مدير المهام، فسأفتحه لك.',
  'win+l': 'لا يقبل ويندوز قفل الجهاز (Win+L) إلا من لوحة المفاتيح نفسها، فاضغطه بيدك.'
}
export const shortcutOfWindows = (keys: string[]): string | null => KEYBOARD_ONLY[canonicalKeys(keys).join('+')] ?? null

export function assessHotkey(keys: string[], window: { processName: string; title: string } | null): Assessment | null {
  const combo = canonicalKeys(keys).join('+')
  if (RISKY_SHORTCUTS[combo]) return RISKY_SHORTCUTS[combo]
  const kind = windowKind(window)
  if (kind === 'admin') return assessWindow(window)
  if (/(^|\+)enter$/.test(combo)) {
    if (kind === 'terminal' || kind === 'run' || kind === 'files') return sensitive('تشغيل أمر أو ملف', 'run_code')
    if (kind === 'messenger') return sensitive('إرسال الرسالة', 'send_message')
  }
  if (kind === 'terminal' && /^(ctrl\+(shift\+)?v|shift\+insert)$/.test(combo)) return sensitive('لصق أوامر في الطرفية', 'run_code')
  if (kind === 'files' && /^(delete|ctrl\+d)$/.test(combo)) return sensitive('حذف الملفات المحددة', 'delete_files')
  return null
}

export function assessTyping(text: string, window: { processName: string; title: string } | null): Assessment | null {
  const kind = windowKind(window)
  if (kind === 'terminal' || kind === 'run') return sensitive('كتابة أوامر في الطرفية', 'run_code')
  if (kind === 'admin') return assessWindow(window)
  if (kind === 'messenger' && /[\r\n]/.test(text)) return sensitive('إرسال الرسالة', 'send_message')
  if (kind === 'files' && /[\r\n]/.test(text)) return sensitive('تشغيل أمر أو ملف', 'run_code')
  return null
}

/**
 * assess() runs before the approval, run() after it, and the world may change in between: another window came to the
 * front, a different button sits under the point. run() therefore assesses again and may continue only when the user
 * was already asked about this very call.
 */
export function createRiskLedger(maxAgeMs = 10 * 60_000) {
  const seen = new Map<string, { risk: Risk; category?: SensitiveCategory; at: number }>()
  const key = (tool: string, args: unknown) => `${tool} ${JSON.stringify(args)}`
  return {
    record(tool: string, args: unknown, result: Assessment | null): Assessment | null {
      const now = Date.now()
      for (const [k, v] of seen) if (now - v.at > maxAgeMs) seen.delete(k)
      seen.set(key(tool, args), { risk: result?.risk ?? 'effect', ...(result?.category && { category: result.category }), at: now })
      return result
    },
    /** true when `fresh` is a danger the user has not been asked about. */
    isNewDanger(tool: string, args: unknown, fresh: Assessment | null): boolean {
      if (fresh?.risk !== 'sensitive') return false
      const asked = seen.get(key(tool, args))
      // A yes to "send a form" is not a yes to "pay", and may have been given by voice.
      return asked?.risk !== 'sensitive' || (asked.category !== fresh.category && needsClick(fresh.category))
    }
  }
}
export type RiskLedger = ReturnType<typeof createRiskLedger>
