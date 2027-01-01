/** Only looks: saves a picture of a window by title and prints its text. node tests/live/host-run.mjs look <title part> <file> */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHostClient } from '../../src/main/host/client'
mkdirSync('test-results/see', { recursive: true })
const host = createHostClient({ exePath: resolve('runtime/host/NexoraHost.exe'), log: () => undefined })
await host.start()
const { windows } = await host.call('windows.list', {})
console.log(windows.map((w) => `${w.active ? '*' : ' '}${w.processName}: ${w.title}`).join('\n'))
const w = windows.find((x) => `${x.processName} ${x.title}`.toLowerCase().includes((process.argv[2] ?? '').toLowerCase()))
if (w && !w.minimized) {
  const seen = await host.call('screen.ocr', { windowId: w.windowId, boxes: true })
  const shot = await host.call('screen.capture', { windowId: w.windowId, maxWidth: 1280, quality: 80 })
  writeFileSync(`test-results/see/${process.argv[3] ?? 'look'}.jpg`, Buffer.from(shot.dataUrl.split(',')[1]!, 'base64'))
  console.log(seen.lines.map((l) => l.text).join(' | ').slice(0, 1200))
}
await host.dispose()
process.exit(0)
