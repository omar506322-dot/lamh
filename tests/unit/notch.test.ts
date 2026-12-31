import { describe, expect, it } from 'vitest'
import type { LiveIntent } from '@shared/contracts'
import { type Understood, withIntent } from '../../src/renderer/notch/understood'

const base = { confidence: 0.9, stable: true, utteranceId: 'u1', text: '' }
const action = (key: string, tool: string, args: object) => ({ ...base, kind: 'action', key, tool, args, complete: true }) as unknown as LiveIntent
const amend = (key: string, target: string, patch: object = {}) => ({ ...base, kind: 'amend', key, target, patch }) as unknown as LiveIntent
const after = (...intents: LiveIntent[]) => intents.reduce<Understood[]>((cards, i) => withIntent(cards, i, 'ar'), [])

describe('cards in the notch', () => {
  it('a corrected word changes its own card', () => {
    const cards = after(action('u1:0', 'app.open', { name: 'Blender' }), amend('u1:0~1', 'args', { name: 'Excel' }))
    expect(cards).toHaveLength(1)
    expect(cards[0]!.text).toContain('Excel')
    expect(cards[0]!.text).not.toContain('Blender')
  })
  it('what was taken back disappears, the rest stays', () => {
    expect(after(action('u1:0', 'app.open', { name: 'Blender' }), action('u1:1', 'app.open', { name: 'Excel' }), amend('u1:0~1', 'retract')).map((c) => c.key)).toEqual(['u1:1'])
  })
  it('a stop clears them', () => {
    expect(after(action('u1:0', 'app.open', { name: 'Blender' }), { ...base, kind: 'interrupt', interrupt: 'stop' } as unknown as LiveIntent)).toEqual([])
  })
})
