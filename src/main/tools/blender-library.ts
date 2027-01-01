/** Finished CC0 models of real things, from Poly Haven. https://polyhaven.com — free for any use. */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize } from 'node:path'

const API = 'https://api.polyhaven.com'
/** Their terms ask for the name of the program, and nothing else is told. */
const HEADERS = { 'user-agent': 'LAMH', referer: 'https://github.com/omar506322-dot/lamh' }
const WEEK = 7 * 86_400_000

interface Entry { name: string; categories: string[]; tags: string[]; category?: string; download_count?: number }
export interface Model { id: string; name: string; file: string; page: string }

const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1).map((w) => w.replace(/(?<=[^s])s$/, ''))
const LOOSE = new Set(['the', 'an', 'of', 'with', 'and', 'for', 'model', '3d', 'realistic', 'real', 'nice', 'beautiful', 'high', 'quality', 'object'])

/** A car under a cloth, a trolley. */
const NOT_WHAT_IT_SAYS = new Set(['covered_car', 'hand_truck'])
/** The thing itself has to be in the name or the tags; colours and styles only decide between several. */
export function pick(catalog: Record<string, Entry>, query: string): { id: string; entry: Entry } | null {
  const asked = words(query).filter((w) => !LOOSE.has(w))
  const noun = asked.at(-1)
  if (!noun) return null
  let best: { id: string; entry: Entry; score: number } | null = null
  for (const [id, entry] of Object.entries(catalog)) {
    if (NOT_WHAT_IT_SAYS.has(id)) continue
    const name = words(`${entry.name} ${id.replace(/_/g, ' ')}`)
    const tags = new Set([...entry.tags, ...entry.categories, entry.category ?? ''].flatMap(words))
    const joined = name.join('')
    const has = (w: string): number => (name.includes(w) ? 6 : joined.includes(w) && w.length > 3 ? 5 : tags.has(w) ? 2 : 0)
    if (!has(noun)) continue
    // "Potted plant" is a plant; "plant pot" is not.
    const last = name.filter((w) => !/^\d+$/.test(w)).at(-1)
    const score = asked.reduce((n, w) => n + has(w) * (w === noun ? 2 : 1), 0) + (last === noun ? 5 : 0) - name.length * 0.3 + Math.min(1, (entry.download_count ?? 0) / 100_000)
    if (!best || score > best.score) best = { id, entry, score }
  }
  return best && { id: best.id, entry: best.entry }
}

export function createModelLibrary(dir: string, get: typeof fetch = fetch) {
  async function json(url: string, signal: AbortSignal): Promise<any> {
    const r = await get(url, { headers: HEADERS, signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) })
    if (!r.ok) throw new Error(`Poly Haven: HTTP ${r.status}`)
    return r.json()
  }
  async function catalog(signal: AbortSignal): Promise<Record<string, Entry>> {
    const file = join(dir, 'catalog.json')
    const age = await stat(file).then((s) => Date.now() - s.mtimeMs, () => Infinity)
    if (age < WEEK) return JSON.parse(await readFile(file, 'utf8'))
    try {
      const fresh = await json(`${API}/assets?t=models`, signal)
      await mkdir(dir, { recursive: true })
      await writeFile(file, JSON.stringify(fresh))
      return fresh
    } catch (e) {
      if (age === Infinity || signal.aborted) throw e
      return JSON.parse(await readFile(file, 'utf8'))
    }
  }
  async function fetchFile(from: { url: string; md5: string; size: number }, to: string, signal: AbortSignal): Promise<void> {
    if (existsSync(to) && (await stat(to)).size === from.size) return
    if (new URL(from.url).hostname !== 'dl.polyhaven.org') throw new Error('unexpected address')
    const r = await get(from.url, { headers: HEADERS, signal: AbortSignal.any([signal, AbortSignal.timeout(120_000)]) })
    if (!r.ok) throw new Error(`Poly Haven: HTTP ${r.status}`)
    const data = Buffer.from(await r.arrayBuffer())
    if (createHash('md5').update(data).digest('hex') !== from.md5) throw new Error('the file arrived damaged')
    await mkdir(dirname(to), { recursive: true })
    await writeFile(`${to}.part`, data)
    await rename(`${to}.part`, to)
  }
  return {
    async find(query: string, signal: AbortSignal): Promise<Model | null> {
      const found = pick(await catalog(signal), query)
      if (!found) return null
      const { id, entry } = found
      if (!/^[\w-]+$/.test(id)) return null
      const home = join(dir, id)
      const files = await json(`${API}/files/${id}`, signal)
      const blend = files.blend?.['1k']?.blend ?? files.blend?.['2k']?.blend
      if (!blend) return null
      const main = join(home, `${id}.blend`)
      const parts = Object.entries((blend.include ?? {}) as Record<string, { url: string; md5: string; size: number }>).map(([path, from]) => {
        const safe = normalize(path)
        if (isAbsolute(safe) || safe.startsWith('..')) throw new Error('unexpected path')
        return fetchFile(from, join(home, safe), signal)
      })
      try {
        await Promise.all([fetchFile(blend, main, signal), ...parts])
      } catch (e) {
        if (!signal.aborted) await rm(main, { force: true })
        throw e
      }
      return { id, name: entry.name, file: main, page: `https://polyhaven.com/a/${id}` }
    }
  }
}
export type ModelLibrary = ReturnType<typeof createModelLibrary>
