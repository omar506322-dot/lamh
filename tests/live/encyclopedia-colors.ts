import { readFileSync } from 'node:fs'
import { idOf } from '../../src/main/minecraft/blocks'
import { colorOf } from '../../src/main/minecraft/colors'
import { drawEntry, readBook } from '../../src/main/minecraft/encyclopedia/book'
const book = readBook(readFileSync('encyclopedia/minecraft.txt', 'utf8'))
const m = new Map<string, Set<string>>()
for (const e of book.entries.values()) for (const s of drawEntry(book, e, { s: 1, tall: 1 }).canvas.cells.values()) if (colorOf(s) === '#ff00ff') (m.get(idOf(s)) ?? m.set(idOf(s), new Set()).get(idOf(s))!).add(e.id)
for (const [k, v] of m) console.log(k, [...v].slice(0, 4).join(','))
