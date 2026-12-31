/** Applications, windows, UI elements, mouse, keyboard and screen: everything that goes through NexoraHost. */
import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import type { Bus, HostClient, Rect, ToolContext, ToolResult, ToolSpec, UiNode, WindowInfo } from '@shared/contracts'
import { implement } from '@shared/tool-catalog'
import { chooseApp, findKnownApp, matchWindows, searchQueries, windowBelongsTo } from '../host/apps'
import { type Assessment, assessDialogAnswer, assessHotkey, assessLabel, assessTyping, assessWindow, createRiskLedger, runsItsFiles, stricter, windowKind } from '../host/danger'
import { failure, hostFailure } from '../host/errors'
import { fold, quote, untrusted } from '../host/text'
import { assessOpening, createPathGuard, defaultRoots, type FileRoots } from '../host/paths'

export interface WindowsToolOptions {
  host: HostClient
  bus: Bus
  /** NEXORA's own process: its windows, where approvals are clicked, are out of the assistant's reach. */
  ownPid?: number
  /** The same folders createFileTools gets; judges the file app.open is asked to open. */
  roots?: FileRoots
  /** How long a starting application may take to show a window. */
  launchTimeoutMs?: number
}

interface KnownNode { name: string; role: string; bounds: Rect; window: WindowInfo; at: number }

const done = (summary: string, verified: boolean, data?: unknown): ToolResult => ({ ok: true, verified, summary, ...(data !== undefined && { data }) })
const NEEDS_APPROVAL = 'هذه الخطوة صارت حساسة بعد ما تغيّر الذي على الشاشة، فلم أنفذها. أحتاج موافقتك عليها أولاً.'
const NO_WINDOW = 'لا توجد نافذة نشطة أتعامل معها.'
const OWN_WINDOW = 'نافذة LAMH نفسها هي النشطة. انتقل إلى البرنامج المطلوب أولاً.'
const SECRET_WINDOW = 'هذه نافذة كلمات مرور، ولا أقرأها ولا ألمسها.'

const flat = (n: UiNode): UiNode[] => [n, ...(n.children ?? []).flatMap(flat)]
const center = (r: Rect) => ({ x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) })
const contains = (r: Rect, x: number, y: number) => x >= r.x && y >= r.y && x < r.x + r.width && y < r.y + r.height

/** One line per element: the model needs ids, roles, names, values and a point to click, not JSON punctuation. */
export function renderTree(root: UiNode): string {
  const lines: string[] = []
  const walk = (n: UiNode, depth: number) => {
    const c = center(n.bounds)
    const text = (s: string) => JSON.stringify(s.length > 200 ? `${s.slice(0, 200)}…` : s)
    const actions = n.actions.length ? ` [${n.actions.join(',')}]` : ''
    lines.push(`${'  '.repeat(Math.min(depth, 12))}${n.elementId} ${n.role} ${text(n.name)}${n.value ? ` = ${text(n.value)}` : ''}${actions}${n.enabled ? '' : ' disabled'} @${c.x},${c.y}`)
    for (const child of n.children ?? []) walk(child, depth + 1)
  }
  walk(root, 0)
  return lines.join('\n')
}

