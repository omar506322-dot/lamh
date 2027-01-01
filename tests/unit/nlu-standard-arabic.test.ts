import { expect, it } from 'vitest'
import { createLiveIntentEngine } from '../../src/main/nlu'

const hear = (text: string, app: string) => {
  const e = createLiveIntentEngine({ now: () => 1, hasTool: () => true })
  e.setContext({ activeApp: app } as never)
  return e.onFinal('u', text).map((i) => (i.kind === 'action' ? `${i.tool} ${JSON.stringify(i.args)}` : i.kind === 'interrupt' ? i.interrupt : i.kind))
}

it.each([
  ['أنشئ عالماً جديداً', ['minecraft.world {"action":"create"}']], ['ابنِ قلعة', ['minecraft.build {"design":"castle"}']], ['ابنِ لي بيتاً كبيراً', ['minecraft.build {"design":"cottage","size":"large"}']],
  ['ادخل اللعبة', ['minecraft.play {}']], ['أكمل البناء', ['minecraft.build {"resume":true}']], ['تراجع عن البناء', ['minecraft.undo {}']], ['تراجع', ['undo']]
])('«%s» in standard Arabic is done at once', (text, wanted) => expect(hear(text, 'Minecraft 1.21')).toEqual(wanted))

it('somebody\'s son is no building', () => expect(hear('اتصل على ابن عمي', 'Chrome')).toEqual(['delegate']))
