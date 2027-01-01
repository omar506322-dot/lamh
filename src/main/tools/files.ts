/** Files and folders. Nothing is ever deleted for good, nothing is overwritten without a backup. */
import { createHash } from 'node:crypto'
import { constants, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { copyFile, cp, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import type { HostClient, ToolContext, ToolResult, ToolSpec, WindowInfo } from '@shared/contracts'
import { implement } from '@shared/tool-catalog'
import { type Assessment, createRiskLedger } from '../host/danger'
import { failure, hostFailure } from '../host/errors'
import { assessOpening, createPathGuard, type FileRoots, isExecutable, isObeyed } from '../host/paths'
import { fold, quote, untrusted, words } from '../host/text'

export interface FileToolOptions {
  host: HostClient
  /** Moves to the Recycle Bin (Electron's shell.trashItem). */
  trash: (path: string) => Promise<void>
  /** Opens with the default application; resolves to an error message, empty when it worked (Electron's shell.openPath). */
  openPath: (path: string) => Promise<string>
  roots: FileRoots
}

const MAX_READ_BYTES = 400_000
const MAX_FILE_BYTES = 50_000_000
const SEARCH_MS = 6_000
const SKIP_FOLDERS = /^(node_modules|appdata|\$recycle\.bin|system volume information|__pycache__|venv|dist|obj|intermediate|deriveddatacache)$/i

const done = (summary: string, verified: boolean, data?: unknown): ToolResult => ({ ok: true, verified, summary, ...(data !== undefined && { data }) })
const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex')
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

export type TextEncoding = 'utf8' | 'utf16le' | 'windows-1256'
/** null for binary content. Files from older Arabic programs are often in the Windows Arabic code page. */
export function decodeText(bytes: Buffer): { text: string; encoding: TextEncoding } | null {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: bytes.subarray(2).toString('utf16le'), encoding: 'utf16le' }
  if (bytes.includes(0)) return null
  try {
    // `stream` tolerates a letter cut in half by the read limit.
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: true }), encoding: 'utf8' }
  } catch {
    return { text: new TextDecoder('windows-1256').decode(bytes), encoding: 'windows-1256' }
  }
}

/** Remembers, across sessions, what NEXORA wrote. A file the user has edited since is the user's again. */
function createOwnFiles(file: string) {
  let entries: Map<string, string> | null = null
  const load = () => {
    if (entries) return entries
    try {
      entries = new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>))
    } catch {
      entries = new Map() // First run, or a damaged list: then every existing file counts as the user's.
    }
    return entries
  }
  const save = () => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries([...load()].slice(-5000))))
    renameSync(`${file}.tmp`, file)
  }
  return {
    has(path: string): boolean {
      const hash = load().get(path.toLowerCase())
      try {
        return !!hash && statSync(path).size <= MAX_FILE_BYTES && sha(readFileSync(path)) === hash
      } catch {
        return false
      }
    },
    add(path: string, content: Buffer) {
      load().set(path.toLowerCase(), sha(content))
      save()
    },
    moved(from: string, to: string) {
      const hash = load().get(from.toLowerCase())
      if (!hash) return
      load().delete(from.toLowerCase())
      load().set(to.toLowerCase(), hash)
      save()
    }
  }
}

/** Higher is better; 0 is no match. Compares names without regard to Arabic spelling variants. */
export function scoreName(query: string, name: string): number {
  const q = fold(query)
  const full = fold(name)
  const stem = full.replace(/\.[^.]+$/, '')
  if (full === q || stem === q) return 100
  if (stem.startsWith(q)) return 80
  const wanted = words(query)
  if (wanted.length === 0) return 0
  const have = words(name)
  if (wanted.every((w) => have.includes(w))) return 70
  if (full.includes(q)) return 50
  return wanted.every((w) => full.includes(w)) ? 40 : 0
}

