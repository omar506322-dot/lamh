/**
 * What the user sees, as elements that can be used. One per host, so that the Windows and the browser tools share the ids.
 * Reads the accessibility tree first and the pixels when the tree says too little or does not come.
 */
import type { HostClient, HostMethods, Rect, ToolSpec, UiNode, WindowInfo } from '@shared/contracts'
import { HOST_ERRORS } from '@shared/contracts'
import { HostError } from './client'
import { combine, flat, needsPixels, type SeenBox, type SeenLine, type SeenNode } from './sight'
import { fold } from './text'

/** window; dialog: belongs to another window; popup: menu or nameless panel of the program in front. */
export type SeenWindow = WindowInfo & { kind?: 'window' | 'dialog' | 'popup'; owner?: string; /** An open dialog keeps it from being used. */ blocked?: boolean }

export interface Element { node: SeenNode; window: SeenWindow; at: number }

export interface Reading {
  window: SeenWindow
  root: SeenNode
  nodes: SeenNode[]
  truncated: boolean
  /** The picture was read as well. */
  pixels: boolean
  at: number
}

export interface ReadOptions {
  maxNodes?: number
  /** auto: only when the program tells too little about itself. */
  pixels?: 'auto' | 'always' | 'never'
}

/** The assistant's own browser window, as the browser tools see it. */
export interface OwnBrowser {
  pid(): number | null
  /** Closes its pages whose title or address fits; returns their titles. */
  closePages(name: string): Promise<string[]>
}

export interface Screen {
  list(signal?: AbortSignal): Promise<SeenWindow[]>
  read(window: SeenWindow, signal: AbortSignal, options?: ReadOptions): Promise<Reading>
  element(id: string): Element | undefined
  elements(): Iterable<Element>
  /** The latest reading of the window that was read last. */
  readonly last: Reading | null
  /** Text inside a rectangle of a window. */
  textIn(window: SeenWindow, region: Rect, signal: AbortSignal): Promise<SeenLine[]>
  /** What an element holds now; undefined when the program does not say. */
  valueOf(id: string, signal: AbortSignal): Promise<string | undefined>
  click(window: SeenWindow, at: { x: number; y: number }, how: { epoch: number; signal: AbortSignal; button?: 'left' | 'right' | 'middle'; count?: number }): Promise<void>
  browser?: OwnBrowser
  /** ui.act, for pages in a browser that only the screen shows. */
  act?: ToolSpec
}

/** A program that has not described itself by then is read from its picture meanwhile. */
const PATIENCE_MS = 1200
const MAX_ELEMENTS = 10_000

type Raw = (method: string, params: unknown, options?: { signal?: AbortSignal }) => Promise<unknown>

