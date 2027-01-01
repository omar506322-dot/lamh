/** What people ask for, and what has to stand there afterwards. The first group is understood at once; the second needs the model. */
import type { Need } from './minecraft-checks'

export interface Wish { ask: string; need: Need }

export const SPOKEN: Wish[] = [
  { ask: 'ابني لي بيت خشب', need: { width: [9, 20], height: [6, 16], room: true, blocks: { '^oak_planks': 60, _door$: 2, 'glass': 4, lantern: 1 } } },
  { ask: 'ابني بيت كبير من حجر وسقفه أحمر', need: { width: [14, 30], room: true, blocks: { '^stone_brick': 80, '^red_': 80 } } },
  { ask: 'سوي بيت طابقين', need: { height: [11, 26], room: true } },
  { ask: 'اعمل بيت ثلاث طوابق', need: { height: [15, 34], room: true } },
  { ask: 'ابني فيلا كبيرة', need: { width: [14, 36], room: true, blocks: { '^white_concrete': 40, glass: 12 } } },
  { ask: 'اعمل قلعة ضخمة بسقف أزرق', need: { width: [36, 90], height: [15, 60], blocks: { '^stone_brick': 800, '^blue_': 40 } } },
  { ask: 'ابني قلعة صغيرة', need: { width: [14, 40], blocks: { '^stone_brick': 200 } } },
  { ask: 'ابني برج من حجر', need: { height: [14, 50], blocks: { '^stone_brick': 100 } } },
  { ask: 'سو لي مسجد كبير ابيض', need: { width: [16, 50], room: true, blocks: { '^white_concrete': 100, '^gold_block': 10 } } },
  { ask: 'اعمل جسر من خشب', need: { width: [14, 50], blocks: { '^oak_': 20 } } },
  { ask: 'بدي هرم', need: { width: [15, 45], blocks: { sandstone: 200 } } },
  { ask: 'سوي سفينة ضخمة من خشب غامق', need: { width: [30, 80], blocks: { '^dark_oak': 200, wool: 60 } } },
  { ask: 'بدي مسبح قدامي', need: { width: [8, 40], blocks: { '^water': 20 } } },
  { ask: 'اعمل نافورة', need: { width: [5, 20], blocks: { '^water': 4 } } },
  { ask: 'سوي حديقة', need: { width: [9, 30], blocks: { 'leaves|poppy|tulip|dandelion|cornflower|allium|daisy|bluet': 12 } } },
  { ask: 'ارسم رسمة بكسل كريبر', need: { height: [8, 24], blocks: { '^(lime|green)_': 20, '^black_': 4 } } },
  { ask: 'ابني منارة', need: { height: [15, 40], blocks: { '^red_': 20, '^white_': 40 } } },
  { ask: 'ابني لي سيارة حمرا', need: { width: [5, 30], blocks: { '^red_': 15, 'black|gray|coal|deepslate|obsidian|blackstone': 4, glass: 2 } } },
  { ask: 'ابني قوس كبير من الذهب', need: { width: [5, 30], height: [5, 30], blocks: { '^gold_block': 15 } } },
  { ask: 'اعمل بيت شجرة', need: { height: [8, 40], blocks: { 'log|wood': 5, leaves: 15, planks: 15 } } },
  { ask: 'ابني خيمة بيضا', need: { width: [4, 20], height: [3, 14], blocks: { '^white_': 20 } } },
  { ask: 'ابني قلعة طايرة فيها شلال', need: { floating: true, width: [12, 70], height: [20, 90], blocks: { '^water': 1, 'stone|cobble|andesite|deepslate': 150 } } },
  { ask: 'ابني كرسي كبير من خشب', need: { width: [3, 20], height: [4, 25], blocks: { '^oak_': 15 } } },
  { ask: 'اعمل محل صغير فيه شباكين وباب وسقف أحمر', need: { room: true, width: [6, 22], blocks: { '^red_': 20, glass: 2 } } },
  { ask: 'سوي روبوت حديد واقف طوله عشر بلوكات تقريباً', need: { width: [4, 18], height: [7, 16], blocks: { '^iron_block': 30 } } },
  { ask: 'ابني برجين جنب بعض وبينهم جسر', need: { width: [12, 60], height: [10, 60], blocks: { 'stone|brick|oak|concrete|quartz': 120 } } },
  { ask: 'اعمل بيت دائري من طين بقبة', need: { width: [6, 26], height: [5, 24], blocks: { mud_brick: 60, _door$: 2 } } },
  { ask: 'ابني علم فلسطين كبير على عامود', need: { height: [7, 30], blocks: { '^red_': 6, '^black_': 8, '^white_': 8, '^green_': 8 } } },
  { ask: 'سوي صاروخ أبيض وراسه أحمر', need: { height: [12, 60], width: [3, 24], blocks: { '^white_': 40, '^red_': 8 } } },
  { ask: 'ابني جسر حجر وتحته نهر مي', need: { width: [9, 50], blocks: { '^water': 12, 'stone|cobble|andesite': 40 } } }
]

export const FREE: Wish[] = [
  { ask: 'ابني ماكينة خياطة ضخمة', need: { width: [5, 40], height: [4, 40] } },
  { ask: 'ابني سلحفاة نينجا لابسة قناع أزرق وتحتها قبو', need: { width: [5, 40], blocks: { '^blue_': 2 } } },
  { ask: 'ابني بيت خشب وتحته قبو من حجر', need: { room: true, width: [7, 30], blocks: { stone: 30 } } }
]
