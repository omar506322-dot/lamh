/**
 * What a building is about: "مطعم قمح", "محل بيع عسل", "بيت للقطط". The encyclopedia knows the building; the topic gives it a
 * picture over the door, its colour, its goods inside and beds or heaps of it in front, so that nobody takes it for any other.
 */
import { normalize } from '../nlu/normalize'
import { slab, type State } from './blocks'
import { boundsOf, Canvas, unpack } from './canvas'
import { sign } from './encyclopedia/kit'
import type { Palette, Role } from './parts'

export interface Topic {
  id: string
  ar: string
  words: string
  sign: string
  materials: Partial<Record<Role, string>>
  /** The second colour of the picture. */
  second: string
  /** What it is sold as, in blocks. */
  goods: State
  /** What grows in the beds in front; without it the goods lie there. */
  crop?: (x: number, z: number) => State
}
const BLOOMS = ['poppy', 'dandelion', 'cornflower', 'oxeye_daisy', 'allium', 'azure_bluet']
const grows = (s: State) => (): State => s
const t = (id: string, words: string, picture: string, accent: string, goods: State, more: Partial<Topic> = {}): Topic =>
  ({ id, ar: words.split('|')[0]!, words: `${words}|${id.replace(/_/g, ' ')}`, sign: picture, materials: { accent }, second: 'yellow_concrete', goods, ...more })

