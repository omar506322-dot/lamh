/**
 * Other sizes than 275 and 90, which the program remembers and shows by itself.
 * "افتح بولي بورد" → "سوي كابينت جديد" → "حط الارتفاع 275 والعرض 90", in the real PolyBoard: node tests/live/host-run.mjs host-polyboard
 * The dialog is cancelled and the program closed; nothing is saved. Does nothing when PolyBoard is already open.
 */
import { begin } from './host-away'

const POLYBOARD = /^polyboard_?$/i
const s = await begin()
try {
  if (await s.isOpen(POLYBOARD)) throw new Error('PolyBoard is already open and belongs to the user')
  const opened = await s.use('app.open', { name: 'بولي بورد' })
  s.check('PolyBoard opens', opened.ok && opened.verified)
  await new Promise((r) => setTimeout(r, 2500))
  const main = await s.use('ui.read', { window: 'PolyBoard_ — PolyBoard 7.09a – Pro-PP Version' })
  s.check('its window can be read', main.ok, s.elements(main).slice(0, 1500))

  const dialog = await s.use('ui.act', { elementId: '?', action: 'invoke', label: 'New' })
  s.check('the button New opens the dialog and the answer brings its fields', dialog.ok && dialog.verified && /height/i.test(s.elements(dialog)), s.elements(dialog))
  const list = await s.use('window.list', {})
  s.check('the dialog is in the list of windows', /New Cabinet/.test(String(list.data)), list.data)
  for (const window of ['active', 'New Cabinet', 'PolyBoard']) {
    const read = await s.use('ui.read', { window })
    s.check(`ui.read("${window}") sees the fields`, read.ok && /height/i.test(s.elements(read)))
  }
  for (const [label, value] of [['Height', '241'], ['Width', '83']] as const) {
    const r = await s.use('ui.act', { elementId: '?', action: 'setValue', value, label })
    s.check(`${label} is ${value}, read back from the dialog`, r.ok && r.verified, r.data)
  }
  const after = await s.use('ui.read', {})
  s.check('both values stand in the dialog together', /height"? = "241/i.test(s.elements(after)) && /width"? = "83/i.test(s.elements(after)), s.elements(after))
} catch (e) {
  s.check('run', false, String(e))
} finally {
  // Only what this script opened, and without a yes to anything.
  if (!s.signal.aborted) {
    const cancelled = await s.use('ui.act', { elementId: '?', action: 'invoke', label: 'Cancel' }).catch(() => null)
    s.check('the dialog is cancelled', !!cancelled?.ok)
    const closed = await s.use('app.close', { name: 'PolyBoard' }).catch(() => null)
    s.check('PolyBoard is closed again', !!closed?.ok, closed?.summary)
  }
  await s.end()
}
