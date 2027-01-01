// Downloads the local speech runtime. Each file is hashed while it streams and is only moved into
// place when the SHA-256 matches the publisher's digest. Usage: node scripts/fetch-runtime.mjs [id...]
// Without ids: hearing and speech. The app fetches the brain model itself when the PC has none.
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { basename, dirname, join, resolve } from 'node:path'
import { once } from 'node:events'

const root = resolve(import.meta.dirname, '..')
const dir = process.env.NEXORA_RUNTIME_DIR ?? join(root, 'runtime')
const { assets } = JSON.parse(readFileSync(join(root, 'src/shared/runtime-assets.json'), 'utf8'))
const only = process.argv.slice(2)

async function expectedHash(a) {
  if (!a.sha256.startsWith('@huggingface:')) return a.sha256
  const [, repo, file] = a.sha256.split(':')
  const tree = await (await fetch(`https://huggingface.co/api/models/${repo}/tree/main`)).json()
  const oid = tree.find((f) => f.path === file)?.lfs?.oid
  if (!oid) throw new Error(`no published hash for ${file}`)
  return oid
}

async function install(a) {
  const stamp = join(dir, '.installed', a.id)
  if (existsSync(stamp)) return console.log(`= ${a.id} already installed`)
  const want = await expectedHash(a)
  const tmp = join(dir, '.download', `${a.id}-${basename(new URL(a.url).pathname)}`)
  mkdirSync(dirname(tmp), { recursive: true })
  const res = await fetch(a.url)
  if (!res.ok) throw new Error(`${a.id}: HTTP ${res.status}`)
  const hash = createHash('sha256')
  const out = createWriteStream(tmp)
  for await (const chunk of res.body) {
    hash.update(chunk)
    if (!out.write(chunk)) await once(out, 'drain')
  }
  out.end()
  await once(out, 'close')
  const got = hash.digest('hex')
  if (got !== want) {
    rmSync(tmp)
    throw new Error(`${a.id}: hash mismatch, got ${got}, expected ${want}`)
  }
  if (a.extract) {
    const to = join(dir, a.extract)
    mkdirSync(to, { recursive: true })
    // System tar (bsdtar) reads both .zip and .tar.bz2 on Windows 10+ and refuses ".." entries.
    const r = spawnSync(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/tar.exe'), ['-xf', tmp, '-C', to], { stdio: 'inherit' })
    if (r.status !== 0) throw new Error(`${a.id}: extraction failed`)
    rmSync(tmp)
  } else {
    const to = join(dir, a.file)
    mkdirSync(dirname(to), { recursive: true })
    renameSync(tmp, to)
  }
  mkdirSync(dirname(stamp), { recursive: true })
  writeFileSync(stamp, got)
  console.log(`+ ${a.id} ok (${got.slice(0, 12)}…)`)
}

const results = await Promise.allSettled(assets.filter((a) => (only.length ? only.includes(a.id) : !['brain', 'sharp'].includes(a.group))).map(install))
const bad = results.filter((r) => r.status === 'rejected')
for (const b of bad) console.error('! ' + b.reason.message)
process.exit(bad.length ? 1 : 0)
