/** Keeps the installed app current: looks for a new release, fetches it behind the work, and installs it when the user says so or closes the app. */
import type { Bus, BusEvents } from '@shared/contracts'

/** The part of electron-updater's NsisUpdater that is used, so that tests can stand in for it. */
export interface Engine {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  on(event: 'update-available' | 'update-not-available' | 'update-downloaded', fn: (info: { version: string }) => void): unknown
  on(event: 'download-progress', fn: (p: { percent: number }) => void): unknown
  on(event: 'error', fn: (e: Error) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  install(isSilent: boolean, isForceRunAfter: boolean): boolean
}
type Status = BusEvents['update']

export interface UpdaterOptions {
  /** null when the app runs from its source folder: there is nothing to replace. Loaded at the first look, not at the start of the app. */
  load: (() => Promise<Engine>) | null
  bus: Bus
  current: string
  auto(): boolean
  /** A game or a film in front: its connection and disk are left alone. */
  busy(): boolean
  /** Ends the app; it calls finish() once everything is closed. */
  quit(): void
  log(message: string, detail?: unknown): void
}

export const FIRST_CHECK = 15_000
export const EVERY = 4 * 3600_000
export const LATER = 10 * 60_000

export function createUpdater({ load, bus, current, auto, busy, quit, log }: UpdaterOptions) {
  let status: Status = { phase: load ? 'idle' : 'off', current }
  /** The user pressed the button and wants to see what comes of it; failures of the silent checks stay in the log. */
  let asked = false
  let wanted = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let engine: Engine | null = null
  const set = (patch: Omit<Status, 'current'>): void => { status = { ...patch, current }; bus.emit('update', status) }
  const going = (): boolean => ['checking', 'downloading', 'ready'].includes(status.phase)

  function failed(e: Error): void {
    log('update failed', e)
    set(asked ? { phase: 'failed', error: 'لم أستطع جلب التحديث. تأكد من اتصال الإنترنت وحاول مرة أخرى.' } : { phase: 'idle' })
    asked = false
  }

  function listen(engine: Engine): Engine {
    engine.autoDownload = false
    engine.autoInstallOnAppQuit = true
    engine.on('update-not-available', () => { asked = false; set({ phase: 'latest' }) })
    engine.on('update-available', ({ version }) => {
      set({ phase: 'downloading', version, percent: 0 })
      // Its failure also arrives as the 'error' event.
      engine.downloadUpdate().catch(() => {})
    })
    engine.on('download-progress', ({ percent }) => {
      const whole = Math.floor(percent)
      if (status.phase === 'downloading' && whole !== status.percent) set({ ...status, percent: whole })
    })
    engine.on('update-downloaded', ({ version }) => { asked = false; set({ phase: 'ready', version }) })
    engine.on('error', failed)
    return engine
  }

  async function look(): Promise<void> {
    if (!load || going()) return
    set({ phase: 'checking' })
    try { engine ??= listen(await load()) } catch (e) { return failed(e as Error) }
    // Its failure also arrives as the 'error' event.
    await engine.checkForUpdates().catch(() => {})
  }
  function plan(ms: number): void {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (busy()) return plan(LATER)
      if (auto()) void look()
      plan(EVERY)
    }, ms)
    timer.unref?.()
  }

  return {
    get status(): Status { return status },
    start(): void { if (load) plan(FIRST_CHECK) },
    /** From the button. */
    check(): void { asked = true; void look() },
    install(): void {
      if (status.phase !== 'ready') return
      wanted = true
      quit()
    },
    /** The very last thing before the process ends: the installer replaces files that must no longer be in use. */
    finish(reopen: boolean): boolean {
      clearTimeout(timer)
      return status.phase === 'ready' && (wanted || reopen) && engine!.install(true, true)
    }
  }
}