export function createFileTools({ host, trash, openPath, roots }: FileToolOptions): ToolSpec[] {
  const guard = createPathGuard(roots)
  const ledger = createRiskLedger()
  const own = createOwnFiles(join(roots.data, 'created-files.json'))
  const backups = join(roots.data, 'backups')

  const NEEDS_APPROVAL = 'تغيّر الملف بعد طلبك، فصار استبداله يحتاج موافقتك أولاً.'
  const info = (path: string) => stat(path).catch(() => null)

  const REASONS: Record<string, string> = {
    EACCES: 'لا أملك صلاحية على هذا المكان.',
    EPERM: 'ويندوز لم يسمح بذلك. قد يكون الملف مفتوحاً في برنامج آخر.',
    EBUSY: 'الملف مفتوح في برنامج آخر الآن.',
    ENOSPC: 'القرص ممتلئ.',
    ENOENT: 'الملف أو المجلد غير موجود.',
    EEXIST: 'يوجد ملف بهذا الاسم.',
    ENAMETOOLONG: 'اسم الملف أطول من المسموح.'
  }
  const guarded =
    <A>(run: (args: A, ctx: ToolContext) => Promise<ToolResult>) =>
    (args: A, ctx: ToolContext) =>
      run(args, ctx).catch((e: NodeJS.ErrnoException) => (e.code && typeof e.code === 'string' ? failure(REASONS[e.code] ?? 'فشلت العملية على الملف.', `${e.code}: ${e.message}`) : hostFailure(e)))

  /** Refuses before any change once the task was interrupted. */
  const stopped = (ctx: ToolContext) => (ctx.signal.aborted ? failure('توقفت عن التنفيذ.', 'aborted') : null)

  async function backup(path: string): Promise<string> {
    await mkdir(backups, { recursive: true })
    const to = join(backups, `${new Date().toISOString().replace(/[:.]/g, '-')}-${basename(path)}`)
    await copyFile(path, to, constants.COPYFILE_EXCL)
    return to
  }

  const fileOpen = implement('file.open', {
    assess: ({ path }) => {
      const check = guard.check(path, 'open')
      return 'path' in check ? ledger.record('file.open', { path }, assessOpening(check.path)) : null
    },
    run: guarded(async ({ path: input }, ctx) => {
      const check = guard.check(input, 'open')
      if ('refuse' in check) return failure(check.refuse)
      const { path } = check
      const found = await info(path)
      if (!found) return failure(`لم أجد ${quote(basename(path))}.`, 'not found', { path })
      const isFolder = found.isDirectory()
      if (!isFolder && ledger.isNewDanger('file.open', { path: input }, assessOpening(path))) return failure('هذا الملف يشغّل برنامجاً، وأحتاج موافقتك أولاً.', 'needs approval')
      const windows = async (): Promise<WindowInfo[]> => (await host.call('windows.list', {}).catch(() => ({ windows: [] }))).windows
      const before = new Set((await windows()).map((w) => w.windowId))
      const interrupted = stopped(ctx)
      if (interrupted) return interrupted
      const error = await openPath(path)
      if (error) return failure(`لم يستطع ويندوز فتح ${quote(basename(path))}. قد لا يوجد برنامج مناسب له.`, error)
      // Whole words only: "a.txt" must not be recognised in every title that contains an "a".
      const spaced = (s: string) => ` ${words(s).join(' ')} `
      const title = spaced(basename(path, isFolder ? '' : extname(path)))
      for (const until = Date.now() + 8_000; Date.now() < until && !ctx.signal.aborted; ) {
        await new Promise((r) => setTimeout(r, 200))
        const shown = (await windows()).find((w) => (title.trim() && spaced(w.title).includes(title)) || (!before.has(w.windowId) && isFolder && w.title && w.processName.toLowerCase() === 'explorer'))
        if (shown) return done(`فتحت ${quote(basename(path) || path)}.`, true, { path, window: shown })
      }
      return done(`طلبت من ويندوز فتح ${quote(basename(path) || path)}، ولم أرَ نافذته بعد.`, false, { path })
    })
  })

  const fileSearch = implement('file.search', {
    run: guarded(async ({ query, extension }, ctx) => {
      const ext = extension ? `.${extension.replace(/^[.*]+/, '').toLowerCase()}` : null
      const starts = roots.search ?? [roots.desktop, roots.documents, roots.downloads, roots.pictures, roots.music, roots.videos]
      const queue = [...new Set(starts)]
      const hits: { path: string; score: number; folder: boolean }[] = []
      const until = Date.now() + SEARCH_MS
      let complete = true
      const walk = async () => {
        for (let folder = queue.shift(); folder; folder = queue.shift()) {
          if (Date.now() > until || ctx.signal.aborted) {
            complete = false
            return
          }
          for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
            if (entry.isSymbolicLink() || entry.name.startsWith('.') || entry.name.startsWith('~$')) continue
            const path = join(folder, entry.name)
            const isFolder = entry.isDirectory()
            if (isFolder && !SKIP_FOLDERS.test(entry.name)) queue.push(path)
            const score = ext && (isFolder || extname(entry.name).toLowerCase() !== ext) ? 0 : scoreName(query, entry.name)
            if (score > 0 && guard.allows(path)) hits.push({ path, score, folder: isFolder })
          }
        }
      }
      // Eight readers share the queue; a worker that finds it empty may be early, so it runs until all folders are done.
      while (queue.length > 0 && complete) await Promise.all(Array.from({ length: 8 }, walk))
      const interrupted = stopped(ctx)
      if (interrupted) return interrupted
      const best = hits.sort((a, b) => b.score - a.score || a.path.length - b.path.length).slice(0, 25)
      const detailed = await Promise.all(best.map(async (h) => ({ h, s: await info(h.path) })))
      const text = detailed.map(({ h, s }) => `${h.path}${h.folder ? '\\' : ` (${Math.ceil((s?.size ?? 0) / 1024)} KB, ${s?.mtime.toISOString().slice(0, 16).replace('T', ' ')})`}`).join('\n')
      const partial = complete ? '' : ' لم يكفِ الوقت للبحث في كل المجلدات.'
      if (best.length === 0) return done(`لم أجد ملفاً باسم ${quote(query)}.${partial}`, complete, { complete, results: '' })
      return done(best.length === 1 ? `وجدت ${quote(basename(best[0]!.path))}.${partial}` : `وجدت ${hits.length} نتيجة، أقربها ${quote(basename(best[0]!.path))}.${partial}`, true, { complete, total: hits.length, best: best[0]!.path, results: untrusted('file names', text) })
    })
  })

  const fileRead = implement('file.read', {
    run: guarded(async ({ path: input }) => {
      const check = guard.check(input, 'read')
      if ('refuse' in check) return failure(check.refuse)
      const { path } = check
      const found = await info(path)
      if (!found) return failure(`لم أجد ${quote(basename(path))}.`, 'not found', { path })
      if (found.isDirectory()) {
        const names = (await readdir(path, { withFileTypes: true })).filter((e) => guard.allows(join(path, e.name))).map((e) => e.name + (e.isDirectory() ? '\\' : ''))
        return done(`في المجلد ${quote(basename(path) || path)} ${names.length} عنصراً.`, true, { path, entries: untrusted(`folder: ${path}`, names.slice(0, 300).join('\n')), truncated: names.length > 300 })
      }
      const handle = await open(path, 'r')
      let bytes: Buffer
      try {
        const buffer = Buffer.alloc(Math.min(found.size, MAX_READ_BYTES))
        bytes = buffer.subarray(0, (await handle.read(buffer, 0, buffer.length, 0)).bytesRead)
      } finally {
        await handle.close()
      }
      const decoded = decodeText(bytes)
      if (!decoded) return failure(`${quote(basename(path))} ليس ملفاً نصياً. أستطيع فتحه في برنامجه.`, 'binary file', { path })
      const truncated = found.size > MAX_READ_BYTES
      return done(`قرأت ${quote(basename(path))}${truncated ? '، الجزء الأول منه لأنه كبير' : ''}.`, true, { path, size: found.size, truncated, content: untrusted(`file: ${path}`, decoded.text) })
    })
  })

  /** Writing over somebody's work, or producing something that runs, needs the user's yes. */
  function assessWrite(path: string, mode: string): Assessment | null {
    if (isExecutable(path)) return { risk: 'sensitive', category: 'run_code', reason: 'إنشاء ملف قابل للتشغيل' }
    if (isObeyed(path)) return { risk: 'sensitive', category: 'run_code', reason: `كتابة ملف إعدادات تنفّذه برامج أخرى: ${basename(path)}` }
    if (mode === 'overwrite' && existsSync(path) && !own.has(path)) return { risk: 'sensitive', reason: `استبدال ملف موجود لم أنشئه: ${basename(path)}` }
    return null
  }

  const fileWrite = implement('file.write', {
    assess: (a) => {
      const check = guard.check(a.path, 'change')
      return 'path' in check ? ledger.record('file.write', a, assessWrite(check.path, a.mode)) : null
    },
    run: guarded(async (a, ctx) => {
      const check = guard.check(a.path, 'change')
      if ('refuse' in check) return failure(check.refuse)
      const { path } = check
      const before = await info(path)
      if (before?.isDirectory()) return failure(`${quote(basename(path))} مجلد وليس ملفاً.`, 'is a folder')
      if (before && a.mode === 'create') return failure(`يوجد ملف باسم ${quote(basename(path))}. أستبدله أم أختار اسماً آخر؟`, 'exists', { path })
      if (before && before.size > MAX_FILE_BYTES) return failure('الملف كبير جداً على هذا التعديل.', 'too large')
      if (ledger.isNewDanger('file.write', a, assessWrite(path, a.mode))) return failure(NEEDS_APPROVAL, 'needs approval')

      let content = Buffer.from(a.content, 'utf8')
      const wasOurs = before ? own.has(path) : true
      if (before && a.mode === 'append') {
        const old = await readFile(path)
        const encoding = decodeText(old)?.encoding
        if (encoding !== 'utf8' && encoding !== 'utf16le') return failure('ترميز هذا الملف قديم أو غير نصي، والإضافة إليه قد تفسده.', `encoding ${encoding ?? 'binary'}`)
        content = Buffer.concat([old, encoding === 'utf16le' ? Buffer.from(a.content, 'utf16le') : content])
      }
      const interrupted = stopped(ctx)
      if (interrupted) return interrupted
      const saved = before ? await backup(path) : undefined
      await mkdir(dirname(path), { recursive: true })
      if (before) {
        // Written beside it and swapped in, so a crash leaves the old file or the new one, never half of one.
        const temporary = join(dirname(path), `.${basename(path)}.nexora-${process.pid}`)
        try {
          await writeFile(temporary, content, { flag: 'wx' })
          await rename(temporary, path)
        } catch (e) {
          await rm(temporary, { force: true })
          throw e
        }
      } else await writeFile(path, content, { flag: 'wx' }) // wx: a file that appeared meanwhile is not ours to replace.
      const verified = (await readFile(path)).equals(content)
      if (!verified) return failure(`كتبت ${quote(basename(path))}، لكن محتواه يختلف عمّا طلبته.`, 'content differs after writing', { path, backup: saved })
      if (wasOurs) own.add(path, content)
      const sentence = !before ? `أنشأت ${quote(basename(path))}` : a.mode === 'append' ? `أضفت النص إلى ${quote(basename(path))}` : `عدّلت ${quote(basename(path))}`
      return done(`${sentence}${saved ? ' واحتفظت بنسخة من القديم' : ''}.`, true, { path, bytes: content.length, backup: saved })
    })
  })

  const fileMkdir = implement('file.mkdir', {
    run: guarded(async ({ path: input }) => {
      const check = guard.check(input, 'change')
      if ('refuse' in check) return failure(check.refuse)
      const { path } = check
      const before = await info(path)
      if (before?.isDirectory()) return done(`المجلد ${quote(basename(path))} موجود أصلاً.`, true, { path })
      if (before) return failure(`يوجد ملف باسم ${quote(basename(path))}.`, 'exists')
      await mkdir(path, { recursive: true })
      const made = (await info(path))?.isDirectory() ?? false
      return made ? done(`أنشأت المجلد ${quote(basename(path))}.`, true, { path }) : failure('لم يُنشأ المجلد.', 'not there afterwards')
    })
  })

  const destination = (from: string, to: string): ReturnType<typeof guard.check> => {
    // A bare name renames in place; an existing folder means "into it".
    const target = /[\\/]/.test(to) || 'path' in knownFolder(to) ? to : join(dirname(from), to.trim())
    const check = guard.check(target, 'open')
    if ('refuse' in check) return check
    const final = existsSync(check.path) && statSync(check.path).isDirectory() && !same(check.path, from) ? join(check.path, basename(from)) : check.path
    return guard.check(final, 'change')
  }
  const knownFolder = (name: string): { path: string } | { none: true } => {
    const check = guard.check(name, 'open')
    return 'path' in check && !same(basename(check.path), name.trim()) && existsSync(check.path) ? check : { none: true }
  }

  const fileMove = implement('file.move', {
    assess: ({ from, to }) => {
      const source = guard.check(from, 'change')
      if ('refuse' in source) return null
      const target = destination(source.path, to)
      const runs = (path: string) => isExecutable(path) || isObeyed(path)
      return 'path' in target && runs(target.path) && !runs(source.path) ? { risk: 'sensitive', category: 'run_code', reason: 'تحويل ملف إلى ملف قابل للتشغيل' } : null
    },
    run: guarded(async ({ from, to }, ctx) => {
      const source = guard.check(from, 'change')
      if ('refuse' in source) return failure(source.refuse)
      const before = await info(source.path)
      if (!before) return failure(`لم أجد ${quote(basename(source.path))}.`, 'not found')
      const target = destination(source.path, to)
      if ('refuse' in target) return failure(target.refuse)
      const caseOnly = same(source.path, target.path)
      if (source.path === target.path) return done('الملف في مكانه أصلاً.', true, { path: target.path })
      if (!caseOnly && existsSync(target.path)) return failure(`يوجد ${quote(basename(target.path))} في الوجهة، ولن أستبدله.`, 'exists', { path: target.path })
      const interrupted = stopped(ctx)
      if (interrupted) return interrupted
      await mkdir(dirname(target.path), { recursive: true })
      try {
        await rename(source.path, target.path)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e
        // Another drive: copy, then the original goes to the Recycle Bin instead of being deleted.
        await cp(source.path, target.path, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true })
        const copied = await info(target.path)
        if (!copied || (before.isFile() && copied.size !== before.size)) return failure('لم تكتمل النسخة على القرص الآخر، والأصل باقٍ مكانه.', 'copy incomplete', { path: target.path })
        await trash(source.path)
      }
      const verified = existsSync(target.path) && (caseOnly || !existsSync(source.path))
      own.moved(source.path, target.path)
      const renamed = same(dirname(source.path), dirname(target.path))
      return verified
        ? done(renamed ? `صار اسمه ${quote(basename(target.path))}.` : `نقلت ${quote(basename(source.path))} إلى ${quote(basename(dirname(target.path)) || dirname(target.path))}.`, true, { from: source.path, path: target.path })
        : failure('لم يكتمل النقل.', 'source or destination not as expected', { path: target.path })
    })
  })

  const fileTrash = implement('file.trash', {
    assess: ({ path }) => {
      const check = guard.check(path, 'change')
      return 'path' in check ? { risk: 'sensitive', category: 'delete_files', reason: `نقل إلى سلة المحذوفات: ${check.path}` } : null
    },
    run: guarded(async ({ path: input }, ctx) => {
      const check = guard.check(input, 'change')
      if ('refuse' in check) return failure(check.refuse)
      const { path } = check
      if (!existsSync(path)) return failure(`لم أجد ${quote(basename(path))}.`, 'not found')
      const interrupted = stopped(ctx)
      if (interrupted) return interrupted
      await trash(path)
      return existsSync(path) ? failure(`${quote(basename(path))} ما زال في مكانه.`, 'still there after trashing') : done(`نقلت ${quote(basename(path))} إلى سلة المحذوفات.`, true, { path })
    })
  })

  return [fileOpen, fileSearch, fileRead, fileWrite, fileMkdir, fileMove, fileTrash]
}
