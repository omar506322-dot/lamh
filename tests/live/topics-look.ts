/** Draws buildings about something and reports what floats. usage: kind-or-design:topic … (all topics on a shop without arguments) */
import { mkdirSync, writeFileSync } from 'node:fs'
import { drawWish, wishFrom } from '../../src/main/minecraft/builder'
import { unsupported } from '../../src/main/minecraft/canvas'
import { compile } from '../../src/main/minecraft/compile'
import { TOPICS } from '../../src/main/minecraft/topics'
import { render } from './minecraft-render'

const out = 'test-results/minecraft/topics'
mkdirSync(out, { recursive: true })
for (const arg of process.argv.length > 2 ? process.argv.slice(2) : TOPICS.map((t) => `shop:${t.id}`)) {
  const [name = '', about = ''] = arg.split(':')
  const { cells, errors } = drawWish(wishFrom({ ...(/^(cottage|house|castle|tower|farm)$/.test(name) ? { design: name as 'house' } : { kind: name }), about }))
  writeFileSync(`${out}/${name}-${about}.png`, render(cells, { from: 'left' }))
  console.log(arg, cells.size, 'commands', compile(cells).length, 'floating', JSON.stringify(unsupported(cells).slice(0, 4)), errors.join(';'))
}
