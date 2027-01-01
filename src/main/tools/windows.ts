/** Applications, windows, UI elements, mouse, keyboard and screen: everything that goes through NexoraHost. */
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import type { AppInfo, Bus, HostClient, Rect, ToolContext, ToolResult, ToolSpec, UiNode, WindowInfo } from '@shared/contracts'
import { HOST_ERRORS } from '@shared/contracts'
import { implement, type ToolArgs } from '@shared/tool-catalog'
import { type AppChoice, chooseApp, findKnownApp, isBrowser, KNOWN_APPS, type KnownApp, matchWindows, meansFront, searchQueries, windowBelongsTo, windowInUse } from '../host/apps'
import { HOST_EXTRA_ERRORS, HostError } from '../host/client'
import { type Assessment, assessDialogAnswer, assessHotkey, assessLabel, assessTyping, assessWindow, createRiskLedger, runsItsFiles, shortcutOfWindows, stricter, windowKind } from '../host/danger'
import { failure, hostFailure } from '../host/errors'
import { type Element, screenOf, type Reading, type SeenWindow } from '../host/screen'
import { findByLabel, flat, needsPixels, sameValue, type SeenNode, wordingFor } from '../host/sight'
import { fold, quote, untrusted, words } from '../host/text'
import { assessOpening, createPathGuard, defaultRoots, type FileRoots } from '../host/paths'
import { isProtectedName } from '../host/web'
import { SITES } from '../nlu/lexicon'
import { tokenize } from '../nlu/normalize'
import { bestName, soundsLike } from '../nlu/sounds'

export interface WindowsToolOptions {
  host: HostClient
  bus: Bus
  /** NEXORA's own process: its windows, where approvals are clicked, are out of the assistant's reach. */
  ownPid?: number
  /** The same folders createFileTools gets; judges the file app.open is asked to open. */
  roots?: FileRoots
  /** Closes the Blender LAMH works in without its question about saving; null when that window is another one. */
  quitBlender?: (pid: number, ctx: ToolContext) => Promise<ToolResult | null>
  /** How long a starting application may take to show a window. */
  launchTimeoutMs?: number
}

const done = (summary: string, verified: boolean, data?: unknown): ToolResult => ({ ok: true, verified, summary, ...(data !== undefined && { data }) })
const NEEDS_APPROVAL = 'أصبحت هذه الخطوة حساسة بعد تغيّر ما على الشاشة، فلم أنفذها. أحتاج موافقتك عليها أولاً.'
const NO_WINDOW = 'لا توجد نافذة نشطة أتعامل معها.'
const OWN_WINDOW = 'نافذة LAMH نفسها هي النشطة. انتقل إلى البرنامج المطلوب أولاً.'
const SECRET_WINDOW = 'هذه نافذة كلمات مرور، ولا أقرأها ولا ألمسها.'

type ActAnswer = ToolArgs<'ui.answer'>['answer']

const center = (r: Rect) => ({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) })
const contains = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height

function renderNode(n: SeenNode): string {
  const c = center(n.bounds)
  const text = (s: string) => JSON.stringify(s.length > 200 ? `${s.slice(0, 200)}…` : s)
  // Card numbers and codes that the user typed into a page are not for the model.
  const value = n.value && n.actions.includes('setValue') && isProtectedName(n.name, true) ? '(hidden)' : n.value
  const actions = n.actions.length ? ` [${n.actions.join(',')}]` : ''
  return `${n.elementId} ${n.role} ${text(n.name)}${value ? ` = ${text(value)}` : ''}${n.unit && !value?.endsWith(n.unit) ? ` ${n.unit}` : ''}${actions}${n.enabled ? '' : ' disabled'} @${c.x},${c.y}`
}

/** One line per element: the model needs ids, roles, names, values and a point to click, not JSON punctuation. */
export function renderTree(root: SeenNode): string {
  const lines: string[] = []
  const walk = (n: SeenNode, depth: number) => {
    lines.push('  '.repeat(Math.min(depth, 12)) + renderNode(n))
    for (const child of n.children ?? []) walk(child, depth + 1)
  }
  walk(root, 0)
  return lines.join('\n')
}

