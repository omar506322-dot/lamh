import { expect, it } from 'vitest'
import { invented } from '../../src/main/brain/address'

const said = 'في قناة على يوتيوب اسمها توي افتحها'
it('a made-up address is searched for, not opened', () => {
  expect(invented('browser.open', { url: 'https://www.youtube.com/@tawiy' }, said)).toMatch(/browser_search with site youtube/)
  expect(invented('browser.open', { url: 'https://www.aladhan.com/ar' }, 'مواقيت الصلاة')).toMatch(/browser_search,/)
})
it('front pages and addresses that were shown are opened', () => {
  expect(invented('browser.open', { url: 'youtube.com' }, said)).toBeNull()
  expect(invented('browser.open', { url: 'https://www.youtube.com/' }, said)).toBeNull()
  expect(invented('browser.open', { url: 'github.com/blender/blender' }, 'open github.com/blender/blender')).toBeNull()
  expect(invented('browser.open', { url: 'https://www.youtube.com/@Tui' }, 'result: link "توي" https://www.youtube.com/@tui')).toBeNull()
  expect(invented('app.open', { name: 'x' }, '')).toBeNull()
})
