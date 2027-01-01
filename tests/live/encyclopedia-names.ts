import { readFileSync } from 'node:fs'
import { readBook } from '../../src/main/minecraft/encyclopedia/book'
import { normalize } from '../../src/main/nlu/normalize'
import { createLiveIntentEngine } from '../../src/main/nlu'
const book = readBook(readFileSync('encyclopedia/minecraft.txt', 'utf8'))
const by = new Map<string, string[]>()
for (const e of book.entries.values()) for (const n of new Set(e.names.map(normalize))) by.set(n, [...(by.get(n) ?? []), e.id])
for (const [n, ids] of by) if (ids.length > 1) console.log(n, '→', ids.join(' '))
for (const e of book.entries.values()) for (const m of (e.args.of ?? '').split(',').filter(Boolean)) if (!book.entries.has(m.split('@')[0]!)) console.log('missing', e.id, m)
const st = new Map<string, string[]>()
for (const e of book.styles.values()) for (const n of new Set(e.names.map(normalize))) st.set(n, [...(st.get(n) ?? []), e.id])
for (const [n, ids] of st) if (ids.length > 1) console.log('style', n, '→', ids.join(' '))
void createLiveIntentEngine
// What the ready designs, sizes and colours already say must not be taken over by an entry.
import { catalog } from '@shared/tool-catalog'
const GAME = 'javaw — Minecraft* Forge 26.3'
const said = (text: string): unknown => { let clock = 0; const e = createLiveIntentEngine({ now: () => (clock += 300), hasTool: (n) => n in catalog }); e.setContext({ activeApp: GAME }); return e.onFinal('u', text).map((i) => (i.kind === 'action' ? i.args : i.kind)) }
let wrong = 0
for (const e of book.entries.values()) if (e.names.length > 2) for (const n of e.names) { const got = said(`ابني لي ${n}`) as { kind?: string }[]; if (got.length !== 1 || got[0]?.kind !== e.id) { wrong++; console.log(e.id, '|', n, '⇒', JSON.stringify(got)) } }
console.log('names not reaching their entry:', wrong)
