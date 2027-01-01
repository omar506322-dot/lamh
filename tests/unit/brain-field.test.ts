import { describe, expect, it } from 'vitest'
import { sizesIn, unheard, wrongField } from '../../src/main/brain/field'

describe('numbers go into the field they were said for', () => {
  it('reads which number belongs to which size', () => {
    expect(sizesIn('حط الارتفاع 275 وحط العرض 90')).toEqual({ height: 275, width: 90 })
    expect(sizesIn('بدي خزانة جديدة ارتفاعها 210 وعرضها 100 وعمقها 60')).toEqual({ height: 210, width: 100, depth: 60 })
    expect(sizesIn('set the width to 120 and the depth to 58')).toEqual({ width: 120, depth: 58 })
    expect(sizesIn('العرض مش مضبوط')).toEqual({})
  })
  const act = (label: string, value: string) => wrongField('ui.act', { elementId: 'e1', action: 'setValue', label, value }, 'خلي العرض 120 والعمق 58 وكبس أوكي')
  it('refuses the width in the height field', () => {
    expect(act('Edit "Height"', '120')).toMatch(/width 120.*height/)
    expect(act('Edit "Width"', '120')).toBeNull()
    expect(act('Depth', '58')).toBeNull()
  })
  it('accepts the same length in another unit, and fields and numbers it knows nothing about', () => {
    expect(act('Width', '1200')).toBeNull()
    expect(act('Quantity', '120')).toBeNull()
    expect(act('Height', '45')).toBeNull()
    expect(wrongField('ui.act', { action: 'setValue', label: 'Height', value: '90' }, 'الارتفاع 90 والعرض 90')).toBeNull()
  })
  it('does not type a size into whatever has the cursor', () => {
    expect(wrongField('input.type', { text: '275' }, 'حط الارتفاع 275')).toMatch(/setValue/)
    expect(wrongField('input.type', { text: '275' }, 'اكتب 275')).toBeNull()
    expect(wrongField('input.type', { text: 'kitchen' }, 'حط الارتفاع 275')).toBeNull()
  })
})

describe('a number that was not heard clearly', () => {
  const fill = (label: string, value: string) => ({ action: 'setValue', label, value })
  const MISHEARD = 'حط الارتفاع عيني وأربعين، والعرض تراد السمامين.'
  it('is asked for instead of guessed', () => {
    expect(unheard('ui.act', fill('Height', '44'), MISHEARD)).toMatch(/ask the user/)
    expect(unheard('ui.act', fill('Width', '2'), MISHEARD)).toMatch(/ask the user/)
  })
  it.each([
    [fill('Height', '275'), 'حط الارتفاع ميتين وخمسة وسبعين'], [fill('Height', '2750'), 'حط الارتفاع 275 سم'], [fill('Height', '730'), 'زيد الارتفاع 10'],
    [fill('Width', '60'), 'خلي العرض مناسب'], [fill('Name', '4'), 'حط الارتفاع 90 وسميها 4'], [fill('Depth', '60'), 'خزانة ارتفاعها 210 وعرضها 100']
  ])('%o after «%s» is fine', (args, request) => expect(unheard('ui.act', args, request)).toBeNull())
})
