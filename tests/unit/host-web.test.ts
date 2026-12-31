import { describe, expect, it } from 'vitest'
import { assessElement, assessUrl, type FieldFacts, isHumanCheck, isProtectedField, renderPage, toPageKey, toWebUrl } from '../../src/main/host/web'

const field = (over: Partial<FieldFacts> = {}): FieldFacts => ({ tag: 'input', type: 'text', autocomplete: '', names: [], maxLength: -1, inputMode: '', editable: true, multiline: false, submits: false, host: 'example.com', framed: false, form: null, ...over })

describe('toWebUrl', () => {
  it.each([
    ['youtube.com', 'https://youtube.com/'],
    ['localhost:3000/app', 'http://localhost:3000/app'],
    ['example.com:8080', 'https://example.com:8080/'],
    ['«https://ar.wikipedia.org/wiki/القدس»', 'https://ar.wikipedia.org/wiki/%D8%A7%D9%84%D9%82%D8%AF%D8%B3']
  ])('%s', (input, href) => expect(toWebUrl(input)?.href).toBe(href))
  it.each(['file:///C:/x', 'javascript:alert(1)', 'data:text/html,x', 'chrome://settings', 'ms-settings:display', 'https://google.com@evil.example', 'افتح يوتيوب', 'youtube', ''])('refuses %s', (input) => expect(toWebUrl(input)).toBeNull())
})

describe('assessUrl', () => {
  const risk = (u: string) => assessUrl(new URL(u))?.risk
  it.each(['https://shop.com/account/delete', 'https://x.com/logout', 'https://x.com/sign-out', 'https://x.com/a?action=delete&id=5', 'https://x.com/checkout', 'http://192.168.1.1/', 'http://router/', 'https://x.com/setup.exe', 'https://x.com/run.ps1', `https://x.com/?d=${'a'.repeat(1600)}`, `https://x.com/${'a'.repeat(1600)}`, `https://${'a'.repeat(60)}.${'b'.repeat(60)}.com/`, 'http://[::ffff:192.168.1.1]/', 'http://192.168.1.1./'])('asks for %s', (u) => expect(risk(u)).toBe('sensitive'))
  it.each(['https://www.youtube.com/', 'https://support.x.com/how-to-delete-a-page', 'https://www.google.com/search?q=delete+file', 'http://localhost:3000/', 'https://x.com/a%zz'])('opens %s', (u) => expect(risk(u)).toBeUndefined())
})

describe('isProtectedField', () => {
  it.each<[string, Partial<FieldFacts>]>([
    ['password', { type: 'password' }],
    ['shown password', { names: ['userPassword'] }],
    ['autocomplete card', { autocomplete: 'section-a cc-number' }],
    ['camel case card', { names: ['cardNumber'] }],
    ['cvv', { names: ['CVV'] }],
    ['one-time code', { autocomplete: 'one-time-code' }],
    ['digit box', { maxLength: 1, inputMode: 'numeric' }],
    ['payment frame', { framed: true, host: 'js.stripe.com' }],
    ['Arabic password', { names: ['كلمة المرور'] }],
    ['Arabic password without article', { names: ['كلمة السر'] }],
    ['Arabic code', { names: ['رمز التحقق'] }],
    ['Arabic card', { names: ['رقم البطاقة'] }]
  ])('%s', (_, over) => expect(isProtectedField(field(over))).toBe(true))
  it.each<[string, Partial<FieldFacts>]>([['name', { names: ['fullname', 'الاسم'] }], ['search', { type: 'search', names: ['q'] }], ['postcode', { names: ['zip code'] }], ['shipping', { names: ['shipping', 'Pinterest'] }], ['a password button', { tag: 'button', type: 'submit', editable: false, names: ['Forgot password'] }]])('not %s', (_, over) => expect(isProtectedField(field(over))).toBe(false))
})

describe('assessElement', () => {
  const form = (over = {}) => ({ method: 'post', search: false, fields: [], ...over })
  it('a neutral button in a card form is a payment', () => {
    const card = form({ fields: [{ type: 'text', autocomplete: 'cc-number', names: [] }] })
    expect(assessElement(field({ tag: 'button', type: 'submit', editable: false, submits: true, form: card }), 'click')?.category).toBe('purchase')
    expect(assessElement(field({ form: card }), 'press', 'Enter')?.category).toBe('purchase')
    expect(assessElement(field({ form: card }), 'fill')).toBeNull()
  })
  it('Enter searches freely but sends only after a question', () => {
    expect(assessElement(field({ form: form({ method: 'get' }) }), 'press', 'Enter')).toBeNull()
    expect(assessElement(field({ form: form({ search: true }) }), 'press', 'Enter')).toBeNull()
    expect(assessElement(field({ form: form() }), 'press', 'Enter')?.category).toBe('send_message')
    expect(assessElement(field({ tag: 'div', multiline: true }), 'press', 'enter')?.category).toBe('send_message')
    expect(assessElement(field({ tag: 'textarea', multiline: true }), 'press', 'ctrl+enter')?.category).toBe('send_message')
    expect(assessElement(field({ tag: 'textarea', multiline: true }), 'press', 'Tab')).toBeNull()
  })
})

it('isHumanCheck', () => {
  expect(isHumanCheck('https://www.google.com/sorry/index?continue=x', 200)).toBe(true)
  expect(isHumanCheck('https://www.google.com/search?q=x', 429)).toBe(true)
  expect(isHumanCheck('https://www.google.com/search?q=sorry', 200)).toBe(false)
})

it('toPageKey', () => {
  expect(['enter', 'ctrl+a', 'Shift+Tab', 'f5', ' ', 'A'].map(toPageKey)).toEqual(['Enter', 'Control+a', 'Shift+Tab', 'F5', 'Space', 'a'])
  expect(['hello', 'a+b', '', 'ctrl+'].map(toPageKey)).toEqual([null, null, null, null])
})

describe('renderPage', () => {
  it('shows text and usable elements, hides protected values', () => {
    const { text, truncated } = renderPage(
      [{ role: 'generic', ref: 'e1', children: ['مرحبا', { role: 'button', name: 'حفظ', ref: 'e2', disabled: true }, { role: 'textbox', name: 'كلمة المرور', ref: 'e3', text: 'SECRET' }, { role: 'textbox', name: 'اسم', ref: 'e4', text: 'يزن' }, { role: 'link', name: 'هنا', ref: 'e5', url: '/a' }] }],
      new Set(['e3'])
    )
    expect(text).toBe('مرحبا\n[e2] button "حفظ" (disabled)\n[e3] textbox "كلمة المرور" = "(محمي)"\n[e4] textbox "اسم" = "يزن"\n[e5] link "هنا" </a>')
    expect(truncated).toBe(false)
  })
  it('stops at the budget and says so', () => {
    const r = renderPage(Array.from({ length: 500 }, (_, i) => ({ role: 'button', name: `b${i}`, ref: `e${i}` })), new Set(), 1000)
    expect(r.truncated).toBe(true)
    expect(r.text.length).toBeLessThanOrEqual(1000)
  })
})
