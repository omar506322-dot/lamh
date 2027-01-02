/** Building in Minecraft by typing commands into the running game: a design or free parts, changes, undo, and a few world commands. */
import { topicNamed } from '../minecraft/topics'
import { buildingIn } from '../nlu/minecraft'
import type { Bus, HostClient, Risk, SensitiveCategory, ToolContext, ToolSpec } from '@shared/contracts'
import { implement, type ToolArgs } from '@shared/tool-catalog'
import { hostFailure } from '../host/errors'
import { quote } from '../host/text'
import { findMaterial } from '../minecraft/blocks'
import { createBuilder } from '../minecraft/builder'
import type { Design } from '../minecraft/designs'
import { gamePlaces, type GamePlaces } from '../minecraft/game'
import type { Pace } from '../minecraft/hands'
import { DESIGN_NAMES as NAMES } from '../minecraft/names'
import { MODE_NAMES } from '../minecraft/menus'
import { book, catalogAnswer, coasterLike, entryNamed, searchKinds, styleNamed } from '../minecraft/encyclopedia'

interface MinecraftToolOptions { host: HostClient; bus: Bus; now?: () => number; /** Where games keep their files; tests give their own. */ places?: GamePlaces; pace?: Pace; tick?: number }

const SIZE = { small: 'صغير', medium: '', large: 'كبير', huge: 'ضخم' } as const
const FEMININE = new Set<Design>(['castle', 'lighthouse', 'ship', 'pixel_art', 'garden', 'farm', 'fountain'])
const said = (m: string | undefined): string => (m ? findMaterial(m)?.ar ?? m : '')

function buildTitle(a: ToolArgs<'minecraft.build'>): string {
  if (a.resume) return 'أكمل البناء في ماينكرافت'
  if (a.again) return 'أبنيه في ماينكرافت'
  const kind = a.kind ? entryNamed(book(), a.kind) : null
  const topic = topicNamed(a.about)
  const name = a.purpose?.trim() || (topic && kind ? `${kind.ar} ${topic.ar}` : topic && a.design ? `${NAMES[a.design]} ${topic.ar}` : kind ? kind.ar : a.design ? NAMES[a.design] : a.art ? NAMES.pixel_art : 'بناء خاص')
  const style = a.style ? styleNamed(book(), a.style) : null
  const size = a.size && SIZE[a.size] ? ` ${SIZE[a.size]}${(!kind && a.design && FEMININE.has(a.design)) || (kind && /^\S+ة(?: |$)/.test(kind.ar)) ? 'ة' : ''}` : ''
  const looks = [style && `بستايل ${style.ar}`, a.walls && `من ${said(a.walls)}`, a.roof && `بسقف ${said(a.roof)}`].filter(Boolean).join(' و')
  return `أبني ${name}${a.purpose ? '' : size}${looks && !a.purpose ? ` ${looks}` : ''} في ماينكرافت`
}
function changeTitle(a: ToolArgs<'minecraft.change'>): string {
  const what = [
    a.style && (a.style === 'another' ? 'ستايل آخر' : `ستايل ${styleNamed(book(), a.style)?.ar ?? coasterLike(a.style)?.ar ?? a.style}`), a.scale !== undefined && (a.scale >= 1 ? 'أكبّره' : 'أصغّره'), a.size && `الحجم ${SIZE[a.size] || 'وسط'}`, a.taller !== undefined && (a.taller >= 1 ? 'أعلّيه' : 'أوطّيه'),
    a.floors !== undefined && `${a.floors} طوابق`, a.addFloors !== undefined && (a.addFloors > 0 ? 'أزيد طابق' : 'أنقص طابق'),
    a.walls && `الحيطان ${said(a.walls)}`, a.roof && `السقف ${said(a.roof)}`, a.floor && `الأرضية ${said(a.floor)}`, a.trim && `الأطراف ${said(a.trim)}`, a.base && `القاعدة ${said(a.base)}`, a.accent && `التفاصيل ${said(a.accent)}`,
    a.kind && `يصير ${entryNamed(book(), a.kind)?.ar ?? a.kind}`, a.about && `موضوعه ${topicNamed(a.about)?.ar ?? a.about}`, a.text && 'الكتابة', a.add?.length && 'أضيف عليه'
  ].filter(Boolean).join('، ')
  return `تعديل البناء: ${what || 'بدون تغيير'}`
}

