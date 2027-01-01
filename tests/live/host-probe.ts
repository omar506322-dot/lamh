/** What the picture of PolyBoard's New Cabinet dialog says, kept in test-results: node tests/live/host-run.mjs host-probe */
import { writeFileSync } from 'node:fs'
import { begin } from './host-away'

const s = await begin()
try {
  if (await s.isOpen(/^polyboard_?$/i)) throw new Error('PolyBoard is already open and belongs to the user')
  await s.use('app.open', { name: 'بولي بورد' })
  await new Promise((r) => setTimeout(r, 1500))
  await s.use('ui.act', { elementId: '?', action: 'invoke', label: 'New' })
  const { window } = await s.host.call('windows.active', {})
  const look = async (name: string) => {
    const seen = await s.host.call('screen.ocr', { windowId: window!.windowId, boxes: true })
    const shot = await s.host.call('screen.capture', { windowId: window!.windowId, maxWidth: 1400, quality: 90 })
    const tree = await s.host.call('ui.tree', { windowId: window!.windowId } as never)
    writeFileSync(`test-results/poly-${name}.json`, JSON.stringify({ window, seen, tree }, null, 1))
    writeFileSync(`test-results/poly-${name}.jpg`, Buffer.from(shot.dataUrl.split(',')[1]!, 'base64'))
    return seen
  }
  const seen = await look('dialog')
  const row = seen.lines.find((l) => /height/i.test(l.text))
  if (window?.title === 'New Cabinet' && row) {
    const value = seen.lines.find((l) => l !== row && Math.abs(l.bounds.y - row.bounds.y) < 8 && l.bounds.x > row.bounds.x)
    await s.host.call('input.click', { epoch: 1, x: Math.round((value ?? row).bounds.x + 8), y: Math.round(row.bounds.y + row.bounds.height / 2), button: 'left', count: 1 })
    await new Promise((r) => setTimeout(r, 400))
    await look('clicked')
  }
} catch (e) { s.check('run', false, String(e)) } finally {
  if (!s.signal.aborted) {
    await s.use('ui.act', { elementId: '?', action: 'invoke', label: 'Cancel' }).catch(() => null)
    await s.use('app.close', { name: 'PolyBoard' }).catch(() => null)
  }
  await s.end()
}
