import { join } from 'node:path'
import { BrowserWindow, screen, session, shell } from 'electron'
import type { BusEvents } from '@shared/contracts'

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

/** The notch is the app: it owns the microphone and the speaker. The settings window exists only while it is open. */
export function createWindows(onClosed: () => void) {
  let settings: BrowserWindow | null = null
  let overlay: BrowserWindow | null = null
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
  notch.setIgnoreMouseEvents(true, { forward: true })
  // The assistant must not see its own notch and pointer in its captures.
  notch.setContentProtection(true)
  notch.once('ready-to-show', () => {
    notch.showInactive()
    openOverlay()
  })
  notch.on('closed', onClosed)

  // One click-through window over all monitors.
  const everywhere = () => {
    const all = screen.getAllDisplays().map((d) => d.bounds)
    const x = Math.min(...all.map((r) => r.x))
    const y = Math.min(...all.map((r) => r.y))
    return { x, y, width: Math.max(...all.map((r) => r.x + r.width)) - x, height: Math.max(...all.map((r) => r.y + r.height)) - y }
  }
  function openOverlay() {
    overlay = create('overlay', {
      ...everywhere(), title: 'LAMH Overlay', frame: false, transparent: true, backgroundColor: '#00000000', resizable: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, hasShadow: false, enableLargerThanScreen: true
    })
    // Windows trims a new window to the work area; asked again, it covers the taskbar too.
    overlay.setBounds(everywhere())
    overlay.setIgnoreMouseEvents(true)
    overlay.setAlwaysOnTop(true, 'screen-saver')
    overlay.setContentProtection(true)
    if (overlayWanted) overlay.showInactive()
  }
  const replace = () => {
    if (!notch.isDestroyed()) notch.setBounds(place())
    if (overlay && !overlay.isDestroyed()) overlay.setBounds(everywhere())
  }
  screen.on('display-metrics-changed', replace)
  screen.on('display-added', replace)
  screen.on('display-removed', replace)

  const everyone = () => [notch, overlay, settings].filter((w): w is BrowserWindow => !!w && !w.isDestroyed())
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
    /** Host coordinates are physical pixels; the overlay draws in its own logical pixels. */
    pointer(p: BusEvents['pointer']) {
      if (!overlay) return
      const dip = screen.screenToDipPoint({ x: p.x, y: p.y })
      const b = overlay.getBounds()
      sendTo(overlay, 'bus:pointer', { ...p, x: dip.x - b.x, y: dip.y - b.y })
    },
    showOverlay(visible: boolean) {
      overlayWanted = visible
      if (visible) overlay?.showInactive()
      else overlay?.hide()
    },
    /** Out of the way of games and full-screen video. */
    showNotch(visible: boolean) {
      if (notch.isDestroyed() || visible === notch.isVisible()) return
      if (visible) notch.showInactive()
      else notch.hide()
    },
    notchInteractive(on: boolean) {
      notch.setIgnoreMouseEvents(!on, { forward: true })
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
