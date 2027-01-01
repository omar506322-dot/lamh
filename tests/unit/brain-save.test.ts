import { expect, it } from 'vitest'
import { unasked } from '../../src/main/brain/sense'

it('a file is saved only when that was asked for', () => {
  const save = (request: string) => unasked('input.hotkey', { keys: ['Ctrl', 's'] }, request)
  expect(save('اطبع المشروع')).toMatch(/Ctrl\+P/)
  for (const request of ['احفظ المشروع', 'اكتب مرحبا واحفظ الملف', 'save it']) expect([request, save(request)]).toEqual([request, null])
  expect(unasked('input.hotkey', { keys: ['ctrl', 'p'] }, 'اطبع المشروع')).toBeNull()
})