export function createWindowsTools({ host, bus, ownPid = process.pid, roots, quitBlender, launchTimeoutMs = 45_000 }: WindowsToolOptions): ToolSpec[] {
  const guard = createPathGuard(roots ?? defaultRoots())
  const ledger = createRiskLedger()
  const screen = screenOf(host)
  let seenText: { lines: { text: string; bounds: Rect }[]; at: number } = { lines: [], at: 0 }

  // assess() is synchronous, so the active window is followed here instead of being asked for.
  let active: WindowInfo | null = null
  host.onNotification((n) => {
    if (n.method === 'event.windowChanged') active = n.params.window
  })
  const refreshActive = async () => (active = (await host.call('windows.active', {})).window)
  if (host.connected) refreshActive().catch(() => undefined)

  const list = async () => (await screen.list()).filter((w) => w.pid !== ownPid)
  const pointer = (r: Rect, action: 'move' | 'click' | 'type' | 'done') => {
    if (r.width > 0) bus.emit('pointer', { ...center(r), action })
  }
  /** Takes the real mouse there, so the user sees the work being done. A courtesy: the action does not depend on it. */
  const glide = async (x: number, y: number, ctx: ToolContext) => {
    try {
      await host.call('input.move', { epoch: ctx.epoch, x: Math.round(x), y: Math.round(y) }, { signal: ctx.signal })
    } catch (e) {
      if (ctx.signal.aborted) throw e
    }
  }
  const glideTo = async (r: Rect, ctx: ToolContext) => {
    if (r.width > 0 && r.height > 0) await glide(center(r).x, center(r).y, ctx)
  }
  const pause = (ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(t)
        signal.removeEventListener('abort', finish)
        resolve()
      }
      const t = setTimeout(finish, ms)
      signal.addEventListener('abort', finish, { once: true })
    })

  /** The active window, provided the assistant may act on it. */
  async function target(): Promise<{ window: WindowInfo } | { refuse: ToolResult }> {
    const window = await refreshActive()
    if (!window) return { refuse: failure(NO_WINDOW) }
    if (window.pid === ownPid) return { refuse: failure(OWN_WINDOW) }
    if (windowKind(window) === 'secrets') return { refuse: failure(SECRET_WINDOW) }
    return { window }
  }

  /** The window a name means; without one, or with one that is no program and no title, the window in front. */
  async function windowFor(name: string | undefined): Promise<{ window: SeenWindow; instead: boolean } | { refuse: ToolResult }> {
    const windows = await list()
    const named = !meansFront(name)
    let window = named ? windowInUse(name!, windows) : undefined
    if (!window && named && findKnownApp(name!)) return { refuse: failure(`${quote(findKnownApp(name!)!.name)} غير مفتوح.`, 'not open') }
    const instead = named && !window
    if (!window) {
      const front = await refreshActive()
      // Behind LAMH's own window is the one the user was working in.
      window = front && front.pid !== ownPid ? windows.find((w) => w.windowId === front.windowId) ?? front : windows.find((w) => !w.minimized && w.kind !== 'popup')
    }
    if (!window) return { refuse: failure(NO_WINDOW) }
    if (windowKind(window) === 'secrets') return { refuse: failure(SECRET_WINDOW) }
    return { window, instead }
  }

  const elementsIn = (r: Reading) => untrusted(`window: ${r.window.title}`, renderTree(r.root))

  // ── What an action changed ──

  const stateOf = (n: SeenNode) => `${n.elementId}${n.name}${n.value ?? ''}${n.enabled}`
  interface Glance {
    windows: SeenWindow[]
    front: WindowInfo | null
    /** null: the program does not tell. */
    tree: string | null
    /** Only taken when the tree says too little. */
    picture: string | null
  }
  /** Something a person would notice: other windows, other elements, another picture. */
  async function glance(signal: AbortSignal, was?: Glance): Promise<Glance> {
    const [windows, front] = await Promise.all([list(), refreshActive()])
    const now: Glance = { windows, front, tree: null, picture: null }
    // Another window tells enough, and a program that has just opened a dialog may not answer for a while.
    if (!front || front.pid === ownPid || (was && difference({ ...was, tree: null, picture: null }, now).changed)) return now
    const reading = await screen.read(front, AbortSignal.any([signal, AbortSignal.timeout(GLANCE_MS)]), { maxNodes: 200, pixels: 'never' }).catch((e) => {
      if (signal.aborted) throw e
      return null
    })
    const picture = reading && !needsPixels(reading.root) ? null : await host.call('screen.capture', { windowId: front.windowId, maxWidth: 64, quality: 10 }, { signal }).then((c) => c.hash, () => null)
    return { windows, front, tree: reading && reading.nodes.map(stateOf).join('|'), picture }
  }

  const GLANCE_MS = 1500
  interface Change { changed: boolean; opened?: SeenWindow; closed?: WindowInfo }
  function difference(was: Glance, now: Glance): Change {
    const had = new Set(was.windows.map((w) => w.windowId))
    const opened = now.windows.find((w) => !had.has(w.windowId) && (w.pid === was.front?.pid || w.active))
    const closed = was.front && was.front.pid !== ownPid && !now.windows.some((w) => w.windowId === was.front!.windowId) ? was.front : undefined
    const changed = !!opened || !!closed || now.front?.windowId !== was.front?.windowId || now.front?.title !== was.front?.title || now.tree !== was.tree || now.picture !== was.picture
    return { changed, ...(opened && { opened }), ...(closed && { closed }) }
  }

  async function settle(was: Glance, signal: AbortSignal, withinMs = 1500): Promise<Change> {
    for (const until = Date.now() + withinMs; Date.now() < until && !signal.aborted; ) {
      await pause(120, signal)
      const change = difference(was, await glance(signal, was))
      if (change.changed) return change
    }
    return { changed: false }
  }

  /** In a game or video the picture changes by itself; then only other words count. */
  async function movesByItself(was: Glance, signal: AbortSignal): Promise<boolean> {
    if (!was.picture || !was.front) return false
    await pause(90, signal)
    const { hash } = await host.call('screen.capture', { windowId: was.front.windowId, maxWidth: 64, quality: 10 }, { signal })
    return hash !== was.picture
  }

  const wordsOn = (r: Reading | null) => new Set((r?.nodes ?? []).map((n) => fold(`${n.name} ${n.value ?? ''}`).replace(/\s/g, '')).filter((w) => w.length > 1))

  /** What is on the screen after an action: a window that opened as a whole, otherwise the elements that are new or different. */
  async function aftermath(change: Change, before: Reading | null, signal: AbortSignal): Promise<{ data: Record<string, unknown>; words: number } | null> {
    const windows = await list()
    const front = await refreshActive()
    const window = (change.opened && windows.find((w) => w.windowId === change.opened!.windowId)) ?? windows.find((w) => w.windowId === front?.windowId)
    if (!window || windowKind(window) === 'secrets') return null
    const now = await screen.read(window.kind === 'popup' && front && front.pid === window.pid ? windows.find((w) => w.windowId === front.windowId) ?? window : window, signal).catch((e) => {
      if (signal.aborted) throw e
      return null
    })
    if (!now) return null
    const same = before && before.window.windowId === now.window.windowId ? before : null
    const old = new Set(same?.nodes.map((n) => `${n.elementId}|${n.name}|${n.value ?? ''}|${n.enabled}`))
    const fresh = now.nodes.filter((n) => n !== now.root && !old.has(`${n.elementId}|${n.name}|${n.value ?? ''}|${n.enabled}`) && (n.name || n.value))
    const had = wordsOn(same)
    const words = [...wordsOn(now)].filter((w) => !had.has(w)).length
    const whole = !same || fresh.length > now.nodes.length / 2
    const elements = whole ? elementsIn(now) : fresh.length ? untrusted(`window: ${now.window.title}`, fresh.slice(0, 80).map(renderNode).join('\n')) : undefined
    return { data: { window: { title: now.window.title, process: now.window.processName }, ...(elements && { [whole ? 'elements' : 'changed']: elements }) }, words }
  }

  const outcome = (change: Change): string => {
    if (change.opened) return change.opened.title ? `، وانفتح ${quote(change.opened.title)}` : '، وانفتحت قائمة'
    return change.closed?.title ? `، وانغلق ${quote(change.closed.title)}` : ''
  }

  /** Runs an action and tells what it did to the screen. */
  async function observed(act: () => Promise<{ opened?: boolean } | void>, sentence: string, signal: AbortSignal, withinMs?: number): Promise<ToolResult> {
    const before = screen.last && Date.now() - screen.last.at < 120_000 ? screen.last : null
    const was = await glance(signal)
    const restless = await movesByItself(was, signal)
    if (signal.aborted) return failure('توقفت عن التنفيذ.', 'aborted')
    const held = await act()
    // A moving picture proves nothing: wait as long as a menu takes, then compare the words.
    const change = restless ? await settle({ ...was, picture: null }, signal, 500).then(async (c) => (c.changed && (c.opened || c.closed) ? c : { changed: false })) : await settle(was, signal, withinMs)
    const after = change.changed || restless ? await aftermath(change, before, signal) : null
    const changed = change.changed || !!held?.opened || (restless && (after?.words ?? 0) > 0)
    return done(changed ? `${sentence}${outcome(change)}.` : `${sentence}، ولم ألاحظ تغيّراً على الشاشة.`, changed, after?.data)
  }

  const focus = async (w: WindowInfo, ctx: ToolContext) => (await host.call('windows.focus', { epoch: ctx.epoch, windowId: w.windowId }, { signal: ctx.signal })).focused

  const guarded =
    <A>(run: (args: A, ctx: ToolContext) => Promise<ToolResult>) =>
    (args: A, ctx: ToolContext) =>
      run(args, ctx).catch(hostFailure)

  /** The names of what is under a point: accessible elements first, recognised text otherwise. */
  function namesAt(x: number, y: number, maxAgeMs = 60_000): { name: string; role?: string }[] {
    const now = Date.now()
    const hits = [...screen.elements()].filter((e) => now - e.at < maxAgeMs && e.node.name && contains(e.node.bounds, x, y)).map((e) => e.node).sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height)
    const texts = now - seenText.at < maxAgeMs ? seenText.lines.filter((l) => contains(l.bounds, x, y)).map((l) => ({ name: l.text })) : []
    return [...hits.slice(0, 3).filter((n) => n.role !== 'window' && n.role !== 'document' && n.role !== 'pane'), ...texts]
  }

  const assessNames = (names: { name: string; role?: string }[]) => names.reduce<Assessment | null>((found, n) => found ?? assessLabel(n.name, n.role), null)

  type ActArgs = { elementId?: string; action: string; value?: string; label: string }
  function assessElement(a: ActArgs, element = elementNow(a)): Assessment | null {
    if (a.action === 'focus' || a.action === 'expand') return null
    const { node, window } = element ?? {}
    if (a.action === 'setValue') return assessTyping(a.value ?? '', window ?? active)
    const siblings = element ? [...screen.elements()].filter((e) => e.window.windowId === element.window.windowId && e.at === element.at).map((e) => e.node.name) : []
    return (
      stricter(node ? assessLabel(node.name, node.role) ?? assessDialogAnswer(node.name, siblings) : null, assessLabel(a.label)) ??
      assessWindow(window ?? null)
    )
  }
  /** By id, or by what is written on it when the id is unknown. */
  function elementNow(a: ActArgs): Element | undefined {
    const known = a.elementId ? screen.element(a.elementId) : undefined
    if (known || !screen.last) return known
    const { best } = findByLabel(a.label, screen.last.nodes, a.action)
    return best ? screen.element(best.elementId) : undefined
  }

  // ── Applications ──

  const appOpen = implement('app.open', {
    assess: ({ name, file }) => {
      const check = file ? guard.check(file, 'open') : null
      if (!check || !('path' in check)) return null
      if (runsItsFiles(name, findKnownApp(name)?.exe[0])) return { risk: 'sensitive', category: 'run_code', reason: `تشغيل ${quote(basename(check.path))} كبرنامج` }
      return assessOpening(check.path)
    },
    run: guarded(async ({ name, file }, ctx) => {
      let filePath: string | undefined
      if (file) {
        const check = guard.check(file, 'open')
        if ('refuse' in check) return failure(check.refuse)
        if (!existsSync(check.path)) return failure(`الملف ${quote(basename(check.path))} غير موجود.`, 'file not found')
        filePath = check.path
      }
      const before = await list()
      let known = findKnownApp(name)
      let wanted = name
      const openNow = async (): Promise<ToolResult | null> => {
        const window = matchWindows(wanted, before).some((w) => w.kind !== 'dialog') ? windowInUse(wanted, before) : undefined
        if (!window || filePath) return null
        const label = known?.name ?? wanted.trim()
        return (await focus(window, ctx)) ? done(`${quote(label)} مفتوح أصلاً، ونقلتك إليه.`, true, { window }) : failure(`${quote(label)} مفتوح، لكن ويندوز لم يسمح بإظهاره.`)
      }
      const search = async (app: string, as: KnownApp | null): Promise<AppChoice> => {
        const searches = await Promise.all(searchQueries(app, as).map((query) => host.call('apps.search', { query, limit: 25 }, { signal: ctx.signal })))
        return chooseApp(app, as, searches.flatMap((s) => s.apps))
      }
      let found = await openNow()
      if (found) return found
      let choice = await search(wanted, known)

      // Heard, not read: "بولي بورت" is PolyBoard. Only what clearly sounds like one program is opened.
      if (choice.kind === 'none' && !known) {
        const installed = (await host.call('apps.search', { query: '', limit: 3000 }, { signal: ctx.signal })).apps
        const heard = bestName(name, [...KNOWN_APPS, ...installed])
        if (heard && !heard.sure) return { ok: false, verified: true, summary: `قصدك ${quote(heard.name)}؟`, error: 'did you mean', data: { meant: heard.name } }
        if (heard) {
          wanted = heard.name
          known = findKnownApp(wanted)
          found = await openNow()
          if (found) return found
          choice = await search(wanted, known)
        }
      }

      let app: AppInfo | null = choice.kind === 'one' ? choice.app : null
      let path = app ? null : lyingAt(known)
      const label = known?.name ?? wanted.trim()
      let instead = false
      if (!app && !path && choice.kind === 'none') {
        for (const other of (known?.fallbacks ?? []).map((n) => findKnownApp(n)!)) {
          const next = await search(other.name, other)
          if (next.kind !== 'one' && !lyingAt(other)) continue
          app = next.kind === 'one' ? next.app : null
          path = app ? null : lyingAt(other)
          known = other
          instead = true
          break
        }
      }
      if (!app && !path) {
        if (choice.kind === 'many') return failure(`لديك أكثر من برنامج بهذا الاسم: ${choice.apps.map((a) => a.name).join('، ')}. أيها تقصد؟`, 'ambiguous', { choices: choice.apps.map((a) => a.name) })
        const similar = choice.kind === 'none' ? choice.similar.map((s) => s.name) : []
        return failure(`لم أجد ${quote(label)} مثبتاً على هذا الجهاز.${similar.length ? ` الأقرب: ${similar.join('، ')}.` : ''}`, 'not installed', { similar })
      }

      const opened = app?.name ?? known!.name
      // The same edition of a game in other words is no substitute worth a sentence.
      const how = instead && !fold(opened).startsWith(fold(label)) ? `لم أجد ${quote(label)} نفسه، ففتحت ${quote(opened)}.` : `فتحت ${quote(opened)}.`
      const { pid } = await host.call('apps.launch', { epoch: ctx.epoch, ...(app ? { appId: app.appId } : { path: path! }), ...(filePath && { args: [filePath] }) }, { signal: ctx.signal })
      const old = new Set(before.map((w) => w.windowId))
      const title = fold(opened)
      for (const until = Date.now() + launchTimeoutMs; Date.now() < until && !ctx.signal.aborted; await pause(200, ctx.signal)) {
        const now = await list()
        const mine = (w: SeenWindow) => w.kind !== 'popup' && (w.pid === pid || windowBelongsTo(w, known, app ?? undefined) || fold(w.title).includes(title))
        // With a file, an application may show it in the window it already had.
        const window = now.find((w) => !old.has(w.windowId) && mine(w)) ?? (filePath ? now.find((w) => mine(w) && fold(w.title).includes(fold(basename(filePath!).replace(/\.[^.]+$/, '')))) : undefined)
        if (!window) continue
        const focused = window.active || (await focus(window, ctx).catch(() => false))
        if (focused) await glideTo(window.bounds, ctx)
        return done(filePath ? `فتحت الملف في ${quote(opened)}.` : how, true, { window, focused, app: opened, version: app?.version ?? undefined })
      }
      if (ctx.signal.aborted) return failure('توقفت عن التنفيذ.', 'aborted')
      return done(`شغّلت ${quote(opened)}، لكن نافذته لم تظهر حتى الآن.`, false, { pid })
    })
  })

  /** Portable programs that are in no Start menu. */
  function lyingAt(known: KnownApp | null): string | null {
    for (const path of known?.paths ?? []) {
      const full = path.replace(/%(\w+)%/g, (_, name: string) => process.env[name] ?? '')
      if (existsSync(full)) return full
    }
    return null
  }

  /** Questions this tool asked, so that the same request after the user's yes goes through. */
  const askedToClose = new Map<string, number>()

  const pageTitle = (w: SeenWindow): string => w.title.replace(/ [-–—] (?:Google Chrome|Microsoft\s?.?Edge|Mozilla Firefox|Brave|Opera)$/i, '')

  /** "يوتيوب" is written "YouTube" on its pages. */
  const siteNames = (name: string): string[] => {
    const url = SITES.match(tokenize(name), 0)?.value
    return url ? new URL(url).hostname.split('.').slice(0, -1).filter((part) => part !== 'www' && part.length > 3) : []
  }
  const fitsPage = (name: string, w: SeenWindow): boolean => [name, ...siteNames(name)].some((n) => fold(pageTitle(w)).includes(fold(n))) || words(pageTitle(w)).some((word) => word.length > 3 && soundsLike(name, word) > 0.8)

  /** Only the page in front of a browser window, never the window with everything else in it. Ctrl+Shift+T brings it back. */
  async function closeTab(window: SeenWindow, ctx: ToolContext): Promise<ToolResult> {
    const page = quote(pageTitle(window))
    if (!window.active && !(await focus(window, ctx))) return failure('لم يسمح ويندوز بإظهار نافذة المتصفح.', 'not in front')
    await host.call('input.hotkey', { epoch: ctx.epoch, keys: ['ctrl', 'w'] }, { signal: ctx.signal })
    for (const until = Date.now() + 1500; Date.now() < until && !ctx.signal.aborted; await pause(80, ctx.signal)) {
      if ((await list()).find((w) => w.windowId === window.windowId)?.title !== window.title) return done(`أغلقت صفحة ${page}.`, true, { closed: 1 })
    }
    return done(`طلبت إغلاق صفحة ${page}، ولم ألاحظ أنها أُغلقت.`, false)
  }

  const GOOGLE = /^(?:ال)?(?:جوجل|قوقل|غوغل|كوكل|google)$/
  const EVERYTHING = /^(?:all|everything|كل شي?ء?|كل البرامج|كل التطبيقات|كل النوافذ|الكل)$/i
  /** One question for all of them, then each is asked to close the way a person would do it. What wants to save stays open. */
  async function closeAll(name: string, windows: SeenWindow[], ctx: ToolContext): Promise<ToolResult> {
    const open = windows.filter((w) => w.kind !== 'popup' && w.kind !== 'dialog' && w.title)
    if (!open.length) return done('لا توجد نوافذ مفتوحة.', true)
    const asked = askedToClose.get('all')
    askedToClose.delete('all')
    if (!(asked && Date.now() - asked < 120_000)) {
      askedToClose.set('all', Date.now())
      return { ok: false, verified: true, summary: `${open.length === 1 ? 'نافذة واحدة مفتوحة' : open.length === 2 ? 'نافذتان مفتوحتان' : `${open.length} ${open.length <= 10 ? 'نوافذ' : 'نافذة'} مفتوحة`}. هل أغلقها كلها؟`, error: 'did you mean', data: { meant: name } }
    }
    const left: string[] = []
    for (const w of open) {
      if (ctx.signal.aborted) return failure('توقفت عن التنفيذ.', 'aborted')
      const quit = /^blender/i.test(w.processName) ? await quitBlender?.(w.pid, ctx) : null
      const r = quit ? { closed: quit.ok } : await host.call('windows.close', { epoch: ctx.epoch, windowId: w.windowId }, { signal: ctx.signal }).catch((e: unknown) => { if (ctx.signal.aborted) throw e; return { closed: false } })
      if (!r.closed && !(!('blockedBy' in r && r.blockedBy) && (await goneWithin(w, 3000, ctx)))) left.push(w.title)
    }
    return left.length ? { ...failure(`أغلقت ${open.length - left.length}، وبقي ما يسأل قبل الإغلاق: ${left.slice(0, 4).map((t) => quote(t)).join('، ')}.`, 'blocked'), verified: true } : done('أغلقت كل النوافذ.', true)
  }

  const appClose: ToolSpec<ToolArgs<'app.close'>> = implement('app.close', {
    run: guarded(async ({ name }, ctx) => {
      const windows = await list()
      if (EVERYTHING.test(name.trim())) return closeAll(name, windows, ctx)
      const known = findKnownApp(/^(?:ال)?متصفح$|^(?:web )?browser$/i.test(name.trim()) ? windows.find((w) => isBrowser(w.processName))?.processName ?? name : name)
      const ownBrowser = screen.browser?.pid() ?? null
      // "Close Google" is about a page. Only pages LAMH opened itself may go with it, never the user's whole browser.
      if (!known && !matchWindows(name, windows).some((w) => !isBrowser(w.processName))) {
        const pages = (await screen.browser?.closePages(name)) ?? []
        if (pages.length) return done(`أغلقت ${quote(pages[0]!)}${pages.length > 1 ? ` و${pages.length - 1} غيرها` : ''}.`, true, { closed: pages.length })
      }
      const front = meansFront(name) ? await windowFor(undefined) : null
      if (front && 'refuse' in front) return front.refuse
      const matches = front ? [front.window] : matchWindows(name, windows).filter((w) => w.pid !== ownBrowser)
      if (matches.length === 0) {
        // "سكر يوتيوب": said in Arabic, written in Latin letters on the page.
        const tab = known ? undefined : windows.find((w) => isBrowser(w.processName) && fitsPage(name, w))
        // "سكر الجوجل" with another page in front: then the browser is meant, which many call by that name.
        if (!tab && GOOGLE.test(fold(name)) && windows.some((w) => /^chrome$/i.test(w.processName))) return appClose.run({ name: 'Google Chrome' }, ctx)
        return tab ? closeTab(tab, ctx) : failure(`${quote(known?.name ?? name)} غير مفتوح.`, 'not open')
      }
      const first = matches[0]!
      if (!known && isBrowser(first.processName) && fold(first.processName) !== fold(name)) {
        // "Google Chrome" stands behind the title of every page; only the page itself counts.
        const tab = matches.find((w) => isBrowser(w.processName) && fitsPage(name, w))
        return tab ? closeTab(tab, ctx) : failure(`${quote(name)} ليست الصفحة المفتوحة في متصفحك. إن أردت إغلاق المتصفح كله، فقل اسمه.`, 'not the page in front')
      }
      // The best match decides which program is meant; all of its windows go, those of other programs stay.
      const targets = front || first.kind === 'dialog' && !known ? [first] : matches.filter((w) => w.processName === first.processName && w.kind !== 'dialog')
      const label = known?.name ?? first.title
      if (isBrowser(first.processName)) {
        const tabs = await tabsOf(targets, ctx.signal)
        const asked = askedToClose.get(fold(name))
        askedToClose.delete(fold(name))
        if ((targets.length > 1 || tabs > 1) && !(asked && Date.now() - asked < 120_000)) {
          askedToClose.set(fold(name), Date.now())
          const what = targets.length > 1 ? `${targets.length} نوافذ${tabs > targets.length ? ` و${tabs} تبويب` : ''}` : `${tabs} تبويب`
          return { ok: false, verified: true, summary: `${quote(label)} مفتوح فيه ${what}. هل أغلقه كله؟`, error: 'did you mean', data: { meant: name } }
        }
      }
      if (/^blender(?:\.exe)?$/i.test(first.processName)) {
        const quit = await quitBlender?.(first.pid, ctx)
        if (quit) return quit
      }
      let closed = 0
      for (const w of targets) {
        // Where its close button is.
        if (!w.minimized) await glide(w.bounds.x + w.bounds.width - 24, w.bounds.y + 16, ctx)
        const r = (await host.call('windows.close', { epoch: ctx.epoch, windowId: w.windowId }, { signal: ctx.signal })) as { closed: boolean; blockedBy?: string; open?: boolean }
        // A game saves its world before it goes, which takes longer than the host waits.
        if (r.closed || (!r.blockedBy && !r.open && (await goneWithin(w, 12_000, ctx)))) {
          closed++
          continue
        }
        const why = r.open
          ? `فيه مربع ${quote(r.blockedBy ?? '')} مفتوح. أنهِه أو ألغِه أولاً.`
          : r.blockedBy === 'not responding' ? 'لا يستجيب الآن' : r.blockedBy ? 'يسأل قبل الإغلاق، وغالباً عن حفظ التغييرات. ماذا تريد؟' : 'لم يغلق نافذته بعد'
        return { ok: false, verified: true, summary: `${quote(label)} ${why}`, error: 'blocked', data: { closed, window: w, blockedBy: r.blockedBy ? untrusted('dialog', r.blockedBy) : undefined } }
      }
      return done(`أغلقت ${quote(label)}${closed > 1 ? ` (${closed} نوافذ)` : ''}.`, true, { closed })
    })
  })

  async function goneWithin(w: SeenWindow, ms: number, ctx: ToolContext): Promise<boolean> {
    for (const until = Date.now() + ms; Date.now() < until && !ctx.signal.aborted; await pause(300, ctx.signal)) if (!(await list()).some((k) => k.windowId === w.windowId)) return true
    return false
  }

  async function tabsOf(windows: SeenWindow[], signal: AbortSignal): Promise<number> {
    let tabs = 0
    for (const w of windows.slice(0, 5)) {
      const { elements } = await host.call('ui.find', { windowId: w.windowId, role: 'tabitem', limit: 200 }, { signal }).catch(() => ({ elements: [] as UiNode[] }))
      tabs += Math.max(1, elements.length)
    }
    return tabs
  }

  // ── Windows ──

  const windowFocus = implement('window.focus', {
    run: guarded(async ({ name }, ctx) => {
      const windows = await list()
      const window = windowInUse(name, windows)
      if (!window) {
        const found = meansFront(name) ? await windowFor(undefined) : null
        if (found && 'window' in found) return done(`${quote(found.window.title)} أمامك أصلاً.`, true, { window: found.window })
        return failure(`لا توجد نافذة مفتوحة باسم ${quote(name)}.`, 'not open', { open: untrusted('window titles', windows.map((w) => w.title).filter(Boolean).join('\n')) })
      }
      const focused = await focus(window, ctx)
      if (focused && !window.minimized) await glideTo(window.bounds, ctx)
      return focused ? done(`انتقلت إلى ${quote(window.title)}.`, true, { window }) : failure(`لم يسمح ويندوز بإظهار ${quote(window.title)}.`)
    })
  })

  const windowState = implement('window.state', {
    run: guarded(async ({ name, state }, ctx) => {
      const window = name && !meansFront(name) ? matchWindows(name, await list())[0] : await refreshActive()
      if (!window) return failure(name ? `لا توجد نافذة مفتوحة باسم ${quote(name)}.` : NO_WINDOW, 'not open')
      const { ok } = await host.call('windows.setState', { epoch: ctx.epoch, windowId: window.windowId, state }, { signal: ctx.signal })
      const verb = { minimize: 'صغّرت', maximize: 'كبّرت', restore: 'أرجعت حجم' }[state]
      return ok ? done(`${verb} ${quote(window.title)}.`, true) : failure(`لم تستجب ${quote(window.title)} لتغيير الحجم.`)
    })
  })

  const windowList = implement('window.list', {
    run: guarded(async () => {
      const windows = await list()
      const front = await refreshActive()
      const about = (w: SeenWindow) => (w.kind === 'dialog' ? ' dialog' : w.kind === 'popup' ? ' menu or panel' : '') + (w.minimized ? ' minimised' : '') + (w.blocked ? ' waits for its dialog' : '')
      const text = windows.map((w) => `${w.windowId === front?.windowId ? '* ' : '- '}${w.title || '(no title)'} (${w.processName})${about(w)}`).join('\n')
      const summary = windows.length === 0 ? 'لا توجد نوافذ مفتوحة.' : `النوافذ المفتوحة: ${windows.filter((w) => w.kind !== 'popup').length}${front && front.pid !== ownPid ? `، والنشطة ${quote(front.title)}` : ''}.`
      return done(summary, true, untrusted('window titles', text))
    })
  })

  // ── UI elements ──

  const uiRead = implement('ui.read', {
    run: guarded(async ({ window: name }, ctx) => {
      const found = await windowFor(name)
      if ('refuse' in found) return found.refuse
      const reading = await screen.read(found.window, ctx.signal)
      const { window } = reading
      const count = reading.nodes.length - 1
      const read = found.instead ? `لا توجد نافذة باسم ${quote(name!)}، فقرأت التي أمامك ${quote(window.title)}: ${count} عنصراً.` : `قرأت ${quote(window.title)}: ${count} عنصراً.`
      return done(count > 0 ? read : `فتحت ${quote(window.title)} للقراءة، ولم أجد فيها نصاً ولا أزراراً.`, count > 0, {
        window: { title: window.title, process: window.processName, ...(window.kind === 'dialog' && { dialog: true }) },
        truncated: reading.truncated,
        ...(reading.pixels && { note: 'partly read from the picture: elements with ids like t12 work with ui.act as well' }),
        elements: elementsIn(reading)
      })
    })
  })

  /** The element meant now. One automatic new look when the id is unknown, old, or behind a dialog. */
  async function elementFor(a: ActArgs, signal: AbortSignal): Promise<{ element: Element } | { refuse: ToolResult }> {
    const known = a.elementId ? screen.element(a.elementId) : undefined
    if (known) {
      const now = (await list()).find((w) => w.windowId === known.window.windowId)
      if (now && !now.blocked) return { element: { ...known, window: now } }
    }
    return byLabel(known?.node.name || a.label, a.action, known?.window, signal)
  }

  async function byLabel(label: string, action: string, was: SeenWindow | undefined, signal: AbortSignal): Promise<{ element: Element } | { refuse: ToolResult }> {
    const found = await windowFor(undefined)
    if ('refuse' in found) return found
    const window = was && was.pid !== found.window.pid ? (await list()).find((w) => w.windowId === was.windowId && !w.blocked) ?? found.window : found.window
    let reading = await screen.read(window, signal)
    let hit = findByLabel(label, reading.nodes, action)
    if (!hit.best && !reading.pixels) {
      reading = await screen.read(window, signal, { pixels: 'always' })
      hit = findByLabel(label, reading.nodes, action)
    }
    const element = hit.best && screen.element(hit.best.elementId)
    if (!element) return { refuse: failure(`لم أجد ${quote(label)} في ${quote(window.title)}.`, 'no element with this label; the window as it is now is in data', { elements: elementsIn(reading) }) }
    if (hit.rivals.length) {
      const names = [...new Set([hit.best!, ...hit.rivals].map((n) => n.name))].slice(0, 6)
      return { refuse: failure(`يوجد أكثر من عنصر بهذا الاسم: ${names.map((n) => quote(n)).join('، ')}. أيها تقصد؟`, 'ambiguous label', { choices: names }) }
    }
    return { element }
  }

  const BY_PATTERN = 200
  /** What a field shows now: as the program tells it, otherwise as it is drawn. undefined: neither could be read. */
  async function shownIn({ node, window }: Element, signal: AbortSignal): Promise<string | undefined> {
    const told = node.seen ? undefined : await screen.valueOf(node.elementId, signal)
    if (told) return told
    const b = node.bounds
    const lines = await screen.textIn(window, { x: b.x - 4, y: b.y - 6, width: b.width + 8, height: b.height + 12 }, signal).catch((e) => {
      if (signal.aborted) throw e
      return []
    })
    const own = lines.filter((l) => contains(b, center(l.bounds).x, center(l.bounds).y)).sort((x, y) => x.bounds.x - y.bounds.x)
    return own.length ? own.map((l) => l.text).join(' ') : told
  }

  /** As a person does it: into the field, the old value selected, the new one typed, out with Tab, and a look at the result. */
  async function fill(element: Element, value: string, ctx: ToolContext): Promise<ToolResult> {
    const { node, window } = element
    const label = quote(node.name || 'الحقل')
    if (isProtectedName(node.name, isBrowser(window.processName))) return hostFailure(new HostError(HOST_EXTRA_ERRORS.protectedField, 'protected field'))
    const text = wordingFor(value, node)
    // Pages move on their own terms when a field loses the focus, and Enter often has to follow there.
    const leave = !isBrowser(window.processName) && !/search|بحث|ابحث/i.test(node.name)
    const windows = new Set((await list()).map((w) => w.windowId))
    const key = (...keys: string[]) => host.call('input.hotkey', { epoch: ctx.epoch, keys }, { signal: ctx.signal })
    let shown: string | undefined
    let opened: SeenWindow | undefined
    for (const way of ['line', 'all'] as const) {
      pointer(node.bounds, 'type')
      await screen.click(window, center(node.bounds), { epoch: ctx.epoch, signal: ctx.signal, count: way === 'line' ? 1 : 2 })
      await pause(60, ctx.signal)
      if (way === 'line') {
        // Old programs do not know Ctrl+A.
        await key('end')
        await key('shift', 'home')
      } else await key('ctrl', 'a')
      if (!text) await key('delete')
      if (text || leave) await host.call('input.type', { epoch: ctx.epoch, text: text + (leave ? '\t' : '') }, { signal: ctx.signal })
      for (let i = 0; i < 4 && !ctx.signal.aborted; i++) {
        await pause(120, ctx.signal)
        opened = (await list()).find((w) => !windows.has(w.windowId) && w.pid === window.pid && w.kind === 'dialog')
        if (opened) break
        shown = await shownIn(element, ctx.signal)
        if (shown !== undefined && sameValue(text, shown)) break
      }
      if (ctx.signal.aborted) return failure('توقفت عن التنفيذ.', 'aborted')
      if (opened || shown === undefined || sameValue(text, shown)) break
    }
    pointer(node.bounds, 'done')
    if (opened) return { ...failure(`كتبت ${quote(text)} في ${label}، فظهر مربع ${quote(opened.title)}.`, 'the program answered with a dialog', { elements: elementsIn(await screen.read(opened, ctx.signal)) }), verified: true }
    if (shown === undefined) return text ? done(`كتبت ${quote(text)} في ${label}، ولم أستطع قراءة الحقل للتأكد.`, false, { typed: text }) : done(`فضّيت ${label}.`, true)
    if (sameValue(text, shown)) return done(text ? `${label} صار ${quote(shown)}.` : `فضّيت ${label}.`, true, { value: shown, ...(text !== value && { typed: text }) })
    return { ...failure(`كتبت ${quote(text)} في ${label}، لكن الحقل يعرض ${quote(shown)}.`, 'the field shows another value', { value: untrusted('field', shown) }), verified: true }
  }

  const uiAct = implement('ui.act', {
    assess: (a) => ledger.record('ui.act', a, assessElement(a)),
    run: guarded(async (a, ctx) => {
      if (a.action === 'setValue' && a.value === undefined) return failure('ماذا أكتب في الحقل؟', 'value is required')
      const found = await elementFor(a, ctx.signal)
      if ('refuse' in found) return found.refuse
      let { element } = found
      for (let renewed = false; ; renewed = true) {
        const { node, window } = element
        if (window.pid === ownPid) return failure(OWN_WINDOW)
        if (windowKind(window) === 'secrets') return failure(SECRET_WINDOW)
        if (ledger.isNewDanger('ui.act', a, assessElement(a, element))) return failure(NEEDS_APPROVAL, 'needs approval')
        if (!node.enabled) return { ...failure(`${quote(node.name || a.label)} غير مفعّل الآن.`, 'the element is disabled'), verified: true }
        try {
          return await use(element, a, ctx)
        } catch (e) {
          // The window was drawn anew since it was read: look once more for the same words.
          if (renewed || ctx.signal.aborted || !(e instanceof HostError) || e.code !== HOST_ERRORS.notFound) throw e
          const again = await byLabel(node.name || a.label, a.action, window, ctx.signal)
          if ('refuse' in again) return again.refuse
          element = again.element
        }
      }
    })
  })

  // ── The dialog in front ──

  /** The number a classic dialog gives its button, and what it is called when it has none. */
  const ANSWERS: Record<ActAnswer, { ids: number[]; names: RegExp }> = {
    ok: { ids: [1], names: /^(?:ok|okay|موافق|حسنا)$/ }, cancel: { ids: [2], names: /^(?:cancel|الغاء|الغاء الامر)$/ }, yes: { ids: [6], names: /^(?:yes|نعم)$/ }, no: { ids: [7], names: /^(?:no|لا)$/ },
    save: { ids: [], names: /^(?:save|save and close|save changes|حفظ|نعم|yes|save all)$/ }, dont_save: { ids: [], names: /^(?:don ?t save|discard|discard changes|close without saving|عدم الحفظ|لا تحفظ|بدون حفظ|تجاهل|no|لا)$/ },
    apply: { ids: [], names: /^(?:apply|تطبيق)$/ }, next: { ids: [12324], names: /^(?:next|التالي)$/ }, close: { ids: [8], names: /^(?:close|اغلاق)$/ }
  }
  const caption = (s: string) => fold(s.replace(/&(?=\S)/g, '').replace(/[’'`]/g, ' ').replace(/[.…<>:]/g, ' ')).replace(/\s+/g, ' ').trim()

  const uiAnswer = implement('ui.answer', {
    run: guarded(async ({ answer, ifAsked, sure }, ctx) => {
      const windows = await list()
      const front = await refreshActive()
      const own = front && front.pid !== ownPid ? front : windows.find((w) => !w.minimized && w.kind !== 'popup')
      // A dialog may lie beside the window it belongs to, and the click of a moment ago may have gone to that window.
      const window = windows.find((w) => w.kind === 'dialog' && (w.windowId === own?.windowId || w.owner === own?.windowId || w.pid === own?.pid)) ?? windows.find((w) => w.windowId === own?.windowId)
      const nothing = (): ToolResult => (ifAsked ? { ok: true, verified: true, summary: '' } : { ...failure('لا يوجد أمامي مربع ينتظر جواباً.', 'no dialog is open'), verified: true })
      if (!window) return nothing()
      if (windowKind(window) === 'secrets') return failure(SECRET_WINDOW)
      if (ifAsked && window.kind !== 'dialog') return nothing()
      const { ids, names } = ANSWERS[answer]
      const pressed = async (at: Rect, label: string, texts: string[]): Promise<ToolResult> => {
        const danger = stricter(assessLabel(label), answer === 'ok' || answer === 'yes' ? texts.map((t) => assessLabel(t)).find(Boolean) ?? null : null)
        // The words "do not save" were said; what an OK would do is not always known to the one who says it.
        if (danger && !sure && answer !== 'dont_save' && answer !== 'save') {
          return { ok: false, verified: true, summary: `المربع يقول: ${quote((texts.join(' ') || label).slice(0, 160))}. هل أوافق؟`, error: 'did you mean', data: { meant: answer, again: { answer, sure: true } } }
        }
        pointer(at, 'click')
        await screen.click(window, center(at), { epoch: ctx.epoch, signal: ctx.signal })
        pointer(at, 'done')
        for (const until = Date.now() + 1500; Date.now() < until && !ctx.signal.aborted; await pause(60, ctx.signal)) {
          const now = (await list()).find((w) => w.windowId === window.windowId)
          if (!now || (window.kind === 'dialog' ? false : now.title !== window.title)) return done(`ضغطت ${quote(label)}.`, true)
        }
        return done(`ضغطت ${quote(label)}، وما زالت النافذة مفتوحة.`, window.kind !== 'dialog')
      }
      // Classic dialogs tell everything at once.
      const { parts = [] } = await host.call('windows.parts', { windowId: window.windowId }, { signal: ctx.signal }).catch((e: unknown) => { if (ctx.signal.aborted) throw e; return { parts: [] } })
      const buttons = parts.filter((p) => /button/i.test(p.class) && p.enabled && p.bounds.width > 0)
      const texts = parts.filter((p) => /^static$/i.test(p.class) && p.text.trim()).map((p) => p.text.trim())
      const classic = buttons.find((p) => names.test(caption(p.text))) ?? (window.kind === 'dialog' ? buttons.find((p) => ids.includes(p.id)) : undefined)
      if (classic) return pressed(classic.bounds, classic.text.replace(/&/g, '') || answer, texts)
      const reading = await screen.read(window, ctx.signal, { maxNodes: 300 })
      const find = (r: Reading) => r.nodes.find((n) => n.enabled && names.test(caption(n.name)) && (n.seen || n.actions.includes('invoke')) && n.bounds.width > 0)
      const node = find(reading) ?? (reading.pixels ? undefined : find(await screen.read(window, ctx.signal, { pixels: 'always' })))
      if (node) return pressed(node.bounds, node.name, window.kind === 'dialog' ? reading.nodes.filter((n) => n.role === 'text').map((n) => n.name) : [])
      return window.kind === 'dialog' ? { ...failure(`لا أرى هذا الزر في ${quote(window.title)}.`, 'no such button', { elements: elementsIn(reading) }), verified: true } : nothing()
    })
  })

  async function use({ node, window, at }: Element, a: ActArgs, ctx: ToolContext): Promise<ToolResult> {
    const label = quote(node.name || a.label)
    const long = /[\r\n]/.test(a.value ?? '') || (a.value ?? '').length > BY_PATTERN || node.role === 'document' || node.role === 'combobox'
    if (a.action === 'setValue' && (node.seen || !long || !node.actions.includes('setValue'))) return fill({ node, window, at }, a.value!, ctx)
    const byMouse = async () => {
      pointer(node.bounds, 'click')
      await screen.click(window, center(node.bounds), { epoch: ctx.epoch, signal: ctx.signal })
      pointer(node.bounds, 'done')
    }
    if (node.seen) return observed(byMouse, `ضغطت ${label}`, ctx.signal)
    await glideTo(node.bounds, ctx)
    const act = async () => {
      pointer(node.bounds, a.action === 'setValue' ? 'type' : 'click')
      const result = await host.call('ui.act', { epoch: ctx.epoch, elementId: node.elementId, action: a.action as 'invoke', ...(a.value !== undefined && { value: a.value }) }, { signal: ctx.signal })
      pointer(node.bounds, 'done')
      return result as typeof result & { opened?: boolean }
    }
    if (a.action === 'invoke') return observed(act, `ضغطت ${label}`, ctx.signal)
    const { ok, opened } = await act()
    if (opened) return done(`استخدمت ${label}، وفُتحت نافذة جديدة.`, true, (await aftermath({ changed: true }, null, ctx.signal))?.data)
    if (!ok) return failure(`لم يتغيّر ${label} كما طُلب.`, `${a.action} was sent but the state read back is different`)
    const sentence = { toggle: `بدّلت ${label}.`, setValue: `كتبت القيمة في ${label}.`, select: `اخترت ${label}.`, expand: `فتحت ${label}.`, focus: `انتقلت إلى ${label}.` }
    return done(sentence[a.action as keyof typeof sentence], true, a.action === 'expand' || a.action === 'select' ? (await aftermath({ changed: true }, screen.last, ctx.signal))?.data : undefined)
  }
  screen.act = uiAct

  // ── Mouse and keyboard ──

  const inputClick = implement('input.click', {
    assess: (a) => ledger.record('input.click', a, stricter(assessNames(namesAt(a.x, a.y)), assessLabel(a.label)) ?? assessWindow(active)),
    run: guarded(async (a, ctx) => {
      // z-order: the first window containing the point is the one that receives the click.
      const under = (await screen.list()).find((w) => !w.minimized && contains(w.bounds, a.x, a.y))
      if (under?.pid === ownPid) return failure(OWN_WINDOW)
      if (under && windowKind(under) === 'secrets') return failure(SECRET_WINDOW)
      let names: { name: string; role?: string }[] = []
      if (under) {
        await screen.read(under, ctx.signal).catch((e) => {
          if (ctx.signal.aborted) throw e
        })
        names = namesAt(a.x, a.y)
      }
      const fresh = stricter(assessNames(names), assessLabel(a.label)) ?? assessWindow(under ?? null)
      if (ledger.isNewDanger('input.click', a, fresh)) return failure(NEEDS_APPROVAL, 'needs approval', { under: names[0] ? untrusted('screen', names[0].name) : undefined })
      return observed(async () => {
        bus.emit('pointer', { x: a.x, y: a.y, action: 'click' })
        await host.call('input.click', { epoch: ctx.epoch, x: a.x, y: a.y, button: a.button ?? 'left', count: a.count ?? 1 }, { signal: ctx.signal })
        bus.emit('pointer', { x: a.x, y: a.y, action: 'done' })
      }, `نقرت ${quote(names[0]?.name || a.label)}`, ctx.signal)
    })
  })

  const focusedElement = async (signal: AbortSignal) => (await host.call('ui.find', { role: 'focused' }, { signal }).catch(() => ({ elements: [] as UiNode[] }))).elements[0]
  /** Code editors carry a terminal inside; only the focused element gives it away. */
  const inEmbeddedTerminal = (n: UiNode | undefined) => !!n && /(^|\s)(terminal|الوحده الطرفيه|طرفيه)/.test(fold(n.name))
  const comparable = (s: string) => s.replace(/\r\n?/g, '\n')

  const inputType = implement('input.type', {
    assess: (a) => ledger.record('input.type', a, assessTyping(a.text, active)),
    run: guarded(async (a, ctx) => {
      const t = await target()
      if ('refuse' in t) return t.refuse
      const field = await focusedElement(ctx.signal)
      const fresh = assessTyping(a.text, t.window) ?? (inEmbeddedTerminal(field) ? assessTyping(a.text, { processName: 'windowsterminal', title: '' }) : null)
      if (ledger.isNewDanger('input.type', a, fresh)) return failure(NEEDS_APPROVAL, 'needs approval')
      if (field) await glideTo(field.bounds, ctx)
      if (field) pointer(field.bounds, 'type')
      const { typed } = await host.call('input.type', { epoch: ctx.epoch, text: a.text }, { signal: ctx.signal })
      const wanted = comparable(a.text)
      const count = (value: string | undefined) => comparable(value ?? '').split(wanted).length - 1
      const had = count(field?.value)
      let verified = false
      for (let i = 0; i < 6 && !verified && wanted.trim() && !ctx.signal.aborted; i++) {
        await pause(120, ctx.signal)
        verified = count((await focusedElement(ctx.signal))?.value) > had
      }
      if (field) pointer(field.bounds, 'done')
      return done(verified ? 'كتبت النص.' : `أرسلت النص (${typed} حرفاً)، لكن البرنامج لا يتيح لي قراءته للتأكد.`, verified, { typed, window: t.window.title })
    })
  })

  const inputHotkey = implement('input.hotkey', {
    assess: (a) => ledger.record('input.hotkey', a, assessHotkey(a.keys, active)),
    run: guarded(async (a, ctx) => {
      const useless = shortcutOfWindows(a.keys)
      if (useless) return { ...failure(useless, 'Windows accepts this shortcut from the keyboard only'), verified: true }
      // The Windows key opens system surfaces and works from any window; everything else goes to the active one.
      const system = a.keys.some((k) => /^(win|windows|meta|super|volumeup|volumedown|volumemute|mute)$/i.test(k))
      const t = await target()
      if ('refuse' in t && !system) return t.refuse
      const window = 'window' in t ? t.window : active
      const presses = /^(enter|return|space|spacebar)$/i.test(a.keys.at(-1) ?? '') && a.keys.length === 1
      const field = 'window' in t ? await focusedElement(ctx.signal) : undefined
      const fresh =
        assessHotkey(a.keys, window) ??
        (inEmbeddedTerminal(field) ? assessHotkey(a.keys, { processName: 'windowsterminal', title: '' }) : null) ??
        // Enter on a focused "Delete" button is a click on it.
        (presses && field && field.actions.includes('invoke') ? assessLabel(field.name, field.role) : null)
      if (ledger.isNewDanger('input.hotkey', a, fresh)) return failure(NEEDS_APPROVAL, 'needs approval')
      return observed(
        () => (async () => {
          // Only what is meant to be repeated is: the volume in steps, the same arrow a few times.
          for (let i = 0; i < (a.times ?? 1) && !ctx.signal.aborted; i++) await host.call('input.hotkey', { epoch: ctx.epoch, keys: a.keys, ...(i && { fast: true }) }, { signal: ctx.signal })
        })().catch((e: unknown) => {
          const unknown = e instanceof HostError ? /^unknown key '(.*)'$/.exec(e.message) : null
          throw unknown ? new HostError(HOST_EXTRA_ERRORS.unknownKey, e instanceof Error ? e.message : '') : e
        }),
        `ضغطت ${a.keys.join('+')}`, ctx.signal, 1000
      )
    })
  })

  const inputScroll = implement('input.scroll', {
    run: guarded(async ({ amount }, ctx) => {
      const t = await target()
      if ('refuse' in t) return t.refuse
      const look = async () => (await host.call('screen.capture', { windowId: t.window.windowId, maxWidth: 64, quality: 10 }, { signal: ctx.signal })).hash
      const before = await look()
      // The wheel goes to whatever is under the cursor, so the cursor only moves when it is somewhere else.
      const cursor = await host.call('input.cursor', {})
      const at = contains(t.window.bounds, cursor.x, cursor.y) ? cursor : center(t.window.bounds)
      await host.call('input.scroll', { epoch: ctx.epoch, ...at, dy: amount }, { signal: ctx.signal })
      await pause(250, ctx.signal)
      const moved = (await look()) !== before
      return done(moved ? (amount > 0 ? 'نزلت في الصفحة.' : 'صعدت في الصفحة.') : 'مرّرت، لكن الصفحة لم تتحرك. ربما وصلت إلى آخرها.', moved)
    })
  })

  // ── Vision ──

  const screenLook = implement('screen.look', {
    run: guarded(async ({ target: what = 'active', ocr = true }, ctx) => {
      const window = await refreshActive()
      const windows = await screen.list()
      const visibleSecrets = windows.find((w) => !w.minimized && windowKind(w) === 'secrets')
      const behind = windows.find((w) => w.pid !== ownPid && !w.minimized && w.kind !== 'popup')
      const front = window?.pid === ownPid ? behind : window
      const single = what === 'active' && front && !front.minimized ? front : null
      if (single ? windowKind(single) === 'secrets' : visibleSecrets) return failure(SECRET_WINDOW)
      const where = single ? { windowId: single.windowId } : {}
      const [shot, text] = await Promise.all([
        host.call('screen.capture', { ...where, maxWidth: 1600 }, { signal: ctx.signal }),
        ocr ? host.call('screen.ocr', where, { signal: ctx.signal }) : null
      ])
      bus.emit('screen', { dataUrl: shot.dataUrl, width: shot.width, height: shot.height, at: Date.now() })
      if (text) seenText = { lines: text.lines, at: Date.now() }
      const source = single ? `window: ${single.title}` : 'screen'
      return {
        ...done(single ? `نظرت إلى ${quote(single.title)}.` : 'نظرت إلى الشاشة.', true, {
          // screen point = origin + image point / scale
          image: { width: shot.width, height: shot.height, scale: shot.scale, origin: shot.origin },
          text: text ? untrusted(source, text.lines.map((l) => `${l.text} @${center(l.bounds).x},${center(l.bounds).y}`).join('\n')) : undefined
        }),
        image: shot.dataUrl
      }
    })
  })

  return [appOpen, appClose, windowFocus, windowState, windowList, uiRead, uiAct, uiAnswer, inputClick, inputType, inputHotkey, inputScroll, screenLook]
}
