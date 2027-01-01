/** Every state the encyclopedia uses that one of the two games would refuse. */
import { forVersion, toBedrock, turned } from '../../src/main/minecraft/blocks'
import { drawWish, wishFrom } from '../../src/main/minecraft/builder'
import { book } from '../../src/main/minecraft/encyclopedia'
import { bedrockFault, javaFault } from './minecraft-standin'
const states = new Map<string, string>()
for (const e of book().entries.values()) for (const s of drawWish(wishFrom({ kind: e.id } as never)).cells.values()) if (!states.has(s)) states.set(s, e.id)
for (const style of book().styles.keys()) for (const d of ['cottage', 'castle', 'tower', 'bridge', 'house']) for (const s of drawWish(wishFrom({ design: d, style } as never)).cells.values()) if (!states.has(s)) states.set(s, `${d}-${style}`)
const bad = new Map<string, string>()
for (const [s, id] of states) for (const t of [0, 1]) {
  const f = javaFault(turned(forVersion(s, [1, 20, 1]), t), '1.20.1') ?? javaFault(turned(s, t), '26.4')
  const b = bedrockFault(toBedrock(turned(s, t)))
  if (f || b) { const k = s.replace(/facing=\w+/, 'facing=*'); if (!bad.has(k)) bad.set(k, `${id}: ${f ? `JAVA ${f}` : ''} ${b ? `BEDROCK ${toBedrock(turned(s, t))} ${b}` : ''}`) }
}
console.log(states.size, 'states')
for (const [k, v] of bad) console.log(k, '|', v)
