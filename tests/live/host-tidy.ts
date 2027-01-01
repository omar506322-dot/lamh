/** Cancels the New Cabinet dialog and closes the PolyBoard that app-real.mjs opened: node tests/live/host-run.mjs host-tidy */
import { begin } from './host-away'
const s = await begin()
await s.use('ui.act', { elementId: '?', action: 'invoke', label: 'Cancel' }).catch(() => null)
await s.use('app.close', { name: 'PolyBoard' }).catch(() => null)
await s.end()
