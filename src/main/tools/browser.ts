/**
 * Web pages in the user's own browser, with their accounts, opened the way a link is and used through the screen. Without
 * a way to open links (tests) a separate Chrome or Edge window with an empty profile does the same through its debugger.
 */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { BrowserContext, Locator, Page } from 'playwright-core'
import type { Bus, HostClient, ToolContext, ToolResult, ToolSpec } from '@shared/contracts'
import { implement } from '@shared/tool-catalog'
import { type Assessment, assessLabel, createRiskLedger, stricter } from '../host/danger'
import { done, failure } from '../common'
import { isBrowser } from '../host/apps'
import { screenOf, type SeenWindow } from '../host/screen'
import { quote, untrusted, words } from '../host/text'
import { soundsLike } from '../nlu/sounds'
import { renderTree } from './windows'
import { type AriaNode, ariaNodes, assessElement, assessUrl, type FieldFacts, INPUT_ROLES, isHumanCheck, isProtectedField, renderPage, searchUrl, toPageKey, toWebUrl } from '../host/web'

interface BrowserToolOptions {
  userDataDir: string
  bus: Bus
  /** Brings the browser window to the front when it is hidden behind others. */
  host?: HostClient
  /** Opens a link in the user's usual browser (Electron's shell.openExternal). Only checked http(s) addresses are passed. */
  openExternal?: (url: string) => Promise<void>
  /** Tried in order. */
  channels?: ('chrome' | 'msedge')[]
  /** For tests only: the product always shows what it does. */
  headless?: boolean
}

interface BrowserTools {
  tools: ToolSpec[]
  /** Closes the assistant's browser window. */
  dispose(): Promise<void>
}

interface KnownElement { /** The number inside the page. */ raw: string; facts: FieldFacts | null; role: string; name: string; url?: string; protected: boolean; danger: Assessment | null }

const ACT_MS = 5_000
const LOAD_MS = 30_000
const OPEN_MS = 4_000
/** What a new tab is called before its page has answered. */
const EMPTY_TAB = /^(?:new tab|untitled|about:blank|علامة تبويب جديدة|بدون عنوان)(?:$| [-–—])/i
const decodedPath = (url: URL): string => { try { return decodeURIComponent(url.pathname).slice(0, 60) } catch { return '' } }
const STOPPED = 'توقفت عن التنفيذ.'
const PROTECTED = 'هذا حقل كلمة مرور أو بطاقة أو رمز تحقق. اكتبه أنت، أنا لا ألمسه.'
const NO_PAGE = 'لا توجد صفحة مفتوحة في المتصفح.'

const LOAD_ERRORS: [RegExp, string][] = [
  [/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_PROXY/, 'لا يوجد اتصال بالإنترنت الآن.'],
  [/ERR_NAME_NOT_RESOLVED|ERR_ADDRESS/, 'لم أجد موقعاً بهذا العنوان.'],
  [/ERR_CONNECTION|ERR_EMPTY_RESPONSE|ERR_TIMED_OUT/, 'الموقع لا يستجيب الآن.'],
  [/ERR_CERT|ERR_SSL/, 'شهادة أمان الموقع غير سليمة، فلم أفتحه.'],
  [/ERR_ABORTED/, 'توقف فتح الصفحة قبل أن يكتمل.'],
  [/Timeout/, 'أخذت الصفحة وقتاً أطول من اللازم.']
]

