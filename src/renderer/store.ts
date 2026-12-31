import { useSyncExternalStore } from 'react'
import type { ActionLogEntry, ApprovalRequest, AssistantState, BrainProviderId, BusEvents, CostSummary, NexoraApi, Settings, Task } from '@shared/contracts'
import { dict, type Dict } from './i18n'

declare global {
  interface Window { nexora: NexoraApi }
}
export const api = window.nexora

export interface Message { id: string; who: 'user' | 'assistant'; text: string; at: number; open: boolean }
export interface UiState {
  ready: boolean
  state: AssistantState
  detail?: string
  session: BusEvents['session']
  settings: Settings
  keys: Record<BrainProviderId, boolean>
  runtimeReady: boolean
  install: Record<string, BusEvents['runtimeInstall']>
  partial: string
  messages: Message[]
  tasks: Task[]
  log: ActionLogEntry[]
  approvals: ApprovalRequest[]
  cost: CostSummary | null
  screen: BusEvents['screen'] | null
  offline: boolean
  update: BusEvents['update']
  /** The version this start is the first of, after an update. */
  updatedTo: string | null
  notice: string | null
  /** The same words a second time are news again. */
  noticeAt: number
}

let state = { ready: false, state: 'idle', session: { active: false, muted: false, starting: false }, keys: {}, install: {}, partial: '', messages: [], tasks: [], log: [], approvals: [], cost: null, screen: null, offline: false, update: { phase: 'off', current: '' }, updatedTo: null, notice: null, noticeAt: 0, runtimeReady: false } as unknown as UiState
const listeners = new Set<() => void>()
export const getState = () => state
export function set(patch: Partial<UiState>) {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}
export const warn = (notice: string) => set({ notice, noticeAt: Date.now() })
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l))
export const useStore = <T,>(pick: (s: UiState) => T): T => useSyncExternalStore(subscribe, () => pick(state))
export const useT = (): Dict => useStore((s) => dict[s.settings?.uiLanguage ?? 'ar'])

const MAX = 200
function say(who: Message['who'], id: string, text: string, open: boolean, at: number) {
  const i = state.messages.findIndex((m) => m.id === id)
  const messages = [...state.messages]
  if (i >= 0) messages[i] = { ...messages[i]!, text, open }
  else messages.push({ id, who, text, at, open })
  set({ messages: messages.slice(-MAX) })
}

const newest = (tasks: Task[]) => [...tasks].sort((a, b) => b.createdAt - a.createdAt).slice(0, 50)

let replyId = 0
let replyOpen = false

export async function connect() {
  // Listeners first, snapshot second: nothing that happens in between is lost.
  api.on('state', (e) => set({ state: e.state, detail: e.detail }))
  api.on('session', (session) => set({ session, ...(session.active ? {} : { partial: '', offline: false }) }))
  api.on('settings', (settings) => set({ settings }))
  api.on('task', (t) => set({ tasks: newest([t, ...state.tasks.filter((x) => x.id !== t.id)]) }))
  api.on('log', (e) => set({ log: [e, ...state.log].slice(0, MAX) }))
  api.on('approval', (a) => set({ approvals: [...state.approvals.filter((x) => x.id !== a.id), a] }))
  api.on('approvalResolved', ({ id }) => set({ approvals: state.approvals.filter((a) => a.id !== id) }))
  api.on('cost', (cost) => set({ cost }))
  api.on('update', (update) => set({ update }))
  api.on('screen', (screen) => set({ screen }))
  api.on('runtimeInstall', (e) => {
    // One file that failed ends its whole group; the others would look as if they were still coming.
    const others = Object.entries(state.install).filter(([, i]) => i.group !== e.group || (e.phase === 'failed' ? i.phase === 'done' : i.phase !== 'failed'))
    const install = { ...Object.fromEntries(others), [e.id]: e }
    set({ install })
    if (e.phase === 'done') void refresh()
  })
  api.on('voice', (e) => {
    if (e.type === 'partial') set({ partial: e.text })
    else if (e.type === 'final') {
      set({ partial: '' })
      if (e.text.trim()) say('user', e.utteranceId, e.text, false, e.at)
    } else if (e.type === 'assistant_text') {
      if (!replyOpen) replyId++
      replyOpen = !e.done
      if (e.text.trim()) say('assistant', `reply-${replyId}`, e.text, !e.done, e.at)
    } else if (e.type === 'connected') set({ offline: false })
    else if (e.type === 'disconnected') set({ offline: e.willRetry })
    else if (e.type === 'error') warn(e.message)
  })
  await refresh()
  set({ ready: true })
}

export async function refresh() {
  const s = await api.snapshot()
  set({ state: s.state, tasks: newest(s.tasks), log: s.log, approvals: s.approvals, settings: s.settings, cost: s.cost, keys: s.keys, runtimeReady: s.runtimeReady, session: s.session, update: s.update, updatedTo: s.updatedTo })
}

/** Runs a bridge call and shows its failure instead of swallowing it. */
export async function act<T>(p: Promise<T>): Promise<T | undefined> {
  try {
    const result = await p
    if (state.notice) set({ notice: null })
    return result
  } catch (e) {
    const raw = e instanceof Error ? e.message : String(e)
    warn(raw.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    return undefined
  }
}
