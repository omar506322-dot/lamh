/**
 * What every check with real windows needs: nobody at the PC, no game, and an end the moment the user is back.
 * Programs that were already open belong to the user and are left alone.
 */
import { spawnSync } from 'node:child_process'
import { freemem } from 'node:os'
import { resolve } from 'node:path'
import type { ToolContext, ToolResult } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { createHostClient } from '../../src/main/host/client'
import { createWindowsTools } from '../../src/main/tools/windows'

const IDLE_SECONDS = 90
const PROBE = `
Add-Type 'using System; using System.Runtime.InteropServices; public class Idle { [StructLayout(LayoutKind.Sequential)] struct L { public uint s, t; } [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref L l); public static uint Seconds() { L l = new L(); l.s = 8; GetLastInputInfo(ref l); return ((uint)Environment.TickCount - l.t) / 1000; } }'
"$([Idle]::Seconds())|$((Get-Process javaw, Minecraft.Windows, RobloxPlayerBeta -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object -ExpandProperty ProcessName) -join ',')"`

/** null when the PC is free; otherwise why not. */
export function busy(): string | null {
  const out = spawnSync('powershell.exe', ['-NoProfile', '-Command', '-'], { input: `${PROBE}\n`, encoding: 'utf8', windowsHide: true }).stdout.trim().split('\n').at(-1) ?? ''
  const [idle, games] = out.split('|')
  // Behind the lock screen nothing can be seen or pressed.
  if (/LogonUI\.exe/i.test(spawnSync('tasklist', ['/fi', 'imagename eq LogonUI.exe', '/nh'], { encoding: 'utf8', windowsHide: true }).stdout)) return 'the screen is locked'
  if (!(Number(idle) >= IDLE_SECONDS)) return `the user was active ${idle} s ago`
  if (games?.trim()) return `a game is running: ${games.trim()}`
  return freemem() < 3 * 2 ** 30 ? 'less than 3 GB of memory is free' : null
}

export async function begin(prepare: () => void = () => undefined) {
  const why = busy()
  if (why) {
    console.log(`NOT RUN  ${why}`)
    process.exit(3)
  }
  const stop = new AbortController()
  const host = createHostClient({ exePath: resolve('runtime/host/NexoraHost.exe'), log: (m, d) => console.log('     ', m, d ?? '') })
  host.onNotification((n) => {
    if (n.method !== 'event.userInput' || stop.signal.aborted) return
    console.log('STOPPED  the user is back')
    stop.abort()
    host.call('host.halt', { epoch: 2, reason: 'the user is back' }).catch(() => undefined)
  })
  await host.start()
  prepare()
  const tools = createWindowsTools({ host, bus: createBus() })
  const ctx: ToolContext = { taskId: 'live', stepId: 's', epoch: 1, signal: stop.signal, log: () => undefined }
  let failures = 0
  const back = () => { if (stop.signal.aborted) throw new Error('the user is back') }
  return {
    host,
    signal: stop.signal,
    async use(name: string, args: Record<string, unknown>): Promise<ToolResult> {
      back()
      const tool = tools.find((t) => t.name === name)!
      const risk = tool.assess?.(args)
      const at = performance.now()
      const r = await tool.run(args, ctx)
      console.log(`      ${name} ${JSON.stringify(args)} → ${Math.round(performance.now() - at)} ms ${r.ok ? 'ok' : 'FAILED'}${r.verified ? ' verified' : ''}${risk ? ` (${risk.risk})` : ''} ${r.summary} ${r.error ?? ''}`)
      back()
      return r
    },
    check(name: string, ok: boolean, detail: unknown = '') {
      if (!ok) failures++
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
    },
    /** The elements of a result as the model gets them. */
    elements: (r: ToolResult) => { const d = r.data as { elements?: string; changed?: string } | undefined; return d?.elements ?? d?.changed ?? '' },
    isOpen: async (process: RegExp) => (await host.call('windows.list', {})).windows.some((w) => process.test(w.processName)),
    async end() {
      await host.dispose()
      console.log(failures ? `${failures} FAILED` : 'ALL PASSED')
      process.exit(stop.signal.aborted ? 3 : failures ? 1 : 0)
    }
  }
}
export type Session = Awaited<ReturnType<typeof begin>>