/** Runs inside the page, so it may use nothing from outside itself. */
function readField(el: Element): FieldFacts {
  const names = (e: Element) =>
    [e.getAttribute('name'), e.id, e.getAttribute('placeholder'), e.getAttribute('aria-label'), ...[...((e as HTMLInputElement).labels ?? [])].map((l) => l.textContent), ...(e.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => (id ? document.getElementById(id)?.textContent : null))]
      .filter((s): s is string => !!s)
      .map((s) => s.trim().slice(0, 200))
  const tag = el.tagName.toLowerCase()
  const input = el as HTMLInputElement
  const type = tag === 'input' || tag === 'button' ? (input.type || '').toLowerCase() : ''
  const form = input.form ?? el.closest('form')
  const contentEditable = (el as HTMLElement).isContentEditable
  const typed = tag === 'input' && !/^(button|submit|reset|checkbox|radio|file|image|color|range|hidden)$/.test(type)
  return {
    tag,
    type,
    autocomplete: (el.getAttribute('autocomplete') ?? '').toLowerCase(),
    names: names(el),
    maxLength: Number(el.getAttribute('maxlength') ?? -1),
    inputMode: (el.getAttribute('inputmode') ?? '').toLowerCase(),
    editable: typed || tag === 'textarea' || contentEditable,
    multiline: tag === 'textarea' || contentEditable,
    submits: /^(submit|image|button)$/.test(type) || tag === 'button' || el.getAttribute('role') === 'button',
    host: location.hostname,
    framed: window !== window.top,
    form: form && {
      method: (form.getAttribute('method') ?? 'get').toLowerCase(),
      search: form.getAttribute('role') === 'search' || !!form.closest('[role=search],search') || type === 'search',
      fields: [...form.elements].filter((f) => /^(INPUT|SELECT)$/.test(f.tagName)).slice(0, 80).map((f) => ({ type: ((f as HTMLInputElement).type || '').toLowerCase(), autocomplete: (f.getAttribute('autocomplete') ?? '').toLowerCase(), names: names(f) }))
    }
  }
}

