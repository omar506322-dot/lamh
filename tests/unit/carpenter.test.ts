import { describe, expect, it } from 'vitest'
import { behindDoor, drawerDepth, drawersFor, kindOf, leavesFor, mainParts, pickOpenings, pickParts, shelvesFor, unitsIn, type Opening } from '../../src/main/tools/carpenter'

const box = (x: number, y: number, width: number, height: number): Opening => ({ bounds: { x, y, width, height }, color: '#a9a9a9' })
/** Four openings above each other, as three shelves make them; the first is the highest. */
const column = [0, 1, 2, 3].map((i) => box(20, 100 + i * 80, 150, 76))
/** An upright on the left half, with two openings beside one tall one. */
const split = [box(20, 100, 70, 100), box(20, 210, 70, 100), box(100, 100, 70, 210)]
const NAMES = ['Cabinet «Cabinet1»', 'Top', 'Bottom', 'Left Side', 'Right Side', 'Back', 'Frontage', 'Fixed Shelf [1]', 'Fixed Shelf [2]', 'Fixed Shelf [3]', 'Drawer 350CM [1]', 'L Side Drawer 350CM [1]_1', 'L Side Drawer 350CM [1]_2', 'Top Drawer 350CM [1]_1', 'Top Drawer 350CM [1]_2', 'Drawer 25CM [2]', 'L Side Drawer 25CM [2]', 'middle side [1]', 'Door (Single) [1]']

describe('the depth of a drawer', () => {
  const types = ['Drawer 25CM', 'Drawer 300CM', 'Drawer 350CM', 'Drawer 400CM', 'Drawer 450CM', 'Drawer 500CM', 'Drawer 550CM', 'Drawer 600CM', 'Drawer 650CM']
  it.each([[400, 350], [450, 400], [500, 450], [600, 550], [330, 300], [290, 250], [200, 250], [1000, 650]])('cabinet %i → drawer %i', (inside, depth) => expect(drawerDepth(types, { inside })?.depth).toBe(depth))
  it('what the user says counts', () => expect(drawerDepth(types, { exactly: 450 })).toEqual({ index: 4, depth: 450 }))
  it('without sizes in the names there is nothing to choose', () => expect(drawerDepth(['Box', 'Inner box'], { inside: 400 })).toBeNull())
})

describe('which opening', () => {
  const at = (place: object, part: 'drawers' | 'shelves' | 'door' | 'uprights' = 'drawers', all = column) => pickOpenings(all, part, place).map((o) => all.indexOf(o))
  it('the last one below is the lowest, never the middle one', () => expect(at({ row: 'bottom' })).toEqual([3]))
  it('drawers nobody placed go to the bottom', () => expect(at({})).toEqual([3]))
  it.each([[{ row: 'top' }, 0], [{ row: 'middle' }, 2], [{ row: 'bottom', nth: 2 }, 2], [{ row: 'top', nth: 2 }, 1], [{ nth: 3 }, 2]])('%j', (place, i) => expect(at(place)).toEqual([i]))
  it('shelves go into the largest', () => expect(at({}, 'shelves', split)).toEqual([2]))
  it('left and right', () => {
    expect(at({ row: 'bottom', side: 'left' }, 'drawers', split)).toEqual([1])
    expect(at({ side: 'right' }, 'shelves', split)).toEqual([2])
    expect(at({ row: 'top', side: 'left' }, 'drawers', split)).toEqual([0])
  })
  it('every one, and none that does not exist', () => {
    expect(at({ row: 'every' })).toHaveLength(4)
    expect(at({ row: 'bottom', nth: 9 })).toEqual([])
    expect(pickOpenings([], 'drawers', {})).toEqual([])
  })
  it('behind a door only top, bottom and sides can be told', () => {
    const front = { x: 20, y: 100, width: 160, height: 320 }
    expect(behindDoor(front, { row: 'bottom' })[0]!.bounds.y).toBeGreaterThan(380)
    expect(behindDoor(front, { row: 'top' })[0]!.bounds.y).toBeLessThan(120)
    expect(behindDoor(front, { row: 'bottom', nth: 2 })).toEqual([])
  })
})

it('how many', () => {
  expect([shelvesFor({ height: 1864, width: 964, depth: 400 }), shelvesFor({ height: 400, width: 900, depth: 400 }), shelvesFor(null)]).toEqual([4, 1, undefined])
  expect(drawersFor({ height: 452, width: 964, depth: 400 })).toBe(2)
  expect([leavesFor({ height: 1864, width: 964, depth: 400 }), leavesFor({ height: 1864, width: 450, depth: 400 }), leavesFor(null)]).toEqual([2, 1, 1])
})

describe('the parts of a cabinet', () => {
  const learnt = new Map([['middle side', 'uprights' as const]])
  it('the boards of a drawer are not parts of their own', () => {
    expect(mainParts(NAMES)).toEqual(['Fixed Shelf [1]', 'Fixed Shelf [2]', 'Fixed Shelf [3]', 'Drawer 350CM [1]', 'Drawer 25CM [2]', 'middle side [1]', 'Door (Single) [1]'])
    expect(mainParts(NAMES).map((n) => kindOf(n, learnt))).toEqual(['shelves', 'shelves', 'shelves', 'drawers', 'drawers', 'uprights', 'door'])
    expect([unitsIn(NAMES, 'Drawer 350CM [1]'), unitsIn(NAMES, 'Drawer 25CM [2]')]).toEqual([2, 1])
  })
  const shelves = ['Fixed Shelf [1]', 'Fixed Shelf [2]', 'Fixed Shelf [3]'].map((name) => ({ name }))
  it.each([[{}, ['Fixed Shelf [3]']], [{ row: 'bottom' as const }, ['Fixed Shelf [1]']], [{ row: 'middle' as const }, ['Fixed Shelf [2]']], [{ count: 2 }, ['Fixed Shelf [3]', 'Fixed Shelf [2]']], [{ all: true }, ['Fixed Shelf [3]', 'Fixed Shelf [2]', 'Fixed Shelf [1]']]])('take out %j', (want, names) => expect(pickParts(shelves, want, [])).toEqual(names))
  it('"احذفه" is what was added last', () => expect(pickParts(shelves, {}, ['Fixed Shelf [1]'])).toEqual(['Fixed Shelf [1]']))
  it('a drawer is found by where it lights up', () => {
    const drawers = [{ name: 'Drawer 350CM [1]', opening: column[3]! }, { name: 'Drawer 350CM [2]', opening: column[0]! }]
    expect(pickParts(drawers, { row: 'bottom' }, [])).toEqual(['Drawer 350CM [1]'])
    expect(pickParts(drawers, { row: 'top' }, [])).toEqual(['Drawer 350CM [2]'])
  })
})
