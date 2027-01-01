import { mkdirSync, writeFileSync } from 'node:fs'
import { unsupported } from '../../src/main/minecraft/canvas'
import { compile, compileChange } from '../../src/main/minecraft/compile'
import { book } from '../../src/main/minecraft/encyclopedia'
import { changed, drawWish, wishFrom } from '../../src/main/minecraft/builder'
import { render } from './minecraft-render'
mkdirSync('test-results/minecraft/book', { recursive: true })
for (const design of (process.argv[2] ?? 'cottage').split(',')) for (const s of book().styles.values()) {
  const start = wishFrom({ design } as never)
  const a = drawWish(start)
  const b = drawWish(changed(start, { style: s.id }))
  const bad = unsupported(b.cells)
  if (b.errors.length || bad.length) console.log(design, s.id, b.errors, bad.slice(0, 3))
  if (compileChange(a.cells, b.cells).length > 900) console.log(design, s.id, 'commands', compile(b.cells).length, compileChange(a.cells, b.cells).length)
  writeFileSync(`test-results/minecraft/book/${design}-${s.id}.png`, render(b.cells, { from: 'left' }))
}