export const TOPICS: readonly Topic[] = [
  t('wheat', 'قمح|حنطة|سنابل|سنابل قمح', 'wheat', 'yellow_concrete', 'hay_block[axis=y]', { materials: { accent: 'yellow_concrete', roof: 'hay' }, second: 'orange_concrete', crop: grows('wheat[age=7]') }),
  t('barley', 'شعير', 'wheat', 'orange_concrete', 'hay_block[axis=y]', { materials: { accent: 'orange_concrete', roof: 'hay' }, crop: grows('wheat[age=7]') }),
  t('rice', 'رز|أرز|ارز', 'wheat', 'lime_concrete', 'white_concrete', { second: 'white_concrete', crop: grows('wheat[age=7]') }),
  t('corn', 'ذرة|درة', 'corn', 'yellow_concrete', 'yellow_concrete', { second: 'lime_concrete', crop: grows('wheat[age=7]') }),
  t('bread', 'خبز|خبز طازج', 'bread', 'brown_concrete', 'hay_block[axis=x]', { crop: grows('wheat[age=7]') }),
  t('carrot', 'جزر', 'carrot', 'orange_concrete', 'orange_concrete', { second: 'lime_concrete', crop: grows('carrots[age=7]') }),
  t('potato', 'بطاطا|بطاطس|بطاط', 'egg', 'brown_concrete', 'brown_terracotta', { crop: grows('potatoes[age=7]') }),
  t('pumpkin', 'قرع|يقطين', 'fruit', 'orange_concrete', 'pumpkin', { second: 'green_concrete' }),
  t('watermelon', 'بطيخ|بطيخ أحمر|حبحب', 'fruit', 'lime_concrete', 'melon', { second: 'red_concrete' }),
  t('tomato', 'بندورة|طماطم|طماط', 'fruit', 'red_concrete', 'red_concrete', { second: 'lime_concrete' }),
  t('apple', 'تفاح', 'fruit', 'red_concrete', 'red_concrete', { second: 'green_concrete' }),
  t('oranges', 'برتقال|ليمون|حمضيات', 'fruit', 'orange_concrete', 'orange_concrete', { second: 'green_concrete' }),
  t('strawberry', 'فراولة|فريز|فراوله', 'fruit', 'pink_concrete', 'red_concrete', { second: 'lime_concrete' }),
  t('banana', 'موز', 'moon', 'yellow_concrete', 'yellow_concrete'),
  t('grapes', 'عنب', 'fruit', 'purple_concrete', 'purple_concrete', { second: 'lime_concrete' }),
  t('olives', 'زيتون|زيت زيتون', 'leaf', 'green_concrete', 'green_concrete'),
  t('dates', 'تمر|تمور', 'tree', 'brown_concrete', 'brown_concrete', { second: 'orange_concrete' }),
  t('vegetables', 'خضار|خضروات|خضرة', 'carrot', 'lime_concrete', 'melon', { second: 'green_concrete', crop: (x, z) => ((x + z) % 2 ? 'carrots[age=7]' : 'potatoes[age=7]') }),
  t('honey', 'عسل|نحل', 'drop', 'orange_concrete', 'orange_concrete', { crop: (x, z) => BLOOMS[Math.abs(x * 2 + z) % 6]! }),
  t('cheese', 'جبن|جبنة|أجبان', 'cheese', 'yellow_concrete', 'yellow_concrete', { second: 'orange_concrete' }),
  t('milk', 'حليب|ألبان', 'milk', 'light_blue_concrete', 'white_concrete', { second: 'white_concrete' }),
  t('chocolate', 'شوكولاتة|شوكولاته|شوكولا|شكلاطة|شوكلت', 'candy', 'brown_concrete', 'brown_concrete'),
  t('sweets', 'حلويات|حلوى|سكاكر', 'candy', 'pink_concrete', 'pink_concrete'),
  t('cake', 'كيك|كعك|جاتوه|كنافة', 'cake', 'pink_concrete', 'pink_concrete', { second: 'red_concrete' }),
  t('ice_cream', 'بوظة|آيس كريم|مثلجات', 'ice', 'light_blue_concrete', 'white_concrete', { second: 'pink_concrete' }),
  t('chicken', 'دجاج|فراخ|جاج', 'meat', 'orange_concrete', 'orange_terracotta', { second: 'white_concrete' }),
  t('meat', 'لحم|لحوم|كباب|مشاوي|شاورما', 'meat', 'red_concrete', 'red_terracotta', { second: 'white_concrete' }),
  t('fish', 'سمك|أسماك', 'fish', 'light_blue_concrete', 'blue_concrete'),
  t('eggs', 'بيض', 'egg', 'white_concrete', 'hay_block[axis=x]'),
  t('pizza', 'بيتزا', 'pizza', 'red_concrete', 'orange_terracotta'),
  t('burger', 'برجر|برغر|همبرغر', 'burger', 'brown_concrete', 'brown_terracotta', { second: 'lime_concrete' }),
  t('coffee', 'قهوة|كوفي', 'coffee', 'brown_concrete', 'brown_concrete'),
  t('tea', 'شاي', 'coffee', 'green_concrete', 'green_concrete'),
  t('juice', 'عصير|عصائر', 'cup', 'orange_concrete', 'orange_concrete'),
  t('spices', 'بهارات|توابل', 'fire', 'orange_concrete', 'red_terracotta', { second: 'red_concrete' }),
  t('flowers', 'ورد|ورود|زهور|أزهار', 'flower', 'pink_concrete', 'pink_wool', { second: 'lime_concrete', crop: (x, z) => BLOOMS[Math.abs(x * 2 + z) % 6]! }),
  t('books', 'كتب', 'book', 'brown_concrete', 'bookshelf'),
  t('music', 'موسيقى|أغاني', 'note', 'purple_concrete', 'note_block'),
  t('games', 'ألعاب|العاب فيديو|بلايستيشن', 'game', 'purple_concrete', 'purple_concrete'),
  t('cars', 'سيارات', 'car', 'red_concrete', 'iron_block', { second: 'black_concrete' }),
  t('planes', 'طيارات|طائرات', 'plane', 'light_blue_concrete', 'iron_block'),
  t('phones', 'جوالات|موبايلات|هواتف|تلفونات', 'phone', 'black_concrete', 'black_concrete', { second: 'light_blue_concrete' }),
  t('clothes', 'ملابس|ثياب', 'shirt', 'light_blue_concrete', 'light_blue_wool'),
  t('shoes', 'أحذية|جزم', 'shoe', 'brown_concrete', 'brown_wool', { second: 'white_concrete' }),
  t('cats', 'قطط|بسس', 'paw', 'orange_concrete', 'orange_wool'),
  t('dogs', 'كلاب', 'paw', 'brown_concrete', 'brown_wool'),
  t('football', 'كرة قدم|كورة|فوتبول', 'ball', 'black_concrete', 'white_concrete', { second: 'white_concrete' }),
  t('weapons', 'أسلحة|سيوف', 'sword', 'light_gray_concrete', 'iron_block', { second: 'brown_concrete' }),
  t('magic', 'سحر|جرعات', 'potion', 'purple_concrete', 'purple_concrete'),
  t('medicine', 'أدوية|دوا|دواء', 'cross', 'red_concrete', 'white_concrete'),
  t('pirates', 'قراصنة', 'skull', 'black_concrete', 'barrel[facing=up]', { second: 'red_concrete' })
]
const byId = new Map(TOPICS.map((x) => [x.id, x]))
const plain = (w: string): string => normalize(w).replace(/(^| )(?:وال|بال|ال|لل)(?=\S{2})/g, '$1').trim()
const byWord = new Map(TOPICS.flatMap((x) => x.words.split('|').map((w) => [plain(w), x] as const)))
/** By id, by its name, or by the first word of it that is said: "بيع القمح". */
export function topicNamed(said: string | undefined): Topic | null {
  if (!said) return null
  const words = plain(said)
  return byId.get(said.trim().toLowerCase().replace(/[\s-]+/g, '_')) ?? byWord.get(words) ?? words.split(' ').map((w) => byWord.get(w) ?? (/^ل./.test(w) ? byWord.get(w.slice(1)) : undefined)).find((x) => x) ?? null
}

