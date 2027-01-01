/** Buildings whose door cannot be walked to, or whose room behind it has no roof. */
import { unpack } from '../../src/main/minecraft/canvas'
import { pack } from '../../src/main/minecraft/canvas'
import { drawWish, wishFrom } from '../../src/main/minecraft/builder'
import { book, catalogAnswer } from '../../src/main/minecraft/encyclopedia'
import { reach, rooms } from './minecraft-checks'
for (const a of [{}, { group: 'castles' }, { group: 'bridges' }, { styles: true }]) console.log(catalogAnswer(a), '\n')
let n = 0
const check = (name: string, a: object): void => {
  const { cells } = drawWish(wishFrom(a as never))
  const doors = [...cells].filter(([, s]) => /_door\[.*half=lower/.test(s)).map(([k]) => k)
  if (!doors.length) return
  n++
  const walked = reach(cells)
  const open = doors.filter((k) => walked.has(k))
  if (!open.length) return void console.log(name, 'door not reached')
  const [x, y, z] = unpack(open[0]!)
  if (![[0, 1], [0, -1], [1, 0], [-1, 0]].filter(([dx, dz]) => walked.has(pack(x + dx!, y, z + dz!))).length) console.log(name, 'nothing behind the door')
  const r = rooms(cells)
  if (r?.open.length && r.open.length > 2) console.log(name, 'open to the sky:', r.open.length, 'of', r.seen.size)
}
for (const e of book().entries.values()) if (e.names.length > 2) check(e.id, { kind: e.id })
for (const s of book().styles.keys()) for (const d of ['cottage', 'house', 'tower', 'castle']) check(`${d}-${s}`, { design: d, style: s })
console.log(n, 'with doors')