function worldTitle(a: ToolArgs<'minecraft.world'>): string {
  if (a.action === 'leave') return 'أخرج من عالم ماينكرافت إلى القائمة'
  if (a.action === 'open') return a.name ? `أفتح عالم ${quote(a.name, 32)} في ماينكرافت` : 'أفتح آخر عالم في ماينكرافت'
  return `أنشئ عالم ماينكرافت جديداً${a.name ? ` ${quote(a.name, 32)}` : ''}${a.mode ? ` بنمط ${MODE_NAMES[a.mode]}` : ''}${a.type === 'flat' ? '، أرضه مسطحة' : ''}`
}

const GOING = { open: 'إلى مكان مفتوح', build: 'إلى البناء', surface: 'إلى السطح', up: 'إلى أعلى', down: 'إلى أسفل', forward: 'إلى الأمام', back: 'إلى الخلف', left: 'إلى اليسار', right: 'إلى اليمين' } as const

const REFUSED = /^(op|deop|ban|ban-ip|banlist|pardon|pardon-ip|kick|stop|whitelist|allowlist|permission|save-all|save-off|save-on|reload|function|schedule|datapack|publish|debug|perf|jfr|transfer|connect|wsserver|setmaxplayers|script|scriptevent|changesetting|tick|return|test)$/
const FREE = /^(time|weather|gamemode|difficulty|tp|teleport|give|effect|xp|experience|seed|locate|spawnpoint|daylock|alwaysday|help|list|playsound|title|particle)$/

/** What a command may do without asking. An "execute … run x" is judged by its x. */
export function judge(command: string): { verdict: 'free' | 'ask' | 'refuse'; why?: string } {
  if (/[\r\n]/.test(command)) return { verdict: 'refuse', why: 'أكثر من أمر في سطر واحد' }
  const words = command.trim().replace(/^\/+/, '').toLowerCase().split(/\s+/)
  // Whatever stands behind any "run" counts, however deeply it is nested.
  const heads = [words[0]!, ...words.flatMap((w, i) => (w === 'run' && words[i + 1] ? [words[i + 1]!] : []))].map((w) => w.replace(/^\/+/, '').replace(/^minecraft:/, ''))
  const refused = heads.find((h) => REFUSED.test(h))
  if (refused) return { verdict: 'refuse', why: refused }
  if (heads.some((h) => h !== 'execute' && !FREE.test(h))) return { verdict: 'ask' }
  if (/\b(tnt|end_crystal|command_block|wither|barrier|bedrock|lava_bucket)\b/.test(command.toLowerCase())) return { verdict: 'ask' }
  return { verdict: 'free' }
}

