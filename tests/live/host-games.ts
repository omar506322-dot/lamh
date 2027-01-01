/**
 * Programs that tell accessibility nothing: node tests/live/host-run.mjs host-games [folder with pictures of menus and a truth.json]
 * A window that draws its own form, pictures of game menus, then Notepad, the Calculator, Settings and TLauncher.
 * TLauncher is only read, its play button is never pressed. Programs that are already open are skipped.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { UiNode } from '@shared/contracts'
import { screenOf } from '../../src/main/host/screen'
import { findByLabel } from '../../src/main/host/sight'
import { begin } from './host-away'

const s = await begin()
const dir = resolve('test-results/host-live')
mkdirSync(dir, { recursive: true })
const log = join(dir, 'canvas.log')
const said = () => readFileSync(log, 'utf8')
const started: ChildProcess[] = []
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function canvas(title: string, picture = '') {
  writeFileSync(log, '')
  const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', resolve('tests/live/host-canvas.ps1'), '-Title', title, '-Log', log, ...(picture ? ['-Picture', picture] : [])], { windowsHide: true, stdio: 'ignore' })
  started.push(p)
  const { window } = await s.host.call('windows.waitFor', { titleContains: title, timeoutMs: 20_000 })
  if (!window) throw new Error('the test window did not appear')
  await wait(600)
  await s.use('window.focus', { name: title })
  return p
}

try {
  // ── A form that is only drawn ──
  await canvas('LAMH Canvas Test')
  const read = await s.use('ui.read', { window: 'LAMH Canvas Test' })
  s.check('fields and buttons are found in the picture', /edit "Height" = "720/.test(s.elements(read)) && /button "Create"/.test(s.elements(read)), s.elements(read))
  for (const [label, value, shown] of [['Height', '٢٧٥', '275.0'], ['Width', '9 cm', '90.0']] as const) {
    const r = await s.use('ui.act', { elementId: '?', action: 'setValue', value, label })
    s.check(`${label} became ${shown}`, r.ok && r.verified && said().includes(`${label}=${shown}`), r.data)
  }
  await s.use('ui.act', { elementId: '?', action: 'invoke', label: 'Create' })
  s.check('Create was pressed, once', said().split('\n').filter((l) => l === 'Create').length === 1)
  const cancel = await s.use('ui.act', { elementId: '?', action: 'invoke', label: 'Cancel' })
  s.check('Cancel closes the window and that is noticed', cancel.ok && cancel.verified && said().includes('Cancel'), cancel.summary)

  // ── Pictures of real menus ──
  const pictures = resolve(process.argv[2] ?? 'test-results/engine/pics')
  if (existsSync(join(pictures, 'truth.json'))) {
    for (const [file, label] of [['mc-en-title-1280-2.png', 'Multiplayer'], ['mc-ar-create-1280-2.png', 'إلغاء'], ['mr-world-size-display-0.png', 'Create New World'], ['mr-fcw-0.png', 'Play Selected World']] as const) {
      const path = join(pictures, file)
      if (!existsSync(path)) continue
      const p = await canvas(`LAMH Picture ${file}`, path)
      const seen = await s.use('ui.read', { window: `LAMH Picture ${file}` })
      const target = findByLabel(label, screenOf(s.host).last?.nodes ?? [], 'invoke').best as UiNode | null
      await s.use('ui.act', { elementId: '?', action: 'invoke', label })
      const window = (await s.host.call('windows.active', {})).window
      const click = /click (\d+),(\d+)/.exec(said())
      // The window reports the point inside its picture; the caption is about 30 pixels, at most 60 on a scaled screen.
      const dx = target && window && click ? target.bounds.x + target.bounds.width / 2 - window.bounds.x - Number(click[1]) : NaN
      const dy = target && window && click ? target.bounds.y + target.bounds.height / 2 - window.bounds.y - Number(click[2]) : NaN
      s.check(`${file}: the click landed on "${label}"`, seen.ok && Math.abs(dx) < 14 && dy > 15 && dy < 70, { target: target?.name, click: click?.[0], dx, dy })
      p.kill()
      await wait(400)
    }
  } else console.log('SKIP  no pictures of menus')

  // ── Programs of Windows ──
  if (await s.isOpen(/calculator/i)) console.log('SKIP  the Calculator is open and belongs to the user')
  else {
    await s.use('app.open', { name: 'الحاسبة' })
    await wait(800)
    const calc = await s.use('ui.read', {})
    const button = (id: string) => [...screenOf(s.host).elements()].find((e) => e.node.name && new RegExp(id, 'i').test(e.node.name) && e.node.role === 'button')?.node
    s.check('the Calculator tells its buttons', calc.ok && !!button('^(seven|سبعة|7)$'))
    for (const key of ['^(seven|سبعة|7)$', '^(plus|زائد|\\+)$', '^(five|خمسة|5)$', '^(equals|يساوي|=)$']) {
      const b = button(key)
      if (b) await s.use('ui.act', { elementId: b.elementId, action: 'invoke', label: b.name })
    }
    const result = await s.use('ui.read', {})
    s.check('7 + 5 shows 12', /12|١٢/.test(s.elements(result)))
    await s.use('app.close', { name: 'الحاسبة' })
  }
  if (await s.isOpen(/systemsettings/i)) console.log('SKIP  Settings are open and belong to the user')
  else {
    await s.use('app.open', { name: 'الإعدادات' })
    await wait(1200)
    const settings = await s.use('ui.read', {})
    s.check('Settings can be read', settings.ok && s.elements(settings).length > 400)
    await s.use('app.close', { name: 'الإعدادات' })
  }
  if (await s.isOpen(/^notepad$/i)) console.log('SKIP  Notepad is open and belongs to the user')
  else {
    await s.use('app.open', { name: 'المفكرة' })
    await wait(800)
    const notepad = await s.use('ui.read', {})
    s.check('Notepad can be read', notepad.ok)
    // Nothing is typed: it may bring back notes of the user.
    await s.use('app.close', { name: 'المفكرة' })
  }

  // ── A launcher written in Java ──
  if (await s.isOpen(/^(javaw?|tlauncher)$/i)) console.log('SKIP  a Java program is open')
  else {
    const opened = await s.use('app.open', { name: 'تي لانشر' })
    s.check('TLauncher opens', opened.ok, opened.summary)
    let play: UiNode | null = null
    for (let i = 0; i < 8 && !play; i++) {
      await wait(3000)
      await s.use('ui.read', { window: 'TLauncher' })
      const nodes = screenOf(s.host).last?.nodes ?? []
      for (const label of ['Enter the game', 'Install', 'Play', 'Log in and play', 'دخول اللعبة', 'تثبيت']) play ??= findByLabel(label, nodes, 'invoke').best
    }
    s.check('its big button is found (and not pressed)', !!play, play && { name: play.name, bounds: play.bounds })
    await s.use('app.close', { name: 'TLauncher' })
  }
} catch (e) {
  s.check('run', false, String(e))
} finally {
  for (const p of started) p.kill()
  await s.end()
}
