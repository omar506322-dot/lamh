/** Draws the designs to test-results/minecraft/look. usage: node minecraft-look.mjs [design[:scale[:floors[:art]]]…] */
import { mkdirSync, writeFileSync } from 'node:fs'
import { findMaterial } from '../../src/main/minecraft/blocks'
import { unsupported } from '../../src/main/minecraft/canvas'
import { DESIGNS, draw, paletteOf, type Plan } from '../../src/main/minecraft/designs'
import { compile } from '../../src/main/minecraft/compile'
import { render } from './minecraft-render'

const out = 'test-results/minecraft/look'
mkdirSync(out, { recursive: true })
for (const arg of process.argv.length > 2 ? process.argv.slice(2) : DESIGNS) {
  const [design, scale, floors, art] = arg.split(':')
  const plan = { design, scale: Number(scale || 1), tall: 1, materials: {}, ...(floors && { floors: Number(floors) }), ...(art && { art }) } as Plan
  const c = draw(plan, paletteOf(plan, findMaterial))
  const started = performance.now()
  const commands = compile(c.cells)
  const ms = Math.round(performance.now() - started)
  if (process.env.WHERE) console.log([...Map.groupBy(commands, (f) => f.state)].map(([s, l]) => [l.length, s] as const).sort((a, b) => b[0] - a[0]).slice(0, 14).map((q) => q.join(' ')).join(' | '))
  const file = `${out}/${arg.replaceAll(':', '-')}`
  writeFileSync(`${file}${process.env.FROM ? `-${process.env.FROM}` : ''}.png`, render(c.cells, { from: (process.env.FROM ?? 'left') as 'left' }))
  console.log(arg, 'blocks', c.cells.size, 'commands', commands.length, `${ms} ms`, 'floating', JSON.stringify(unsupported(c.cells).slice(0, 6)))
}