export function createBrowserTools({ userDataDir, bus, host, openExternal, channels = ['chrome', 'msedge'], headless = false }: BrowserToolOptions): BrowserTools {
  const ledger = createRiskLedger()
  let opening: Promise<BrowserContext> | null = null
  let context: BrowserContext | null = null
  let browserPid: number | null = null
  let page: Page | null = null
  let disposed = false
  /** Elements of the last browser.read. Emptied by every navigation: an old ref must never hit an element of another page. */
  const known = new Map<string, KnownElement>()
  let reads = 0
  /** Things a page did on its own since the last action. */
  let events: { download?: string; dialog?: string } = {}

  function follow(p: Page) {
    page = p
    known.clear()
    p.on('framenavigated', (frame) => {
      if (p === page && frame === p.mainFrame()) known.clear()
    })
    p.on('download', (d) => (events.download = d.suggestedFilename()))
    p.on('dialog', (d) => {
      events.dialog = d.message()
      // Never confirmed for the user; an unanswered dialog would freeze the page.
      d.dismiss().catch(() => undefined)
    })
    p.on('close', () => {
      if (p !== page) return
      page = context?.pages().at(-1) ?? null
      known.clear()
    })
  }

  async function launch(): Promise<BrowserContext> {
    // Large, and most sessions never browse.
    const { chromium } = await import('playwright-core')
    let lastError: unknown
    for (const channel of channels) {
      // One profile per browser: Chrome and Edge do not share a profile format.
      const profile = join(userDataDir, channel)
      await mkdir(profile, { recursive: true })
      try {
        const c = await chromium.launchPersistentContext(profile, {
          channel,
          headless,
          viewport: null,
          acceptDownloads: false,
          // Playwright turns these protections off for tests; this window visits the real web.
          chromiumSandbox: true,
          ignoreDefaultArgs: ['--disable-popup-blocking', '--disable-client-side-phishing-detection']
        })
        c.setDefaultTimeout(ACT_MS)
        c.setDefaultNavigationTimeout(LOAD_MS)
        context = c
        for (const p of c.pages()) follow(p)
        c.on('page', follow)
        c.on('close', () => {
          if (context !== c) return
          context = page = opening = browserPid = null
          known.clear()
        })
        return c
      } catch (e) {
        lastError = e
        // Only "not installed" is a reason to try the next one.
        if (!/is not found|isn't found|not installed|install chrome|install msedge/i.test(String(e))) throw e
      }
    }
    throw lastError
  }

  const ensure = async () => {
    if (disposed) throw new Error('the browser tools were disposed')
    opening ??= launch()
    try {
      return await opening
    } catch (e) {
      opening = null
      throw e
    }
  }

  async function toFront(p: Page, ctx: ToolContext) {
    await p.bringToFront().catch(() => undefined)
    if (!host?.connected || headless) return
    try {
      if (!browserPid) {
        const session = await p.context().browser()?.newBrowserCDPSession()
        const { processInfo } = (await session?.send('SystemInfo.getProcessInfo')) ?? { processInfo: [] }
        browserPid = processInfo.find((i) => i.type === 'browser')?.id ?? null
        await session?.detach()
      }
      const { windows } = await host.call('windows.list', {}, { signal: ctx.signal })
      const window = windows.find((w) => w.pid === browserPid)
      if (window && !window.active) await host.call('windows.focus', { epoch: ctx.epoch, windowId: window.windowId }, { signal: ctx.signal })
    } catch (e) {
      ctx.log('the browser window could not be brought to the front', String(e))
    }
  }

  const guarded =
    <A>(run: (args: A, ctx: ToolContext) => Promise<ToolResult>) =>
    async (args: A, ctx: ToolContext): Promise<ToolResult> => {
      if (ctx.signal.aborted) return failure(STOPPED, 'aborted')
      try {
        return await run(args, ctx)
      } catch (e) {
        const message = e instanceof Error ? e.message.split('\n')[0]! : String(e)
        ctx.log('browser step failed', e instanceof Error ? e.message : e)
        if (ctx.signal.aborted) return failure(STOPPED, 'aborted')
        if (/is not found|isn't found|not installed/i.test(message)) return failure('أحتاج متصفح Chrome أو Edge، ولم أجد أياً منهما على الجهاز.', message)
        if (/has been closed|Target closed|browser has disconnected/i.test(message)) return failure('أُغلقت نافذة المتصفح قبل أن أكمل.', message)
        if (/ProcessSingleton|existing browser session|already in use|Failed to launch/i.test(message)) return failure('لم يفتح متصفح LAMH. قد تكون نافذته القديمة ما زالت تعمل، أغلقها ثم جرّب من جديد.', message)
        return failure(LOAD_ERRORS.find(([re]) => re.test(message))?.[1] ?? 'لم تنجح هذه الخطوة في المتصفح.', message)
      }
    }

  /** A blank tab is used; a page the user may still want is left alone. */
  async function visit(url: string, ctx: ToolContext) {
    const c = await ensure()
    ctx.signal.throwIfAborted()
    const reuse = page && !page.isClosed() && /^(about:blank|edge:|chrome:)/.test(page.url())
    const target = reuse ? page! : await c.newPage()
    page = target
    events = {}
    await toFront(target, ctx)
    const response = await target.goto(url, { waitUntil: 'domcontentloaded', signal: ctx.signal })
    return { target, status: response?.status() ?? 200 }
  }

  const describe = async (p: Page) => ({ title: await p.title().catch(() => ''), url: p.url() })
  /** For the model: a title is written by the page, so it travels in the envelope as well. */
  const report = (at: { title: string; url: string }) => ({ url: at.url.slice(0, 500), title: untrusted('page title', at.title.slice(0, 300)) })

  /** What the page did by itself, in words. */
  const sideEffects = () => {
    const { download, dialog } = events
    events = {}
    return {
      text: `${download ? ` أرادت الصفحة تنزيل ${quote(download)}، ولم أسمح بذلك.` : ''}${dialog ? ' سألت الصفحة سؤال تأكيد، ولم أوافق نيابةً عنك.' : ''}`,
      data: dialog ? { pageAsked: untrusted('page dialog', dialog) } : {},
      any: !!(download || dialog)
    }
  }

  const theirs = openExternal !== undefined && !headless
  const siteName = (url: URL): string => url.hostname.replace(/^www\./, '') + (url.pathname.length > 1 ? decodedPath(url) : '')
  const browserWindows = async (ctx: ToolContext) => (await host!.call('windows.list', {}, { signal: ctx.signal })).windows.filter((w) => isBrowser(w.processName) && w.title && w.kind !== 'popup')

  /** As quick as clicking a link: the running browser opens a tab, and its window tells by its title that it did. */
  async function openTheirs(url: string, summary: string, ctx: ToolContext, check?: string): Promise<ToolResult> {
    const before = new Map(host?.connected ? (await browserWindows(ctx)).map((w) => [w.windowId, w.title]) : [])
    ctx.signal.throwIfAborted()
    await openExternal!(url)
    const data = { url, note: 'open in the browser of the user; browser.read reads it and browser.act uses it' }
    for (const until = Date.now() + OPEN_MS; host?.connected && Date.now() < until && !ctx.signal.aborted; ) {
      await new Promise((r) => setTimeout(r, 60))
      const window = (await browserWindows(ctx)).find((w) => before.get(w.windowId) !== w.title && !EMPTY_TAB.test(w.title))
      if (!window) continue
      // While it loads, and for good on Google's "are you a robot" page, the title is the address itself.
      if (check && /google\.[a-z.]+\/(?:search|sorry)/i.test(window.title)) {
        if (Date.now() + 100 < until) continue
        return failure(check, 'human check')
      }
      if (!window.active) await host.call('windows.focus', { epoch: ctx.epoch, windowId: window.windowId }, { signal: ctx.signal }).catch((e) => ctx.log('the browser could not be brought to the front', String(e)))
      return done(summary, true, { ...data, title: untrusted('page title', window.title.slice(0, 300)) })
    }
    return done(summary, false, data)
  }

  const open = implement('browser.open', {
    assess: ({ url }) => {
      const parsed = toWebUrl(url)
      return parsed ? assessUrl(parsed) : null
    },
    run: guarded(async ({ url }, ctx) => {
      const parsed = toWebUrl(url)
      if (!parsed) return failure('هذا ليس عنوان موقع أستطيع فتحه. أفتح روابط http و https فقط.', 'not an http(s) URL')
      if (theirs) return openTheirs(parsed.href, `فتحت ${quote(siteName(parsed))} في متصفحك.`, ctx)
      const { target, status } = await visit(parsed.href, ctx)
      const at = await describe(target)
      const name = at.title || parsed.hostname
      if (status >= 400) return { ...failure(`فتحت ${quote(parsed.hostname)}، لكن الموقع ردّ بالخطأ ${status}.`, `HTTP ${status}`, report(at)), verified: true }
      return done(`فتحت ${quote(name)}.`, true, report(at))
    })
  })

  const search = implement('browser.search', {
    run: guarded(async ({ query, site }, ctx) => {
      if (!query.trim()) return failure('عن ماذا أبحث؟', 'empty query')
      const url = searchUrl(query, site)
      const where = site === 'youtube' ? 'يوتيوب' : site === 'images' ? 'صور غوغل' : 'غوغل'
      if (theirs) return openTheirs(url, `هذه نتائج ${quote(query)} في ${where}.`, ctx, `يطلب ${where} التأكد أنك لست روبوتاً. أكمل التحقق في متصفحك، ثم تظهر النتائج.`)
      const { target, status } = await visit(url, ctx)
      const at = await describe(target)
      if (isHumanCheck(at.url, status)) {
        return { ...failure(`يطلب ${where} التأكد أنك لست روبوتاً. أكمل التحقق في نافذة المتصفح، ثم تظهر النتائج.`, 'human check', report(at)), verified: true }
      }
      if (status >= 400) return failure(`ردّ ${where} بالخطأ ${status}.`, `HTTP ${status}`, report(at))
      if (!/^\/(search|results)/.test(new URL(at.url).pathname)) return done(`فتحت ${where}، لكنه يعرض صفحة أخرى قبل النتائج. انظر إلى نافذة المتصفح.`, false, report(at))
      return done(`هذه نتائج ${quote(query)} في ${where}.`, true, report(at))
    })
  })

  /**
   * The user's own browser, when that is what is in front: read and used through the screen, never through its debugger.
   * null: the page in question is LAMH's own.
   */
  async function usersBrowser(signal: AbortSignal): Promise<SeenWindow | null> {
    if (!host?.connected || headless) return null
    const windows = (await screenOf(host).list(signal)).filter((w) => !w.minimized && w.kind !== 'popup')
    // LAMH's own windows and notch are not what the user means by "the page".
    const front = windows.find((w) => w.active) ?? windows[0]
    if (front && isBrowser(front.processName) && front.pid !== browserPid) return front
    return page ? null : windows.find((w) => isBrowser(w.processName) && w.pid !== browserPid) ?? null
  }

  async function readUsers(window: SeenWindow, ctx: ToolContext): Promise<ToolResult> {
    const screen = screenOf(host!)
    let reading = await screen.read(window, ctx.signal, { maxNodes: 700 })
    // The browser describes a page only once somebody asks, and a page that was opened a moment ago is still empty.
    for (const until = Date.now() + 3_000; Date.now() < until && reading.nodes.filter((n) => n.role === 'document').every((n) => (n.children?.length ?? 0) < 1); ) {
      await new Promise((r) => setTimeout(r, 250))
      ctx.signal.throwIfAborted()
      reading = await screen.read(window, ctx.signal, { maxNodes: 700 })
    }
    // Without the browser's own buttons and tabs the page has more room, unless the page itself tells nothing.
    const documents = reading.nodes.filter((n) => n.role === 'document' && (n.children?.length ?? 0) > 0)
    const content = documents.length ? documents : [reading.root]
    return done(`قرأت الصفحة المفتوحة في متصفحك: ${quote(window.title)}.`, true, {
      truncated: reading.truncated,
      note: 'the page is in the browser of the user; its refs work with browser.act',
      page: untrusted(`web page in the user browser: ${window.title.slice(0, 150)}`, content.map(renderTree).join('\n'))
    })
  }

  const factsOf = (locator: Locator, signal: AbortSignal, timeout = 1_500) => locator.evaluate(readField, undefined, { timeout, signal })

  const read = implement('browser.read', {
    run: guarded(async (_args, ctx) => {
      const window = await usersBrowser(ctx.signal)
      if (window) return readUsers(window, ctx)
      const p = page
      if (!p) return failure(NO_PAGE, 'no page')
      await p.waitForLoadState('domcontentloaded', { timeout: 10_000, signal: ctx.signal })
      const tree = (await p.ariaSnapshotJSON({ mode: 'ai', timeout: 10_000, signal: ctx.signal })) as unknown as AriaNode[]
      const nodes = [...ariaNodes(tree)].filter((n) => n.ref)
      const hidden = new Set<string>()
      const facts = new Map<string, FieldFacts>()
      // Buttons too: only the form behind "Submit" tells whether it pays.
      const buttons = nodes.filter((n) => n.role === 'button').slice(0, 120)
      // The snapshot carries what is typed into fields, passwords included. A field that cannot be checked stays hidden.
      await Promise.all(
        [...nodes.filter((n) => INPUT_ROLES.has(n.role)), ...buttons].map(async (n) => {
          const found = await factsOf(p.getByRef(n.ref!), ctx.signal).catch(() => null)
          if (found) facts.set(n.ref!, found)
          if (INPUT_ROLES.has(n.role) && (!found || isProtectedField(found))) hidden.add(n.ref!)
        })
      )
      ctx.signal.throwIfAborted()
      known.clear()
      // Every page counts its elements from 1. With the number of the read in front, a yes to "Send" on one page can
      // never be spent on whatever has the same number on the next.
      reads++
      for (const n of nodes) {
        const raw = n.ref!
        n.ref = `r${reads}${raw}`
        if (hidden.has(raw)) hidden.add(n.ref)
        known.set(n.ref, { raw, role: n.role, name: n.name ?? n.text ?? '', url: n.url, protected: hidden.has(raw), danger: null, facts: facts.get(raw) ?? null })
      }
      const { text, truncated } = renderPage(tree, hidden)
      const at = await describe(p)
      return done(`قرأت صفحة ${quote(at.title || new URL(at.url).hostname || 'فارغة')}${truncated ? '، والجزء الأول منها فقط لأنها طويلة' : ''}.`, true, { truncated, page: untrusted(`web page: ${at.url.slice(0, 180)}`, `${at.title}\n${text}`) })
    })
  })

  const linkOf = (url: string | undefined): URL | null => (url && page && URL.canParse(url, page.url()) ? new URL(url, page.url()) : null)

  /** From the last read; run() repeats this with the element as it is at that moment. */
  function assessAct(a: { ref: string; action: 'click' | 'fill' | 'press'; value?: string; label: string }, facts?: FieldFacts): Assessment | null {
    const element = known.get(a.ref)
    if (a.action === 'fill') return null
    const seen = facts ?? element?.facts
    if (seen) {
      const found = assessElement(seen, a.action, a.value)
      if (found) return found
    }
    if (element?.danger) return element.danger
    const activates = a.action === 'click' || /enter|space|^ $/i.test(a.value ?? '')
    if (!activates || (a.action === 'press' && element && INPUT_ROLES.has(element.role))) return null
    const link = element?.role === 'link' ? linkOf(element.url) : null
    const found = stricter(element ? assessLabel(element.name, element.role) : null, assessLabel(a.label))
    if (found) return element && element.name && element.name !== a.label ? { ...found, reason: `${found.reason}: ${quote(element.name)}` } : found
    return link && /^https?:$/.test(link.protocol) ? assessUrl(link) : null
  }

  /** Refs of the user's own browser are element ids of the screen. */
  const onScreen = (ref: string) => (host && /^[et]\d+$/.test(ref) && screenOf(host).element(ref) ? screenOf(host).act : undefined)
  const asUiAct = (a: { ref: string; action: 'click' | 'fill' | 'press'; value?: string; label: string }) =>
    ({ elementId: a.ref, action: a.action === 'fill' ? ('setValue' as const) : a.action === 'press' ? ('focus' as const) : ('invoke' as const), label: a.label, ...(a.action === 'fill' && { value: a.value ?? '' }) })
  /** Enter in a field of a page may send what is written there. */
  const assessPress = (a: { action: string; value?: string; label: string }): Assessment | null =>
    a.action === 'press' && /enter/i.test(a.value ?? '') && !/search|بحث|ابحث|address|عنوان/i.test(a.label) ? { risk: 'sensitive', category: 'send_message', reason: 'إرسال' } : null

  /** Takes the real mouse to the element, so the user sees where the page is being used. */
  async function point(p: Page, locator: Locator, action: 'click' | 'type', ctx: ToolContext) {
    try {
      await locator.scrollIntoViewIfNeeded({ timeout: 1_500 })
      const box = await locator.boundingBox({ timeout: 500 })
      const w = await p.evaluate(() => ({ x: screenX + (outerWidth - innerWidth) / 2, y: screenY + outerHeight - innerHeight - (outerWidth - innerWidth) / 2, scale: devicePixelRatio }))
      if (!box) return
      const at = { x: Math.round((w.x + box.x + box.width / 2) * w.scale), y: Math.round((w.y + box.y + box.height / 2) * w.scale) }
      if (host?.connected && !headless) await host.call('input.move', { epoch: ctx.epoch, ...at }, { signal: ctx.signal })
      bus.emit('pointer', { ...at, action })
    } catch {
      // Only the on-screen marker; the action itself reports what is wrong with the element.
    }
  }

  const act = implement('browser.act', {
    assess: (a) => {
      const screenAct = onScreen(a.ref)
      return ledger.record('browser.act', a, screenAct ? stricter(screenAct.assess?.(asUiAct(a)) ?? null, assessPress(a)) : assessAct(a))
    },
    run: guarded(async (a, ctx) => {
      const screenAct = onScreen(a.ref)
      if (screenAct) {
        const key = a.action === 'press' ? (a.value ?? '').split('+').map((k) => k.trim()).filter(Boolean) : null
        if (key && !key.length) return failure('لا أعرف هذا المفتاح.', 'value is required')
        if (ledger.isNewDanger('browser.act', a, assessPress(a))) return failure('هذه الخطوة حساسة، وأحتاج موافقتك عليها أولاً.', 'needs approval: request the same action again')
        const result = await screenAct.run(asUiAct(a), ctx)
        if (!key || !result.ok) return result
        await host!.call('input.hotkey', { epoch: ctx.epoch, keys: key }, { signal: ctx.signal })
        return done(`ضغطت ${a.value} على ${quote(a.label)}.`, false)
      }
      const p = page
      if (!p) return failure(NO_PAGE, 'no page')
      const element = known.get(a.ref)
      if (!element) return failure('تغيّرت الصفحة. أحتاج إلى قراءتها من جديد أولاً.', 'unknown ref: call browser.read first')
      const locator = p.getByRef(element.raw)
      const facts = await factsOf(locator, ctx.signal).catch((e) => {
        if (ctx.signal.aborted) throw e
        return null
      })
      if (!facts) return failure('لم يعد هذا العنصر في الصفحة. أحتاج إلى قراءتها من جديد.', 'the element is gone: call browser.read again')
      if (a.action !== 'click' && isProtectedField(facts)) return failure(PROTECTED, 'protected field')
      if (facts.type === 'file') return failure('اختيار ملف لرفعه خطوة تفعلها أنت.', 'file upload')
      const link = element.role === 'link' ? linkOf(element.url) : null
      if (a.action === 'click' && link && !/^(https?|javascript|blob):$/.test(link.protocol)) return failure('هذا الرابط يفتح برنامجاً خارج المتصفح، ولا أفتحه.', `link protocol ${link.protocol}`)
      const fresh = assessAct(a, facts)
      if (ledger.isNewDanger('browser.act', a, fresh)) {
        element.danger = fresh // The next request for the same thing asks the user first.
        return failure('هذه الخطوة حساسة، وأحتاج موافقتك عليها أولاً.', 'needs approval: request the same action again')
      }
      const label = quote(element.name || a.label)
      events = {}

      if (a.action === 'fill') {
        if (a.value === undefined) return failure('ماذا أكتب في الحقل؟', 'value is required')
        await point(p, locator, 'type', ctx)
        ctx.signal.throwIfAborted()
        if (facts.tag === 'select') {
          const chosen = await locator.selectOption({ label: a.value }, { signal: ctx.signal })
          return chosen.length ? done(`اخترت ${quote(a.value)} في ${label}.`, true) : failure(`لا يوجد خيار ${quote(a.value)}.`)
        }
        if (!facts.editable) return failure(`${label} ليس حقل كتابة.`, 'not editable')
        await locator.fill(a.value, { signal: ctx.signal })
        const now = await locator.evaluate((e) => ('value' in e ? String(e.value) : ((e as HTMLElement).innerText ?? '')), undefined, { signal: ctx.signal })
        const same = (s: string) => s.replace(/\s+/g, ' ').trim()
        return same(now) === same(a.value) ? done(`كتبت في ${label}.`, true) : failure(`كتبت في ${label}، لكن الصفحة غيّرت النص.`, 'value read back is different', { now: untrusted('field', now.slice(0, 500)) })
      }

      const key = a.action === 'press' ? toPageKey(a.value ?? '') : null
      if (a.action === 'press' && !key) return failure('لا أعرف هذا المفتاح.', `unknown key ${JSON.stringify(a.value)}`)
      const pages = p.context().pages().length
      const url = p.url()
      // The same mode as browser.read: refs resolve against the latest snapshot, and an element keeps its ref between them.
      // Which element has the focus is left out; it changes with every click.
      const look = () => p.ariaSnapshot({ mode: 'ai', timeout: 2_000, signal: ctx.signal }).then((s) => s.replaceAll(' [active]', ''), () => null)
      const before = await look()
      await point(p, locator, 'click', ctx)
      ctx.signal.throwIfAborted()
      if (key) await locator.press(key, { signal: ctx.signal })
      else await locator.click({ signal: ctx.signal })

      let changed = false
      for (const until = Date.now() + 2_500; Date.now() < until && !changed && !ctx.signal.aborted; ) {
        await new Promise((r) => setTimeout(r, 120))
        const now = await look()
        changed = p.isClosed() || p.url() !== url || p.context().pages().length !== pages || events.download !== undefined || events.dialog !== undefined || (now !== null && now !== before)
      }
      const extra = sideEffects()
      const verb = key ? `ضغطت ${a.value} على` : 'ضغطت'
      const at = page && !page.isClosed() ? await describe(page) : undefined
      return done(`${verb} ${label}${changed ? '.' : '، ولم ألاحظ تغيّراً في الصفحة.'}${extra.text}`, changed && !extra.any, { ...(at && report(at)), ...extra.data })
    })
  })

  if (host) {
    screenOf(host).browser = {
      pid: () => browserPid,
      async closePages(name) {
        const wanted = words(name)
        const closed: string[] = []
        for (const p of wanted.length ? context?.pages() ?? [] : []) {
          const { title, url } = await describe(p)
          const known = new Set([...words(title), ...(URL.canParse(url) ? new URL(url).hostname.split('.') : [])])
          // غوغل and يوتيوب are said in Arabic, their pages are written in Latin letters.
          const fits = wanted.every((w) => known.has(w)) || [...known].some((k) => k.length > 3 && soundsLike(name, k) > 0.8)
          if (!fits) continue
          await p.close()
          closed.push(title || url)
        }
        return closed
      }
    }
  }

  return {
    tools: [open, search, read, act],
    async dispose() {
      disposed = true
      const c = context ?? (await opening?.catch(() => null))
      await c?.close().catch(() => undefined)
    }
  }
}