export function createWindowsTools({ host, bus, ownPid = process.pid, roots, launchTimeoutMs = 45_000 }: WindowsToolOptions): ToolSpec[] {
  const guard = createPathGuard(roots ?? defaultRoots())
  const ledger = createRiskLedger()
  const nodes = new Map<string, KnownNode>()
  let seenText: { lines: { text: string; bounds: Rect }[]; at: number } = { lines: [], at: 0 }

  // assess() is synchronous, so the active window is followed here instead of being asked for.
  let active: WindowInfo | null = null
  host.onNotification((n) => {
    if (n.method === 'event.windowChanged') active = n.params.window
  })
  const refreshActive = async () => (active = (await host.call('windows.active', {})).window)
  if (host.connected) refreshActive().catch(() => undefined)

  const list = async () => (await host.call('windows.list', {})).windows.filter((w) => w.pid !== ownPid)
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

  async function read(window: WindowInfo, signal: AbortSignal, maxNodes = 400) {
    const tree = await host.call('ui.tree', { windowId: window.windowId, maxNodes }, { signal })
    const at = Date.now()
    if (nodes.size > 10_000) nodes.clear()
    const all = flat(tree.root)
    for (const n of all) nodes.set(n.elementId, { name: n.name, role: n.role, bounds: n.bounds, window, at })
    return { ...tree, all }
  }

  /** Something a person would notice: another active window, or different elements in it. */
  async function snapshot(signal: AbortSignal): Promise<string> {
    const window = await refreshActive()
    if (!window) return 'none'
    try {
      const { all } = await read(window, signal, 200)
      return `${window.windowId}|${window.title}|${all.map((n) => `${n.elementId}${n.name}${n.value ?? ''}${n.enabled}`).join('|')}`
    } catch (e) {
      if (signal.aborted) throw e
      return `${window.windowId}|${window.title}` // No accessible content: the window itself still tells something.
    }
  }

  async function changedSince(before: string, signal: AbortSignal, withinMs = 1500): Promise<boolean> {
    for (const until = Date.now() + withinMs; Date.now() < until && !signal.aborted; ) {
      await pause(150, signal)
      if ((await snapshot(signal)) !== before) return true
    }
    return false
  }

  const focus = async (w: WindowInfo, ctx: ToolContext) => (await host.call('windows.focus', { epoch: ctx.epoch, windowId: w.windowId }, { signal: ctx.signal })).focused

  const guarded =
    <A>(run: (args: A, ctx: ToolContext) => Promise<ToolResult>) =>
    (args: A, ctx: ToolContext) =>
      run(args, ctx).catch(hostFailure)

  /** The names of what is under a point: accessible elements first, recognised text otherwise. */
  function namesAt(x: number, y: number, maxAgeMs = 60_000): { name: string; role?: string }[] {
    const now = Date.now()
    const hits = [...nodes.values()].filter((n) => now - n.at < maxAgeMs && n.name && contains(n.bounds, x, y)).sort((a, b) => a.bounds.width * a.bounds.height - b.bounds.width * b.bounds.height)
    const texts = now - seenText.at < maxAgeMs ? seenText.lines.filter((l) => contains(l.bounds, x, y)).map((l) => ({ name: l.text })) : []
    return [...hits.slice(0, 3).filter((n) => n.role !== 'window' && n.role !== 'document' && n.role !== 'pane'), ...texts]
  }

  const assessNames = (names: { name: string; role?: string }[]) => names.reduce<Assessment | null>((found, n) => found ?? assessLabel(n.name, n.role), null)

  function assessElement(a: { elementId: string; action: string; value?: string; label: string }): Assessment | null {
    if (a.action === 'focus' || a.action === 'expand') return null
    const node = nodes.get(a.elementId)
    if (a.action === 'setValue') return assessTyping(a.value ?? '', node?.window ?? active)
    const siblings = node ? [...nodes.values()].filter((n) => n.window.windowId === node.window.windowId && n.at === node.at).map((n) => n.name) : []
    return (
      stricter(node ? assessLabel(node.name, node.role) ?? assessDialogAnswer(node.name, siblings) : null, assessLabel(a.label)) ??
      assessWindow(node?.window ?? null)
    )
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
      const known = findKnownApp(name)
      const label = known?.name ?? name.trim()
      let filePath: string | undefined
      if (file) {
        const check = guard.check(file, 'open')
        if ('refuse' in check) return failure(check.refuse)
        if (!existsSync(check.path)) return failure(`الملف ${quote(basename(check.path))} غير موجود.`, 'file not found')
        filePath = check.path
      }
      const before = await list()
      const open = matchWindows(name, before)
      if (open[0] && !filePath) {
        const focused = await focus(open[0], ctx)
        return focused ? done(`${quote(label)} مفتوح أصلاً، ونقلتك إليه.`, true, { window: open[0] }) : failure(`${quote(label)} مفتوح، لكن ويندوز لم يسمح بإظهاره.`)
      }
      const searches = await Promise.all(searchQueries(name, known).map((query) => host.call('apps.search', { query, limit: 25 }, { signal: ctx.signal })))
      const choice = chooseApp(name, known, searches.flatMap((s) => s.apps))
      if (choice.kind === 'none') {
        const similar = choice.similar.map((s) => s.name)
        return failure(`لم أجد ${quote(label)} مثبتاً على هذا الجهاز.${similar.length ? ` الأقرب: ${similar.join('، ')}.` : ''}`, 'not installed', { similar })
      }
      if (choice.kind === 'many') return failure(`عندك أكثر من برنامج بهذا الاسم: ${choice.apps.map((a) => a.name).join('، ')}. أيها تقصد؟`, 'ambiguous', { choices: choice.apps.map((a) => a.name) })

      const { app } = choice
      const { pid } = await host.call('apps.launch', { epoch: ctx.epoch, appId: app.appId, ...(filePath && { args: [filePath] }) }, { signal: ctx.signal })
      const old = new Set(before.map((w) => w.windowId))
      const title = fold(app.name)
      for (const until = Date.now() + launchTimeoutMs; Date.now() < until && !ctx.signal.aborted; await pause(200, ctx.signal)) {
        const now = await list()
        const mine = (w: WindowInfo) => w.pid === pid || windowBelongsTo(w, known, app) || fold(w.title).includes(title)
        // With a file, an application may show it in the window it already had.
        const window = now.find((w) => !old.has(w.windowId) && mine(w)) ?? (filePath ? now.find((w) => mine(w) && fold(w.title).includes(fold(basename(filePath!).replace(/\.[^.]+$/, '')))) : undefined)
        if (!window) continue
        const focused = window.active || (await focus(window, ctx).catch(() => false))
        if (focused) await glideTo(window.bounds, ctx)
        return done(filePath ? `فتحت الملف في ${quote(app.name)}.` : `فتحت ${quote(app.name)}.`, true, { window, focused, app: app.name, version: app.version ?? undefined })
      }
      if (ctx.signal.aborted) return failure('توقفت عن التنفيذ.', 'aborted')
      return done(`شغّلت ${quote(app.name)}، لكن نافذته لم تظهر حتى الآن.`, false, { pid })
    })
  })

  const appClose = implement('app.close', {
    run: guarded(async ({ name }, ctx) => {
      const known = findKnownApp(name)
      const matches = matchWindows(name, await list())
      if (matches.length === 0) return failure(`${quote(known?.name ?? name)} غير مفتوح.`, 'not open')
      // The best match decides which program is meant; all of its windows go, those of other programs stay.
      const targets = matches.filter((w) => w.processName === matches[0]!.processName)
      let closed = 0
      for (const w of targets) {
        // Where its close button is.
        if (!w.minimized) await glide(w.bounds.x + w.bounds.width - 24, w.bounds.y + 16, ctx)
        const r = await host.call('windows.close', { epoch: ctx.epoch, windowId: w.windowId }, { signal: ctx.signal })
        if (r.closed) {
          closed++
          continue
        }
        const why = r.blockedBy === 'not responding' ? 'لا يستجيب الآن' : r.blockedBy ? 'يسأل قبل الإغلاق، وغالباً عن حفظ التغييرات. ماذا تريد؟' : 'لم يغلق نافذته بعد'
        return { ok: false, verified: true, summary: `${quote(known?.name ?? w.title)} ${why}`, error: 'blocked', data: { closed, window: w, blockedBy: r.blockedBy ? untrusted('dialog', r.blockedBy) : undefined } }
      }
      return done(`أغلقت ${quote(known?.name ?? targets[0]!.title)}${closed > 1 ? ` (${closed} نوافذ)` : ''}.`, true, { closed })
    })
  })

  // ── Windows ──

  const windowFocus = implement('window.focus', {
    run: guarded(async ({ name }, ctx) => {
      const window = matchWindows(name, await list())[0]
      if (!window) return failure(`لا توجد نافذة مفتوحة باسم ${quote(name)}.`, 'not open')
      const focused = await focus(window, ctx)
      if (focused && !window.minimized) await glideTo(window.bounds, ctx)
      return focused ? done(`انتقلت إلى ${quote(window.title)}.`, true, { window }) : failure(`لم يسمح ويندوز بإظهار ${quote(window.title)}.`)
    })
  })

  const windowState = implement('window.state', {
    run: guarded(async ({ name, state }, ctx) => {
      const window = name ? matchWindows(name, await list())[0] : await refreshActive()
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
      const text = windows.map((w) => `${w.windowId === front?.windowId ? '* ' : '- '}${w.title} (${w.processName})${w.minimized ? ' minimised' : ''}`).join('\n')
      const summary = windows.length === 0 ? 'لا توجد نوافذ مفتوحة.' : `النوافذ المفتوحة: ${windows.length}${front && front.pid !== ownPid ? `، والنشطة ${quote(front.title)}` : ''}.`
      return done(summary, true, untrusted('window titles', text))
    })
  })

  // ── UI elements ──

  const uiRead = implement('ui.read', {
    run: guarded(async ({ window: name }, ctx) => {
      let window: WindowInfo | undefined
      if (name) {
        window = matchWindows(name, await list())[0]
        if (!window) return failure(`لا توجد نافذة مفتوحة باسم ${quote(name)}.`, 'not open')
        if (windowKind(window) === 'secrets') return failure(SECRET_WINDOW)
      } else {
        const t = await target()
        if ('refuse' in t) return t.refuse
        window = t.window
      }
      const { root, truncated, all } = await read(window, ctx.signal)
      return done(`قرأت ${quote(window.title)}: ${all.length} عنصراً.`, true, {
        window: { title: window.title, process: window.processName },
        truncated,
        elements: untrusted(`window: ${window.title}`, renderTree(root))
      })
    })
  })

  const uiAct = implement('ui.act', {
    assess: (a) => ledger.record('ui.act', a, assessElement(a)),
    run: guarded(async (a, ctx) => {
      const node = nodes.get(a.elementId)
      if (!node) return failure('لا أعرف هذا العنصر. أحتاج أقرأ النافذة أولاً.', 'unknown elementId: call ui.read first')
      if (node.window.pid === ownPid) return failure(OWN_WINDOW)
      if (ledger.isNewDanger('ui.act', a, assessElement(a))) return failure(NEEDS_APPROVAL, 'needs approval')
      const label = quote(node.name || a.label)
      const observing = a.action === 'invoke'
      const before = observing ? await snapshot(ctx.signal) : ''
      await glideTo(node.bounds, ctx)
      pointer(node.bounds, a.action === 'setValue' ? 'type' : 'click')
      const { ok } = await host.call('ui.act', { epoch: ctx.epoch, elementId: a.elementId, action: a.action, ...(a.value !== undefined && { value: a.value }) }, { signal: ctx.signal })
      if (observing) {
        const changed = await changedSince(before, ctx.signal)
        pointer(node.bounds, 'done')
        return done(changed ? `ضغطت ${label}.` : `ضغطت ${label}، ولم ألاحظ تغيّراً على الشاشة.`, changed)
      }
      pointer(node.bounds, 'done')
      if (!ok) return failure(`لم يتغيّر ${label} كما طُلب.`, `${a.action} was sent but the state read back is different`)
      const sentence = { toggle: `بدّلت ${label}.`, setValue: `كتبت القيمة في ${label}.`, select: `اخترت ${label}.`, expand: `فتحت ${label}.`, focus: `انتقلت إلى ${label}.` }
      return done(sentence[a.action as keyof typeof sentence], true)
    })
  })

  // ── Mouse and keyboard ──

  const inputClick = implement('input.click', {
    assess: (a) => ledger.record('input.click', a, stricter(assessNames(namesAt(a.x, a.y)), assessLabel(a.label)) ?? assessWindow(active)),
    run: guarded(async (a, ctx) => {
      // z-order: the first window containing the point is the one that receives the click.
      const under = (await host.call('windows.list', {})).windows.find((w) => !w.minimized && contains(w.bounds, a.x, a.y))
      if (under?.pid === ownPid) return failure(OWN_WINDOW)
      if (under && windowKind(under) === 'secrets') return failure(SECRET_WINDOW)
      let names: { name: string; role?: string }[] = []
      if (under) {
        await read(under, ctx.signal).catch((e) => {
          if (ctx.signal.aborted) throw e
        })
        names = namesAt(a.x, a.y)
      }
      const fresh = stricter(assessNames(names), assessLabel(a.label)) ?? assessWindow(under ?? null)
      if (ledger.isNewDanger('input.click', a, fresh)) return failure(NEEDS_APPROVAL, 'needs approval', { under: names[0] ? untrusted('screen', names[0].name) : undefined })
      const before = await snapshot(ctx.signal)
      bus.emit('pointer', { x: a.x, y: a.y, action: 'click' })
      await host.call('input.click', { epoch: ctx.epoch, x: a.x, y: a.y, button: a.button ?? 'left', count: a.count ?? 1 }, { signal: ctx.signal })
      const changed = await changedSince(before, ctx.signal)
      bus.emit('pointer', { x: a.x, y: a.y, action: 'done' })
      const label = quote(names[0]?.name || a.label)
      return done(changed ? `نقرت ${label}.` : `نقرت ${label}، ولم ألاحظ تغيّراً على الشاشة.`, changed)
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
      // The Windows key opens system surfaces and works from any window; everything else goes to the active one.
      const system = a.keys.some((k) => /^(win|windows|meta|super)$/i.test(k))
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
      const before = await snapshot(ctx.signal)
      await host.call('input.hotkey', { epoch: ctx.epoch, keys: a.keys }, { signal: ctx.signal })
      const changed = await changedSince(before, ctx.signal, 1000)
      const combo = a.keys.join('+')
      return done(changed ? `ضغطت ${combo}.` : `ضغطت ${combo}، ولم ألاحظ تغيّراً على الشاشة.`, changed)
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
      const front = await refreshActive()
      const windows = (await host.call('windows.list', {})).windows
      const visibleSecrets = windows.find((w) => !w.minimized && windowKind(w) === 'secrets')
      const single = what === 'active' && front && front.pid !== ownPid && !front.minimized ? front : null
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

  return [appOpen, appClose, windowFocus, windowState, windowList, uiRead, uiAct, inputClick, inputType, inputHotkey, inputScroll, screenLook]
}
