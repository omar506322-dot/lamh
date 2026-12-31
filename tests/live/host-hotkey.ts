/** Presses the global emergency stop from another process while the host is typing into this script's own window. */
import { type ChildProcess, spawn } from 'node:child_process'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { createHostClient, HostError } from '../../src/main/host/client'

const root = resolve('.')
const host = createHostClient({ exePath: join(root, 'runtime/host/NexoraHost.exe'), log: (m, d) => console.log('     ', m, d ?? '') })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const started: ChildProcess[] = []
let failures = 0
const check = (name: string, ok: boolean, detail: unknown = '') => {
  if (!ok) failures++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
}
let lastUserInput = Date.now()
const hotkeys: { name: string; at: number }[] = []
host.onNotification((n) => {
  if (n.method === 'event.userInput') lastUserInput = Date.now()
  if (n.method === 'event.hotkey') hotkeys.push({ name: n.params.name, at: performance.now() })
})
/** Waits for a line on stdin, so that starting PowerShell does not count. */
const PRESS = `Add-Type -Namespace K -Name B -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);'
[Console]::Out.WriteLine('ready'); $null = [Console]::In.ReadLine(); $key = [byte]$env:NEXORA_KEY; $z = [UIntPtr]::Zero
[K.B]::keybd_event(0x11,0,0,$z); [K.B]::keybd_event(0x12,0,0,$z); [K.B]::keybd_event($key,0,0,$z); [K.B]::keybd_event($key,0,2,$z); [K.B]::keybd_event(0x12,0,2,$z); [K.B]::keybd_event(0x11,0,2,$z)`
async function presser(key: number) {
  const p = spawn('powershell.exe', ['-NoProfile', '-Command', PRESS], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, NEXORA_KEY: String(key) } })
  started.push(p)
  await once(p.stdout!, 'data')
  return () => p.stdin!.write('\n')
}
try {
  await host.start()
  for (const until = Date.now() + 60_000; Date.now() - lastUserInput < 4000; await sleep(200)) if (Date.now() > until) throw new Error('the user is busy at the PC; run the check later')
  const title = `NEXORA Hotkey Test ${process.pid}`
  started.push(spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', join(root, 'tests/live/host-testwindow.ps1'), '-Title', title], { windowsHide: true, stdio: 'ignore' }))
  const { window } = await host.call('windows.waitFor', { titleContains: title, timeoutMs: 20_000 })
  if (!window) throw new Error('the test window did not appear')
  const stop = await presser(0x20)
  const listen = await presser(0x4e)
  await host.call('windows.focus', { epoch: 1, windowId: window.windowId })
  const field = (await host.call('ui.find', { windowId: window.windowId, name: 'نص الاختبار', role: 'edit' })).elements[0]!
  await host.call('ui.act', { epoch: 1, elementId: field.elementId, action: 'focus' })
  const text = async () => (await host.call('ui.find', { role: 'focused' })).elements[0]?.value?.length ?? 0
  let endedAt = 0
  const typing = host.call('input.type', { epoch: 1, text: 'abcdefghij '.repeat(400) }).then(() => 0, (e: HostError) => ((endedAt = performance.now()), e.code))
  await sleep(500)
  stop()
  const code = await typing
  const length = await text()
  await sleep(700)
  check('Ctrl+Alt+Space halts the host by itself', code === -32002 && hotkeys[0]?.name === 'emergencyStop', { code, hotkeys: hotkeys.length, typingEndedAfterEventMs: Math.round((endedAt - hotkeys[0]!.at) * 10) / 10 })
  check('nothing is typed afterwards', length === (await text()), { length })
  check('refused until resume', (await host.call('input.move', { epoch: 1, x: 5, y: 5 }).then(() => 0, (e: HostError) => e.code)) === -32002)
  listen()
  await sleep(400)
  check('Ctrl+Alt+N asks to listen', hotkeys.at(-1)?.name === 'toggleListen')
  await host.call('host.resume', { epoch: 2 })
  check('works again after resume', (await host.call('ui.act', { epoch: 2, elementId: field.elementId, action: 'setValue', value: '' })).ok)
} catch (e) {
  check('run', false, e instanceof Error ? (e.stack ?? e.message) : String(e))
} finally {
  await host.dispose()
  for (const p of started) if (p.exitCode === null) p.kill()
  console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
  process.exit(failures ? 1 : 0)
}
