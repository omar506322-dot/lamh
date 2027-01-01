import { describe, expect, it } from 'vitest'
import { catalog } from '@shared/tool-catalog'
import { drawWish, wishFrom, type BuildArgs } from '../../src/main/minecraft/builder'
import { compile } from '../../src/main/minecraft/compile'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { faults } from '../live/minecraft-checks'
import { FREE, SPOKEN } from '../live/minecraft-wishes'

const hear = (text: string) => { const e = createLiveIntentEngine({ now: () => 0, hasTool: (n) => n in catalog }); e.setContext({ activeApp: 'javaw — Minecraft 26.4' }); return e.onFinal('u', text) }

describe('asked for in words, checked on the blocks', () => {
  it.each(SPOKEN)('$ask', ({ ask, need }) => {
    const [intent, ...more] = hear(ask)
    expect(more).toEqual([])
    if (intent?.kind !== 'action' || intent.tool !== 'minecraft.build') throw new Error(`not understood: ${JSON.stringify(intent)}`)
    const { cells, errors } = drawWish(wishFrom(catalog['minecraft.build'].input.parse(intent.args) as BuildArgs))
    expect(errors).toEqual([])
    expect(faults(cells, need)).toEqual([])
    expect(compile(cells).length).toBeLessThan(2000)
  })
  it.each(FREE)('left to the model: $ask', ({ ask }) => expect(hear(ask).map((i) => i.kind)).toEqual(['delegate']))

  /** The model copies these, so they have to be good buildings themselves. */
  it('the examples the model learns from are whole', () => {
    const [shop, castle] = [...catalog['minecraft.build'].description.matchAll(/\["[^\]]+"\]/g)].map((m) => JSON.parse(m[0]) as string[])
    const cells = (parts: string[]) => { const d = drawWish(wishFrom({ parts } as BuildArgs)); expect(d.errors).toEqual([]); return d.cells }
    expect(faults(cells(shop!), { room: true, width: [9, 13], blocks: { '^red_': 40, glass: 8, _door$: 2 } })).toEqual([])
    expect(faults(cells(castle!), { floating: true, width: [20, 40], height: [30, 60], blocks: { '^water': 3, '^blue_': 30 } })).toEqual([])
  })
})
