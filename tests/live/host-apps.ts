/** What spoken application names resolve to on this PC, then one real open and close with the Calculator. */
import { join, resolve } from 'node:path'
import type { ToolContext } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { chooseApp, findKnownApp, searchQueries } from '../../src/main/host/apps'
import { createHostClient } from '../../src/main/host/client'
import { createWindowsTools } from '../../src/main/tools/windows'

const host = createHostClient({ exePath: join(resolve('.'), 'runtime/host/NexoraHost.exe'), log: (m, d) => console.log('     ', m, d ?? '') })
let lastUserInput = Date.now()
host.onNotification((n) => {
  if (n.method === 'event.userInput') lastUserInput = Date.now()
})
let failed = false
try {
  await host.start()
  for (const name of ['بلندر', 'كروم', 'ايدج', 'اكسل', 'وورد', 'المفكرة', 'الحاسبة', 'الرسام', 'الإعدادات', 'مستكشف الملفات', 'الترمنال', 'فوتوشوب', 'انريل', 'ديسكورد', 'في اس كود', 'ستيم', 'واتساب', 'Roblox Studio']) {
    const known = findKnownApp(name)
    const at = performance.now()
    const hits = await Promise.all(searchQueries(name, known).map((query) => host.call('apps.search', { query, limit: 25 })))
    const choice = chooseApp(name, known, hits.flatMap((h) => h.apps))
    console.log(`${name} → ${choice.kind === 'one' ? `${choice.app.name} ${choice.app.version ?? ''} [${choice.app.appId}]` : choice.kind === 'many' ? `? ${choice.apps.map((a) => a.name).join(' / ')}` : `not installed (${choice.similar.map((a) => a.name).join(', ')})`}  ${Math.round(performance.now() - at)} ms`)
  }
  const tools = createWindowsTools({ host, bus: createBus() })
  const ctx: ToolContext = { taskId: 't', stepId: 's', epoch: 1, signal: new AbortController().signal, log: () => undefined }
  const use = (tool: string, args: object) => tools.find((t) => t.name === tool)!.run(args, ctx)
  const open = (await host.call('windows.list', {})).windows.some((w) => /calculator/i.test(w.processName))
  if (open) console.log('SKIP  the Calculator is already open and belongs to the user')
  else {
    for (const until = Date.now() + 60_000; Date.now() - lastUserInput < 4000; await new Promise((r) => setTimeout(r, 200))) if (Date.now() > until) throw new Error('the user is busy at the PC; run the check later')
    for (const [tool, args] of [['app.open', { name: 'الحاسبة' }], ['app.open', { name: 'calculator' }], ['app.close', { name: 'الحاسبة' }]] as const) {
      const at = performance.now()
      const r = await use(tool, args)
      failed ||= !r.verified || !r.ok
      console.log(r.ok && r.verified ? 'PASS ' : 'FAIL ', tool, Math.round(performance.now() - at), 'ms', r.summary, r.error ?? '')
    }
  }
} catch (e) {
  failed = true
  console.log('FAIL ', e)
} finally {
  await host.dispose()
  process.exit(failed ? 1 : 0)
}