export function createMinecraftTools({ host, bus, now = Date.now, places = gamePlaces(), pace, tick }: MinecraftToolOptions): { tools: ToolSpec[]; dispose(): void } {
  const tell = (text: string): void => bus.emit('voice', { type: 'assistant_text', text, done: true, at: now() })
  const builder = createBuilder({ host, bus, places, now, tell, ...(pace && { pace }), ...(tick !== undefined && { tick }) })
  // The policy runs a sensitive step only after the user agreed, so what assess() saw is what was agreed to.
  let agreed: string | null = null
  let converts: string | null = null
  type Verdict = { risk: Risk; category?: SensitiveCategory; reason?: string } | null
  const onServer = (): Verdict => {
    agreed = builder.foreign()
    return agreed ? { risk: 'sensitive', reason: `كتابة أوامر على الخادم ${quote(agreed)}، وهو ليس عالمك` } : null
  }
  const approved = (): boolean => agreed !== null && agreed === builder.foreign()
  const guarded = <A>(run: (args: A, ctx: ToolContext) => ReturnType<ToolSpec['run']>) => (args: A, ctx: ToolContext) => run(args, ctx).catch(hostFailure)

  /** A small model writes "محل بيع قمح" as the purpose and a villa as the design. What it calls the thing is what the user said. */
  const meant = (args: ToolArgs<'minecraft.build'>): ToolArgs<'minecraft.build'> => {
    if (!args.purpose || args.parts?.length) return args
    const named = buildingIn(args.purpose) as { kind?: string; about?: string } | null
    const about = args.about ?? named?.about
    const { design, kind, ...rest } = args
    return { ...rest, ...(named?.kind ? { kind: named.kind } : { ...(design && { design }), ...(kind && { kind }) }), ...(about && { about }) }
  }

  const tools: ToolSpec[] = [
    {
      ...implement('minecraft.build', {
        assess: onServer,
        run: guarded((args, ctx) => builder.build(meant(args), `${buildTitle(args).replace(/^أبني/, 'بنيت').replace(/^أكمّل/, 'كمّلت')}.`, ctx, approved()))
      }),
      describe: buildTitle
    },
    {
      ...implement('minecraft.change', { assess: onServer, run: guarded((args, ctx) => builder.change(args, `عدّلت البناء (${changeTitle(args).replace('تعديل البناء: ', '')}).`, ctx, approved())) }),
      describe: changeTitle
    },
    {
      describe: ({ whole, all }: ToolArgs<'minecraft.undo'>) => (all ? 'أزيل كل ما بنيته في هذا العالم' : whole ? 'أزيل البناء من ماينكرافت' : 'أتراجع عن آخر تعديل في البناء'),
      ...implement('minecraft.undo', {
      assess: onServer,
      run: guarded(({ whole, all, kind }, ctx) => (all ? builder.undoAll(ctx, approved()) : builder.undo(whole ?? false, ctx, approved(), kind)))
      })
    },
    implement('minecraft.catalog', {
      run: ({ search, group, styles }) => {
        const found = search ? searchKinds(search) : []
        if (search) return Promise.resolve({ ok: true, verified: true, summary: found.length ? `أعرف من هذا: ${found.slice(0, 8).map((f) => f.name).join('، ')}.` : 'لا أعرف بناءً جاهزاً بهذا الاسم، لكني أستطيع تصميمه.', data: { found, note: found.length ? 'pass kind to minecraft.build' : 'write parts for minecraft.build' } })
        return Promise.resolve({ ok: true, verified: true, summary: catalogAnswer({ group, styles }), data: { groups: book().groups.map((g) => g.id), styles: [...book().styles.keys()] } })
      }
    }),
    {
      ...implement('minecraft.command', {
        assess: ({ command }) => onServer() ?? (judge(command).verdict === 'ask' ? { risk: 'sensitive', reason: 'أمر يغيّر العالم ولا يمكن التراجع عنه' } : null),
        run: guarded(async ({ command, purpose }, ctx) => {
          const { verdict, why } = judge(command)
          if (verdict === 'refuse') return { ok: false, verified: false, summary: `لا أنفذ هذا الأمر (${why}): فهو يخص إدارة الخادم أو ملفاته. اكتبه بنفسك إن أردت.`, error: 'refused' }
          const said = builder.command(command.trim().replace(/^\/+/, ''), `${purpose?.trim() || `نفّذت ${quote(command)}`}.`, ctx, approved())
          if (command !== 'gamemode creative') return said
          // Asked for in the menus, where there is no player yet: then a creative world is what is wanted.
          const result = await said.catch((e: unknown) => { if ((e as { code?: string }).code === 'menu') return null; throw e })
          return result && result.error !== 'menu' ? result : builder.world({ action: 'create', mode: 'creative' }, ctx, false)
        })
      }),
      describe: ({ command, purpose }) => `ماينكرافت: ${purpose?.trim() || command}`
    },
    {
      ...implement('minecraft.go', { assess: onServer, run: guarded((args, ctx) => builder.go(args, ctx, approved())) }),
      describe: ({ to, blocks }: ToolArgs<'minecraft.go'>) => `أطير ${GOING[to]}${blocks && !/^(open|build|surface)$/.test(to) ? ` ${blocks} مكعباً` : ''} في ماينكرافت`
    },
    implement('minecraft.play', { run: guarded((_, ctx) => builder.play(ctx)) }),
    {
      ...implement('minecraft.world', {
        assess: (args) => { const reason = converts = builder.converts(args); return reason ? { risk: 'sensitive', reason } : null },
        run: guarded((args, ctx) => builder.world(args, ctx, converts !== null))
      }),
      describe: worldTitle
    },
    implement('minecraft.status', { run: guarded((_, ctx) => builder.status(ctx)) })
  ]
  return { tools, dispose: () => builder.dispose() }
}
