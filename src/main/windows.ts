import { join } from 'node:path'
import { BrowserWindow, screen, session, shell } from 'electron'
import type { BusEvents } from '@shared/contracts'
import { watchNotch, type NotchSize } from './notch-touch'

const page = (name: string) => (process.env.ELECTRON_RENDERER_URL ? `${process.env.ELECTRON_RENDERER_URL}/${name}.html` : null)

function create(name: string, options: Electron.BrowserWindowConstructorOptions): BrowserWindow {
  const win = new BrowserWindow({
    show: false,
    backgroundColor: '#0b1119',
    ...options,
    webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false }
  })
  // The interface never navigates and never opens windows; links go to the user's browser.
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  const url = page(name)
  void (url ? win.loadURL(url) : win.loadFile(join(import.meta.dirname, `../renderer/${name}.html`)))
  return win
}

const NOTCH = { width: 760, height: 420 }
/** Room around the shape for its ears and its glow. */
const ROUND = 26

/** The notch is the app: it owns the microphone and the speaker. The settings window exists only while it is open. */
export function createWindows(onClosed: () => void, onCrash: (reason: string) => void, mouse: () => Electron.Point = () => screen.getCursorScreenPoint()) {
  let settings: BrowserWindow | null = null
  /** One per monitor: a single window over all of them has one scale, and draws in the wrong place on the others. */
  const overlays = new Map<number, BrowserWindow>()
  let ready = false
  let overlayWanted = false
  const audio = (permission: string): boolean => permission === 'media' || permission === 'speaker-selection'
  session.defaultSession.setPermissionRequestHandler((wc, permission, done) => done(wc === notch.webContents && audio(permission)))
  // The settings page only lists the devices by name.
  session.defaultSession.setPermissionCheckHandler((wc, permission) => (wc === notch.webContents || (!!settings && wc === settings.webContents)) && audio(permission))

  // The notch hangs from the top edge of the primary monitor. The window is larger than the drawn shape, so it can grow
  // without resizing (which flickers); clicks pass through everywhere outside the shape.
  const place = () => {
    const d = screen.getPrimaryDisplay().bounds
    return { x: Math.round(d.x + (d.width - NOTCH.width) / 2), y: d.y, ...NOTCH }
  }
  const notch = create('notch', {
    ...place(), title: 'LAMH Notch', frame: false, transparent: true, backgroundColor: '#00000000', resizable: false, movable: false, maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, hasShadow: false
  })
  notch.setAlwaysOnTop(true, 'screen-saver')
  notch.setIgnoreMouseEvents(true)
  // The assistant must not see its own notch and pointer in its captures.
  notch.setContentProtection(true)
  notch.once('ready-to-show', () => {
    notch.showInactive()
    ready = true
    layOut()
  })
  const touch = watchNotch({
    mouse,
    window: () => (!notch.isDestroyed() && notch.isVisible() ? notch.getBounds() : null),
    onTouch(on) {
      if (notch.isDestroyed()) return
      touched = on
      if (!asking) notch.setIgnoreMouseEvents(!on)
      notch.webContents.send('nexora:notch.touched', on)
    }
  })
  let touched = false
  let asking = false
  let over = false
  let size: NotchSize = { width: 132, height: 30 }
  /**
   * While it asks, the window is cut to the shape and takes every click there: nothing has to notice the mouse first. A
   * game on the whole screen is a topmost window too and comes over the notch whenever it is touched; then the click on
   * "موافق" went to the game.
   */
  function hold(): void {
    if (notch.isDestroyed()) return
    const width = Math.min(NOTCH.width, size.width + 2 * ROUND)
    notch.setShape(asking ? [{ x: Math.round((NOTCH.width - width) / 2), y: 0, width, height: Math.min(NOTCH.height, Math.ceil(size.height) + ROUND) }] : [])
    notch.setIgnoreMouseEvents(!asking && !touched)
  }
  const onTop = setInterval(() => { if ((asking || over) && !notch.isDestroyed() && notch.isVisible()) notch.moveTop() }, 200)
  onTop.unref()
  notch.webContents.on('did-finish-load', () => touch.forget())
  notch.on('closed', () => { touch.stop(); clearInterval(onTop); onClosed() })
  // The page rebuilds itself from the main process, microphone included. One that keeps dying is left alone.
  let crashes: number[] = []
  notch.webContents.on('render-process-gone', (_e, { reason }) => {
    onCrash(reason)
    crashes = [...crashes.filter((at) => Date.now() - at < 60_000), Date.now()]
    if (reason !== 'clean-exit' && crashes.length <= 3) setTimeout(() => { if (!notch.isDestroyed()) notch.webContents.reload() }, 300)
  })

  function openOverlay(bounds: Electron.Rectangle): BrowserWindow {
    const overlay = create('overlay', {
      ...bounds, title: 'LAMH Overlay', frame: false, transparent: true, backgroundColor: '#00000000', resizable: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, hasShadow: false, enableLargerThanScreen: true
    })
    // Windows trims a new window to the work area; asked again, it covers the taskbar too.
    overlay.setBounds(bounds)
    overlay.setIgnoreMouseEvents(true)
    overlay.setAlwaysOnTop(true, 'screen-saver')
    overlay.setContentProtection(true)
    if (overlayWanted) overlay.showInactive()
    return overlay
  }
  function layOut() {
    if (!ready) return
    const displays = new Map(screen.getAllDisplays().map((d) => [d.id, d.bounds]))
    for (const [id, overlay] of overlays) if (!displays.has(id)) { overlay.destroy(); overlays.delete(id) }
    for (const [id, bounds] of displays) {
      const overlay = overlays.get(id)
      if (overlay) overlay.setBounds(bounds)
      else overlays.set(id, openOverlay(bounds))
    }
  }
  const replace = () => {
    if (!notch.isDestroyed()) notch.setBounds(place())
    layOut()
  }
  screen.on('display-metrics-changed', replace)
  screen.on('display-added', replace)
  screen.on('display-removed', replace)

  const everyone = () => [notch, ...overlays.values(), settings].filter((w): w is BrowserWindow => !!w && !w.isDestroyed())
  const sendTo = (win: BrowserWindow | null, channel: string, payload: unknown) => {
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
  }
  return {
    notch, everyone,
    broadcast(channel: string, payload: unknown) {
      for (const w of everyone()) sendTo(w, channel, payload)
    },
    toVoice: (channel: string, payload: unknown) => sendTo(notch, channel, payload),
    toSettings: (channel: string, payload: unknown) => sendTo(settings, channel, payload),
    settingsOpen: () => !!settings && settings.isVisible(),
    /** Host coordinates are physical pixels; each overlay draws in the logical pixels of its own monitor. */
    pointer(p: BusEvents['pointer']) {
      const dip = screen.screenToDipPoint({ x: p.x, y: p.y })
      const here = screen.getDisplayNearestPoint(dip)
      for (const [id, overlay] of overlays) sendTo(overlay, 'bus:pointer', id === here.id ? { ...p, x: dip.x - here.bounds.x, y: dip.y - here.bounds.y } : { ...p, action: 'done' })
    },
    showOverlay(visible: boolean) {
      overlayWanted = visible
      for (const overlay of overlays.values()) visible ? overlay.showInactive() : overlay.hide()
    },
    /** Out of the way of games and full-screen video; what it does show there (`above`) has to stay over them. */
    showNotch(visible: boolean, above = false) {
      over = above
      if (notch.isDestroyed() || visible === notch.isVisible()) return
      if (visible) notch.showInactive()
      else notch.hide()
    },
    /** How large the shape is drawn now: only there it takes clicks. */
    notchSize(next: NotchSize) {
      touch.resize(next)
      size = next
      if (asking) hold()
    },
    /** A question waits for its answer. */
    notchAsks(on: boolean) {
      if (on === asking) return
      asking = on
      hold()
      if (on && !notch.isDestroyed()) notch.moveTop()
    },
    notchFocus(on: boolean) {
      notch.setFocusable(on)
      if (on) notch.focus()
      else notch.blur()
    },
    showSettings() {
      if (settings) {
        if (settings.isMinimized()) settings.restore()
        return settings.focus()
      }
      const win = (settings = create('index', {
        width: 900, height: 660, minWidth: 640, minHeight: 480, title: 'LAMH',
        titleBarStyle: 'hidden', titleBarOverlay: { color: '#0b1119', symbolColor: '#a9b6c8', height: 44 }
      }))
      win.once('ready-to-show', () => win.show())
      win.on('closed', () => (settings = null))
    }
  }
}
export type Windows = ReturnType<typeof createWindows>
