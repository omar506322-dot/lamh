/** Rules for web pages: which addresses may be opened, which fields are never touched, how a page is shown to the model. No I/O. */
import { extname } from 'node:path'
import { type Assessment, assessLabel } from './danger'
import { isExecutable } from './paths'
import { fold } from './text'

/** What a person or a model writes, as an http(s) address; null when it is not one. */
export function toWebUrl(input: string): URL | null {
  const text = input.trim().replace(/^["'«<]+|["'»>]+$/g, '')
  if (!text || /\s/.test(text)) return null
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i.test(text)
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(text)?.[0].toLowerCase()
  const hostAndPort = /^[^/?#:]+:\d+([/?#]|$)/.test(text)
  const full = scheme && !hostAndPort ? text : `${local ? 'http' : 'https'}://${text}`
  if (!/^https?:\/\//i.test(full) || !URL.canParse(full)) return null
  const url = new URL(full)
  // "https://bank.com@evil.example" shows one site and opens another.
  if (url.username || url.password) return null
  return url.hostname.includes('.') || url.hostname.includes(':') || /^[a-z0-9-]+$/i.test(url.hostname) && (scheme || local) ? url : null
}

const isLocalNetwork = (name: string, host = name.replace(/\.$/, '')) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|\[f[cde]|\[::ffff:)/i.test(host) || /\.(local|lan|home|internal)$/i.test(host) || (!host.includes('.') && !host.includes(':') && host !== 'localhost')
const decoded = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' '))
  } catch {
    return s
  }
}
const words = (s: string) => decoded(s).replace(/\.[a-z0-9]{1,5}$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ')

/**
 * Opening an address is harmless until the address itself is a command. Only path parts that consist of the command
 * count ("/account/delete"); an article called "how-to-delete-a-page" is something to read.
 */
export function assessUrl(url: URL): Assessment | null {
  if (isLocalNetwork(url.hostname)) return { risk: 'sensitive', category: 'admin', reason: 'فتح جهاز على شبكتك الداخلية' }
  if (isExecutable(url.pathname)) return { risk: 'sensitive', category: extname(url.pathname).toLowerCase() === '.exe' ? 'install_software' : 'run_code', reason: 'رابط لملف قابل للتشغيل' }
  // An address is also a way to carry the user's data out.
  if (url.pathname.length + url.search.length + url.hash.length > 1500 || url.hostname.length > 100) return { risk: 'sensitive', category: 'share_private', reason: `رابط يحمل بيانات كثيرة إلى ${url.hostname.slice(0, 80)}` }
  const parts = url.pathname.split('/').filter(Boolean).map(words)
  for (const [key, value] of url.searchParams) parts.push(words(key), ...(/^(action|act|do|op|cmd|command|task|mode)$/i.test(key) ? [words(value)] : []))
  for (const part of parts) {
    if (part.split(' ').filter(Boolean).length > 2) continue
    if (/^(log ?out|sign ?out|unsubscribe)$/i.test(part)) return { risk: 'sensitive', category: 'admin', reason: 'رابط لتسجيل الخروج أو إلغاء الاشتراك' }
    const found = assessLabel(part)
    if (found) return found
  }
  return null
}

export const searchUrl = (query: string, site: 'google' | 'images' | 'youtube' = 'google'): string =>
  site === 'youtube' ? `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}` : `https://www.google.com/search?${site === 'images' ? 'udm=2&' : ''}q=${encodeURIComponent(query)}`

/** The site wants to be sure a person is there. That is for the user to answer; NEXORA neither solves nor avoids it. */
export const isHumanCheck = (url: string, status: number): boolean => status === 429 || (URL.canParse(url) && /^\/sorry(\/|$)/.test(new URL(url).pathname))

/** Collected inside the page by readField in tools/browser.ts. */
export interface FieldFacts {
  tag: string
  type: string
  autocomplete: string
  /** name, id, placeholder, aria-label and visible labels. */
  names: string[]
  maxLength: number
  inputMode: string
  editable: boolean
  multiline: boolean
  submits: boolean
  /** Host of the frame the element lives in, and whether that is not the page itself. */
  host: string
  framed: boolean
  form: { method: string; search: boolean; fields: { type: string; autocomplete: string; names: string[] }[] } | null
}

const PAYMENT_HOSTS = /(^|\.)(stripe\.(com|network)|adyen\.com|braintreegateway\.com|checkout\.com|paypal\.com|paypalobjects\.com|squareup\.com|squarecdn\.com|hyperpay\.com|oppwa\.com|tap\.company|moyasar\.com|paytabs\.com|payfort\.com|worldpay\.com)$/i
const CARD = /\b(card ?(number|no|num)|cc ?(number|num|no|exp|csc|cvc|cvv)|credit ?card|debit ?card|cvv2?|cvc2?|csc|security code|iban|routing number|account number)\b|card ?expir|mm ?\/ ?yy|رقم البطاقه|بطاقه الاىتمان|رمز الامان|رقم الحساب|ايبان|الايبان/
const SECRET = /pass ?(word|wd|code|phrase)|\b(pwd|pin|pin ?code|otp|one ?time|totp|2fa|mfa|sms ?code|seed phrase|recovery (code|phrase|key)|private key|api ?key|secret key)\b|(verification|authentication|confirmation|login|access) ?code|كلمه (ال)?(مرور|سر)|الرقم السري|الرمز السري|رمز (ال)?(تحقق|تاكيد|دخول)|كود (ال)?(تحقق|تفعيل|تاكيد)/

const named = (names: string[]) => fold(names.join(' | ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '))
const isCard = (f: { autocomplete: string; names: string[] }) => /(^|\s)cc-/.test(f.autocomplete) || CARD.test(named(f.names))

/** Passwords, cards and one-time codes: not read, not filled, not even when asked. */
/** For fields that only show their label. A window outside the browser asks for passwords, but "code" and "number" mean anything there. */
export const isProtectedName = (name: string, web: boolean): boolean =>
  web ? isProtectedField({ tag: 'input', type: '', autocomplete: '', names: [name], maxLength: -1, inputMode: '', editable: true, multiline: false, submits: false, host: '', framed: false, form: null }) : /pass ?word|passphrase|كلم[هة] ?(ال)?(مرور|سر)|كلم[هة] السر/i.test(name)

export function isProtectedField(f: FieldFacts): boolean {
  if (!f.editable) return false
  if (f.type === 'password' || /(^|\s)(current-password|new-password|one-time-code)(\s|$)/.test(f.autocomplete) || isCard(f)) return true
  if (f.framed && PAYMENT_HOSTS.test(f.host)) return true
  if (f.maxLength === 1 && /^(numeric|tel|decimal)$/.test(f.inputMode || f.type)) return true // One box per digit of a code.
  return SECRET.test(named(f.names))
}

/** What a click or a key on this element sets off beyond what its label says. */
export function assessElement(f: FieldFacts, action: 'click' | 'fill' | 'press', key = ''): Assessment | null {
  if (action === 'fill') return null
  const enter = action === 'press' && /(^|\+)enter$/i.test(key)
  const activates = action === 'click' ? f.submits : enter || (/^( |space)$/i.test(key) && f.submits)
  if (activates && f.form?.fields.some(isCard)) return { risk: 'sensitive', category: 'purchase', reason: 'إرسال نموذج فيه بيانات بطاقة' }
  if (!enter || !f.editable) return null
  if (/\+/.test(key)) return { risk: 'sensitive', category: 'send_message', reason: 'إرسال' }
  // In chats Enter sends; in a search box it only searches.
  if (f.form && !f.form.search && f.form.method === 'post') return { risk: 'sensitive', category: 'send_message', reason: 'إرسال نموذج' }
  if (f.multiline && f.tag !== 'textarea') return { risk: 'sensitive', category: 'send_message', reason: 'قد يرسل الرسالة' }
  return null
}

const KEYS: Record<string, string> = { enter: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', space: 'Space', ' ': 'Space', backspace: 'Backspace', delete: 'Delete', del: 'Delete', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', ctrl: 'Control', control: 'Control', shift: 'Shift', alt: 'Alt' }
/** "ctrl+a" → "Control+a"; null for anything that is not a key. */
export function toPageKey(text: string): string | null {
  const parts = (text === ' ' ? [' '] : text.split('+').map((p) => p.trim())).map((p) => KEYS[p.toLowerCase()] ?? (/^(f([1-9]|1[0-2])|[a-z0-9])$/i.test(p) ? (p.length > 1 ? p.toUpperCase() : p.toLowerCase()) : null))
  if (parts.length === 0 || parts.includes(null)) return null
  return parts.slice(0, -1).every((p) => /^(Control|Shift|Alt)$/.test(p!)) ? parts.join('+') : null
}

/** Node of Playwright's ariaSnapshotJSON in "ai" mode. */
export interface AriaNode {
  role: string
  name?: string
  text?: string
  ref?: string
  url?: string
  cursor?: string
  children?: (AriaNode | string)[]
  [state: string]: unknown
}

export const INPUT_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton'])
const ACTIVE_ROLES = new Set([...INPUT_ROLES, 'button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'slider', 'treeitem'])
const QUIET_ROLES = new Set(['generic', 'none', 'presentation', 'group', 'paragraph', 'listitem', 'list', 'row', 'rowgroup', 'cell', 'img', 'text', 'main', 'banner', 'contentinfo', 'region', 'article'])

export function* ariaNodes(nodes: (AriaNode | string)[]): Generator<AriaNode> {
  for (const n of nodes) {
    if (typeof n === 'string') continue
    yield n
    yield* ariaNodes(n.children ?? [])
  }
}

/**
 * The page as indented lines: plain text as it is, and `[ref] role "name"` for what can be used. `hidden` holds the refs
 * whose content must not be shown.
 */
export function renderPage(nodes: (AriaNode | string)[], hidden: ReadonlySet<string>, maxChars = 24_000): { text: string; truncated: boolean } {
  const lines: string[] = []
  let size = 0
  let truncated = false
  const clean = (s: string, max = 400) => s.replace(/\s+/g, ' ').trim().slice(0, max)
  const add = (depth: number, line: string) => {
    if (!line) return
    if (size + line.length > maxChars) {
      truncated = true
      return
    }
    lines.push(' '.repeat(Math.min(depth, 10)) + line)
    size += line.length + depth + 1
  }
  const walk = (list: (AriaNode | string)[], depth: number, parentName: string) => {
    for (const n of list) {
      if (truncated) return
      if (typeof n === 'string') {
        if (clean(n) !== parentName) add(depth, clean(n, 2000))
        continue
      }
      const secret = !!n.ref && hidden.has(n.ref)
      const name = clean(n.name ?? '')
      const active = !!n.ref && (ACTIVE_ROLES.has(n.role) || n.cursor === 'pointer')
      const text = secret ? '(محمي)' : clean(n.text ?? '', 2000)
      const states = ['checked', 'disabled', 'expanded', 'selected', 'pressed'].filter((s) => n[s] === true || n[s] === 'mixed')
      const shown = active || (!QUIET_ROLES.has(n.role) && (name || text)) || (n.role === 'img' && name)
      let next = depth
      if (shown) {
        const label = name ? ` ${JSON.stringify(name)}` : ''
        const value = text && text !== name ? (INPUT_ROLES.has(n.role) ? ` = ${JSON.stringify(text)}` : ` ${text}`) : ''
        const url = n.role === 'link' && n.url && !/^(#|javascript:)/i.test(n.url) ? ` <${clean(n.url, 160)}>` : ''
        add(depth, `${active ? `[${n.ref}] ` : ''}${n.role}${label}${value}${states.length ? ` (${states.join(', ')})` : ''}${url}`)
        next = depth + 1
      } else if (text) add(depth, text)
      if (!secret) walk(n.children ?? [], next, name || parentName)
    }
  }
  walk(nodes, 0, '')
  return { text: lines.join('\n'), truncated }
}
