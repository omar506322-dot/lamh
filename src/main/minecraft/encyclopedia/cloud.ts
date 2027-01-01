/**
 * New buildings without a new version of the app: a newer copy of the encyclopedia is read from the project's public page and
 * kept beside the settings. It is fetched without any word about the user, and it can only name materials and shapes the
 * program already knows; what does not read without a single fault is not used.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { takeBook } from './index'

export const SOURCE = 'https://raw.githubusercontent.com/omar506322-dot/lamh/main/encyclopedia/minecraft.txt'
const MOST_BYTES = 2_000_000
const PATIENCE_MS = 20_000
export const FIRST_LOOK = 25_000
export const AGAIN = 24 * 3600_000
/** Without a connection it is tried again sooner. */
export const RETRY = 30 * 60_000

export interface CloudBookOptions {
  /** Where the newest copy is kept. */
  file: string
  /** The user allows the app to look for updates by itself. */
  auto(): boolean
  log(message: string, detail?: unknown): void
  fetch?: typeof fetch
}

export function createCloudBook({ file, auto, log, fetch: get = fetch }: CloudBookOptions) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = new AbortController()

  /** The copy of an earlier day. */
  const load = async (): Promise<void> => {
    const text = await readFile(file, 'utf8').catch(() => null)
    if (text === null) return
    const { taken, why } = takeBook(text)
    log(taken ? 'encyclopedia: the kept copy is in use' : `encyclopedia: the kept copy is not used (${why})`)
  }

  async function read(): Promise<string> {
    const response = await get(SOURCE, { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(PATIENCE_MS)]), credentials: 'omit', redirect: 'error' })
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`)
    const chunks: Uint8Array[] = []
    let size = 0
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      if ((size += chunk.length) > MOST_BYTES) throw new Error('too large')
      chunks.push(chunk)
    }
    return Buffer.concat(chunks).toString('utf8')
  }

  /** True when the page could be read, whether or not it held something new. */
  async function look(): Promise<boolean> {
    try {
      const text = await read()
      const { taken, why } = takeBook(text)
      log(taken ? 'encyclopedia: a newer copy is in use' : `encyclopedia: nothing taken (${why})`)
      if (!taken) return true
      await mkdir(dirname(file), { recursive: true })
      await writeFile(`${file}.part`, text)
      await rename(`${file}.part`, file)
      return true
    } catch (e) {
      if (!stop.signal.aborted) log('encyclopedia: could not be read', e)
      return false
    }
  }
  function plan(ms: number): void {
    clearTimeout(timer)
    timer = setTimeout(() => void (auto() ? look() : Promise.resolve(true)).then((ok) => { if (!stop.signal.aborted) plan(ok ? AGAIN : RETRY) }), ms)
    timer.unref?.()
  }

  return { load, look, start(): void { void load(); plan(FIRST_LOOK) }, dispose(): void { clearTimeout(timer); stop.abort() } }
}
