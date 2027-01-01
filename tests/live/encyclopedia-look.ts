/** Draws entries of the encyclopedia on sheets and reports what is wrong. usage: [ids or groups, comma separated] [style] */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { boundsOf, unsupported } from '../../src/main/minecraft/canvas'
import { compile } from '../../src/main/minecraft/compile'
import { drawEntry, readBook, type Entry } from '../../src/main/minecraft/encyclopedia/book'
import { render } from './minecraft-render'

const book = readBook(readFileSync('encyclopedia/minecraft.txt', 'utf8'))
const out = 'test-results/minecraft/book'
mkdirSync(out, { recursive: true })
const want = (process.argv[2] ?? '').split(',').filter(Boolean)
const style = process.argv[3] ? book.styles.get(process.argv[3]) : undefined
const list: Entry[] = [...book.entries.values()].filter((e) => !want.length || want.includes(e.id) || want.includes(e.group))
console.log(`${book.entries.size} entries, ${book.styles.size} styles, ${book.groups.length} groups, errors: ${book.errors.length}`)
for (const e of book.errors.slice(0, 40)) console.log('  ', e)
for (const e of list) {
  try {
    const started = performance.now()
    const { canvas } = drawEntry(book, e, { s: 1, tall: 1, style })
    const n = compile(canvas.cells).length
    const ms = Math.round(performance.now() - started)
    const b = boundsOf(canvas.cells.keys())
    const bad = unsupported(canvas.cells)
    if (bad.length || n > 700 || !b || b.y1 !== 0 || b.y2 > 130 || canvas.cells.size > 60000 || ms > 700) console.log(e.id, 'cells', canvas.cells.size, 'commands', n, `${ms}ms`, b && `${b.x2 - b.x1 + 1}x${b.y1}..${b.y2}x${b.z2 - b.z1 + 1}`, bad.length ? `floating ${JSON.stringify(bad.slice(0, 3))}` : '')
    if (!process.env.DRY) writeFileSync(`${out}/${e.id}${style ? `-${style.id}` : ''}.png`, render(canvas.cells, { from: 'left' }))
  } catch (error) { console.log(e.id, 'FAILED', (error as Error).stack?.split('\n').slice(0, 3).join(' | ')) }
}
