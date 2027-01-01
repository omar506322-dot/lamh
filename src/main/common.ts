/** The few helpers that parts of the app with nothing else in common need. */
import { createServer } from 'node:net'
import type { ToolResult } from '@shared/contracts'

export const done = (summary: string, verified: boolean, data?: unknown): ToolResult => ({ ok: true, verified, summary, ...(data !== undefined && { data }) })
export const failure = (summary: string, error?: string, data?: unknown): ToolResult => ({ ok: false, verified: false, summary, ...(error && { error }), ...(data !== undefined && { data }) })

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true } catch { return false } }

export async function freePort(): Promise<number> {
  const s = createServer()
  await new Promise<void>((ok, fail) => s.once('error', fail).listen(0, '127.0.0.1', ok))
  const { port } = s.address() as { port: number }
  await new Promise((ok) => s.close(ok))
  return port
}
