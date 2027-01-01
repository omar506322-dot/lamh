import { createHash, type Hash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createReadStream, createWriteStream, existsSync, readFileSync, statSync } from 'node:fs'
import { mkdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { once } from 'node:events'
import manifest from '@shared/runtime-assets.json'
import type { Bus, RuntimeGroup } from '@shared/contracts'

export interface Asset { id: string; group: RuntimeGroup; url: string; sha256: string; bytes: number; extract?: string; file?: string; requires?: 'nvidia' | 'no-nvidia' }

/** In a row without a single new byte. A connection that breaks every few minutes still gets there. */
const TRIES = 6
/** A connection that sends nothing for this long is dead, whatever it says. */
const STALL_MS = 30_000
const gb = (n: number): string => (n / 1e9).toFixed(1)

/** Fetches the free local engines, group by group. Same manifest and layout as scripts/fetch-runtime.mjs. */
export function createRuntimeInstaller(dir: string, bus: Bus, hasNvidia: () => boolean, assets = manifest.assets as Asset[], retryMs = 800) {
  const stamp = (id: string): string => join(dir, '.installed', id)
  const needed = (group: RuntimeGroup): Asset[] => assets.filter((a) => a.group === group && (!a.requires || (a.requires === 'nvidia') === hasNvidia()))
  /** An update of the app may bring a newer engine under the same name: the mark of an older one no longer counts. */
  const current = (a: Asset): boolean => existsSync(stamp(a.id)) && readFileSync(stamp(a.id), 'utf8').trim() === a.sha256
  const missing = (group: RuntimeGroup): Asset[] => needed(group).filter((a) => !current(a))
  const running = new Map<RuntimeGroup, Promise<void>>()

  const partial = (a: Asset): string => join(dir, '.download', `${a.id}-${basename(new URL(a.url).pathname)}`)

  /** Continues a file that was cut off, so a weak connection never starts gigabytes over. */
  async function download(a: Asset, tmp: string): Promise<string> {
    let hash: Hash = createHash('sha256')
    let received = 0
    if (existsSync(tmp)) {
      received = (await stat(tmp)).size
      for await (const chunk of createReadStream(tmp)) hash.update(chunk as Uint8Array)
    }
    const dead = new AbortController()
    let watch = setTimeout(() => dead.abort(), STALL_MS)
    const alive = (): void => { clearTimeout(watch); watch = setTimeout(() => dead.abort(), STALL_MS) }
    try {
      const res = await fetch(a.url, { signal: dead.signal, ...(received && { headers: { range: `bytes=${received}-` } }) })
      if (res.status === 416) return hash.digest('hex') // nothing left to fetch; the fingerprint decides
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
      if (res.status !== 206) {
        received = 0
        hash = createHash('sha256')
      }
      const total = received + Number(res.headers.get('content-length')) || a.bytes
      const report = (): void => bus.emit('runtimeInstall', { id: a.id, group: a.group, received, total, phase: 'download' })
      report()
      const out = createWriteStream(tmp, { flags: received ? 'a' : 'w' })
      let failure: Error | undefined
      out.on('error', (e) => (failure = e))
      let reported = received
      try {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          if (failure) throw failure
          alive()
          hash.update(chunk)
          received += chunk.length
          if (!out.write(chunk)) await once(out, 'drain')
          if (received - reported > 2_000_000) {
            reported = received
            report()
          }
        }
      } finally {
        if (!failure) { out.end(); await once(out, 'close') }
      }
      // Cut off without an error: what is here is a beginning, and the next try goes on from it.
      if (received < total) throw new Error('incomplete')
      return hash.digest('hex')
    } finally { clearTimeout(watch) }
  }

  async function install(a: Asset): Promise<void> {
    const want = a.sha256
    const tmp = partial(a)
    await mkdir(dirname(tmp), { recursive: true })
    let got = ''
    const have = (): number => (existsSync(tmp) ? statSync(tmp).size : 0)
    for (let attempt = 1, before = have(); !got; attempt++) {
      try {
        got = await download(a, tmp)
      } catch (e) {
        const now = have()
        if (now > before) attempt = 1
        before = now
        if (attempt >= TRIES) throw new Error('انقطع التنزيل. تأكد من اتصال الإنترنت، وسأكمل من حيث توقف.', { cause: e })
        await new Promise((r) => setTimeout(r, retryMs * attempt))
      }
    }
    if (got !== want) {
      await rm(tmp)
      throw new Error(`بصمة الملف ${basename(tmp)} غير مطابقة، فلم أثبّته.`)
    }
    if (a.extract) {
      bus.emit('runtimeInstall', { id: a.id, group: a.group, received: a.bytes, total: a.bytes, phase: 'extract' })
      const to = join(dir, a.extract)
      await mkdir(to, { recursive: true })
      // System tar (bsdtar) reads both .zip and .tar.bz2 on Windows 10+ and refuses ".." entries.
      const tar = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', tmp, '-C', to], { windowsHide: true })
      const [code] = (await once(tar, 'exit')) as [number]
      if (code !== 0) throw new Error(`تعذّر فك ضغط ${basename(tmp)}`)
      await rm(tmp)
    } else {
      const to = join(dir, a.file!)
      await mkdir(dirname(to), { recursive: true })
      await rename(tmp, to)
    }
    await mkdir(dirname(stamp(a.id)), { recursive: true })
    await writeFile(stamp(a.id), want)
    bus.emit('runtimeInstall', { id: a.id, group: a.group, received: a.bytes, total: a.bytes, phase: 'done' })
  }

  async function fetchGroup(group: RuntimeGroup): Promise<void> {
    const todo = missing(group)
    if (!todo.length) return
    await mkdir(dir, { recursive: true })
    // Archives need their own size again while they are unpacked, and the engines grow about threefold.
    const need = todo.reduce((n, a) => n + a.bytes * (a.extract ? 4 : 1) - (existsSync(partial(a)) ? statSync(partial(a)).size : 0), 0) + 500_000_000
    const { bavail, bsize } = await statfs(dir)
    if (bavail * bsize < need) throw new Error(`المساحة لا تكفي: المطلوب ${gb(need)} جيجا فارغة، والمتاح ${gb(bavail * bsize)}.`)
    const results = await Promise.allSettled(todo.map(install))
    const failed = results.find((r) => r.status === 'rejected')
    if (failed) throw failed.reason
  }

  return {
    ready: (group: RuntimeGroup): boolean => missing(group).length === 0,
    install(group: RuntimeGroup): Promise<void> {
      const going = running.get(group)
      if (going) return going
      const work = fetchGroup(group)
        .catch((e: Error) => {
          bus.emit('runtimeInstall', { id: group, group, received: 0, total: 0, phase: 'failed', error: e.message })
          throw e
        })
        .finally(() => running.delete(group))
      running.set(group, work)
      return work
    }
  }
}
