/** Starts everything and connects it. No logic of its own beyond the session and the bridge to the windows. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, ipcMain, Menu, nativeImage, net, safeStorage, screen, shell, Tray, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { BrainProviderId, BusEvents, NexoraApi, Settings, SystemSample, ToolContext, VoiceEvent } from '@shared/contracts'
import { createBrain } from './brain'
import { totalVramMb } from './brain/capacity'
import { findLocal } from './brain/llama-server'
import { createBus } from './bus'
import { createConversation, type Speaker } from './conversation'
import { KNOWN_APPS } from './host/apps'
import { createHostClient } from './host/client'
import { createKeyVault } from './keys'
import { createMemory, createStore, type SettingsPatch } from './memory'
import { createLiveIntentEngine } from './nlu'
import { createOrchestrator } from './orchestrator'
import { createPolicyEngine } from './policy'
import { createRuntimeInstaller } from './runtime'
import { createStateMachine } from './state'
import { createCostTracker, createTelemetry } from './telemetry'
import { createBlenderTools, findBlender } from './tools/blender'
import { createModelLibrary } from './tools/blender-library'
import { createBrowserTools } from './tools/browser'
import { createFileTools } from './tools/files'
import { createMcpHub } from './tools/mcp'
import { createCloudBook } from './minecraft/encyclopedia/cloud'
import { createMinecraftTools } from './tools/minecraft'
import { createRegistry } from './tools/registry'
import { createPolyBoardTools } from './tools/polyboard'
import { createReferenceTools } from './tools/reference'
import { createUnrealTools } from './tools/unreal'
import { createUnrealSceneTools } from './tools/unreal-scene'
import { createWindowsTools } from './tools/windows'
import { createUpdater, type Engine } from './updates'
import { createLocalVoice } from './voice/local'
import { createWindows, type Windows } from './windows'
import type { NotchSize } from './notch-touch'

const now = (): number => Date.now()

// ── Where things live ──
if (process.env.NEXORA_DATA) app.setPath('userData', process.env.NEXORA_DATA)
app.setAppUserModelId('ai.nexora.lamh')
const root = app.getAppPath()
const resource = (packed: string, source: string): string => (app.isPackaged ? join(process.resourcesPath, packed) : join(root, source))
const data = app.getPath('userData')
/** The speech models are over a gigabyte, so an existing copy next to the program is used before downloading one. */
const runtimeDir = [process.env.NEXORA_RUNTIME, app.isPackaged ? join(dirname(process.execPath), 'runtime') : join(root, 'runtime')].find((d) => d && existsSync(d)) ?? join(data, 'runtime')

// ── Error log ──
const logFile = join(data, 'logs', 'nexora.log')
mkdirSync(dirname(logFile), { recursive: true })
if (existsSync(logFile) && statSync(logFile).size > 5_000_000) renameSync(logFile, `${logFile}.old`)
function trace(source: string, message: string, detail?: unknown): void {
  const extra = detail === undefined ? '' : ` ${detail instanceof Error ? detail.stack : JSON.stringify(detail)}`
  try { appendFileSync(logFile, `${new Date().toISOString()} [${source}] ${message}${extra}\n`) } catch { /* a full disk must not stop the assistant */ }
}
process.on('uncaughtException', (e) => trace('main', 'uncaught', e))
process.on('unhandledRejection', (e) => trace('main', 'unhandled rejection', e instanceof Error ? e : String(e)))

if (!app.requestSingleInstanceLock()) app.quit()
else void app.whenReady().then(start).catch((e: unknown) => { trace('main', 'start failed', e); app.exit(1) })

