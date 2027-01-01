/**
 * Runs LAMH's own tools one after the other on the real screen and keeps what it saw in test-results/see.
 *   node tests/live/host-run.mjs host-see '[["app.open",{"name":"ماينكرافت فور ويندوز"}],["wait",9000],["shot","menu"]]'
 * Stops the moment the mouse or the keyboard is used by somebody else. IDLE=0 skips the wait for a free PC.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ToolContext, ToolResult } from '@shared/contracts'
import { createBus } from '../../src/main/bus'
import { createHostClient } from '../../src/main/host/client'
import { createChat } from '../../src/main/minecraft/hands'
import { createSight, find } from '../../src/main/minecraft/sight'
import { createMinecraftTools } from '../../src/main/tools/minecraft'
import { createWindowsTools } from '../../src/main/tools/windows'
import { busy } from './host-away'

const why = process.env.IDLE === "0" ? null : busy()
if (why && !/a game is running/.test(why)) { console.log(`NOT RUN  ${why}`); process.exit(3) }
mkdirSync('test-results/see', { recursive: true })
const stop = new AbortController()
const host = createHostClient({ exePath: resolve('runtime/host/NexoraHost.exe'), log: (m, d) => console.log('     ', m, d ?? '') })
host.onNotification((n) => {
  if (n.method !== 'event.userInput' || stop.signal.aborted) return
  console.log('STOPPED  the user is back')
  stop.abort()
  host.call('host.halt', { epoch: 2, reason: 'the user is back' }).catch(() => undefined)
})
await host.start()
// Where the time goes, for each kind of call.
const spent = new Map<string, number[]>()
const call = host.call.bind(host)
host.call = (async (method: any, params: any, options: any) => { const t = performance.now(); try { return await call(method, params, options) } finally { const l = spent.get(method) ?? []; l.push(performance.now() - t); spent.set(method, l) } }) as typeof host.call
const bus = createBus()
bus.on('voice', (e) => { if (e.type === 'assistant_text') console.log('      says:', e.text) })
const game = createMinecraftTools({ host, bus })
const tools = [...createWindowsTools({ host, bus }), ...game.tools]
const ctx: ToolContext = { taskId: 'see', stepId: 's', epoch: 1, signal: stop.signal, log: () => undefined }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
for (const [name, arg] of JSON.parse(process.argv[2] ?? '[]') as [string, any][]) {
  if (stop.signal.aborted) break
  const at = performance.now()
  if (name === 'wait') { await sleep(arg); continue }
  if (name === 'shot') {
    const { window } = await host.call('windows.active', {})
    const t = performance.now()
    const seen = await host.call('screen.ocr', { windowId: window!.windowId, boxes: true })
    const took = Math.round(performance.now() - t)
    const shot = await host.call('screen.capture', { windowId: window!.windowId, maxWidth: 1280, quality: 80 })
    writeFileSync(`test-results/see/${arg}.jpg`, Buffer.from(shot.dataUrl.split(',')[1]!, 'base64'))
    writeFileSync(`test-results/see/${arg}.json`, JSON.stringify({ window, seen }, null, 1))
    console.log(`shot ${arg}: ${window!.processName} — ${window!.title} ${JSON.stringify(window!.bounds)}, text in ${took} ms:`, seen.lines.map((l) => l.text).join(' | ').slice(0, 900))
    continue
  }
  // ["press", "label"]: the last place where this stands. ["roll", [x, y, dy]]: the wheel.
  if (name === 'press') {
    const { window } = await host.call('windows.active', {})
    const sight = createSight(host, window!)
    const at = find(await sight.read(ctx), [arg], true).at(-1)
    console.log(`press ${arg}: ${at ? JSON.stringify(at.at) : 'NOT THERE'}`)
    if (!at) break
    await sight.click(at.at, ctx)
    continue
  }
  // ["need", "label"]: goes on only when this is written in the window in front, e.g. the main menu and not somebody's world.
  if (name === 'need') {
    const { window } = await host.call('windows.active', {})
    const there = find(await createSight(host, window!).read(ctx), [arg], true).length > 0
    console.log(`need ${arg}: ${there ? 'there' : 'NOT THERE'} (${window!.title})`)
    if (!there) break
    continue
  }
  if (name === 'roll') { await host.call('input.scroll', { epoch: 1, x: arg[0], y: arg[1], dy: arg[2] }); continue }
  if (name === 'chat') {
    const { window } = await host.call('windows.active', {})
    const chat = createChat({ host, window: window!, commandKey: '', chatKey: 't', echoes: true, menu: [], paused: [] })
    await chat.write(arg, ctx)
    await chat.send(ctx)
    await sleep(700)
    console.log(`chat ${arg} →`, (await chat.seen(ctx)).join(' | ').slice(0, 300))
    continue
  }
  // ["pace", [ms after the key, ms after Enter]]: eight commands in a row; how many arrive?
  if (name === 'pace') {
    const [opening, after] = arg
    const hot = (k: string) => host.call('input.hotkey', { epoch: 1, keys: [k] })
    const mark = String.fromCharCode(65 + Math.floor(Math.random() * 26)) + Math.floor(Math.random() * 90 + 10)
    const from = performance.now()
    for (let i = 1; i <= 8 && !stop.signal.aborted; i++) {
      await hot('t'); await sleep(opening); await hot('backspace'); await hot('backspace')
      await host.call('input.type', { epoch: 1, text: `/w @s ${mark}x${i}` }); await hot('enter'); await sleep(after)
    }
    const took = (performance.now() - from) / 8
    await sleep(900)
    const { window } = await host.call('windows.active', {})
    const text = (await host.call('screen.ocr', { windowId: window!.windowId })).lines.map((l) => l.text)
    console.log(`pace ${opening}/${after}: ${Math.round(took)} ms each, arrived ${[1, 2, 3, 4, 5, 6, 7, 8].filter((i) => text.some((t) => t.includes(`${mark}x${i}`))).join('')}`, text.join(' | ').slice(0, 160))
    continue
  }
  if (name === 'type') { await host.call('input.type', { epoch: 1, text: arg }); continue }
  if (name === 'keys') { await host.call('input.hotkey', { epoch: 1, keys: arg }); continue }
  const tool = tools.find((t) => t.name === name)
  if (!tool) { console.log('no tool', name); continue }
  const r = await tool.run(tool.input.parse(arg), ctx).catch((e: Error): ToolResult => ({ ok: false, verified: false, summary: String(e.stack ?? e).slice(0, 600) }))
  const { image: _i, ...rest } = r
  console.log(`${r.ok ? 'ok' : 'FAILED'}${r.verified ? ' verified' : ''}  ${name} ${JSON.stringify(arg)} → ${Math.round(performance.now() - at)} ms ${r.summary} ${r.error ?? ''} ${JSON.stringify(rest.data ?? '').slice(0, 700)}`)
}
for (const [m, l] of spent) console.log(`  ${m}: ${l.length} ×, median ${l.sort((x, y) => x - y)[l.length >> 1]!.toFixed(0)} ms, all ${(l.reduce((x, y) => x + y, 0) / 1000).toFixed(1)} s`)
game.dispose()
await host.dispose()
process.exit(stop.signal.aborted ? 3 : 0)