/** In front of a building: the picture on a board when its own front carries none, a path, and a bed or a heap on each side. */
export function dress(c: Canvas, topic: Topic, p: Palette, board: boolean, find: (name: string) => Palette['accent'] | null): void {
  const ground = new Canvas()
  for (const [k, s] of c.cells) if (unpack(k)[1] <= 1) ground.cells.set(k, s)
  const b = boundsOf(ground.cells.keys())
  if (!b) return
  const front = b.z1 - 2
  const deep = topic.crop ? 6 : 4
  const far = Math.max(6, Math.min(9, b.x2))
  const edge = p.trim.log ? `${p.trim.log}[axis=x]` : p.trim.block
  const path = slab(p.floor.shapes ? p.floor : find('stone')!)
  for (let z = front - deep; z <= front + 1; z++) for (let x = -1; x <= 1; x++) c.put(x, 0, z, path)
  for (const side of [-1, 1]) {
    const [x1, x2] = side < 0 ? [-far, -3] : [3, far]
    if (topic.crop) {
      c.ring(x1, 0, front - deep, x2, front, edge)
      for (let x = x1 + 1; x < x2; x++) for (let z = front - deep + 1; z < front; z++) { const s = topic.crop(x, z); c.set(x, 0, z, s.includes('age=') ? 'farmland[moisture=7]' : 'grass_block').set(x, 1, z, s) }
      for (const x of [x1, x2]) c.set(x, 1, front - deep, 'lantern')
    }
    // The goods themselves, where nobody can walk past without seeing them.
    const [g, z] = topic.crop ? [side < 0 ? x1 - 2 : x2 + 1, front - 3] : [side < 0 ? -5 : 4, front - 3]
    c.box(g, 0, z, g + 1, 0, z + 2, topic.goods).box(g, 1, z + 1, g + 1, 1, z + 2, topic.goods).set(g + (side < 0 ? 1 : 0), 2, z + 2, topic.goods)
    if (!topic.crop) c.set(g, 1, z, 'lantern')
  }
  if (!board) return
  const x = -far - (topic.crop ? 6 : 4)
  const z = front - 1
  for (const q of [x - 3, x + 3]) c.box(q, 0, z, q, 2, z, p.trim.log ? `${p.trim.log}[axis=y]` : p.trim.block)
  sign(c, topic.sign, x, 3, z, p.trim, p.accent, find(topic.second) ?? p.roof)
}