async function start(): Promise<void> {
  const up = (): string => `${Math.round(process.uptime() * 1000)} ms after the process started`
  // First of all: its page loads in its own process while everything else is put together here.
  const windows: Windows = createWindows(() => app.quit(), (reason) => trace('main', `the notch page ended (${reason}) and is loaded again`))
  windows.notch.once('ready-to-show', () => trace('main', `notch drawn ${up()}`))
  const bus = createBus((event, error) => trace('bus', `listener of ${event}`, error))
  const store = createStore({ path: join(data, 'nexora.db') })
  const settings = (): Settings => store.settings.get()
  const memory = createMemory({ store, now })
  const cost = createCostTracker({ store, settings, now, bus })
  const telemetry = createTelemetry({ bus, now })
  const vault = createKeyVault(join(data, 'keys.json'))
  // The driver's own library says enough; asking nvidia-smi costs over a second at every start.
  const nvidia = existsSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'nvcuda.dll'))
  const runtime = createRuntimeInstaller(runtimeDir, bus, () => nvidia)
  const machine = createStateMachine({ bus, now })
  const health = new Map<string, BusEvents['health']>()
  let system: SystemSample | null = null
  bus.on('health', (h) => { health.set(h.component, h); trace('health', `${h.component} ${h.ok ? 'ok' : 'down'}: ${h.message}`) })
  bus.on('system', (s) => (system = s))

  // ── Hands ──
  const host = createHostClient({ exePath: resource('host/NexoraHost.exe', 'runtime/host/NexoraHost.exe'), args: ['--ocr', join(runtimeDir, 'models/ocr')], log: (m, d) => trace('host', m, d) })
  host.onStatus((s) => bus.emit('health', { component: 'host', ok: s.connected, message: s.connected ? 'خدمة التحكم متصلة' : s.message ?? 'خدمة التحكم متوقفة' }))
  const registry = createRegistry()
  const folder = (name: 'home' | 'desktop' | 'documents' | 'downloads' | 'pictures' | 'music' | 'videos'): string => app.getPath(name)
  const roots = { home: folder('home'), desktop: folder('desktop'), documents: folder('documents'), downloads: folder('downloads'), pictures: folder('pictures'), music: folder('music'), videos: folder('videos'), data, protect: [app.isPackaged ? dirname(process.execPath) : root] }
  const mcp = createMcpHub({ getSettings: settings, registry, bus })
  const pictures = async (query: string, ctx: ToolContext): Promise<boolean> => net.isOnline() && !!(await registry.get('browser.search')?.run({ query, site: 'images' }, ctx))?.ok
  const blender = createBlenderTools({ bus, host, bridgePath: resource('blender/nexora_bridge.py', 'integrations/blender/nexora_bridge.py'), outputDir: join(roots.pictures, 'LAMH'), folders: roots, library: createModelLibrary(join(data, 'models')), pictures, people: { dir: join(runtimeDir, 'people'), ready: () => runtime.ready('people'), install: () => runtime.install('people') } })
  const minecraft = createMinecraftTools({ host, bus })
  const encyclopedia = createCloudBook({ file: join(data, 'encyclopedia', 'minecraft.txt'), auto: () => settings().autoUpdate, log: (m, d) => trace('minecraft', m, d) })
  const browser = createBrowserTools({ userDataDir: join(data, 'browser'), bus, host, openExternal: (url) => shell.openExternal(url) })
  for (const tool of [
    ...createWindowsTools({ host, bus, roots, quitBlender: blender.quit }),
    ...createPolyBoardTools({ host }),
    ...createFileTools({ host, trash: (p) => shell.trashItem(p), openPath: (p) => shell.openPath(p), roots }),
    ...createUnrealTools({ host, folders: roots, onOpened: () => mcp.poke('unreal') }),
    ...createUnrealSceneTools({ call: mcp.call, host, fromBlender: (ctx) => registry.get('blender.export')!.run({ format: 'fbx', unreal: true } as { format: 'fbx' }, ctx) }),
    ...blender.tools, ...minecraft.tools, ...browser.tools, ...createReferenceTools()
  ]) registry.register(tool)

  // ── Judgement ──
  const policy = createPolicyEngine({ store: store.audit, now })
  const orchestrator = createOrchestrator({
    registry, policy, host, bus, store, now,
    onEpoch: (epoch) => { blender.cancelBelow(epoch); conversation.halted() },
    goesOn: (utteranceId) => conversation.goesOn(utteranceId)
  })

  // ── Voice ──
  let session: BusEvents['session'] = { active: false, muted: false, starting: false }
  let voiceReady = false
  const setSession = (patch: Partial<typeof session>): void => { session = { ...session, ...patch }; bus.emit('session', session) }
  const command = (c: Parameters<Parameters<NexoraApi['realtime']['onCommand']>[0]>[0]): void => windows.toVoice('nexora:voiceCommand', c)
  const isLocal = (): boolean => settings().voice.provider === 'local'
  /** The voice the running session was started with; the setting may already say something else. */
  let sessionLocal = true
  let projects: string[] = []
  /** What can be opened here: Start menu, desktop and taskbar. Names are compared with what was heard, by their sound. */
  let installed: string[] = []
  const readPrograms = (): void => void host.call('apps.search', { query: '', limit: 3000 }).then(({ apps }) => { installed = [...new Set(apps.map((a) => a.name))] }, (e: Error) => trace('host', 'programs', e.message))
  host.onStatus((s) => { if (s.connected) readPrograms() })
  setInterval(() => { if (host.connected) readPrograms() }, 10 * 60_000).unref()

  const voice = createLocalVoice({
    runtimeDir, getSettings: settings,
    getVocabulary: () => ['لمح', ...KNOWN_APPS.map((a) => a.name), ...projects],
    getGeminiKey: () => vault.get('gemini') ?? undefined, assertFree: (provider, model) => cost.assertAllowed(provider as BrainProviderId, model), note: (m) => trace('voice', m),
    brainLoaded: () => ['ready', 'starting'].includes(brain.status().state),
    emit: (e) => bus.emit('voice', e),
    play: (chunk) => windows.toVoice('nexora:play', chunk),
    flush: () => windows.toVoice('nexora:flush', null)
  })
  const speaker: Speaker = {
    async say(input) {
      if (session.active && sessionLocal && voiceReady) return voice.say(input)
      let text = ''
      const show = (done: boolean): void => bus.emit('voice', { type: 'assistant_text', text, done, at: now() })
      if (typeof input === 'string') text = input
      else for await (const delta of input) { text += delta; show(false) }
      show(true)
      if (session.active && !sessionLocal) command({ type: 'say', text })
      return undefined
    },
    stop() {
      if (sessionLocal) voice.stopSpeaking()
      else command({ type: 'cancel' })
    }
  }
  bus.on('voice', (e) => {
    if (e.type === 'usage') cost.record(e.record)
    if (e.type === 'error') trace('voice', e.message)
    if (e.type === 'error' && e.fatal && session.active) void stopSession()
  })

  // ── What the PC itself plays: only its loudness, so that a video is not taken for the user ──
  let pcLevel = 0
  const listenToPc = (): void => {
    const enabled = session.active && settings().voice.ignorePcSound
    if (!enabled && pcLevel) { pcLevel = 0; voice.pcSound(0) }
    if (host.connected) host.call('audio.watch', { enabled }).catch((e: Error) => trace('host', 'audio.watch', e.message))
  }
  host.onStatus((s) => { if (s.connected) listenToPc() })
  bus.on('session', listenToPc)
  bus.on('settings', listenToPc)
  host.onNotification((n) => {
    if (n.method !== 'event.pcSound') return
    pcLevel = n.params.level
    voice.pcSound(pcLevel)
    windows.toVoice('bus:pcSound', { level: pcLevel })
  })

  /** What the user asked for last. Fetching and loading take time, and the answer may have changed when they end. */
  let wanted = false
  let starting: Promise<void> | null = null
  let stopping: Promise<unknown> = Promise.resolve()
  let round = 0
  function startSession(): Promise<void> {
    wanted = true
    if (session.active && !session.starting) return Promise.resolve()
    if (!session.starting) setSession({ starting: true })
    return (starting ??= begin().finally(() => { starting = null; if (session.starting) setSession({ starting: false }) }))
  }
  async function begin(): Promise<void> {
    // More than once only when it was stopped and wanted again while it was still starting.
    while (wanted && !session.active) {
      await stopping
      if (isLocal() && !runtime.ready('hearing')) await runtime.install('hearing')
      if (!wanted) return
      const mine = ++round
      // The microphone opens now: what is said while the model loads is kept and understood right after.
      sessionLocal = isLocal()
      setSession({ active: true, muted: false, starting: true })
      if (!sessionLocal) return
      try {
        await voice.start()
        if (mine !== round) continue
        voiceReady = true
        trace('main', `listening ${up()}`)
      } catch (e) {
        if (mine !== round) continue
        wanted = false
        setSession({ active: false })
        throw e
      }
    }
  }
  const complain = (e: Error): void => bus.emit('voice', { type: 'error', message: e.message, fatal: false, at: now() })
  /** What is not needed to start listening is fetched behind it, again and again until it is all there. */
  let completing: Promise<void> | null = null
  function complete(): Promise<void> {
    return (completing ??= (async () => {
      for (let wait = 30_000; ; wait = Math.min(wait * 2, 600_000)) {
        try {
          return await fetchRest()
        } catch (e) {
          trace('main', `fetching goes on in ${wait / 1000} s`, (e as Error).message)
          // Said once; afterwards it simply goes on trying.
          if (wait === 30_000) complain(e as Error)
        }
        await new Promise((ok) => setTimeout(ok, wait).unref())
      }
    })().finally(() => { completing = null }))
  }
  async function fetchRest(): Promise<void> {
    if (isLocal() && settings().voice.speakReplies && !runtime.ready('speech')) await runtime.install('speech')
    if (!runtime.ready('brain') && !findLocal(settings().brain.localModelPath, runtimeDir) && !vault.status().gemini) await runtime.install('brain')
    if (!runtime.ready('people') && (await findBlender().catch(() => null))) await runtime.install('people')
    // The better ears: last of all, and only where they fit next to the language model. Without them everything works.
    if (isLocal() && nvidia && !runtime.ready('sharp') && ((await totalVramMb()) ?? 0) > 7_500) await runtime.install('sharp').then(() => trace('main', 'the large hearing model is here'))
  }
  /** Opening the app, or opening it again: the notch comes out and listens. Fetches what is missing by itself. */
  async function wake(): Promise<void> {
    engage()
    await startSession().then(complete).catch(complain)
  }
  async function changeVoice(): Promise<void> {
    await stopSession()
    await startSession()
    void complete().catch(complain)
  }
  async function stopSession(): Promise<void> {
    wanted = false
    if (!session.active) return setSession({ starting: false })
    round++
    voiceReady = false
    setSession({ active: false, muted: false, starting: false })
    await (stopping = Promise.allSettled([stopping, voice.stop()]))
    if (!sessionLocal) bus.emit('voice', { type: 'disconnected', reason: 'أُوقف الصوت', willRetry: false, at: now() })
  }

  // ── Mind ──
  const brain = createBrain({ getKey: (p) => vault.get(p), getSettings: settings, registry, memory, cost, bus, host, runtimeDir })
  const conversation = createConversation({
    bus, registry, orchestrator, speaker, brain, now, getSettings: settings,
    engine: createLiveIntentEngine({ now, hasTool: (name) => registry.get(name) !== undefined, programs: () => installed }),
    toolResult: (r) => command({ type: 'tool_result', ...r }),
    tellVoice: (text) => { if (session.active && !sessionLocal) command({ type: 'context', text }) },
    pcSound: () => settings().voice.ignorePcSound ? (sessionLocal ? voice.background() : pcLevel) : 0
  })

  // ── Notch ──
  const quit = (): void => app.quit()
  let quitting = false
  let again = false
  const menu = (): Menu => Menu.buildFromTemplate([
    session.active || session.starting ? { label: 'وقّف السماع', click: () => void stopSession() } : { label: 'اسمعني', click: () => void wake() },
    { label: 'أوقف كل شيء الآن', click: () => orchestrator.interrupt('stop') },
    { label: 'الإعدادات والسجل', click: () => windows.showSettings() },
    { type: 'separator' },
    { label: 'أغلق لَمْح', click: quit }
  ])
  windows.notch.webContents.on('context-menu', () => menu().popup({ window: windows.notch }))
  const tray = new Tray(nativeImage.createFromPath(resource('icon.png', 'build/icon.png')).resize({ width: 16, height: 16 }))
  tray.setToolTip('لَمْح')
  tray.on('right-click', () => tray.popUpContextMenu(menu()))
  tray.on('click', () => void wake())
  // Opened again while it is still closing: it starts anew right after.
  app.on('second-instance', () => { if (quitting) again = true; else void wake() })

  // ── New versions ──
  const versionFile = join(data, 'version')
  const lastVersion = existsSync(versionFile) ? readFileSync(versionFile, 'utf8') : ''
  const updatedTo = app.isPackaged && lastVersion && lastVersion !== app.getVersion() ? app.getVersion() : null
  if (app.isPackaged && lastVersion !== app.getVersion()) writeFileSync(versionFile, app.getVersion())
  const updates = createUpdater({
    load: app.isPackaged ? async () => new (await import('electron-updater')).NsisUpdater() as Engine : null,
    bus, current: app.getVersion(), auto: () => settings().autoUpdate, busy: () => covered, quit,
    log: (m, d) => trace('update', m, d)
  })

  const forwarded: (keyof BusEvents)[] = ['state', 'voice', 'intent', 'task', 'approval', 'approvalResolved', 'log', 'metric', 'cost', 'system', 'level', 'settings', 'session', 'runtimeInstall', 'update', 'health']
  for (const name of forwarded) bus.on(name, (payload) => windows.broadcast(`bus:${name}`, payload))
  bus.on('pointer', (p) => windows.pointer(p))
  let ownClickAt = 0
  bus.on('pointer', (p) => { if (p.action === 'click') ownClickAt = now() })
  bus.on('screen', (s) => windows.toSettings('bus:screen', s))
  bus.on('task', (t) => windows.showOverlay(t.status === 'active'))

  // A film or a game keeps the whole screen. The notch comes back over it only while there is something to show.
  let covered = false
  /** Only the monitor the notch hangs on counts. */
  function covers(b: { x: number; y: number; width: number; height: number }): boolean {
    const s = screen.dipToScreenRect(null, screen.getPrimaryDisplay().bounds)
    return b.x <= s.x && b.y <= s.y && b.x + b.width >= s.x + s.width && b.y + b.height >= s.y + s.height
  }
  let engagedUntil = 0
  const showNotch = (): void => windows.showNotch(!covered || now() < engagedUntil || policy.pending().length > 0 || orchestrator.tasks().some((t) => t.status === 'active'), covered)
  function engage(): void {
    engagedUntil = now() + 6000
    showNotch()
    setTimeout(showNotch, 6100).unref()
  }
  bus.on('voice', (e) => { if (['partial', 'final', 'assistant_text', 'error'].includes(e.type)) engage() })
  bus.on('task', engage)
  const asks = (): void => { engage(); windows.notchAsks(policy.pending().length > 0) }
  bus.on('approval', asks)
  bus.on('approvalResolved', asks)

  // ── Eyes: a small live picture of the screen, only while the assistant is in use, and only on this PC ──
  let looking = false
  let missed = false
  async function look(): Promise<void> {
    if (!settings().vision.enabled || !session.active || !windows.settingsOpen()) return
    if (looking) { missed = true; return }
    looking = true
    try {
      const shot = await host.call('screen.capture', { maxWidth: 960, quality: 60 })
      bus.emit('screen', { dataUrl: shot.dataUrl, width: shot.width, height: shot.height, at: now() })
    } catch (e) { trace('vision', 'capture failed', e instanceof Error ? e.message : e) }
    setTimeout(() => { looking = false; if (missed) { missed = false; void look() } }, 700)
  }
  const watch = (): void => { void host.call('screen.watch', { enabled: session.active && settings().vision.enabled, intervalMs: 500 }).then(look, () => {}) }
  bus.on('session', watch)
  bus.on('settings', watch)
  // A control service that was restarted watches nothing until it is told to.
  host.onStatus((s) => { if (s.connected) watch() })
  host.onNotification((n) => {
    if (n.method === 'event.screenChanged') void look()
    else if (n.method === 'event.hotkey' && n.params.name === 'toggleListen') void (session.active ? stopSession() : wake())
    else if (n.method === 'event.windowChanged') {
      const w = n.params.window
      // The assistant's own window says nothing about what the user is working on.
      if (!w || w.pid === process.pid) return
      conversation.setActiveApp(`${w.processName} — ${w.title}`)
      covered = !/^explorer$/i.test(w.processName) && covers(w.bounds)
      showNotch()
    }
  })
  let sampled = 0
  setInterval(() => {
    if (!host.connected || (!windows.settingsOpen() && now() - sampled < 15_000)) return
    sampled = now()
    host.call('metrics.sample', {}).then((s) => bus.emit('system', s), () => {})
  }, 2500).unref()

  // ── Bridge. Only the assistant's own pages are answered, and every argument is checked. ──
  const own = (e: IpcMainEvent | IpcMainInvokeEvent): boolean => windows.everyone().some((w) => w.webContents === e.sender) && e.senderFrame === e.sender.mainFrame
  const handle = <T extends z.ZodType[]>(name: string, shape: [...T], fn: (...args: { [K in keyof T]: z.infer<T[K]> }) => unknown): void =>
    ipcMain.handle(`nexora:${name}`, (e, ...args: unknown[]) => {
      if (!own(e)) throw new Error('مرفوض')
      try {
        return fn(...(shape.map((s, i) => s.parse(args[i])) as { [K in keyof T]: z.infer<T[K]> }))
      } catch (error) {
        if (!(error instanceof z.ZodError)) throw error
        trace('bridge', name, error)
        throw new Error('القيمة غير صحيحة، فلم يتغير شيء.')
      }
    })
  const listen = (name: string, fn: (payload: never, e: IpcMainEvent) => void): void => void ipcMain.on(`nexora:${name}`, (e, payload) => { if (own(e)) fn(payload as never, e) })
  const interrupts = z.enum(['stop', 'pause', 'cancel', 'undo', 'takeover', 'replan', 'resume'])
  const providers = z.enum(['openai', 'gemini', 'anthropic', 'openrouter'])

  handle('snapshot', [], () => ({ state: machine.state, tasks: orchestrator.tasks(), log: policy.audit.list(200).reverse(), approvals: policy.pending(), settings: settings(), cost: cost.summary(), keys: vault.status(), runtimeReady: runtime.ready('hearing'), session, update: updates.status, updatedTo }))
  handle('session.start', [], () => startSession().then(() => void complete().catch(complain)))
  handle('session.stop', [], stopSession)
  handle('session.reset', [], () => {
    orchestrator.interrupt('cancel')
    conversation.reset()
    // A live cloud session remembers by itself; only a new one has forgotten.
    if (session.active && !sessionLocal) void changeVoice().catch(complain)
  })
  handle('sendText', [z.string().max(4000)], (text) => conversation.text(text))
  handle('setMuted', [z.boolean()], (muted) => { if (session.active) { if (muted) voice.stopListening(); setSession({ muted }) } })
  handle('installRuntime', [], () => runtime.install('hearing').then(complete))
  handle('updates.check', [], () => updates.check())
  handle('updates.install', [], () => updates.install())
  handle('updates.notes', [], () => shell.openExternal('https://github.com/omar506322-dot/lamh/releases'))
  handle('interrupt', [interrupts], (kind) => orchestrator.interrupt(kind))
  handle('approve', [z.string(), z.boolean()], (id, approved) => {
    // The host never clicks on this app. Should a click of ours slip onto the button all the same, it is not the user's yes.
    if (approved && now() - ownClickAt < 800) { trace('policy', 'a yes that came together with the assistant\'s own click was ignored'); return 'again' as const }
    const outcome = orchestrator.resolveApproval(id, approved, 'click')
    // The card of a request that is over must not stay.
    if (outcome === 'unknown') bus.emit('approvalResolved', { id, approved: false, by: 'timeout' })
    trace('policy', `${approved ? 'yes' : 'no'} by the button: ${outcome}`)
    return outcome === 'approved' || outcome === 'refused' ? 'taken' as const : 'over' as const
  })
  handle('window.showSettings', [], () => windows.showSettings())
  handle('settings.update', [z.record(z.string(), z.unknown())], (patch) => {
    const before = settings()
    const after = store.settings.update(patch as SettingsPatch)
    bus.emit('settings', after)
    void mcp.sync()
    if (after.voice.speakReplies && !before.voice.speakReplies) void complete().catch(complain)
    if (session.active && before.voice.provider !== after.voice.provider) return changeVoice().then(() => after)
    return after
  })
  handle('keys.set', [providers, z.string()], (p, key) => vault.set(p, key.trim()))
  handle('keys.remove', [providers], (p) => vault.remove(p))
  handle('memory.list', [], () => memory.list())
  handle('memory.update', [z.number(), z.string().max(2000)], (id, text) => { const r = memory.update(id, text); if (!r.ok) throw new Error(r.message) })
  handle('memory.remove', [z.number()], (id) => void memory.remove(id))
  handle('memory.clear', [], () => void memory.clear())
  handle('realtime.credentials', [z.enum(['openai-realtime', 'gemini-live'])], (provider) => brain.voiceCredentials(provider))
  handle('diagnostics', [], () => ({
    metrics: Object.entries(telemetry.snapshot()).map(([name, m]) => ({ name, ...m })),
    system, auditOk: policy.audit.verify().ok, health: [...health.values()],
    versions: { LAMH: app.getVersion(), Electron: process.versions.electron, Chromium: process.versions.chrome, Node: process.versions.node, ...(host.hello && { Host: host.hello.version }), ...(blender.status().version && { Blender: blender.status().version }) }
  }))
  listen('level', (l: BusEvents['level']) => bus.emit('level', { mic: Number(l?.mic) || 0, out: Number(l?.out) || 0 }))
  listen('mic', (frame: Float32Array) => { if (session.active && !session.muted && frame instanceof Float32Array && frame.length <= 16_000) voice.pushMic(frame) })
  listen('playback', (e: { type: 'start' | 'end'; id: string; interrupted?: boolean }) => { if (typeof e?.id === 'string') voice.onPlayback(e) })
  listen('voiceEvent', (e: VoiceEvent) => { if (!sessionLocal && typeof e?.type === 'string') bus.emit('voice', e) })
  listen('notch.size', (size: NotchSize, e) => { if (e.sender === windows.notch.webContents && Number.isFinite(size?.width) && Number.isFinite(size?.height)) windows.notchSize(size) })
  listen('notch.focus', (on: boolean, e) => { if (e.sender === windows.notch.webContents) windows.notchFocus(on === true) })

  app.on('will-quit', (e) => {
    e.preventDefault()
    quitting = true
    const bye = Promise.allSettled([voice.stop(), blender.dispose(), browser.dispose(), mcp.dispose(), host.dispose(), brain.dispose()])
    void Promise.race([bye, new Promise((r) => setTimeout(r, 4000))]).finally(() => {
      conversation.dispose(); orchestrator.dispose(); minecraft.dispose(); encyclopedia.dispose(); store.close()
      if (!updates.finish(again) && again) app.relaunch()
      app.exit(0)
    })
  })

  // ── Go ──
  trace('main', `put together ${up()}`)
  policy.audit.append({ kind: 'session', message: 'بدأ لَمْح' })
  if (!safeStorage.isEncryptionAvailable()) trace('keys', 'DPAPI is not available: keys cannot be saved')
  orchestrator.restore()
  host.start().catch((e: Error) => trace('host', 'did not start', e))
  void mcp.sync()
  void wake()
  updates.start()
  encyclopedia.start()
  void registry.get('unreal.projects')!.run({}, { taskId: '', stepId: '', epoch: 0, signal: new AbortController().signal, log: () => {} }).then((r) => { projects = ((r.data as { projects?: { name: string }[] })?.projects ?? []).map((p) => p.name) }, () => {})
}
