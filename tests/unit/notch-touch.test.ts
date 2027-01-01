import { describe, expect, it } from 'vitest'
import { lookAgainIn, onNotch, watchNotch } from '../../src/main/notch-touch'

const window = { x: 580, y: 0, width: 760, height: 420 }

describe('the mouse on the notch', () => {
  it.each([[960, 5, true], [960, 36, true], [960, 60, false], [880, 10, true], [800, 10, false], [960, -4, false]])('%i,%i: %s at rest', (x, y, on) => expect(onNotch({ x, y }, window, { width: 180, height: 30 })).toBe(on))
  it('grows with the shape, never beyond the window', () => {
    expect(onNotch({ x: 720, y: 300 }, window, { width: 540, height: 320 })).toBe(true)
    expect(onNotch({ x: 960, y: 430 }, window, { width: 540, height: 900 })).toBe(false)
  })
  it('is looked at more often the nearer it is', () => {
    const [near, mid, far] = [{ x: 960, y: 100 }, { x: 960, y: 800 }, { x: 960, y: 1400 }].map((p) => lookAgainIn(p, window))
    expect(near).toBeLessThan(mid!)
    expect(mid).toBeLessThan(far!)
    expect(far).toBeLessThan(150)
  })
  it('tells once that it is touched, and once that it is left; hidden, it is left', () => {
    let mouse = { x: 10, y: 900 }
    let shown = true
    const told: boolean[] = []
    let next = (): void => undefined
    const touch = watchNotch({ mouse: () => mouse, window: () => (shown ? window : null), onTouch: (on) => told.push(on), later: (fn) => { next = fn } })
    touch.resize({ width: 540, height: 300 })
    next(); next()
    expect(told).toEqual([])
    mouse = { x: 960, y: 200 }
    next(); next()
    expect(told).toEqual([true])
    // A page that was loaded again hears it again.
    touch.forget()
    next()
    expect(told).toEqual([true, true])
    shown = false
    next(); next()
    expect(told).toEqual([true, true, false])
    touch.stop()
  })
})
