import { catalog } from '@shared/tool-catalog'
import { createLiveIntentEngine } from '../../src/main/nlu'
import { readFileSync } from 'node:fs'
const app = process.argv[3] ?? 'javaw — Minecraft* Forge 26.3'
for (const text of readFileSync(process.argv[2]!, 'utf8').split(/\r?\n/).filter(Boolean)) {
  let clock = 0
  const e = createLiveIntentEngine({ now: () => (clock += 300), hasTool: (n) => n in catalog })
  e.setContext({ activeApp: app })
  const words = text.split(' ')
  const all = [...words.flatMap((_, i) => e.onPartial('u', words.slice(0, i + 1).join(' '))), ...e.onFinal('u', text)]
  console.log(text, '⇒', all.map((i) => (i.kind === 'action' ? `${i.tool} ${JSON.stringify(i.args)}` : i.kind === 'amend' ? `amend ${JSON.stringify((i as { patch?: unknown }).patch ?? i)}` : i.kind)).join(' | '))
}