function createScreen(host: HostClient): Screen {
  // Parameters and results the host has beyond the contract.
  const raw: Raw = (method, params, options) => host.call(method as keyof HostMethods, params as never, options)
  const elements = new Map<string, Element>()
  const ids = new Map<string, string>()
  let nextId = 0
  let last: Reading | null = null

  /** The same words at the same place keep their id, so an id from the last reading still works after the next one. */
  const idFor = (window: SeenWindow) => (role: string, name: string, b: Rect) => {
    const key = `${window.windowId}|${role}|${fold(name)}|${Math.round((b.x - window.bounds.x) / 12)},${Math.round((b.y - window.bounds.y) / 12)}`
    if (ids.size > MAX_ELEMENTS) ids.clear()
    let id = ids.get(key)
    if (!id) ids.set(key, (id = `t${++nextId}`))
    return id
  }

  const list = async (signal?: AbortSignal) => (await host.call('windows.list', {}, signal && { signal })).windows as SeenWindow[]
  const look = async (windowId: string, signal: AbortSignal) => (await raw('screen.ocr', { windowId, boxes: true }, { signal })) as { lines: SeenLine[]; boxes?: SeenBox[] }

  async function one(window: SeenWindow, signal: AbortSignal, { maxNodes = 400, pixels = 'auto' }: ReadOptions): Promise<{ root: SeenNode; truncated: boolean; pixels: boolean }> {
    let hung = false
    const tree = host.call('ui.tree', { windowId: window.windowId, maxNodes }, { signal }).then(
      (t) => ({ root: t.root as SeenNode, truncated: t.truncated }),
      (e: unknown) => {
        // Only a program that does not answer is worth reading another way; everything else is an answer.
        if (signal.aborted || pixels === 'never' || !(e instanceof HostError) || (e.code !== HOST_ERRORS.timeout && e.code !== -32007)) throw e
        return null
      }
    )
    let picture: ReturnType<typeof look> | null = null
    const see = () => {
      if (!picture) { picture = look(window.windowId, signal); picture.catch(() => undefined) }
      return picture
    }
    if (pixels === 'always') see()
    let timer: NodeJS.Timeout | undefined
    if (pixels !== 'never') timer = setTimeout(() => { hung = true; see() }, PATIENCE_MS)
    let told: Awaited<typeof tree>
    try { told = await tree } finally { clearTimeout(timer) }
    if (pixels === 'never' || (pixels === 'auto' && told && !needsPixels(told.root))) return { ...told!, pixels: false }
    const seen = await see().catch((e: unknown) => {
      if (signal.aborted || !told) throw e
      return null
    })
    const root: SeenNode = told?.root ?? { elementId: `w${window.windowId}`, role: 'window', name: window.title, enabled: true, bounds: window.bounds, actions: [] }
    return seen ? { root: combine(root, seen.lines, seen.boxes ?? [], idFor(window)), truncated: told?.truncated ?? hung, pixels: true } : { ...told!, pixels: false }
  }

  const remember = (nodes: SeenNode[], window: SeenWindow, at: number, quick: boolean) => {
    if (elements.size > MAX_ELEMENTS) elements.clear()
    // A quick look at the tree must not take away the names that were read from the picture.
    for (const node of nodes) if (!quick || !elements.has(node.elementId)) elements.set(node.elementId, { node, window, at })
  }

  const screen: Screen = {
    list,
    element: (id) => elements.get(id),
    elements: () => elements.values(),
    get last() { return last },

    async read(window, signal, options = {}) {
      const at = Date.now()
      const [main, windows] = await Promise.all([one(window, signal, options), window.kind === undefined || window.kind === 'popup' ? [] : list(signal)])
      const quick = options.pixels === 'never'
      remember(flat(main.root), window, at, quick)
      let root = main.root
      // An open menu or drop-down list is a window of its own, and it is what the user looks at.
      const menus = windows.filter((w) => w.kind === 'popup' && w.pid === window.pid && w.windowId !== window.windowId).slice(0, 3)
      for (const menu of menus) {
        const more = await one(menu, signal, { ...options, maxNodes: 150 }).catch((e: unknown) => {
          if (signal.aborted) throw e
          return null
        })
        if (!more) continue
        remember(flat(more.root), menu, at, quick)
        root = { ...root, children: [{ ...more.root, name: more.root.name || 'menu' }, ...(root.children ?? [])] }
      }
      const reading = { window, root, nodes: flat(root), truncated: main.truncated, pixels: main.pixels, at }
      if (!quick) last = reading
      return reading
    },

    async textIn(window, region, signal) {
      return ((await raw('screen.ocr', { windowId: window.windowId, region }, { signal })) as { lines: SeenLine[] }).lines
    },
    async valueOf(id, signal) {
      const { element } = (await raw('ui.get', { elementId: id }, { signal }).catch((e: unknown) => {
        if (signal.aborted) throw e
        return { element: null }
      })) as { element?: UiNode | null }
      return element?.value
    },
    async click(window, at, { epoch, signal, button = 'left', count = 1 }) {
      await raw('input.click', { epoch, x: Math.round(at.x), y: Math.round(at.y), button, count, windowId: window.windowId }, { signal })
    }
  }
  return screen
}

const screens = new WeakMap<HostClient, Screen>()
export function screenOf(host: HostClient): Screen {
  let screen = screens.get(host)
  if (!screen) screens.set(host, (screen = createScreen(host)))
  return screen
}
