import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { BusEvents, NexoraApi } from '@shared/contracts'

function listen<T>(channel: string, fn: (payload: T) => void): () => void {
  const handler = (_: IpcRendererEvent, payload: T) => fn(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}
const call = (name: string, ...args: unknown[]) => ipcRenderer.invoke(`nexora:${name}`, ...args)

const api: NexoraApi = {
  on: (name, fn) => listen<BusEvents[typeof name]>(`bus:${name}`, fn),
  snapshot: () => call('snapshot'),
  session: { start: () => call('session.start'), stop: () => call('session.stop'), reset: () => call('session.reset') },
  sendText: (text) => call('sendText', text),
  setMuted: (muted) => call('setMuted', muted),
  reportLevel: (level) => ipcRenderer.send('nexora:level', level),
  installRuntime: () => call('installRuntime'),
  updates: { check: () => call('updates.check'), install: () => call('updates.install'), notes: () => call('updates.notes') },
  diagnostics: () => call('diagnostics'),
  window: { showSettings: () => call('window.showSettings') },
  notch: { onTouch: (fn) => listen<boolean>('nexora:notch.touched', fn), size: (size) => ipcRenderer.send('nexora:notch.size', size), focus: (on) => ipcRenderer.send('nexora:notch.focus', on) },
  interrupt: (kind) => call('interrupt', kind),
  approve: (id, approved) => call('approve', id, approved),
  settings: { update: (patch) => call('settings.update', patch) },
  keys: { set: (provider, key) => call('keys.set', provider, key), remove: (provider) => call('keys.remove', provider) },
  memory: {
    list: () => call('memory.list'),
    update: (id, text) => call('memory.update', id, text),
    remove: (id) => call('memory.remove', id),
    clear: () => call('memory.clear')
  },
  audio: {
    pushMic: (frame) => ipcRenderer.send('nexora:mic', frame),
    onPlay: (fn) => listen('nexora:play', fn),
    onFlush: (fn) => listen('nexora:flush', fn),
    playback: (e) => ipcRenderer.send('nexora:playback', e)
  },
  realtime: {
    credentials: (provider) => call('realtime.credentials', provider),
    report: (e) => ipcRenderer.send('nexora:voiceEvent', e),
    onCommand: (fn) => listen('nexora:voiceCommand', fn)
  }
}

contextBridge.exposeInMainWorld('nexora', api)
