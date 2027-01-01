/**
 * Real things LAMH can build in Blender by itself, designed after what they look like in pictures. Every one has its true
 * size, its own parts and a front that looks at the viewer (towards -y). Nothing here needs the model or the network.
 */
import { ACROSS, ALONG, ball, band, box, circle, pipe, plate, polar, type Material, type Part, ring, rod, scatter, SIDEWAYS, star, turned, UPRIGHT, type Vec3 } from './shapes'

/** Colours the user chose, or the ones the thing has in pictures. */
export interface Taste { main: (usual: string) => string; second: (usual: string) => string; accent: (usual: string) => string; material: (usual: Material) => Material }
export interface Thing {
  /** What it is called in the answer. */
  ar: string
  /** What people say. */
  words: string
  /** What its pictures are looked for under. */
  look: string
  parts: (t: Taste) => Part[]
}

const PORCELAIN = { roughness: 0.12 } as const
const STEEL = '#b9bec4'
const DARK = '#1d1f22'
const RUBBER = { color: '#17181a', roughness: 0.75 } as const
const WINDOW = { color: '#1b2a38', roughness: 0.05, role: 'detail' } as const
const up = Math.PI / 180

/** A small spoon that lies on a saucer or a table, its bowl to the front. */
const teaspoon = (x: number, z: number, length: number, color = '#d4d7da'): Part[] => [
  ball('Spoon Bowl', [length * 0.19, length * 0.28, length * 0.035], [x, -length * 0.36, z], { material: 'metal', color, roughness: 0.2, role: 'detail' }),
  pipe('Spoon Handle', [[x, -length * 0.24, z], [x, 0, z + length * 0.035], [x, length * 0.28, z + length * 0.03], [x, length * 0.5, z + length * 0.012]], [length * 0.02, length * 0.016, length * 0.02, length * 0.032], { flat: 0.45, material: 'metal', color, roughness: 0.2, role: 'detail' })
]
const wheel = (name: string, x: number, y: number, r: number, width: number, rim = '#c9cdd2', more: Partial<Part> = { mirror: true }): Part[] => [
  band(`${name} Tyre`, [[r * 0.68, -width * 0.46], [r * 0.9, -width * 0.5], [r * 0.985, -width * 0.38], [r, 0], [r * 0.985, width * 0.38], [r * 0.9, width * 0.5], [r * 0.68, width * 0.46]], { location: [x, y, r], rotation: ACROSS, ...RUBBER, role: 'detail', ...more }),
  rod(`${name} Rim`, r * 1.38, width * 0.72, [x, y, r], { rotation: ACROSS, material: 'metal', color: rim, roughness: 0.25, role: 'detail', ...more }),
  rod(`${name} Hub`, r * 0.42, width * 0.86, [x, y, r], { rotation: ACROSS, material: 'metal', color: '#6d7379', roughness: 0.3, role: 'detail', ...more })
]
const framedWindow = (name: string, x: number, y: number, z: number, w: number, h: number, frame = '#f2f2ee', more: Partial<Part> = {}): Part[] => [
  box(`${name} Frame`, [w + 0.14, 0.1, h + 0.14], [x, y, z], { color: frame, role: 'detail', ...more }),
  box(`${name} Glass`, [w, 0.12, h], [x, y, z], { ...WINDOW, ...more }),
  box(`${name} Bar`, [0.05, 0.14, h], [x, y, z], { color: frame, role: 'detail', ...more }),
  box(`${name} Cross`, [w, 0.14, 0.05], [x, y, z], { color: frame, role: 'detail', ...more })
]

export const THINGS_BUILT: Record<string, Thing> = {
  // ── On the table ──
  tea_glass: {
    ar: 'كاسة شاي', words: 'كاسة شاي|كاسه شاي|كاس شاي|كأس شاي|كاسة شاهي|كوب شاي|كباية شاي|كوباية شاي|استكانة|استكانة شاي|شاي|شاي بالنعناع|tea|tea glass|glass of tea|cup of tea', look: 'Tea',
    parts: (t) => [
      turned('Saucer', [[0.001, 0], [0.032, 0], [0.036, 0.003], [0.055, 0.008], [0.068, 0.014], [0.07, 0.0165], [0.067, 0.0172], [0.052, 0.0115], [0.034, 0.007], [0.001, 0.0065]], { smooth: true, color: t.second('#f6f4ee'), role: 'accent', ...PORCELAIN }),
      band('Saucer Gold Rim', [[0.0685, 0.0158], [0.0703, 0.0158], [0.0703, 0.0176], [0.0685, 0.0176]], { material: 'gold', role: 'detail' }),
      turned('Glass', [[0.001, 0.0075], [0.024, 0.0075], [0.027, 0.011], [0.0255, 0.03], [0.0265, 0.05], [0.031, 0.075], [0.0345, 0.098]], { smooth: true, wall: 0.0018, material: t.material('glass'), color: t.main('#ffffff'), roughness: 0.01, role: 'main' }),
      turned('Tea', [[0.001, 0.0105], [0.0215, 0.0105], [0.0244, 0.0135], [0.0232, 0.031], [0.0242, 0.05], [0.0287, 0.075], [0.0305, 0.085], [0.001, 0.085]], { color: '#8a2c06', roughness: 0.03, role: 'detail' }),
      band('Glass Gold Rim', [[0.0325, 0.0968], [0.0349, 0.0968], [0.0351, 0.0988], [0.0327, 0.0988]], { material: 'gold', role: 'detail' }),
      pipe('Handle', [[0.0265, 0, 0.034], [0.04, 0, 0.032], [0.05, 0, 0.045], [0.0505, 0, 0.062], [0.043, 0, 0.074], [0.0305, 0, 0.073]], [0.003, 0.0032, 0.0032, 0.0032, 0.0032, 0.003], { material: 'glass', color: t.main('#ffffff'), roughness: 0.01, role: 'main' }),
      ...teaspoon(-0.045, 0.0165, 0.085),
      box('Sugar Cube', [0.011, 0.011, 0.011], [0.02, -0.046, 0.0185], { rotation: [0, 0, 24], color: '#ffffff', roughness: 0.9, role: 'detail', round: 0.0012 }),
      box('Sugar Cube 2', [0.011, 0.011, 0.011], [0.034, -0.038, 0.0195], { rotation: [0, 0, -12], color: '#ffffff', roughness: 0.9, role: 'detail', round: 0.0012 }),
      ...[0, 1, 2].map((i) => plate(`Mint Leaf ${i + 1}`, [[0, 0], [0.005, 0.005], [0.0065, 0.012], [0.004, 0.019], [0, 0.023], [-0.004, 0.019], [-0.0065, 0.012], [-0.005, 0.005]], 0.0007, { smooth: true, location: [0.002 * i - 0.004, -0.004 + i * 0.002, 0.0862 + i * 0.0012], rotation: [8 * i - 6, 6 - 5 * i, 115 * i], color: '#2f8a35', roughness: 0.5, role: 'detail' }))
    ]
  },
  coffee_cup: {
    ar: 'فنجان قهوة', words: 'فنجان|فنجان قهوة|فنجان قهوه|فنجال|فنجان شاي|كوب قهوة|كاسة قهوة|قهوة|قهوه|تي كب|coffee|coffee cup|cup of coffee|teacup|tea cup', look: 'Coffee cup',
    parts: (t) => [
      turned('Saucer', [[0.001, 0], [0.034, 0], [0.038, 0.003], [0.058, 0.009], [0.074, 0.016], [0.076, 0.0185], [0.073, 0.019], [0.056, 0.0125], [0.034, 0.0075], [0.001, 0.007]], { smooth: true, color: t.main('#f7f5f0'), role: 'main', ...PORCELAIN }),
      turned('Cup Foot', [[0.001, 0.007], [0.021, 0.007], [0.0215, 0.012], [0.019, 0.0135], [0.001, 0.0135]], { color: t.main('#f7f5f0'), role: 'main', ...PORCELAIN }),
      turned('Cup', [[0.001, 0.0125], [0.018, 0.0128], [0.029, 0.02], [0.0365, 0.034], [0.04, 0.05], [0.0425, 0.066]], { smooth: true, wall: 0.0024, color: t.main('#f7f5f0'), role: 'main', ...PORCELAIN }),
      band('Cup Band', [[0.0402, 0.0505], [0.0409, 0.0505], [0.0414, 0.0545], [0.0407, 0.0545]], { color: t.second('#b8863b'), material: 'gold', role: 'accent' }),
      turned('Coffee', [[0.001, 0.0158], [0.0165, 0.0158], [0.0268, 0.0225], [0.034, 0.0355], [0.0373, 0.05], [0.0385, 0.0575], [0.001, 0.0575]], { color: '#2b1408', roughness: 0.06, role: 'detail' }),
      band('Crema', [[0.03, 0.0574], [0.0384, 0.0574], [0.0384, 0.0581], [0.03, 0.0581]], { color: '#a86a32', roughness: 0.35, role: 'detail' }),
      pipe('Handle', [[0.0355, 0, 0.0295], [0.049, 0, 0.0285], [0.0585, 0, 0.0395], [0.0575, 0, 0.053], [0.0495, 0, 0.0595], [0.04, 0, 0.0565]], [0.0032, 0.003, 0.0031, 0.0031, 0.003, 0.0032], { flat: 1.5, color: t.main('#f7f5f0'), role: 'main', ...PORCELAIN }),
      ...teaspoon(-0.054, 0.0195, 0.088)
    ]
  },
  mug: {
    ar: 'كوب', words: 'كوب|كوباية|كباية|مج|ماج|مق|كوب حليب|كاكاو|mug|cup', look: 'Mug',
    parts: (t) => [
      turned('Mug', [[0.001, 0], [0.036, 0], [0.0395, 0.003], [0.041, 0.01], [0.041, 0.09], [0.042, 0.096]], { wall: 0.0036, color: t.main('#2f6f8f'), material: t.material('plastic'), role: 'main', ...PORCELAIN }),
      turned('Cocoa', [[0.001, 0.0042], [0.0345, 0.0042], [0.0371, 0.011], [0.0371, 0.08], [0.001, 0.08]], { color: '#4a2413', roughness: 0.12, role: 'detail' }),
      pipe('Handle', [[0.0395, 0, 0.022], [0.056, 0, 0.0205], [0.07, 0, 0.034], [0.0715, 0, 0.053], [0.062, 0, 0.071], [0.0395, 0, 0.076]], [0.0058, 0.0055, 0.0055, 0.0055, 0.0055, 0.0058], { flat: 1.35, color: t.main('#2f6f8f'), material: t.material('plastic'), role: 'main', ...PORCELAIN }),
      band('Stripe', [[0.0409, 0.03], [0.0413, 0.03], [0.0413, 0.038], [0.0409, 0.038]], { color: t.second('#f4efe4'), role: 'accent', ...PORCELAIN }),
      band('Stripe 2', [[0.0409, 0.042], [0.0413, 0.042], [0.0413, 0.0445], [0.0409, 0.0445]], { color: t.second('#f4efe4'), role: 'accent', ...PORCELAIN })
    ]
  },
  glass: {
    ar: 'كاسة ماء', words: 'كاسة|كاسه|كاسة مي|كاسة ماء|كاسة مويه|كاسة عصير|كوب ماء|كأس ماء|كاس ماء|قلاص|glass|glass of water', look: 'Drinking glass',
    parts: (t) => [
      turned('Glass', [[0.001, 0], [0.029, 0], [0.031, 0.003], [0.038, 0.135]], { wall: 0.0022, material: t.material('glass'), color: t.main('#ffffff'), roughness: 0.01, role: 'main' }),
      turned('Water', [[0.001, 0.0032], [0.0272, 0.0032], [0.0292, 0.0055], [0.0339, 0.1], [0.001, 0.1]], { material: 'glass', color: t.second('#bfe6f5'), roughness: 0.01, role: 'detail' }),
      ...([[0.009, -0.008, 0.087, 20], [-0.011, 0.004, 0.083, 55], [0.004, 0.013, 0.09, 80]] as const).map(([x, y, z, a], i) => box(`Ice ${i + 1}`, [0.018, 0.018, 0.018], [x, y, z], { rotation: [a / 3, 12, a], material: 'glass', color: '#f2fbff', roughness: 0.12, role: 'detail', round: 0.003 })),
      pipe('Straw', [[-0.012, 0, 0.008], [0.016, 0, 0.13], [0.022, 0, 0.158], [0.048, 0, 0.18]], 0.0032, { smooth: false, color: '#d8342f', role: 'detail', roughness: 0.3 })
    ]
  },
  goblet: {
    ar: 'كأس', words: 'كأس|كاس|كأس زجاج|كاس زجاج|كأس عصير|goblet|wine glass', look: 'Wine glass',
    parts: (t) => [
      turned('Goblet', [[0.001, 0], [0.036, 0], [0.036, 0.0015], [0.012, 0.005], [0.0045, 0.012], [0.0038, 0.045], [0.0045, 0.08], [0.01, 0.088], [0.026, 0.1], [0.036, 0.122], [0.0375, 0.145], [0.0345, 0.18]], { smooth: true, material: t.material('glass'), color: t.main('#ffffff'), roughness: 0.01, role: 'main' }),
      turned('Juice', [[0.001, 0.0935], [0.013, 0.0935], [0.0245, 0.101], [0.0343, 0.1225], [0.0356, 0.14], [0.001, 0.14]], { color: t.second('#8f1024'), roughness: 0.03, role: 'detail' })
    ]
  },
  teapot: {
    ar: 'إبريق شاي', words: 'إبريق|ابريق شاي|إبريق الشاي|براد|براد شاي|غلاية|teapot|kettle', look: 'Teapot',
    parts: (t) => [
      turned('Body', [[0.001, 0], [0.045, 0], [0.05, 0.004], [0.075, 0.03], [0.086, 0.062], [0.079, 0.095], [0.056, 0.118], [0.045, 0.123], [0.001, 0.123]], { smooth: true, color: t.main('#3f7d6e'), material: t.material('plastic'), role: 'main', ...PORCELAIN }),
      turned('Foot', [[0.001, -0.004], [0.047, -0.004], [0.048, 0.004], [0.001, 0.004]], { color: t.second('#d9b25f'), material: 'gold', role: 'accent' }),
      turned('Lid', [[0.046, 0.122], [0.048, 0.126], [0.04, 0.135], [0.02, 0.143], [0.007, 0.146], [0.001, 0.146]], { smooth: true, color: t.main('#3f7d6e'), material: t.material('plastic'), role: 'main', ...PORCELAIN }),
      band('Lid Ring', [[0.0455, 0.1215], [0.0495, 0.1215], [0.0495, 0.1245], [0.0455, 0.1245]], { material: 'gold', color: t.second('#d9b25f'), role: 'accent' }),
      ball('Knob', [0.018, 0.018, 0.019], [0, 0, 0.154], { material: 'gold', color: t.second('#d9b25f'), role: 'accent' }),
      pipe('Spout', [[-0.072, 0, 0.045], [-0.1, 0, 0.055], [-0.112, 0, 0.08], [-0.124, 0, 0.107], [-0.14, 0, 0.12]], [0.02, 0.0165, 0.0125, 0.0098, 0.0092], { color: t.main('#3f7d6e'), material: t.material('plastic'), role: 'main', ...PORCELAIN }),
      pipe('Handle', [[0.07, 0, 0.103], [0.098, 0, 0.116], [0.124, 0, 0.103], [0.13, 0, 0.073], [0.114, 0, 0.043], [0.079, 0, 0.034]], [0.0075, 0.007, 0.0068, 0.0068, 0.0066, 0.007], { color: t.main('#3f7d6e'), material: t.material('plastic'), role: 'main', ...PORCELAIN })
    ]
  },
  dallah: {
    ar: 'دلة قهوة', words: 'دلة|دلة قهوة|دلة عربية|دله|dallah|arabic coffee pot', look: 'Dallah',
    parts: (t) => [
      turned('Body', [[0.001, 0], [0.056, 0], [0.06, 0.006], [0.066, 0.035], [0.056, 0.075], [0.034, 0.108], [0.031, 0.118], [0.04, 0.15], [0.05, 0.172], [0.001, 0.172]], { smooth: true, material: t.material('gold'), color: t.main('#d9a441'), role: 'main' }),
      band('Band', [[0.0325, 0.106], [0.0365, 0.108], [0.0365, 0.116], [0.0325, 0.118]], { material: 'metal', color: '#8c5a1f', role: 'detail' }),
      turned('Lid', [[0.052, 0.171], [0.052, 0.176], [0.04, 0.196], [0.016, 0.222], [0.006, 0.236], [0.001, 0.236]], { smooth: true, material: t.material('gold'), color: t.main('#d9a441'), role: 'main' }),
      turned('Finial', [[0.001, 0.234], [0.006, 0.236], [0.0095, 0.245], [0.004, 0.254], [0.006, 0.262], [0.001, 0.285]], { smooth: true, material: t.material('gold'), color: t.main('#d9a441'), role: 'main' }),
      pipe('Spout', [[-0.034, 0, 0.128], [-0.062, 0, 0.146], [-0.088, 0, 0.166], [-0.116, 0, 0.168], [-0.138, 0, 0.152]], [0.019, 0.015, 0.0105, 0.0065, 0.002], { flat: 0.6, material: t.material('gold'), color: t.main('#d9a441'), role: 'main' }),
      pipe('Handle', [[0.046, 0, 0.16], [0.078, 0, 0.17], [0.1, 0, 0.15], [0.102, 0, 0.11], [0.088, 0, 0.065], [0.06, 0, 0.048]], [0.006, 0.0062, 0.0066, 0.0066, 0.0062, 0.006], { flat: 1.4, material: t.material('gold'), color: t.main('#d9a441'), role: 'main' })
    ]
  },
  plate: {
    ar: 'صحن', words: 'صحن|طبق|صحن أكل|plate|dish', look: 'Plate (dishware)',
    parts: (t) => [
      turned('Plate', [[0.001, 0], [0.075, 0], [0.08, 0.003], [0.095, 0.012], [0.128, 0.02], [0.13, 0.0225], [0.126, 0.0232], [0.092, 0.0165], [0.076, 0.0075], [0.001, 0.0065]], { smooth: true, color: t.main('#f7f6f1'), material: t.material('plastic'), role: 'main', ...PORCELAIN }),
      band('Rim Line', [[0.112, 0.0206], [0.1165, 0.0213], [0.1165, 0.0219], [0.112, 0.0212]], { color: t.second('#24508c'), role: 'accent', ...PORCELAIN })
    ]
  },
  bowl: {
    ar: 'زبدية', words: 'زبدية|سلطانية|زبديه|وعاء|جاط|bowl', look: 'Bowl',
    parts: (t) => [
      turned('Bowl', [[0.001, 0], [0.034, 0], [0.036, 0.006], [0.06, 0.022], [0.078, 0.046], [0.086, 0.07]], { smooth: true, wall: 0.0032, color: t.main('#c8553d'), material: t.material('plastic'), role: 'main', ...PORCELAIN }),
      turned('Inside', [[0.001, 0.0042], [0.034, 0.0062], [0.0575, 0.0248], [0.0747, 0.0478], [0.0824, 0.0695], [0.0819, 0.0695], [0.0738, 0.0484], [0.0565, 0.0258], [0.0335, 0.0072], [0.001, 0.005]], { smooth: true, color: t.second('#f6efdf'), role: 'accent', ...PORCELAIN })
    ]
  },
  bottle: {
    ar: 'قنينة', words: 'قنينة|قنينه|زجاجة|قارورة|قنينة مي|bottle|water bottle', look: 'Bottle',
    parts: (t) => [
      turned('Bottle', [[0.001, 0], [0.031, 0], [0.034, 0.004], [0.034, 0.15], [0.031, 0.172], [0.018, 0.2], [0.0135, 0.215], [0.0135, 0.245]], { smooth: true, wall: 0.0016, material: t.material('glass'), color: t.main('#8fd0a8'), roughness: 0.02, role: 'main' }),
      band('Label', [[0.0343, 0.05], [0.0348, 0.05], [0.0348, 0.115], [0.0343, 0.115]], { color: t.second('#f3ecd8'), roughness: 0.6, role: 'accent' }),
      band('Label Stripe', [[0.0347, 0.078], [0.0351, 0.078], [0.0351, 0.09], [0.0347, 0.09]], { color: '#1f5f43', roughness: 0.5, role: 'detail' }),
      rod('Cap', 0.032, 0.02, [0, 0, 0.251], { color: '#2a2c2e', roughness: 0.35, role: 'detail', round: 0.002 })
    ]
  },
  pot: {
    ar: 'طنجرة', words: 'طنجرة|طنجره|قدر|حلة|قدر طبخ|كسرولة|cooking pot|pot', look: 'Cookware and bakeware',
    parts: (t) => [
      turned('Pot', [[0.001, 0], [0.112, 0], [0.12, 0.008], [0.12, 0.13], [0.124, 0.134]], { wall: 0.003, material: t.material('metal'), color: t.main('#c9ccd0'), roughness: 0.22, role: 'main' }),
      turned('Lid', [[0.123, 0.134], [0.124, 0.139], [0.105, 0.15], [0.06, 0.162], [0.001, 0.166]], { smooth: true, material: t.material('metal'), color: t.main('#c9ccd0'), roughness: 0.18, role: 'main' }),
      turned('Knob', [[0.001, 0.164], [0.008, 0.166], [0.008, 0.178], [0.02, 0.184], [0.02, 0.194], [0.001, 0.197]], { color: t.second('#1f2123'), roughness: 0.4, role: 'accent' }),
      pipe('Handle', [[0.116, -0.036, 0.105], [0.14, -0.034, 0.11], [0.153, 0, 0.112], [0.14, 0.034, 0.11], [0.116, 0.036, 0.105]], 0.0062, { color: t.second('#1f2123'), roughness: 0.4, role: 'accent', mirror: true })
    ]
  },
  pan: {
    ar: 'مقلاة', words: 'مقلاة|مقلى|مقلايه|طاسة|طاوة|frying pan|pan', look: 'Frying pan',
    parts: (t) => [
      turned('Pan', [[0.001, 0], [0.105, 0], [0.11, 0.004], [0.128, 0.038], [0.135, 0.043]], { wall: 0.0036, material: t.material('metal'), color: t.main('#2b2d30'), roughness: 0.45, role: 'main' }),
      pipe('Handle', [[0, -0.126, 0.03], [0, -0.17, 0.046], [0, -0.25, 0.06], [0, -0.32, 0.062]], [0.008, 0.009, 0.0125, 0.0115], { flat: 0.6, color: t.second('#5b3a22'), material: 'wood', role: 'accent' }),
      rod('Rivet', 0.009, 0.003, [0.007, -0.121, 0.0335], { rotation: [72, 0, 0], material: 'metal', color: STEEL, role: 'detail', mirror: true }),
      turned('Egg White', [[0.001, 0.0042], [0.05, 0.0042], [0.053, 0.0055], [0.045, 0.0075], [0.001, 0.0085]], { smooth: true, color: '#fdfcf6', roughness: 0.25, role: 'detail' }),
      ball('Egg Yolk', [0.036, 0.036, 0.022], [0.006, 0.004, 0.0085], { color: '#f6a50c', roughness: 0.15, role: 'detail' })
    ]
  },
  spoon: {
    ar: 'ملعقة', words: 'ملعقة|معلقة|ملعقه|خاشوقة|spoon', look: 'Spoon',
    parts: (t) => [
      turned('Bowl', [[0.001, 0.0005], [0.011, 0.0022], [0.018, 0.0066], [0.0205, 0.0108]], { smooth: true, wall: 0.0011, material: t.material('metal'), color: t.main('#d4d7da'), roughness: 0.15, role: 'main', location: [0, -0.07, 0] }),
      pipe('Handle', [[0, -0.0525, 0.0095], [0, -0.03, 0.0165], [0, 0.03, 0.0135], [0, 0.105, 0.006]], [0.0038, 0.0032, 0.0042, 0.0085], { flat: 0.32, material: t.material('metal'), color: t.main('#d4d7da'), roughness: 0.15, role: 'main' })
    ]
  },
  fork: {
    ar: 'شوكة', words: 'شوكة|شوكه|شوكة أكل|fork', look: 'Fork',
    parts: (t) => [
      plate('Head', [[-0.0125, 0.02], [0.0125, 0.02], [0.011, 0.045], [0.004, 0.056], [-0.004, 0.056], [-0.011, 0.045]], 0.0022, { location: [0, -0.1, 0.009], material: t.material('metal'), color: t.main('#d4d7da'), roughness: 0.15, role: 'main' }),
      ...[-0.0108, -0.0036, 0.0036, 0.0108].map((x, i) => pipe(`Tine ${i + 1}`, [[x, -0.078, 0.009], [x, -0.1, 0.0068], [x, -0.128, 0.0105]], [0.0018, 0.0017, 0.0008], { material: t.material('metal'), color: t.main('#d4d7da'), roughness: 0.15, role: 'main' })),
      pipe('Handle', [[0, -0.046, 0.009], [0, -0.02, 0.0125], [0, 0.03, 0.011], [0, 0.095, 0.0045]], [0.0038, 0.0032, 0.0042, 0.0085], { flat: 0.32, material: t.material('metal'), color: t.main('#d4d7da'), roughness: 0.15, role: 'main' })
    ]
  },
  knife: {
    ar: 'سكين', words: 'سكين|سكينة|سكينه|خوصة|knife|kitchen knife', look: 'Kitchen knife',
    parts: (t) => [
      plate('Blade', [[0, 0], [0.2, 0.004], [0.185, 0.017], [0.15, 0.03], [0.09, 0.038], [0, 0.04]], 0.0018, { location: [-0.02, 0, 0.0095], material: 'metal', color: t.main('#dfe3e6'), roughness: 0.14, role: 'main' }),
      box('Bolster', [0.012, 0.03, 0.017], [-0.026, 0.022, 0.0095], { material: 'metal', color: '#b4b9be', roughness: 0.2, role: 'detail' }),
      box('Handle', [0.115, 0.027, 0.019], [-0.088, 0.022, 0.0095], { material: 'wood', color: t.second('#4a2d1a'), role: 'accent', round: 0.007 }),
      ...[-0.05, -0.088, -0.126].map((x, i) => rod(`Rivet ${i + 1}`, 0.006, 0.0196, [x, 0.022, 0.0095], { material: 'metal', color: '#d9c48c', role: 'detail' }))
    ]
  },
  candle: {
    ar: 'شمعة', words: 'شمعة|شمعه|شموع|candle', look: 'Candle',
    parts: (t) => [
      turned('Holder', [[0.001, 0], [0.055, 0], [0.058, 0.006], [0.05, 0.009], [0.04, 0.008], [0.034, 0.02], [0.03, 0.021], [0.029, 0.009], [0.001, 0.009]], { material: 'gold', color: t.second('#c99a3c'), role: 'accent' }),
      pipe('Handle', [[0.054, 0, 0.006], [0.074, 0, 0.012], [0.08, 0, 0.026], [0.066, 0, 0.032], [0.05, 0, 0.018]], 0.0035, { material: 'gold', color: t.second('#c99a3c'), role: 'accent' }),
      turned('Candle', [[0.001, 0.008], [0.0265, 0.008], [0.0265, 0.128], [0.0255, 0.134], [0.021, 0.131], [0.006, 0.126], [0.001, 0.126]], { color: t.main('#f3e6c8'), roughness: 0.45, role: 'main' }),
      pipe('Drip', [[0.0255, 0.004, 0.131], [0.0275, 0.004, 0.118], [0.0275, 0.004, 0.098]], [0.0035, 0.0036, 0.0052], { color: t.main('#f3e6c8'), roughness: 0.45, role: 'main' }),
      pipe('Wick', [[0, 0, 0.125], [0.0005, 0, 0.134], [0.002, 0, 0.141]], 0.0011, { color: '#20160f', role: 'detail' }),
      turned('Flame', [[0.0005, 0.136], [0.0062, 0.144], [0.0074, 0.151], [0.0048, 0.165], [0.0004, 0.182]], { smooth: true, material: 'emission', color: '#ffb347', role: 'detail', location: [0.0015, 0, 0] })
    ]
  },
  lantern: {
    ar: 'فانوس', words: 'فانوس|فانوس رمضان|فوانيس|lantern', look: 'Fanous',
    parts: (t) => {
      const metal = { material: t.material('metal'), color: t.main('#a8752c'), roughness: 0.32, role: 'main' } as const
      const panes = ['#c2242b', '#1f6fb0', '#e0a51c', '#1f8a4c', '#c2242b', '#1f6fb0']
      return [
        plate('Base', circle(0.085, 6), 0.022, { location: [0, 0, 0.011], ...metal }), plate('Base Step', circle(0.07, 6), 0.02, { location: [0, 0, 0.032], ...metal }),
        ...panes.map((color, i) => box(`Pane ${i + 1}`, [0.054, 0.0025, 0.13], [...polar(0.0545, 30 + 60 * i, 0.107)], { rotation: [0, 0, 120 + 60 * i], material: 'glass', color: t.second(color), roughness: 0.08, role: 'accent' })),
        rod('Post', 0.0085, 0.136, polar(0.062, 0, 0.108), { ...metal, around: 6 }),
        plate('Collar', circle(0.076, 6), 0.014, { location: [0, 0, 0.179], ...metal }), plate('Roof', circle(0.073, 6), 0.055, { location: [0, 0, 0.213], taper: 0.34, ...metal }),
        plate('Neck', circle(0.027, 6), 0.016, { location: [0, 0, 0.247], ...metal }), turned('Dome', [[0.028, 0.254], [0.032, 0.264], [0.024, 0.28], [0.008, 0.294], [0.001, 0.298]], { smooth: true, ...metal }),
        ring('Hanger', [0.05, 0.05, 0.008], [0, 0, 0.318], { rotation: ALONG, ...metal }),
        rod('Candle', 0.022, 0.05, [0, 0, 0.066], { color: '#f6edd8', role: 'detail' }), turned('Flame', [[0.0005, 0.09], [0.006, 0.099], [0.0045, 0.112], [0.0004, 0.126]], { smooth: true, material: 'emission', color: '#ffb347', role: 'detail' })
      ]
    }
  },

  // ── Food ──
  burger: {
    ar: 'برغر', words: 'برغر|برجر|همبرغر|همبرجر|بيرغر|ساندويش برغر|burger|hamburger', look: 'Hamburger',
    parts: (t) => {
      const next = scatter(7)
      return [
        turned('Lower Bun', [[0.001, 0], [0.046, 0], [0.052, 0.006], [0.053, 0.014], [0.049, 0.019], [0.001, 0.019]], { smooth: true, color: '#c98239', roughness: 0.55, role: 'detail' }),
        ...Array.from({ length: 22 }, (_, i) => ball(`Lettuce ${i + 1}`, [0.022, 0.026, 0.006], polar(0.046, i * 16.4, 0.021 + (i % 2) * 0.0035), { rotation: [i % 2 ? 16 : -14, 10, i * 16.4], color: i % 3 ? '#63a62f' : '#4c8f24', roughness: 0.45, role: 'detail' })),
        turned('Patty', [[0.001, 0.023], [0.05, 0.023], [0.0555, 0.028], [0.0555, 0.036], [0.05, 0.041], [0.001, 0.041]], { smooth: true, color: '#4a2413', roughness: 0.75, role: 'detail' }),
        box('Cheese', [0.1, 0.1, 0.003], [0, 0, 0.0425], { rotation: [0, 0, 45], color: '#f5b21c', roughness: 0.3, role: 'detail', round: 0.0012 }),
        ...[0, 90, 180, 270].map((a, i) => box(`Cheese Corner ${i + 1}`, [0.022, 0.003, 0.02], polar(0.0595, a, 0.0345), { rotation: [0, 45, a + 90], color: '#f5b21c', roughness: 0.3, role: 'detail', round: 0.0012 })),
        rod('Tomato', 0.098, 0.007, [0, 0, 0.047], { color: '#c8281e', roughness: 0.25, role: 'detail', round: 0.003 }),
        turned('Upper Bun', [[0.001, 0.05], [0.05, 0.05], [0.055, 0.056], [0.0545, 0.068], [0.044, 0.084], [0.024, 0.094], [0.001, 0.0965]], { smooth: true, color: t.main('#cf873a'), roughness: 0.4, role: 'main' }),
        ...Array.from({ length: 42 }, (_, i) => {
          const a = next() * 360, r = Math.sqrt(next()) * 0.041
          return ball(`Sesame ${i + 1}`, [0.003, 0.0052, 0.002], polar(r, a, 0.0969 - 2.9 * r ** 2 - 1900 * r ** 4), { rotation: [0, r * 900, a], color: '#f6e6b8', roughness: 0.5, role: 'detail' })
        })
      ]
    }
  },
  pizza: {
    ar: 'بيتزا', words: 'بيتزا|بيتسا|pizza', look: 'Pizza',
    parts: (t) => {
      const next = scatter(21)
      const spots = (n: number, r: number, gap: number): [number, number][] => {
        const out: [number, number][] = []
        for (let i = 0; i < 900 && out.length < n; i++) { const a = next() * 6.283, d = Math.sqrt(next()) * r, x = d * Math.cos(a), y = d * Math.sin(a); if (out.every(([p, q]) => Math.hypot(p - x, q - y) > gap)) out.push([x, y]) }
        return out
      }
      return [
        rod('Board', 0.38, 0.016, [0, 0, 0.008], { material: 'wood', color: '#8a5a33', role: 'detail' }), box('Board Handle', [0.05, 0.12, 0.016], [0, -0.235, 0.008], { material: 'wood', color: '#8a5a33', role: 'detail', round: 0.007 }),
        turned('Crust', [[0.001, 0.016], [0.145, 0.016], [0.158, 0.021], [0.16, 0.031], [0.152, 0.0375], [0.14, 0.033], [0.134, 0.0265], [0.001, 0.0265]], { smooth: true, color: t.main('#d69a4b'), roughness: 0.65, role: 'main' }),
        rod('Sauce', 0.276, 0.004, [0, 0, 0.0272], { color: '#a8230f', roughness: 0.35, role: 'detail' }),
        turned('Cheese', [[0.001, 0.027], [0.13, 0.027], [0.133, 0.0295], [0.125, 0.0312], [0.001, 0.0318]], { smooth: true, color: '#f4cf6a', roughness: 0.35, role: 'detail' }),
        ...spots(13, 0.112, 0.05).flatMap(([x, y], i) => [rod(`Pepperoni ${i + 1}`, 0.037, 0.0032, [x, y, 0.0325], { color: '#a62a1c', roughness: 0.35, role: 'detail', round: 0.001 }), rod(`Pepperoni Edge ${i + 1}`, 0.031, 0.0036, [x, y, 0.0326], { color: '#c24a33', roughness: 0.35, role: 'detail', round: 0.001 })]),
        ...spots(16, 0.118, 0.036).map(([x, y], i) => ring(`Olive ${i + 1}`, [0.014, 0.014, 0.0045], [x, y, 0.0352], { color: '#1d1a1f', roughness: 0.2, role: 'detail' })),
        ...spots(11, 0.118, 0.04).map(([x, y], i) => ball(`Basil ${i + 1}`, [0.016, 0.026, 0.0028], [x, y, 0.0348], { rotation: [6, 8, next() * 360], color: '#2f7d2b', roughness: 0.45, role: 'detail' }))
      ]
    }
  },
  donut: {
    ar: 'دونات', words: 'دونات|دونت|دونتس|دوناتس|doughnut|donut', look: 'Doughnut',
    parts: (t) => {
      const next = scatter(5)
      const shades = ['#ffffff', '#ffd23f', '#3fb5e8', '#ff7a3c', '#67c84f', '#8f5be0']
      // The dough is a ring 73 mm across its middle, 23 mm wide and 34 mm high; the glaze lies over its upper half.
      const over = (degrees: number, grow: number): [number, number] => [0.0365 + 0.0115 * grow * Math.cos(degrees * up), 0.017 + 0.017 * grow * Math.sin(degrees * up)]
      const glaze = Array.from({ length: 11 }, (_, i) => 2 + i * 17.6)
      return [
        ring('Dough', [0.096, 0.096, 0.034], [0, 0, 0.017], { color: '#c98742', roughness: 0.6, role: 'detail' }),
        band('Glaze Ring', [...glaze.map((a) => over(a, 1.09)), ...glaze.toReversed().map((a) => over(a, 0.98))], { color: t.main('#f27fb0'), roughness: 0.14, role: 'main', round: 0 }),
        ...Array.from({ length: 24 }, (_, i) => ball(`Glaze Drop ${i + 1}`, [0.0052, 0.0135, 0.011 + 0.0075 * Math.abs(Math.sin(i * 2.3))], polar(0.0469, i * 15, 0.0175), { rotation: [0, 0, i * 15], color: t.main('#f27fb0'), roughness: 0.14, role: 'main' })),
        ...Array.from({ length: 64 }, (_, i) => {
          const a = next() * 360, s = (next() - 0.5) * 0.02
          return box(`Sprinkle ${i + 1}`, [0.0055, 0.0015, 0.0015], polar(0.0365 + s, a, 0.0172 + 0.0187 * Math.sqrt(1 - (s / 0.0127) ** 2)), { rotation: [0, 0, next() * 360], color: shades[i % shades.length]!, roughness: 0.3, role: 'detail', round: 0.0007 })
        })
      ]
    }
  },
  ice_cream: {
    ar: 'بوظة', words: 'بوظة|بوظه|آيس كريم|ايسكريم|ايس كريم|جيلاتي|مثلجات|ice cream', look: 'Ice cream cone',
    parts: (t) => [
      turned('Cone', [[0.001, 0], [0.004, 0.002], [0.027, 0.118], [0.0285, 0.121]], { wall: 0.002, color: '#d9a055', roughness: 0.65, role: 'detail' }),
      ...Array.from({ length: 8 }, (_, i) => pipe(`Waffle ${i + 1}`, Array.from({ length: 7 }, (_, k) => polar(0.0045 + 0.0232 * (k / 6), i * 45 + k * 17, 0.004 + 0.114 * (k / 6))), 0.0008, { color: '#b97a34', roughness: 0.7, role: 'detail' })),
      ...Array.from({ length: 8 }, (_, i) => pipe(`Waffle B${i + 1}`, Array.from({ length: 7 }, (_, k) => polar(0.0045 + 0.0232 * (k / 6), i * 45 - k * 17, 0.004 + 0.114 * (k / 6))), 0.0008, { color: '#b97a34', roughness: 0.7, role: 'detail' })),
      turned('Scoop', [[0.001, 0.112], [0.026, 0.117], [0.0335, 0.121], [0.0335, 0.126], [0.0315, 0.13], [0.0325, 0.143], [0.027, 0.157], [0.014, 0.166], [0.001, 0.168]], { smooth: true, color: t.main('#f7c6d4'), roughness: 0.55, role: 'main' }),
      ball('Scoop 2', 0.054, [0.001, 0, 0.184], { color: t.second('#5d3520'), roughness: 0.5, role: 'accent' }),
      turned('Drip', [[0.023, 0.169], [0.0285, 0.171], [0.0285, 0.175], [0.024, 0.18]], { smooth: true, color: t.second('#5d3520'), roughness: 0.5, role: 'accent' }),
      ball('Cherry', 0.017, [0.002, 0, 0.2165], { color: '#c01226', roughness: 0.08, role: 'detail' }), pipe('Stem', [[0.002, 0, 0.224], [0.005, 0, 0.235], [0.012, 0, 0.243]], 0.0008, { color: '#3c5a1f', role: 'detail' })
    ]
  },
  cake: {
    ar: 'كعكة', words: 'كعكة|كيكة|كيك|كيكه|تورتة|قالب كيك|كعكة عيد ميلاد|كيكة عيد ميلاد|cake|birthday cake', look: 'Birthday cake',
    parts: (t) => [
      turned('Stand', [[0.001, 0], [0.07, 0], [0.072, 0.005], [0.02, 0.014], [0.015, 0.05], [0.03, 0.066], [0.15, 0.07], [0.155, 0.076], [0.001, 0.078]], { color: '#f4f2ee', role: 'detail', ...PORCELAIN }),
      rod('Lower Cake', 0.25, 0.085, [0, 0, 0.12], { color: t.main('#f9dfe4'), roughness: 0.5, role: 'main', round: 0.008 }), rod('Upper Cake', 0.165, 0.07, [0, 0, 0.197], { color: t.main('#f9dfe4'), roughness: 0.5, role: 'main', round: 0.008 }),
      ball('Cream', 0.02, polar(0.127, 0, 0.082), { around: 28, color: '#ffffff', roughness: 0.45, role: 'detail' }), ball('Cream Top', 0.016, polar(0.083, 0, 0.1645), { around: 24, color: '#ffffff', roughness: 0.45, role: 'detail' }),
      ...Array.from({ length: 12 }, (_, i) => pipe(`Chocolate ${i + 1}`, [polar(0.07, i * 30, 0.2325), polar(0.0815, i * 30, 0.2315), polar(0.0838, i * 30, 0.222), polar(0.0838, i * 30, 0.208 - (i % 3) * 0.009)], [0.006, 0.0058, 0.0048, 0.0062], { color: t.second('#5a2a17'), roughness: 0.15, role: 'accent' })),
      turned('Chocolate', [[0.001, 0.231], [0.076, 0.231], [0.0785, 0.2335], [0.074, 0.2362], [0.001, 0.2366]], { smooth: true, color: t.second('#5a2a17'), roughness: 0.15, role: 'accent' }),
      ball('Strawberry', [0.02, 0.02, 0.024], polar(0.055, 20, 0.2455), { around: 6, color: '#cf1b2b', roughness: 0.2, role: 'detail' }),
      ...[0, 72, 144, 216, 288].flatMap((a, i) => { const [x, y] = polar(0.027, a, 0); return [rod(`Candle ${i + 1}`, 0.006, 0.05, [x, y, 0.261], { color: ['#3fa9e0', '#f2c230', '#e0518a', '#52b04c', '#8a5fd0'][i]!, role: 'detail' }), turned(`Flame ${i + 1}`, [[0.0004, 0.287], [0.0034, 0.293], [0.0024, 0.301], [0.0003, 0.309]], { smooth: true, location: [x, y, 0], material: 'emission' as const, color: '#ffb347', role: 'detail' })] })
    ]
  },
  pumpkin: {
    ar: 'يقطينة', words: 'يقطين|يقطينة|قرع|قرعة|pumpkin', look: 'Pumpkin',
    parts: (t) => [
      ...Array.from({ length: 12 }, (_, i) => ball(`Rib ${i + 1}`, [0.15, 0.088, 0.19], polar(0.068, i * 30, 0.095), { rotation: [0, 0, i * 30], color: i % 2 ? t.main('#e07a1c') : t.main('#d96f16'), roughness: 0.4, role: 'main' })),
      pipe('Stem', [[0, 0, 0.165], [0.004, 0, 0.2], [0.02, 0.004, 0.225], [0.032, 0.004, 0.232]], [0.018, 0.011, 0.009, 0.011], { color: '#5f6b2c', roughness: 0.7, role: 'detail' }),
      pipe('Vine', [[0.012, 0, 0.19], [0.045, -0.03, 0.205], [0.07, -0.05, 0.19], [0.062, -0.07, 0.18], [0.08, -0.085, 0.175]], 0.0025, { color: '#5f6b2c', role: 'detail' })
    ]
  },
  carrot: {
    ar: 'جزرة', words: 'جزرة|جزر|carrot', look: 'Carrot',
    parts: (t) => [
      turned('Carrot', [[0.0005, 0], [0.003, 0.01], [0.009, 0.05], [0.0135, 0.095], [0.0175, 0.14], [0.0185, 0.152], [0.014, 0.16], [0.001, 0.161]], { smooth: true, color: t.main('#ef7a1a'), roughness: 0.45, role: 'main' }),
      ...[0.03, 0.055, 0.074, 0.1, 0.122, 0.14].map((z, i) => ring(`Groove ${i + 1}`, [0.0136 + z * 0.168, 0.0136 + z * 0.168, 0.0009], [0, 0, z], { color: '#c95e0e', roughness: 0.6, role: 'detail' })),
      ...Array.from({ length: 9 }, (_, i) => { const a = i * 40, lean = 0.012 + (i % 3) * 0.011; return pipe(`Leaf ${i + 1}`, [polar(0.003, a, 0.158), polar(lean * 0.5, a, 0.195), polar(lean, a, 0.228), polar(lean * 1.8, a, 0.25 + (i % 3) * 0.008)], [0.0018, 0.0022, 0.0055, 0.0012], { flat: 0.4, color: i % 2 ? '#3f8f2c' : '#56a53a', roughness: 0.5, role: 'detail' }) })
    ]
  },
  banana: {
    ar: 'موزة', words: 'موزة|موز|banana', look: 'Banana',
    parts: (t) => [
      pipe('Banana', [[-0.085, 0, 0.062], [-0.078, 0, 0.05], [-0.052, 0, 0.028], [0, 0, 0.0175], [0.052, 0, 0.028], [0.08, 0, 0.055], [0.086, 0, 0.066]], [0.0045, 0.009, 0.0155, 0.0175, 0.0158, 0.009, 0.005], { color: t.main('#f4cd2a'), roughness: 0.4, role: 'main' }),
      pipe('Stem', [[0.085, 0, 0.063], [0.09, 0, 0.078], [0.0945, 0, 0.09]], [0.0052, 0.0042, 0.0052], { color: '#8a8a2a', roughness: 0.6, role: 'detail' }), ball('Tip', [0.0085, 0.0085, 0.0085], [-0.086, 0, 0.064], { color: '#3a2a14', role: 'detail' })
    ]
  },
  egg: { ar: 'بيضة', words: 'بيضة|بيضه|بيض|egg', look: 'Egg as food', parts: (t) => [turned('Egg', [[0.0005, 0], [0.011, 0.002], [0.019, 0.01], [0.0222, 0.023], [0.0195, 0.038], [0.0125, 0.051], [0.0055, 0.0565], [0.0005, 0.0578]], { smooth: true, color: t.main('#e9c9a5'), roughness: 0.5, role: 'main' })] },

  // ── Space and vehicles ──
  rocket: {
    ar: 'صاروخ', words: 'صاروخ|صاروخ فضاء|صاروخ فضائي|مركبة فضاء|مركبة فضائية|سفينة فضاء|سفينة فضائية|روكيت|rocket|space rocket|spaceship', look: 'Rocket',
    parts: (t) => {
      const white = { color: t.main('#f1f1ee'), material: t.material('plastic'), roughness: 0.28, role: 'main' } as const
      const red = { color: t.second('#c8281f'), roughness: 0.28, role: 'accent' } as const
      return [
        turned('Hull', [[0.52, 0.95], [0.64, 1.15], [0.76, 1.8], [0.8, 2.6], [0.78, 3.5], [0.68, 4.35], [0.58, 4.8]], { smooth: true, ...white }),
        turned('Nose', [[0.58, 4.8], [0.5, 5.1], [0.33, 5.6], [0.13, 6.06], [0.001, 6.25]], { smooth: true, ...red }),
        pipe('Antenna', [[0, 0, 6.2], [0, 0, 6.62]], 0.022, { smooth: false, material: 'metal', color: STEEL, role: 'detail' }), ball('Antenna Tip', 0.09, [0, 0, 6.64], { ...red }),
        band('Nose Ring', [[0.565, 4.74], [0.615, 4.74], [0.6, 4.86], [0.55, 4.86]], { material: 'metal', color: STEEL, role: 'detail' }), band('Lower Band', [[0.63, 1.1], [0.67, 1.1], [0.7, 1.28], [0.66, 1.28]], { ...red }),
        ...[2.1, 3.05].map((z, i) => band(`Seam ${i + 1}`, [[0.77, z], [0.806, z], [0.806, z + 0.025], [0.77, z + 0.025]], { color: '#9ba1a7', role: 'detail' })),
        ring('Window Frame', [0.62, 0.62, 0.16], [0, -0.735, 3.72], { rotation: [84, 0, 0], material: 'metal', color: '#d0a343', role: 'detail' }), ball('Window', [0.44, 0.16, 0.44], [0, -0.72, 3.72], { color: '#2f7fb5', roughness: 0.04, role: 'detail' }),
        ring('Small Window Frame', [0.36, 0.36, 0.11], [0, -0.79, 2.62], { rotation: ALONG, material: 'metal', color: '#d0a343', role: 'detail' }), ball('Small Window', [0.25, 0.1, 0.25], [0, -0.785, 2.62], { color: '#2f7fb5', roughness: 0.04, role: 'detail' }),
        plate('Fin', [[0.56, 1.95], [0.78, 1.95], [1.1, 1.5], [1.42, 0.72], [1.46, 0.05], [1.32, 0.05], [1.1, 0.62], [0.82, 0.96], [0.56, 1.02]], 0.1, { rotation: UPRIGHT, around: 4, round: 0.035, ...red }),
        turned('Engine', [[0.28, 1], [0.34, 0.92], [0.3, 0.84], [0.38, 0.62], [0.5, 0.42]], { smooth: true, wall: 0.03, material: 'metal', color: '#5d6268', roughness: 0.35, role: 'detail' }),
        turned('Engine Plate', [[0.001, 0.92], [0.55, 0.92], [0.55, 1], [0.001, 1]], { material: 'metal', color: '#43474c', role: 'detail' }),
        turned('Flame', [[0.001, -0.55], [0.1, -0.3], [0.26, 0.08], [0.34, 0.36], [0.28, 0.5], [0.001, 0.52]], { smooth: true, material: 'emission', color: '#ff7a1a', role: 'detail' }),
        ...Array.from({ length: 16 }, (_, i) => ball(`Rivet ${i + 1}`, 0.035, polar(0.69, i * 22.5, 1.19), { material: 'metal', color: '#e9e2d2', role: 'detail' }))
      ]
    }
  },
  ufo: {
    ar: 'صحن طائر', words: 'صحن طائر|صحن طاير|طبق طائر|يوفو|ufo|flying saucer', look: 'Flying saucer',
    parts: (t) => [
      turned('Body', [[0.001, 0.62], [0.9, 0.64], [1.6, 0.86], [2.3, 1.1], [2.42, 1.2], [2.3, 1.3], [1.5, 1.56], [0.9, 1.68], [0.001, 1.7]], { smooth: true, material: t.material('metal'), color: t.main('#aeb6be'), roughness: 0.22, role: 'main' }),
      turned('Dome', [[0.92, 1.66], [0.9, 1.95], [0.68, 2.3], [0.36, 2.5], [0.001, 2.56]], { smooth: true, material: 'glass', color: '#9fe3ff', roughness: 0.02, role: 'detail' }),
      band('Dome Ring', [[0.9, 1.62], [1.02, 1.64], [1, 1.74], [0.9, 1.74]], { material: 'metal', color: '#5a636c', role: 'detail' }),
      ball('Light', 0.17, polar(1.95, 0, 1.4), { around: 14, material: 'emission', color: t.second('#7dff6a'), role: 'accent' }), turned('Beam Lamp', [[0.001, 0.5], [0.42, 0.52], [0.55, 0.64], [0.001, 0.66]], { smooth: true, material: 'emission', color: t.second('#7dff6a'), role: 'accent' }),
      pipe('Leg', [[1.1, 0, 0.72], [1.45, 0, 0.05]], [0.055, 0.04], { smooth: false, around: 3, material: 'metal', color: '#7b848d', role: 'detail' }), turned('Foot', [[0.001, 0], [0.19, 0], [0.16, 0.06], [0.001, 0.08]], { location: [1.46, 0, 0], around: 3, material: 'metal', color: '#7b848d', role: 'detail' }),
      ball('Pilot Head', [0.36, 0.34, 0.44], [0, 0, 2.03], { color: '#7bbf5a', roughness: 0.4, role: 'detail' }), ball('Pilot Eye', [0.12, 0.06, 0.17], [0.085, -0.155, 2.05], { rotation: [0, 24, 0], color: '#0c0e10', roughness: 0.03, role: 'detail', mirror: true })
    ]
  },
  planet: {
    ar: 'كوكب زحل', words: 'زحل|كوكب زحل|كوكب|saturn|planet', look: 'Saturn',
    parts: (t) => [
      ball('Planet', [2, 2, 1.86], [0, 0, 1.3], { rotation: [14, 12, 0], color: t.main('#d9b77c'), roughness: 0.6, role: 'main' }),
      ...([[0.55, 0.836, '#c49a5f'], [0.25, 0.97, '#e8cf9c'], [-0.1, 0.996, '#b98a52'], [-0.45, 0.89, '#c9a268']] as const).map(([h, r, color], i) => band(`Band ${i + 1}`, [[r * 0.995, h * 0.93 - 0.05], [r * 1.006, h * 0.93], [r * 0.985, h * 0.93 + 0.06]], { smooth: true, location: [0, 0, 1.3], rotation: [14, 12, 0], color, roughness: 0.6, role: 'detail' })),
      ...([[1.28, 1.5, '#a58d6a'], [1.53, 1.86, '#dcc69b'], [1.93, 2.12, '#b7a078']] as const).map(([a, b, color], i) => band(`Ring ${i + 1}`, [[a, -0.008], [b, -0.008], [b, 0.008], [a, 0.008], [a, -0.008]], { location: [0, 0, 1.3], rotation: [14, 12, 0], color: t.second(color), roughness: 0.5, role: 'accent' }))
    ]
  },
  satellite: {
    ar: 'قمر صناعي', words: 'قمر صناعي|قمر اصطناعي|ستلايت|satellite', look: 'Satellite',
    parts: (t) => [
      box('Body', [1, 1, 1.4], [0, 0, 1.7], { material: 'gold', color: t.main('#d9a53a'), roughness: 0.3, role: 'main', round: 0.05 }), box('Top Plate', [1.06, 1.06, 0.07], [0, 0, 2.42], { material: 'metal', color: STEEL, role: 'detail' }), box('Bottom Plate', [1.06, 1.06, 0.07], [0, 0, 0.98], { material: 'metal', color: STEEL, role: 'detail' }),
      rod('Arm', 0.08, 0.5, [0.74, 0, 1.7], { rotation: ACROSS, material: 'metal', color: STEEL, role: 'detail', mirror: true }),
      box('Panel Frame', [2.7, 0.05, 1.08], [2.32, 0, 1.7], { material: 'metal', color: STEEL, role: 'detail', mirror: true }),
      ...Array.from({ length: 10 }, (_, i) => box(`Solar Cell ${i + 1}`, [0.48, 0.07, 0.47], [1.25 + (i % 5) * 0.535, 0, 1.45 + Math.floor(i / 5) * 0.5], { color: t.second('#16306e'), roughness: 0.08, role: 'accent', mirror: true })),
      turned('Dish', [[0.001, 0], [0.2, 0.03], [0.42, 0.13], [0.6, 0.3]], { smooth: true, wall: 0.02, location: [0, -0.5, 1.7], rotation: ALONG, color: '#f3f3f1', roughness: 0.35, role: 'detail' }), pipe('Feed', [[0, -0.5, 1.7], [0, -0.98, 1.7]], 0.02, { smooth: false, material: 'metal', color: STEEL, role: 'detail' }), ball('Feed Tip', 0.09, [0, -0.98, 1.7], { color: DARK, role: 'detail' }),
      pipe('Antenna', [[0.3, 0.3, 2.44], [0.3, 0.3, 3.1]], 0.014, { smooth: false, material: 'metal', color: STEEL, role: 'detail' })
    ]
  },
  car: {
    ar: 'سيارة', words: 'سيارة|سياره|عربية|سيارة رياضية|سيارة سباق|car|sports car', look: 'Sports car',
    parts: (t) => {
      const paint = { color: t.main('#b3161c'), material: t.material('plastic'), roughness: 0.14, role: 'main' } as const
      // Seen from the side: the front is at -y.
      const lower: [number, number][] = [[-2.18, 0.3], [-2.24, 0.44], [-2.2, 0.6], [-2.02, 0.7], [-1.3, 0.83], [-0.85, 0.9], [1.05, 0.95], [1.75, 0.95], [2.12, 0.88], [2.2, 0.66], [2.16, 0.34], [1.9, 0.24], [-1.9, 0.22]]
      const cabin: [number, number][] = [[-0.95, 0.84], [-0.55, 1.05], [-0.1, 1.24], [0.35, 1.3], [0.85, 1.25], [1.35, 1.08], [1.75, 0.9], [1.2, 0.84]]
      return [
        plate('Body', lower, 1.76, { smooth: true, rotation: SIDEWAYS, round: 0.14, ...paint }),
        plate('Glass', cabin, 1.4, { smooth: true, rotation: SIDEWAYS, round: 0.12, ...WINDOW }),
        plate('Roof', [[-0.22, 1.235], [0.1, 1.305], [0.4, 1.325], [0.85, 1.285], [1.3, 1.13], [0.85, 1.245], [0.4, 1.285], [0.1, 1.265]], 1.18, { smooth: true, rotation: SIDEWAYS, round: 0.012, ...paint }),
        pipe('Front Pillar', [[0.665, -0.93, 0.86], [0.63, -0.52, 1.06], [0.59, -0.12, 1.25]], 0.03, { ...paint, mirror: true }), pipe('Side Pillar', [[0.72, 0.42, 0.93], [0.6, 0.48, 1.29]], 0.035, { smooth: false, ...paint, mirror: true }), pipe('Rear Pillar', [[0.59, 0.88, 1.26], [0.63, 1.32, 1.1], [0.67, 1.72, 0.93]], 0.04, { ...paint, mirror: true }),
        ...(['Front', 'Rear'] as const).flatMap((n, i) => { const y = i ? 1.32 : -1.38; return [
          rod(`${n} Arch`, 0.77, 0.26, [0.755, y, 0.345], { rotation: ACROSS, color: '#0d0e10', roughness: 0.9, role: 'detail', mirror: true }), ...wheel(n, 0.79, y, 0.33, 0.23),
          ...[0, 72, 144, 216, 288].map((a, k) => box(`${n} Spoke ${k + 1}`, [0.03, 0.045, 0.19], [0.885, y + 0.105 * Math.sin(a * up), 0.33 + 0.105 * Math.cos(a * up)], { rotation: [-a, 0, 0], material: 'metal', color: '#e3e6e9', role: 'detail', mirror: true }))] }),
        ball('Headlight', [0.36, 0.2, 0.11], [0.6, -2.08, 0.62], { rotation: [0, -8, -18], color: '#f4f9ff', material: 'emission', role: 'detail', mirror: true }),
        box('Grille', [0.92, 0.07, 0.15], [0, -2.2, 0.42], { color: '#0d0e10', roughness: 0.4, role: 'detail', round: 0.03 }), box('Splitter', [1.55, 0.3, 0.035], [0, -2.1, 0.235], { color: '#0d0e10', role: 'detail' }),
        box('Tail Light', [0.5, 0.06, 0.09], [0.55, 2.165, 0.74], { material: 'emission', color: '#ff1a14', role: 'detail', round: 0.025, mirror: true }), box('Plate', [0.42, 0.03, 0.11], [0, 2.2, 0.55], { color: '#f4f4f0', role: 'detail' }),
        rod('Exhaust', 0.09, 0.14, [0.5, 2.16, 0.31], { rotation: ALONG, material: 'metal', color: STEEL, role: 'detail', mirror: true }),
        box('Spoiler', [1.5, 0.26, 0.035], [0, 2.02, 1.13], { rotation: [-6, 0, 0], ...paint }), box('Spoiler Post', [0.04, 0.13, 0.2], [0.5, 2.0, 1.03], { ...paint, mirror: true }),
        ball('Mirror', [0.24, 0.12, 0.13], [0.82, -0.66, 0.97], { ...paint, mirror: true }), pipe('Door Line', [[0.884, -0.62, 0.84], [0.889, -0.6, 0.4], [0.889, 0.4, 0.38], [0.884, 0.5, 0.9]], 0.006, { smooth: false, color: '#3d0709', role: 'detail', mirror: true }), box('Door Handle', [0.03, 0.16, 0.03], [0.886, 0.25, 0.8], { material: 'metal', color: STEEL, role: 'detail', mirror: true }),
        box('Side Skirt', [0.05, 1.9, 0.08], [0.87, -0.03, 0.25], { color: '#0d0e10', role: 'detail', mirror: true })
      ]
    }
  },
  truck: {
    ar: 'شاحنة', words: 'شاحنة|شاحنه|تريلا|قلاب|لوري|truck|lorry', look: 'Truck',
    parts: (t) => {
      const paint = { color: t.main('#1f5fa8'), roughness: 0.2, role: 'main' } as const
      return [
        box('Frame', [0.9, 7.6, 0.24], [0, 0.4, 0.95], { material: 'metal', color: '#2b2e32', role: 'detail' }),
        plate('Cab', [[-3.55, 0.75], [-3.6, 1.6], [-3.32, 2.95], [-1.75, 3.05], [-1.68, 0.75]], 2.35, { rotation: SIDEWAYS, round: 0.14, ...paint }),
        plate('Windscreen', [[-3.63, 1.78], [-3.37, 2.72], [-3.25, 2.72], [-3.5, 1.78]], 2.05, { rotation: SIDEWAYS, round: 0.02, ...WINDOW }), plate('Side Window', [[-3.3, 1.85], [-3.12, 2.65], [-2.35, 2.65], [-2.35, 1.85]], 2.4, { rotation: SIDEWAYS, round: 0.02, ...WINDOW }),
        box('Cargo', [2.45, 5.6, 2.75], [0, 1.45, 2.5], { color: t.second('#eef0f1'), roughness: 0.35, role: 'accent', round: 0.05 }), ...Array.from({ length: 9 }, (_, i) => box(`Rib ${i + 1}`, [2.5, 0.05, 2.6], [0, -1.1 + i * 0.64, 2.5], { color: t.second('#dcdfe1'), role: 'accent' })),
        box('Bumper', [2.4, 0.2, 0.34], [0, -3.62, 0.72], { color: '#d3d7db', material: 'metal', role: 'detail', round: 0.05 }), box('Grille', [1.25, 0.08, 0.6], [0, -3.6, 1.28], { color: '#16181a', role: 'detail' }), ...[0, 1, 2].map((i) => box(`Grille Bar ${i + 1}`, [1.2, 0.1, 0.05], [0, -3.62, 1.1 + i * 0.18], { material: 'metal', color: STEEL, role: 'detail' })),
        ball('Headlight', [0.34, 0.14, 0.24], [0.86, -3.58, 1.14], { material: 'emission', color: '#fbf6e2', role: 'detail', mirror: true }), box('Tail Light', [0.3, 0.06, 0.12], [0.9, 4.27, 1.0], { material: 'emission', color: '#ff1a14', role: 'detail', mirror: true }),
        box('Mirror', [0.08, 0.2, 0.5], [1.36, -3.35, 2.2], { color: '#16181a', role: 'detail', round: 0.03, mirror: true }), pipe('Exhaust', [[1.05, -1.5, 1], [1.05, -1.5, 3.4]], 0.07, { smooth: false, material: 'metal', color: STEEL, role: 'detail' }),
        ...wheel('Front', 1.02, -2.7, 0.52, 0.32), ...wheel('Middle', 1.02, 2.35, 0.52, 0.32), ...wheel('Rear', 1.02, 3.5, 0.52, 0.32), rod('Fuel Tank', 0.6, 1.3, [1, -0.3, 0.75], { rotation: ALONG, material: 'metal', color: STEEL, role: 'detail', mirror: true })
      ]
    }
  },
  airplane: {
    ar: 'طائرة', words: 'طائرة|طيارة|طياره|طائره|طائرة ركاب|airplane|plane|aeroplane', look: 'Airliner',
    parts: (t) => {
      const white = { color: t.main('#f4f5f6'), roughness: 0.2, role: 'main' } as const
      const blue = { color: t.second('#1f4fa0'), roughness: 0.2, role: 'accent' } as const
      const z = 3.4
      return [
        pipe('Fuselage', [[0, -16, z - 0.35], [0, -15.5, z - 0.25], [0, -14, z - 0.05], [0, -12, z], [0, 8, z], [0, 12, z + 0.35], [0, 15, z + 0.85], [0, 16.4, z + 1.1]], [0.12, 0.75, 1.5, 1.85, 1.85, 1.45, 0.7, 0.18], { ...white }),
        plate('Wing', [[1.2, -3.2], [14.5, 4.6], [14.7, 6], [13.6, 6], [6, 3.4], [1.2, 3]], 0.34, { location: [0, 0, z - 1], mirror: true, round: 0.13, ...white }), plate('Winglet', [[0, 0], [1.3, 0], [1.75, 1.7], [1.1, 1.7]], 0.12, { rotation: SIDEWAYS, location: [14.55, 4.65, z - 0.95], mirror: true, ...blue }),
        plate('Tail Wing', [[0.5, 12], [5.4, 15], [5.4, 16], [0.5, 15]], 0.2, { location: [0, 0, z + 1.05], mirror: true, round: 0.07, ...white }), plate('Tail Fin', [[10.5, z + 1.5], [14.2, z + 6.4], [16.2, z + 6.4], [15.7, z + 1.2]], 0.28, { rotation: SIDEWAYS, round: 0.09, ...blue }),
        ...[5].flatMap((x) => [turned('Engine', [[0.55, 0], [0.88, 0.25], [1.02, 1.1], [0.95, 2.4], [0.62, 3.5]], { smooth: true, wall: 0.08, location: [x, 0.8, z - 2], rotation: ALONG, mirror: true, ...white }), rod('Fan', 1.5, 0.12, [x, -2.1, z - 2], { rotation: ALONG, material: 'metal', color: '#4a5057', role: 'detail', mirror: true }), ball('Spinner', [0.45, 0.6, 0.45], [x, -2.25, z - 2], { color: '#e8e8e8', role: 'detail', mirror: true }), turned('Engine Lip', [[0.84, 3.36], [0.93, 3.3], [0.93, 3.5], [0.84, 3.52]], { location: [x, 0.8, z - 2], rotation: ALONG, material: 'metal', color: '#d7dbdf', role: 'detail', mirror: true }), box('Pylon', [0.22, 2.4, 0.9], [x, -0.1, z - 1.25], { mirror: true, ...white })]).map((p) => (p.name === 'Engine' || p.name === 'Engine Lip' ? { ...p, location: [p.location![0], 1.3, p.location![2]] as Vec3 } : p)),
        ...Array.from({ length: 26 }, (_, i) => box(`Window ${i + 1}`, [0.06, 0.26, 0.38], [1.83, -10.8 + i * 0.78, z + 0.35], { ...WINDOW, round: 0.08, mirror: true })),
        plate('Cockpit', [[-14.75, z + 0.42], [-14.1, z + 1.02], [-13.35, z + 1.3], [-13.35, z + 0.75], [-14.3, z + 0.42]], 2.15, { rotation: SIDEWAYS, ...WINDOW }), box('Stripe', [0.04, 20, 0.22], [1.85, -1.8, z - 0.15], { ...blue, mirror: true }),
        ...([[0, -12], [1.8, 2.2]] as const).flatMap(([x, y], i) => [pipe(`Gear ${i + 1}`, [[x, y, z - 1.4], [x, y, 0.5]], 0.11, { smooth: false, material: 'metal', color: STEEL, role: 'detail', mirror: !!x }), ...wheel(`Gear ${i + 1}`, x + 0.24, y, 0.5, 0.28, '#c9cdd2', { mirror: !!x }), ...wheel(`Gear ${i + 1}b`, x - 0.24, y, 0.5, 0.28, '#c9cdd2', { mirror: !!x })])
      ]
    }
  },
  helicopter: {
    ar: 'مروحية', words: 'هليكوبتر|هيليكوبتر|مروحية|طائرة هليكوبتر|طيارة هليكوبتر|helicopter', look: 'Helicopter',
    parts: (t) => {
      const paint = { color: t.main('#d8402b'), roughness: 0.2, role: 'main' } as const
      return [
        ball('Cabin', [1.9, 3.4, 1.9], [0, -0.4, 1.75], paint), ball('Canopy', [1.72, 1.9, 1.5], [0, -1.28, 1.86], { material: 'glass', color: '#5f8fae', roughness: 0.03, role: 'detail' }), box('Side Window', [0.06, 0.8, 0.62], [0.915, 0, 1.98], { ...WINDOW, round: 0.03, mirror: true }),
        pipe('Tail Boom', [[0, 0.8, 1.95], [0, 2.6, 2.1], [0, 5, 2.35]], [0.5, 0.26, 0.14], paint), plate('Tail Fin', [[4.45, 2.2], [5.1, 3.3], [5.5, 3.3], [5.25, 2.2], [5.35, 1.6], [5.05, 1.6]], 0.08, { rotation: SIDEWAYS, color: t.second('#f4f1ea'), role: 'accent' }), box('Stabiliser', [1.5, 0.35, 0.05], [0, 4.2, 2.3], { color: t.second('#f4f1ea'), role: 'accent' }),
        rod('Tail Rotor Hub', 0.14, 0.16, [0.16, 5.1, 2.75], { rotation: ACROSS, material: 'metal', color: '#4a5057', role: 'detail' }), box('Tail Blade', [0.03, 0.1, 1.15], [0.24, 5.1, 2.75], { rotation: [25, 0, 0], color: '#24272a', role: 'detail' }), box('Tail Blade 2', [0.03, 0.1, 1.15], [0.24, 5.1, 2.75], { rotation: [115, 0, 0], color: '#24272a', role: 'detail' }),
        box('Engine', [0.9, 1.5, 0.5], [0, 0.2, 2.7], { round: 0.18, ...paint }), rod('Mast', 0.16, 0.6, [0, 0, 3.1], { material: 'metal', color: '#6b7177', role: 'detail' }), rod('Rotor Hub', 0.42, 0.14, [0, 0, 3.4], { material: 'metal', color: '#4a5057', role: 'detail' }), box('Blade', [4.2, 0.26, 0.035], [2.2, 0, 3.42], { rotation: [0, 0, 0], around: 4, color: '#24272a', role: 'detail' }),
        pipe('Skid', [[0.85, -1.95, 0.35], [0.85, -1.7, 0.1], [0.85, -1, 0.06], [0.85, 1.3, 0.06]], 0.05, { material: 'metal', color: '#8f959b', role: 'detail', mirror: true }), pipe('Strut', [[0.5, -0.9, 1.05], [0.85, -0.9, 0.08]], 0.04, { smooth: false, material: 'metal', color: '#8f959b', role: 'detail', mirror: true }), pipe('Strut 2', [[0.5, 0.6, 1.05], [0.85, 0.6, 0.08]], 0.04, { smooth: false, material: 'metal', color: '#8f959b', role: 'detail', mirror: true })
      ]
    }
  },
  boat: {
    ar: 'قارب', words: 'قارب|مركب|قارب شراعي|مركب شراعي|سفينة شراعية|boat|sailboat|sailing boat', look: 'Sailboat',
    parts: (t) => [
      plate('Hull', [[0, -2.7], [0.5, -1.7], [0.86, -0.4], [0.92, 0.9], [0.74, 2.1], [-0.74, 2.1], [-0.92, 0.9], [-0.86, -0.4], [-0.5, -1.7]], 0.95, { rotation: [180, 0, 180], location: [0, -0.1, 0.55], taper: 0.55, round: 0.06, color: t.main('#1f4f7a'), roughness: 0.25, role: 'main' }),
      plate('Deck', [[0, 2.75], [0.52, 1.72], [0.89, 0.4], [0.95, -0.9], [0.77, -2.12], [-0.77, -2.12], [-0.95, -0.9], [-0.89, 0.4], [-0.52, 1.72]], 0.07, { rotation: [0, 0, 180], location: [0, -0.1, 1.04], material: 'wood', color: '#a8713d', role: 'detail' }),
      box('Cabin', [0.95, 1.3, 0.42], [0, 0.55, 1.28], { color: '#f4f1e9', role: 'detail', round: 0.08 }), box('Cabin Window', [0.99, 0.75, 0.15], [0, 0.55, 1.33], { ...WINDOW, round: 0.03 }),
      rod('Mast', 0.1, 5.2, [0, -0.45, 3.6], { material: 'wood', color: '#8a5a33', role: 'detail' }), rod('Boom', 0.07, 2.5, [0, 0.85, 1.75], { rotation: ALONG, material: 'wood', color: '#8a5a33', role: 'detail' }),
      plate('Main Sail', [[-0.38, 1.85], [2, 1.85], [1.15, 3.6], [-0.36, 6.05]], 0.03, { rotation: SIDEWAYS, color: t.second('#fbfaf5'), roughness: 0.8, role: 'accent' }), plate('Front Sail', [[-2.65, 1.3], [-0.58, 1.55], [-0.52, 5.3]], 0.03, { rotation: SIDEWAYS, color: t.second('#fbfaf5'), roughness: 0.8, role: 'accent' }),
      plate('Flag', [[0, 0], [0.5, 0.04], [0.5, 0.3], [0, 0.34]], 0.015, { rotation: SIDEWAYS, location: [0, -0.42, 6.18], color: '#d0312d', role: 'detail' }), rod('Flag Pole', 0.035, 0.5, [0, -0.45, 6.35], { color: '#d9d9d9', role: 'detail' })
    ]
  },
  ship: {
    ar: 'سفينة', words: 'سفينة|سفينه|باخرة|عبارة|سفينة ركاب|سفينة سياحية|ship|cruise ship', look: 'Cruise ship',
    parts: (t) => [
      plate('Hull', [[0, -16], [2, -12], [3, -6], [3, 12], [2.4, 14.5], [-2.4, 14.5], [-3, 12], [-3, -6], [-2, -12]], 3, { rotation: [180, 0, 180], location: [0, 0, 1.5], taper: 0.78, round: 0.12, color: t.main('#16345c'), roughness: 0.3, role: 'main' }),
      plate('Waterline', [[0, -13.3], [1.62, -9.9], [2.42, -4.8], [2.42, 9.9], [1.95, 11.9], [-1.95, 11.9], [-2.42, 9.9], [-2.42, -4.8], [-1.62, -9.9]], 0.7, { rotation: [180, 0, 180], location: [0, 0.4, 0.34], color: '#a3211c', role: 'detail' }),
      plate('Deck', [[0, 16.1], [2.05, 12], [3.08, 6], [3.08, -12], [2.45, -14.6], [-2.45, -14.6], [-3.08, -12], [-3.08, 6], [-2.05, 12]], 0.18, { rotation: [0, 0, 180], location: [0, 0, 3.05], color: '#f5f3ee', role: 'detail' }),
      ...[0, 1, 2, 3].flatMap((i) => [box(`Level ${i + 1}`, [5.2 - i * 0.55, 19 - i * 2.7, 1], [0, 1.6 + i * 0.55, 3.65 + i * 1.02], { color: t.second('#f7f6f2'), roughness: 0.35, role: 'accent', round: 0.12 }), box(`Level Windows ${i + 1}`, [5.24 - i * 0.55, 17.6 - i * 2.7, 0.34], [0, 1.6 + i * 0.55, 3.75 + i * 1.02], { ...WINDOW })]),
      box('Bridge', [4.4, 1.5, 0.95], [0, -5.3, 7.1], { color: t.second('#f7f6f2'), role: 'accent', round: 0.1 }), box('Bridge Window', [4.44, 1.54, 0.34], [0, -5.3, 7.2], { ...WINDOW }),
      ...[1.5, 5].flatMap((y, i) => [rod(`Funnel ${i + 1}`, 1.5, 2.6, [0, y, 8.7], { color: '#c8281f', role: 'detail' }), rod(`Funnel Top ${i + 1}`, 1.54, 0.6, [0, y, 9.85], { color: '#17181a', role: 'detail' })]), rod('Mast', 0.14, 3, [0, -5.1, 9], { color: '#e9e9e9', role: 'detail' }),
      ...Array.from({ length: 14 }, (_, i) => rod(`Porthole ${i + 1}`, 0.36, 0.1, [2.83, -4.2 + i * 1.1, 2.25], { rotation: ACROSS, ...WINDOW, mirror: true })), ...[-1, 2, 5, 8].map((y, i) => ball(`Lifeboat ${i + 1}`, [0.5, 1.7, 0.55], [2.95, y, 3.75], { color: '#ef7c1a', role: 'detail', mirror: true }))
    ]
  },
  train: {
    ar: 'قطار', words: 'قطار|قطار بخاري|ترين|train|steam train|locomotive', look: 'Steam locomotive',
    parts: (t) => {
      const paint = { color: t.main('#1d5b3a'), roughness: 0.22, role: 'main' } as const
      const brass = { material: 'gold', color: '#d2a13a', role: 'detail' } as const
      return [
        rod('Boiler', 1.5, 4.4, [0, -0.9, 2.15], { rotation: ALONG, round: 0.05, ...paint }), rod('Smokebox', 1.56, 0.9, [0, -3.2, 2.15], { rotation: ALONG, color: '#1a1c1e', roughness: 0.4, role: 'detail' }), turned('Front Door', [[0.001, 0.16], [0.35, 0.12], [0.62, 0]], { smooth: true, location: [0, -3.64, 2.15], rotation: ALONG, color: '#1a1c1e', role: 'detail' }), ring('Front Ring', [0.34, 0.34, 0.08], [0, -3.8, 2.15], { rotation: ALONG, ...brass }),
        ...[-2.5, -1.3, -0.1, 1.05].map((y, i) => band(`Boiler Band ${i + 1}`, [[0.745, -0.04], [0.775, -0.04], [0.775, 0.04], [0.745, 0.04]], { location: [0, y, 2.15], rotation: ALONG, ...brass })),
        turned('Chimney', [[0.24, 2.8], [0.2, 3], [0.22, 3.45], [0.33, 3.62], [0.33, 3.72]], { smooth: true, wall: 0.04, location: [0, -3.1, 0], color: '#1a1c1e', role: 'detail' }), turned('Dome', [[0.3, 2.8], [0.3, 3.05], [0.2, 3.25], [0.001, 3.32]], { smooth: true, location: [0, -1.1, 0], ...brass }), ball('Lamp', [0.32, 0.26, 0.32], [0, -3.62, 3.02], { material: 'emission', color: '#fff1c4', role: 'detail' }),
        box('Cab', [2, 1.7, 1.75], [0, 2.05, 2.4], { round: 0.05, ...paint }), box('Cab Window', [2.04, 0.7, 0.62], [0, 2.05, 2.75], { ...WINDOW }), box('Front Window', [0.42, 0.06, 0.42], [0.66, 1.19, 2.85], { ...WINDOW, mirror: true }), plate('Cab Roof', [[-1.18, 0], [1.18, 0], [0.95, 0.2], [0, 0.34], [-0.95, 0.2]], 2.1, { rotation: UPRIGHT, location: [0, 2.05, 3.26], color: '#1a1c1e', role: 'detail' }),
        box('Running Board', [2.05, 6.4, 0.1], [0, -0.35, 1.35], { color: t.second('#a81f1b'), role: 'accent' }), box('Frame', [1.1, 6.4, 0.42], [0, -0.35, 1.06], { color: '#1a1c1e', role: 'detail' }), box('Buffer Beam', [2.1, 0.16, 0.44], [0, -3.62, 1.08], { color: t.second('#a81f1b'), role: 'accent' }), rod('Buffer', 0.34, 0.3, [0.7, -3.82, 1.1], { rotation: ALONG, material: 'metal', color: STEEL, role: 'detail', mirror: true }),
        plate('Cowcatcher', [[-1, 0], [1, 0], [0.35, 0.62], [-0.35, 0.62]], 0.12, { rotation: [62, 0, 0], location: [0, -3.98, 0.24], color: t.second('#a81f1b'), role: 'accent' }),
        ...[-1.5, 0, 1.5].flatMap((y, i) => [band(`Drive Wheel ${i + 1}`, [[0.54, -0.08], [0.66, -0.08], [0.66, 0.08], [0.54, 0.08], [0.54, -0.08]], { location: [0.82, y, 0.66], rotation: ACROSS, color: t.second('#a81f1b'), role: 'accent', mirror: true }), ...Array.from({ length: 5 }, (_, k) => box(`Spoke ${i + 1}-${k + 1}`, [0.07, 0.06, 1.14], [0.82, y, 0.66], { rotation: [k * 36, 0, 0], color: t.second('#a81f1b'), role: 'accent', mirror: true })), rod(`Hub ${i + 1}`, 0.28, 0.2, [0.84, y, 0.66], { rotation: ACROSS, material: 'metal', color: STEEL, role: 'detail', mirror: true })]),
        box('Rod', [0.07, 3.2, 0.13], [0.99, 0, 0.5], { material: 'metal', color: STEEL, role: 'detail', mirror: true }), rod('Cylinder', 0.56, 0.95, [0.9, -2.75, 0.85], { rotation: ALONG, round: 0.03, ...paint, mirror: true }), ...wheel('Small Wheel', 0.72, -2.85, 0.34, 0.14)
      ]
    }
  },
  bicycle: {
    ar: 'دراجة', words: 'دراجة|دراجه|بسكليت|بسكليته|دراجة هوائية|عجلة|سيكل|bicycle|bike', look: 'Bicycle',
    parts: (t) => {
      const paint = { color: t.main('#1b7f86'), roughness: 0.2, role: 'main' } as const
      const r = 0.34
      const at = { rear: -0.52, front: 0.53 }
      return [
        ...Object.entries(at).flatMap(([n, x]) => [
          band(`${n} Tyre`, [[r - 0.022, -0.016], [r - 0.006, -0.02], [r, 0], [r - 0.006, 0.02], [r - 0.022, 0.016], [r - 0.022, -0.016]], { smooth: true, location: [x, 0, r], rotation: ALONG, ...RUBBER, role: 'detail' }), band(`${n} Rim`, [[r - 0.036, -0.011], [r - 0.02, -0.013], [r - 0.02, 0.013], [r - 0.036, 0.011], [r - 0.036, -0.011]], { location: [x, 0, r], rotation: ALONG, material: 'metal', color: '#d4d8dc', role: 'detail' }),
          ...Array.from({ length: 14 }, (_, i) => rod(`${n} Spoke ${i + 1}`, 0.0035, (r - 0.03) * 2, [x, 0, r], { rotation: [0, i * (180 / 14), 0], material: 'metal', color: '#d4d8dc', role: 'detail' })), rod(`${n} Hub`, 0.045, 0.09, [x, 0, r], { rotation: ALONG, material: 'metal', color: '#8b9096', role: 'detail' })]),
        pipe('Seat Tube', [[-0.05, 0, 0.3], [-0.19, 0, 0.82]], 0.016, { smooth: false, ...paint }), pipe('Top Tube', [[-0.17, 0, 0.76], [0.35, 0, 0.79]], 0.0155, { smooth: false, ...paint }), pipe('Down Tube', [[-0.05, 0, 0.3], [0.37, 0, 0.71]], 0.0185, { smooth: false, ...paint }), pipe('Head Tube', [[0.39, 0, 0.66], [0.345, 0, 0.84]], 0.02, { smooth: false, ...paint }),
        pipe('Chain Stay', [[-0.05, 0.02, 0.3], [-0.52, 0.055, r]], 0.01, { smooth: false, ...paint }), pipe('Chain Stay 2', [[-0.05, -0.02, 0.3], [-0.52, -0.055, r]], 0.01, { smooth: false, ...paint }), pipe('Seat Stay', [[-0.17, 0.018, 0.75], [-0.52, 0.055, r]], 0.008, { smooth: false, ...paint }), pipe('Seat Stay 2', [[-0.17, -0.018, 0.75], [-0.52, -0.055, r]], 0.008, { smooth: false, ...paint }),
        pipe('Fork', [[0.39, 0.03, 0.67], [0.43, 0.05, 0.52], [0.53, 0.055, r]], 0.0115, { ...paint }), pipe('Fork 2', [[0.39, -0.03, 0.67], [0.43, -0.05, 0.52], [0.53, -0.055, r]], 0.0115, { ...paint }),
        pipe('Handlebar', [[0.2, 0.3, 0.97], [0.31, 0.24, 0.98], [0.37, 0.1, 0.95], [0.365, 0, 0.94], [0.37, -0.1, 0.95], [0.31, -0.24, 0.98], [0.2, -0.3, 0.97]], 0.012, { material: 'metal', color: '#c9cdd2', role: 'detail' }), pipe('Stem', [[0.345, 0, 0.84], [0.335, 0, 0.9], [0.365, 0, 0.94]], 0.014, { material: 'metal', color: '#c9cdd2', role: 'detail' }), pipe('Grip', [[0.18, 0.305, 0.97], [0.275, 0.262, 0.98]], 0.0165, { smooth: false, color: '#5a351d', role: 'detail' }), pipe('Grip 2', [[0.18, -0.305, 0.97], [0.275, -0.262, 0.98]], 0.0165, { smooth: false, color: '#5a351d', role: 'detail' }),
        pipe('Seat Post', [[-0.19, 0, 0.8], [-0.215, 0, 0.91]], 0.012, { smooth: false, material: 'metal', color: '#c9cdd2', role: 'detail' }), plate('Saddle', [[0.15, 0], [0.1, 0.025], [0, 0.045], [-0.08, 0.085], [-0.12, 0.07], [-0.125, 0], [-0.12, -0.07], [-0.08, -0.085], [0, -0.045], [0.1, -0.025]], 0.045, { smooth: true, location: [-0.21, 0, 0.935], material: 'leather', color: '#5a351d', role: 'detail', round: 0.016 }),
        rod('Chainring', 0.19, 0.008, [-0.05, -0.05, 0.3], { rotation: ALONG, material: 'metal', color: '#9da2a8', role: 'detail' }), rod('Sprocket', 0.08, 0.01, [-0.52, -0.05, r], { rotation: ALONG, material: 'metal', color: '#9da2a8', role: 'detail' }), pipe('Chain', [[-0.05, -0.052, 0.396], [-0.52, -0.052, r + 0.041]], 0.004, { smooth: false, color: '#2c2f33', role: 'detail' }), pipe('Chain 2', [[-0.05, -0.052, 0.204], [-0.52, -0.052, r - 0.041]], 0.004, { smooth: false, color: '#2c2f33', role: 'detail' }),
        pipe('Crank', [[-0.05, -0.07, 0.3], [0.08, -0.08, 0.2]], 0.01, { smooth: false, material: 'metal', color: '#c9cdd2', role: 'detail' }), box('Pedal', [0.09, 0.09, 0.02], [0.08, -0.13, 0.2], { color: '#1b1c1e', role: 'detail' }), pipe('Crank 2', [[-0.05, 0.05, 0.3], [-0.18, 0.08, 0.4]], 0.01, { smooth: false, material: 'metal', color: '#c9cdd2', role: 'detail' }), box('Pedal 2', [0.09, 0.09, 0.02], [-0.18, 0.13, 0.4], { color: '#1b1c1e', role: 'detail' })
      ]
    }
  },
  tank: {
    ar: 'دبابة', words: 'دبابة|دبابه|tank', look: 'Tank',
    parts: (t) => {
      const paint = { color: t.main('#5c6540'), roughness: 0.6, role: 'main' } as const
      return [
        plate('Hull', [[-3.3, 1.05], [-3.05, 0.55], [2.9, 0.55], [3.2, 1.1], [3.1, 1.55], [-1.9, 1.6]], 2, { rotation: SIDEWAYS, round: 0.05, ...paint }), box('Fender', [0.72, 6.3, 0.09], [1.36, 0, 1.44], { ...paint, mirror: true }), box('Skirt', [0.06, 5.2, 0.42], [1.73, 0.1, 1.24], { ...paint, mirror: true }),
        plate('Track', [[-2.75, 0.06], [2.5, 0.06], [3.02, 0.42], [3.08, 0.85], [2.75, 1.16], [-2.8, 1.16], [-3.14, 0.85], [-3.1, 0.45]], 0.56, { smooth: false, rotation: SIDEWAYS, location: [1.36, 0, 0], color: '#26282a', roughness: 0.85, role: 'detail', round: 0.09, mirror: true }),
        ...Array.from({ length: 6 }, (_, i) => rod(`Road Wheel ${i + 1}`, 0.72, 0.62, [1.37, -2.15 + i * 0.86, 0.48], { rotation: ACROSS, ...paint, mirror: true })), ...Array.from({ length: 6 }, (_, i) => rod(`Wheel Cap ${i + 1}`, 0.28, 0.68, [1.37, -2.15 + i * 0.86, 0.48], { rotation: ACROSS, color: '#31352a', role: 'detail', mirror: true })), ...Array.from({ length: 22 }, (_, i) => box(`Track Link ${i + 1}`, [0.58, 0.09, 0.06], [1.36, -2.6 + i * 0.24, 0.045], { color: '#1a1b1c', role: 'detail', mirror: true })),
        plate('Turret', [[-1.35, 1.75], [-1.5, 2], [-0.95, 2.38], [1.35, 2.42], [1.75, 2.1], [1.6, 1.62], [-0.9, 1.6]], 1.9, { rotation: SIDEWAYS, round: 0.09, ...paint }), rod('Gun', 0.19, 4.2, [0, -3.35, 2.02], { rotation: ALONG, ...paint }), rod('Gun Sleeve', 0.27, 0.75, [0, -3.4, 2.02], { rotation: ALONG, ...paint }), rod('Muzzle', 0.23, 0.2, [0, -5.42, 2.02], { rotation: ALONG, color: '#26282a', role: 'detail' }), box('Mantlet', [0.75, 0.5, 0.5], [0, -1.45, 2.02], { round: 0.07, ...paint }),
        rod('Hatch', 0.72, 0.16, [0.45, 0.35, 2.48], { ...paint }), rod('Hatch 2', 0.6, 0.08, [-0.45, 0.25, 2.46], { ...paint }), rod('Machine Gun', 0.055, 1.1, [0.45, -0.15, 2.78], { rotation: ALONG, color: '#1d1f20', role: 'detail' }), rod('Antenna', 0.022, 1.7, [-0.75, 1.3, 3.2], { color: '#1d1f20', role: 'detail' }), ball('Headlight', 0.18, [0.75, -2.85, 1.4], { color: '#f6f2dd', roughness: 0.1, role: 'detail', mirror: true })
      ]
    }
  },
  submarine: {
    ar: 'غواصة', words: 'غواصة|غواصه|submarine', look: 'Submarine',
    parts: (t) => [
      pipe('Hull', [[-3.1, 0, 1.2], [-2.9, 0, 1.2], [-2, 0, 1.2], [1.5, 0, 1.2], [2.6, 0, 1.25], [3.3, 0, 1.3]], [0.1, 0.5, 0.98, 1, 0.6, 0.18], { color: t.main('#e9b21d'), roughness: 0.25, role: 'main' }), plate('Tower', [[-0.95, 0], [0.75, 0], [0.55, 0.9], [-0.6, 0.9]], 0.72, { rotation: UPRIGHT, location: [-0.2, 0, 2.1], round: 0.12, color: t.main('#e9b21d'), roughness: 0.25, role: 'main' }),
      pipe('Periscope', [[-0.1, 0, 2.9], [-0.1, 0, 3.65], [-0.18, 0, 3.8], [-0.42, 0, 3.82]], 0.06, { material: 'metal', color: '#5b6167', role: 'detail' }), box('Tower Rail', [1.35, 0.78, 0.07], [-0.2, 0, 2.98], { color: t.second('#c8301f'), role: 'accent', round: 0.03 }),
      ...[-1.7, -0.6, 0.5].flatMap((x, i) => [ring(`Porthole Frame ${i + 1}`, [0.62, 0.62, 0.14], [x, -0.96, 1.25], { rotation: ALONG, material: 'metal', color: '#b5842d', role: 'detail' }), ball(`Porthole ${i + 1}`, [0.42, 0.14, 0.42], [x, -0.95, 1.25], { color: '#9fdcf2', roughness: 0.04, role: 'detail' })]),
      plate('Rudder', [[2.5, 1.4], [3.05, 2.3], [3.45, 2.3], [3.35, 1.3], [3.45, 0.35], [3.05, 0.35]], 0.09, { rotation: UPRIGHT, color: t.second('#c8301f'), role: 'accent' }), box('Side Fin', [0.5, 2.2, 0.08], [2.9, 0, 1.28], { color: t.second('#c8301f'), role: 'accent' }), box('Front Fin', [0.45, 2.9, 0.07], [-1.5, 0, 1.05], { color: t.second('#c8301f'), role: 'accent' }),
      ...[0, 1, 2].map((i) => ball(`Propeller ${i + 1}`, [0.06, 0.24, 1.15], [3.55, 0, 1.3], { rotation: [i * 60, 0, 0], material: 'gold', color: '#c58a2f', role: 'detail' })), ball('Propeller Hub', [0.34, 0.24, 0.24], [3.52, 0, 1.3], { material: 'gold', color: '#c58a2f', role: 'detail' })
    ]
  },
  balloon_ride: {
    ar: 'منطاد', words: 'منطاد|بالون طائر|hot air balloon|air balloon', look: 'Hot air balloon',
    parts: (t) => [
      ...Array.from({ length: 16 }, (_, i) => pipe(`Gore ${i + 1}`, [[0.06, 0.5, 2.3], [0.12, 0.95, 2.75], [0.3, 1.85, 4], [0.42, 2.35, 5.4], [0.4, 2.1, 6.6], [0.26, 1.2, 7.55], [0.03, 0.1, 7.85]].map(([, r, z]) => polar(r! - 0.26, i * 22.5, z!)), [0.12, 0.2, 0.4, 0.5, 0.45, 0.28, 0.05], { color: i % 2 ? t.second('#f6c431') : t.main('#d6362b'), roughness: 0.55, role: i % 2 ? 'accent' : 'main' })),
      turned('Mouth', [[0.48, 2.15], [0.55, 2.2], [0.66, 2.5]], { wall: 0.02, color: t.main('#a3241c'), role: 'main' }), pipe('Rope', [polar(0.5, 45, 2.2), polar(0.42, 45, 1.02)], 0.014, { smooth: false, around: 4, color: '#3a2c20', role: 'detail' }),
      box('Basket', [0.85, 0.85, 0.75], [0, 0, 0.38], { material: 'wood', color: '#9a6a38', role: 'detail', round: 0.06 }), box('Basket Rim', [0.93, 0.93, 0.09], [0, 0, 0.77], { material: 'leather', color: '#4a2b17', role: 'detail', round: 0.04 }), ...[0.16, 0.34, 0.52].map((z, i) => box(`Weave ${i + 1}`, [0.88, 0.88, 0.035], [0, 0, z], { material: 'wood', color: '#6f4823', role: 'detail' })), rod('Burner', 0.2, 0.22, [0, 0, 1.75], { material: 'metal', color: STEEL, role: 'detail' }), turned('Flame', [[0.001, 1.86], [0.08, 1.96], [0.06, 2.2], [0.001, 2.5]], { smooth: true, material: 'emission', color: '#ff9a2e', role: 'detail' })
    ]
  },

  // ── Buildings ──
  house: {
    ar: 'بيت', words: 'بيت|منزل|دار|بيت صغير|كوخ|house|home|cottage', look: 'House',
    parts: (t) => [
      box('Lawn', [13, 12, 0.12], [0, -0.6, 0.06], { color: '#5f9140', roughness: 0.95, role: 'detail' }), box('Foundation', [8.3, 6.3, 0.35], [0, 0, 0.27], { material: 'concrete', color: '#8f8d88', role: 'detail' }), box('Walls', [8, 6, 3], [0, 0, 1.9], { color: t.main('#efe6d6'), roughness: 0.8, role: 'main', round: 0.02 }),
      plate('Gable', [[-3, 0], [3, 0], [0, 2.15]], 7.96, { rotation: SIDEWAYS, location: [0, 0, 3.38], color: t.main('#efe6d6'), roughness: 0.8, role: 'main', round: 0.01 }), ...[-1, 1].map((s, i) => box(`Roof ${i + 1}`, [8.9, 4.25, 0.2], [0, s * 1.68, 4.52], { rotation: [-s * 35.6, 0, 0], color: t.second('#9c3f2b'), roughness: 0.7, role: 'accent', round: 0.03 })), rod('Ridge', 0.26, 8.95, [0, 0, 5.7], { rotation: ACROSS, color: t.second('#82321f'), role: 'accent' }),
      ...Array.from({ length: 7 }, (_, i) => box(`Tile Row ${i + 1}`, [8.94, 0.07, 0.07], [0, -0.45 - i * 0.46, 5.5 - i * 0.33], { rotation: [35.6, 0, 0], color: t.second('#82321f'), role: 'accent' })),
      box('Door Frame', [1.3, 0.16, 2.35], [0, -3.02, 1.6], { color: '#f8f7f2', role: 'detail' }), box('Door', [1.06, 0.2, 2.2], [0, -3.03, 1.54], { material: 'wood', color: '#6b3a1f', role: 'detail' }), ball('Knob', 0.09, [0.38, -3.16, 1.5], { material: 'gold', role: 'detail' }), box('Step', [1.9, 0.8, 0.2], [0, -3.5, 0.22], { material: 'concrete', color: '#a19e98', role: 'detail' }), box('Path', [1.5, 2.8, 0.05], [0, -5.2, 0.13], { material: 'concrete', color: '#b7b2a8', role: 'detail' }),
      ...[-2.5, 2.5].flatMap((x, i) => [...framedWindow(`Window ${i + 1}`, x, -3, 2.05, 1.35, 1.3), box(`Flower Box ${i + 1}`, [1.6, 0.3, 0.24], [x, -3.18, 1.22], { material: 'wood', color: '#7a4b29', role: 'detail' }), ...[-0.5, -0.17, 0.17, 0.5].map((d, k) => ball(`Flower ${i + 1}-${k + 1}`, 0.26, [x + d, -3.2, 1.42], { color: k % 2 ? '#d9354a' : '#f0c02f', roughness: 0.7, role: 'detail' }))]),
      ...[-1.5, 1.5].flatMap((y, i) => [box(`Side Window Frame ${i + 1}`, [0.1, 1.45, 1.4], [4, y, 2.05], { color: '#f2f2ee', role: 'detail', mirror: true }), box(`Side Window ${i + 1}`, [0.12, 1.3, 1.25], [4, y, 2.05], { ...WINDOW, mirror: true })]), box('Chimney', [0.8, 0.8, 1.9], [2.4, 1.1, 5.5], { color: '#8d4a35', roughness: 0.85, role: 'detail' }), box('Chimney Cap', [1, 1, 0.16], [2.4, 1.1, 6.5], { material: 'concrete', color: '#8f8d88', role: 'detail' }),
      ...([[-4.9, -3.6, 1], [4.9, -3.4, 1.15]] as const).flatMap(([x, y, s], i) => [rod(`Tree Trunk ${i + 1}`, 0.26 * s, 1.5 * s, [x, y, 0.75 * s], { material: 'wood', color: '#5d3d24', role: 'detail' }), ball(`Tree Crown ${i + 1}`, [1.7 * s, 1.7 * s, 1.9 * s], [x, y, 2.2 * s], { color: '#3f7d33', roughness: 0.9, role: 'detail' }), ball(`Tree Top ${i + 1}`, 1.15 * s, [x + 0.15, y, 3.1 * s], { color: '#4b8f3c', roughness: 0.9, role: 'detail' })])
    ]
  },
  castle: {
    ar: 'قلعة', words: 'قلعة|قلعه|حصن|castle|fortress', look: 'Castle',
    parts: (t) => {
      const stone = { material: 'concrete', color: t.main('#a69c8b'), role: 'main' } as const
      const teeth = (name: string, r: number, n: number, z: number, x: number, y: number): Part[] => Array.from({ length: n }, (_, i) => { const a = (i * 360) / n; const [px, py] = polar(r, a, 0); return box(`${name} ${i + 1}`, [0.34, 0.55, 0.6], [x + px, y + py, z], { rotation: [0, 0, a], ...stone }) })
      const corners = [[-6, -6], [6, -6], [-6, 6], [6, 6]] as const
      const roof = { color: t.second('#37588f'), roughness: 0.55, role: 'accent' } as const
      return [
        ...corners.flatMap(([x, y], i) => [turned(`Tower ${i + 1}`, [[1.75, 0], [1.5, 0.8], [1.45, 7.2], [1.75, 7.7], [1.75, 8.3], [0.001, 8.3]], { location: [x, y, 0], ...stone }), ...teeth(`Tooth ${i + 1}`, 1.55, 9, 8.55, x, y), turned(`Tower Roof ${i + 1}`, [[1.3, 8.35], [1.35, 8.5], [0.6, 10.4], [0.001, 11.9]], { location: [x, y, 0], ...roof }), rod(`Flag Pole ${i + 1}`, 0.07, 1.4, [x, y, 12.3], { color: '#d8d2c4', role: 'detail' }), plate(`Flag ${i + 1}`, [[0, 0], [1, 0.3], [0, 0.6]], 0.04, { rotation: UPRIGHT, location: [x, y, 12.35], color: '#c8281f', role: 'detail' }), box(`Slit ${i + 1}`, [0.2, 0.16, 0.9], [x, y - 1.44, 5.2], { color: '#1c1a18', role: 'detail' })]),
        ...([[0, 6, 10, 1.2], [-6, 0, 1.2, 10], [6, 0, 1.2, 10]] as const).map(([x, y, w, d], i) => box(`Wall ${i + 1}`, [w, d, 5.2], [x, y, 2.6], stone)), box('Front Wall', [3.4, 1.2, 5.2], [3.4, -6, 2.6], { ...stone, mirror: true }), box('Gate Top', [3.6, 1.2, 1.6], [0, -6, 4.4], stone),
        ...Array.from({ length: 9 }, (_, i) => box(`Front Tooth ${i + 1}`, [0.6, 0.45, 0.65], [-4.2 + i * 1.05, -6.35, 5.5], stone)), ...Array.from({ length: 9 }, (_, i) => box(`Side Tooth ${i + 1}`, [0.45, 0.6, 0.65], [6.35, -4.2 + i * 1.05, 5.5], { ...stone, mirror: true })),
        box('Gate Tower', [1.15, 1.9, 7], [2.2, -6.3, 3.5], { ...stone, mirror: true }), ...[-0.34, 0.34].map((d, i) => box(`Gate Tooth ${i + 1}`, [0.42, 1.95, 0.6], [2.2 + d, -6.3, 7.25], { ...stone, mirror: true })), box('Gate', [3.1, 0.3, 3.5], [0, -5.9, 1.75], { material: 'wood', color: '#56351d', role: 'detail' }), ...[0.9, 1.9, 2.9].map((z, i) => box(`Gate Iron ${i + 1}`, [3.1, 0.36, 0.14], [0, -5.92, z], { material: 'metal', color: '#2e3033', role: 'detail' })), box('Bridge', [3, 3.4, 0.2], [0, -8.2, 0.12], { material: 'wood', color: '#6b4526', role: 'detail' }),
        box('Keep', [5.2, 5.2, 8.6], [0, 1.4, 4.3], stone), ...Array.from({ length: 5 }, (_, i) => box(`Keep Tooth ${i + 1}`, [0.6, 5.3, 0.7], [-2.3 + i * 1.15, 1.4, 8.9], stone)), plate('Keep Roof', [[-2.2, -2.2], [2.2, -2.2], [2.2, 2.2], [-2.2, 2.2]], 3, { taper: 0, location: [0, 1.4, 10.4], ...roof }), ...[-1.3, 1.3].map((x, i) => box(`Keep Window ${i + 1}`, [0.6, 0.2, 1.2], [x, -1.22, 6.8], { material: 'emission', color: '#ffc36b', role: 'detail' }))
      ]
    }
  },
  lighthouse: {
    ar: 'منارة', words: 'منارة|مناره|فنار|lighthouse', look: 'Lighthouse',
    parts: (t) => [
      ...([[0, 0, 0.55, 4.6, 4.2, 1.3], [-2.1, -1, 0.35, 2.4, 2, 1], [2.2, 0.6, 0.4, 2.4, 2.6, 1.1], [0.9, -2.2, 0.3, 2, 1.7, 0.9]] as const).map(([x, y, z, w, d, h], i) => ball(`Rock ${i + 1}`, [w, d, h], [x, y, z], { material: 'concrete', color: '#6d6a66', role: 'detail' })),
      ...Array.from({ length: 6 }, (_, i) => turned(`Tower ${i + 1}`, [[1.5 - i * 0.11, 1 + i * 1.35], [1.39 - i * 0.11, 2.35 + i * 1.35]], { color: i % 2 ? t.main('#c8281f') : t.second('#f6f4ef'), roughness: 0.5, role: i % 2 ? 'main' : 'accent', round: 0 })),
      turned('Gallery', [[0.84, 9.05], [1.25, 9.25], [1.3, 9.4], [0.001, 9.4]], { color: '#2b2e31', role: 'detail' }), rod('Rail Post', 0.045, 0.6, polar(1.2, 0, 9.7), { around: 12, color: '#2b2e31', role: 'detail' }), ring('Rail', [2.46, 2.46, 0.06], [0, 0, 10], { color: '#2b2e31', role: 'detail' }),
      turned('Lantern Glass', [[0.68, 9.4], [0.68, 10.6]], { wall: 0.02, material: 'glass', color: '#eaf6ff', role: 'detail' }), rod('Lantern Bar', 0.05, 1.2, polar(0.69, 0, 10), { around: 8, color: '#2b2e31', role: 'detail' }), ball('Light', [0.6, 0.6, 0.75], [0, 0, 10], { material: 'emission', color: '#ffe08a', role: 'detail' }), turned('Roof', [[0.86, 10.58], [0.86, 10.68], [0.45, 11.15], [0.08, 11.4], [0.001, 11.42]], { smooth: false, color: t.main('#c8281f'), role: 'main' }), ball('Roof Ball', 0.2, [0, 0, 11.5], { material: 'gold', role: 'detail' }),
      box('Door', [0.75, 0.3, 1.5], [0, -1.42, 1.75], { material: 'wood', color: '#5a3620', role: 'detail' }), ...[3.9, 6.2].map((z, i) => box(`Window ${i + 1}`, [0.42, 0.3, 0.65], [0, -1.25 + i * 0.19, z], { ...WINDOW }))
    ]
  },
  mosque: {
    ar: 'مسجد', words: 'مسجد|جامع|mosque', look: 'Mosque',
    parts: (t) => {
      const wall = { color: t.main('#f1e9d8'), roughness: 0.75, role: 'main' } as const
      const dome = { color: t.second('#c99a2e'), material: 'gold', role: 'accent' } as const
      const crescent = (x: number, y: number, z: number, s: number, name: string): Part[] => [rod(`${name} Spire`, 0.06 * s, 0.7 * s, [x, y, z + 0.35 * s], { material: 'gold', role: 'detail' }), pipe(`${name} Crescent`, Array.from({ length: 9 }, (_, i) => { const a = (125 + i * 36.25) * up; return [x + 0.24 * s * Math.cos(a), y, z + 0.95 * s + 0.24 * s * Math.sin(a)] as Vec3 }), [0.004, 0.025, 0.042, 0.052, 0.056, 0.052, 0.042, 0.025, 0.004].map((r) => r * s), { material: 'gold', role: 'detail' })]
      const arch = (w: number, h: number): [number, number][] => [[-w / 2, 0], [w / 2, 0], [w / 2, h * 0.62], [w * 0.36, h * 0.83], [0, h], [-w * 0.36, h * 0.83], [-w / 2, h * 0.62]]
      return [
        box('Courtyard', [17, 14, 0.25], [0, -0.5, 0.12], { material: 'marble', color: '#d9d4c8', role: 'detail' }), box('Hall', [11, 8, 4.6], [0, 0.8, 2.5], { ...wall, round: 0.04 }), box('Cornice', [11.4, 8.4, 0.3], [0, 0.8, 4.85], { ...wall }), ...Array.from({ length: 17 }, (_, i) => plate(`Merlon ${i + 1}`, [[-0.22, 0], [0.22, 0], [0.22, 0.28], [0, 0.55], [-0.22, 0.28]], 0.16, { rotation: UPRIGHT, location: [-5.3 + i * 0.6625, -3.25, 4.98], ...wall })),
        turned('Drum', [[2.7, 4.9], [2.7, 6.1], [2.85, 6.2], [2.85, 6.35], [0.001, 6.35]], { location: [0, 0.8, 0], ...wall }), ...Array.from({ length: 12 }, (_, i) => box(`Drum Window ${i + 1}`, [0.1, 0.45, 0.75], [polar(2.69, i * 30 + 15, 0)[0], 0.8 + polar(2.69, i * 30 + 15, 0)[1], 5.55], { rotation: [0, 0, i * 30 + 15], ...WINDOW })), turned('Dome', [[2.66, 6.35], [2.95, 7], [2.85, 7.9], [2.2, 8.9], [1.1, 9.7], [0.2, 10.15], [0.001, 10.2]], { smooth: true, location: [0, 0.8, 0], ...dome }), ...crescent(0, 0.8, 10.15, 1.5, 'Dome'),
        ...[-4, 4].map((x, i) => turned(`Small Dome ${i + 1}`, [[0.95, 4.98], [1.08, 5.25], [0.95, 5.75], [0.45, 6.2], [0.001, 6.42]], { smooth: true, location: [x, 1.8, 0], ...dome })),
        ...[-6.7, 6.7].flatMap((x, i) => [box(`Minaret Base ${i + 1}`, [1.7, 1.7, 3.6], [x, -2.4, 1.9], wall), turned(`Minaret ${i + 1}`, [[0.72, 3.7], [0.64, 8.4], [1, 8.9], [1, 9.1], [0.56, 9.1], [0.52, 11.2], [0.8, 11.5], [0.8, 11.65], [0.001, 11.65]], { location: [x, -2.4, 0], ...wall }), rod(`Balcony Rail ${i + 1}`, 1.95, 0.4, [x, -2.4, 9.3], { ...wall }), turned(`Minaret Cap ${i + 1}`, [[0.56, 11.65], [0.64, 11.95], [0.34, 12.7], [0.001, 13.7]], { smooth: true, location: [x, -2.4, 0], ...dome }), ...crescent(x, -2.4, 13.55, 0.9, `Minaret ${i + 1}`)]),
        plate('Portal', arch(3.5, 4.4), 0.6, { rotation: UPRIGHT, location: [0, -3.35, 0.25], ...wall }), plate('Portal Band', arch(2.9, 3.9), 0.66, { rotation: UPRIGHT, location: [0, -3.36, 0.25], color: '#1f6f78', roughness: 0.3, role: 'detail' }), plate('Door', arch(2.2, 3.3), 0.74, { rotation: UPRIGHT, location: [0, -3.37, 0.25], material: 'wood', color: '#5b371d', role: 'detail' }),
        ...[-4.3, -2.7, 2.7, 4.3].flatMap((x, i) => [plate(`Window Frame ${i + 1}`, arch(1.15, 2.4), 0.2, { rotation: UPRIGHT, location: [x, -3.2, 1.3], color: '#1f6f78', roughness: 0.3, role: 'detail' }), plate(`Window ${i + 1}`, arch(0.85, 2.05), 0.26, { rotation: UPRIGHT, location: [x, -3.2, 1.42], ...WINDOW })])
      ]
    }
  },
  windmill: {
    ar: 'طاحونة هواء', words: 'طاحونة|طاحونة هواء|طاحونه|windmill', look: 'Windmill',
    parts: (t) => [
      plate('Tower', circle(2.1, 8), 6.2, { location: [0, 0, 3.1], taper: 0.62, color: t.main('#efe7d6'), roughness: 0.8, role: 'main', round: 0.04 }), plate('Base', circle(2.3, 8), 0.5, { location: [0, 0, 0.25], material: 'concrete', color: '#86827b', role: 'detail' }), turned('Cap', [[1.45, 6.2], [1.5, 6.45], [1.15, 7.2], [0.5, 7.75], [0.001, 7.9]], { smooth: true, color: t.second('#7a3b24'), roughness: 0.7, role: 'accent' }),
      rod('Axle', 0.3, 1.3, [0, -1.75, 6.7], { rotation: ALONG, material: 'wood', color: '#54351f', role: 'detail' }), ball('Hub', 0.5, [0, -2.25, 6.7], { material: 'wood', color: '#54351f', role: 'detail' }),
      ...[45, 135, 225, 315].flatMap((a, i) => { const s = Math.sin(a * up), c = Math.cos(a * up); const at = (d: number, side: number): Vec3 => [d * s + side * c, -2.25, 6.7 + d * c - side * s]; return [box(`Spar ${i + 1}`, [0.14, 0.14, 4.3], at(2.15, 0), { rotation: [0, a, 0], material: 'wood', color: '#54351f', role: 'detail' }), box(`Sail ${i + 1}`, [0.95, 0.04, 3.2], at(2.6, 0.5), { rotation: [0, a, 0], color: '#fbf7ec', roughness: 0.9, role: 'detail' }), ...[0, 1, 2, 3, 4].map((k) => box(`Sail Bar ${i + 1}-${k + 1}`, [1, 0.08, 0.06], at(1.05 + k * 0.78, 0.5), { rotation: [0, a, 0], material: 'wood', color: '#54351f', role: 'detail' })), box(`Sail Edge ${i + 1}`, [0.06, 0.08, 3.25], at(2.6, 0.98), { rotation: [0, a, 0], material: 'wood', color: '#54351f', role: 'detail' })] }),
      box('Door', [0.95, 0.3, 1.9], [0, -1.83, 1.3], { rotation: [-7, 0, 0], material: 'wood', color: '#5c3a20', role: 'detail' }), ...[3.1, 4.7].map((z, i) => box(`Window ${i + 1}`, [0.6, 0.2, 0.75], [0, -1.55 + i * 0.2, z], { rotation: [-7, 0, 0], ...WINDOW }))
    ]
  },
  well: {
    ar: 'بئر', words: 'بئر|بير|بئر ماء|بير مي|water well|well', look: 'Water well',
    parts: (t) => [
      ...[0, 1, 2].flatMap((row) => Array.from({ length: 12 }, (_, i) => box(`Stone ${row + 1}-${i + 1}`, [0.3, 0.5, 0.29], polar(0.92, i * 30 + (row % 2) * 15, 0.15 + row * 0.3), { rotation: [0, 0, i * 30 + (row % 2) * 15], material: 'concrete', color: t.main(['#9b958a', '#878178', '#a8a297'][(i + row) % 3]!), role: 'main', round: 0.05 }))), band('Rim', [[0.74, 0.9], [1.14, 0.9], [1.14, 1.02], [0.74, 1.02], [0.74, 0.9]], { material: 'concrete', color: '#b4aea3', role: 'detail' }), rod('Water', 1.5, 0.05, [0, 0, 0.5], { color: '#2b6f8c', roughness: 0.02, role: 'detail' }),
      box('Post', [0.16, 0.16, 2.1], [1, 0, 1.75], { material: 'wood', color: '#6b4526', role: 'detail', mirror: true }), ...[-1, 1].map((s, i) => box(`Roof ${i + 1}`, [2.9, 1.15, 0.09], [0, s * 0.46, 3], { rotation: [-s * 36, 0, 0], material: 'wood', color: t.second('#8a4a2c'), role: 'accent' })), rod('Beam', 0.13, 2.3, [0, 0, 2.25], { rotation: ACROSS, material: 'wood', color: '#54351f', role: 'detail' }), pipe('Crank', [[1.14, 0, 2.25], [1.3, 0, 2.25], [1.3, 0, 1.98], [1.46, 0, 1.98]], 0.028, { smooth: false, material: 'metal', color: '#4c4f53', role: 'detail' }),
      ...[-0.12, -0.06, 0, 0.06, 0.12].map((x, i) => ring(`Coil ${i + 1}`, [0.2, 0.2, 0.05], [x, 0, 2.25], { rotation: ACROSS, color: '#c9ad74', role: 'detail' })), rod('Rope', 0.026, 0.72, [0, -0.08, 1.88], { color: '#c9ad74', role: 'detail' }), turned('Bucket', [[0.001, 1.15], [0.14, 1.15], [0.19, 1.46]], { wall: 0.02, location: [0, -0.08, 0], material: 'wood', color: '#8a5a33', role: 'detail' }), pipe('Bucket Handle', [[-0.18, -0.08, 1.45], [-0.11, -0.08, 1.56], [0, -0.08, 1.6], [0.11, -0.08, 1.56], [0.18, -0.08, 1.45]], 0.01, { material: 'metal', color: '#4c4f53', role: 'detail' })
    ]
  },
  tent: {
    ar: 'خيمة', words: 'خيمة|خيمه|خيمة تخييم|tent|camping tent', look: 'Tent',
    parts: (t) => [
      plate('Ground Sheet', [[-1.5, -1.9], [1.5, -1.9], [1.5, 1.9], [-1.5, 1.9]], 0.04, { location: [0, 0, 0.02], color: '#4a4f45', role: 'detail' }), ...[-1, 1].map((s, i) => box(`Side ${i + 1}`, [0.045, 3.5, 2.05], [s * 0.66, 0, 0.85], { rotation: [0, -s * 38.5, 0], color: t.main('#e0761f'), roughness: 0.75, role: 'main' })), plate('Back', [[-1.32, 0], [1.32, 0], [0, 1.66]], 0.04, { rotation: UPRIGHT, location: [0, 1.7, 0.03], color: t.second('#b4540f'), role: 'accent' }), plate('Door Flap', [[0.28, 0], [1.3, 0], [0.02, 1.62]], 0.04, { rotation: [90, 0, -18], location: [0, -1.68, 0.03], color: t.second('#b4540f'), role: 'accent', mirror: true }),
      pipe('Pole', [[0, -1.72, 0], [0, -1.72, 1.78]], 0.02, { smooth: false, material: 'metal', color: STEEL, role: 'detail' }), pipe('Rope', [[0, -1.72, 1.7], [0, -3, 0.02]], 0.008, { smooth: false, color: '#f0ead8', role: 'detail' }), pipe('Side Rope', [[0.95, -1.3, 0.55], [1.95, -1.4, 0.02]], 0.007, { smooth: false, color: '#f0ead8', role: 'detail', mirror: true }), pipe('Side Rope 2', [[0.95, 1.3, 0.55], [1.95, 1.4, 0.02]], 0.007, { smooth: false, color: '#f0ead8', role: 'detail', mirror: true }), rod('Peg', 0.03, 0.18, [0, -3, 0.07], { rotation: [25, 0, 0], material: 'metal', color: STEEL, role: 'detail' }), box('Sleeping Bag', [0.65, 2, 0.16], [0.35, 0.2, 0.12], { color: '#2b5c93', roughness: 0.85, role: 'detail', round: 0.07 }), ball('Pillow', [0.5, 0.3, 0.16], [0.35, 1, 0.26], { color: '#f0ead8', role: 'detail' })
    ]
  },
  pyramid: {
    ar: 'هرم', words: 'هرم|الهرم|أهرامات|اهرامات|pyramid|pyramids', look: 'Pyramid of Khafre',
    parts: (t) => [
      box('Sand', [34, 30, 0.3], [0, 0, 0.15], { color: '#d8b878', roughness: 0.95, role: 'detail' }), ...Array.from({ length: 13 }, (_, i) => { const s = 16 * (1 - i / 13); return box(`Course ${i + 1}`, [s, s, 0.82], [0, 0, 0.68 + i * 0.78], { rotation: [0, 0, 32], material: 'concrete', color: t.main(i > 10 ? '#eadfc4' : i % 2 ? '#d1ad6c' : '#c9a463'), role: 'main', round: 0.05 }) }),
      ...([[11.5, 5, 6.5, 6], [-12, 6.5, 5, 5]] as const).flatMap(([x, y, w, n], k) => Array.from({ length: n }, (_, i) => { const s = w * (1 - i / n); return box(`Small Course ${k + 1}-${i + 1}`, [s, s, 0.72], [x, y, 0.64 + i * 0.68], { rotation: [0, 0, 32], material: 'concrete', color: t.main(i % 2 ? '#d1ad6c' : '#c9a463'), role: 'main', round: 0.05 }) }))
    ]
  },
  skyscraper: {
    ar: 'ناطحة سحاب', words: 'ناطحة سحاب|ناطحه سحاب|برج|برج زجاجي|بناية|عمارة|skyscraper|tower|building', look: 'Skyscraper',
    parts: (t) => [
      box('Plaza', [22, 22, 0.4], [0, 0, 0.2], { material: 'concrete', color: '#a9a7a2', role: 'detail' }), box('Lobby', [11, 11, 4.5], [0, 0, 2.6], { ...WINDOW }), ...Array.from({ length: 6 }, (_, i) => box(`Lobby Column ${i + 1}`, [0.45, 11.5, 4.5], [-5.4 + i * 2.16, 0, 2.6], { material: 'marble', color: '#e4e0d8', role: 'detail' })), box('Canopy', [5, 2.4, 0.25], [0, -6.3, 3.5], { material: 'metal', color: STEEL, role: 'detail' }),
      ...([[12, 4.9, 20], [9.4, 36.9, 14], [6.6, 59.3, 9]] as const).flatMap(([w, base, floors], k) => [box(`Glass ${k + 1}`, [w, w, floors * 1.6], [0, 0, base + floors * 0.8], { color: t.main('#1c4a70'), roughness: 0.32, role: 'main', round: 0.15 }), ...Array.from({ length: floors + 1 }, (_, i) => box(`Floor ${k + 1}-${i + 1}`, [w + 0.2, w + 0.2, 0.16], [0, 0, base + i * 1.6], { color: t.second('#dfe3e6'), roughness: 0.4, role: 'accent' })), ...Array.from({ length: 6 }, (_, i) => box(`Mullion ${k + 1}-${i + 1}`, [0.14, w + 0.24, floors * 1.6], [-w / 2 + ((i + 1) * w) / 7, 0, base + floors * 0.8], { color: t.second('#dfe3e6'), role: 'accent' })), ...Array.from({ length: 6 }, (_, i) => box(`Side Mullion ${k + 1}-${i + 1}`, [w + 0.24, 0.14, floors * 1.6], [0, -w / 2 + ((i + 1) * w) / 7, base + floors * 0.8], { color: t.second('#dfe3e6'), role: 'accent' }))]),
      turned('Spire', [[0.9, 73.7], [0.5, 77], [0.16, 82], [0.05, 92]], { material: 'metal', color: STEEL, role: 'detail' }), ball('Beacon', 0.5, [0, 0, 92.1], { material: 'emission', color: '#ff2a20', role: 'detail' })
    ]
  },

  // ── Nature ──
  palm: {
    ar: 'نخلة', words: 'نخلة|نخله|نخيل|شجرة نخيل|palm|palm tree', look: 'Date palm',
    parts: (t) => [
      pipe('Trunk', [[0, 0, 0], [0.05, 0, 1.2], [0.2, 0, 2.8], [0.5, 0, 4.4], [0.85, 0, 5.6]], [0.26, 0.2, 0.17, 0.155, 0.17], { material: 'wood', color: '#7b5a38', role: 'detail' }), ...Array.from({ length: 19 }, (_, i) => { const k = i / 19; return ring(`Bark ${i + 1}`, [0.46 - k * 0.1, 0.46 - k * 0.1, 0.11], [0.85 * k ** 2.1, 0, 0.25 + k * 5.3], { rotation: [0, k * 14, 0], material: 'wood', color: '#5f4327', role: 'detail' }) }),
      ...Array.from({ length: 18 }, (_, i) => { const a = i * 20 + (i % 2) * 7, lift = [0.95, 0.5, 0.1][i % 3]!, c: Vec3 = [0.88, 0, 5.65]; const at = (r: number, z: number): Vec3 => { const p = polar(r, a, z); return [c[0] + p[0], p[1], c[2] + z] }; return pipe(`Frond ${i + 1}`, [at(0.05, 0), at(0.8, lift), at(1.75, lift * 0.95), at(2.5, lift * 0.3 - 0.35), at(2.95, lift * 0.1 - 1.15)], [0.04, 0.2, 0.27, 0.19, 0.015], { flat: 0.1, color: t.main(i % 2 ? '#3d7a2e' : '#4f9138'), roughness: 0.6, role: 'main' }) }),
      ...Array.from({ length: 5 }, (_, i) => ball(`Dates ${i + 1}`, [0.24, 0.24, 0.46], [0.88 + polar(0.3, i * 72, 0)[0], polar(0.3, i * 72, 0)[1], 5.3], { color: '#a45a1c', roughness: 0.5, role: 'detail' }))
    ]
  },
  mushroom: {
    ar: 'فطر', words: 'فطر|فطرة|مشروم|mushroom', look: 'Amanita muscaria',
    parts: (t) => [
      turned('Stem', [[0.001, 0], [0.022, 0], [0.024, 0.01], [0.015, 0.03], [0.0125, 0.06], [0.0135, 0.088], [0.001, 0.09]], { smooth: true, color: '#f4ecd9', roughness: 0.6, role: 'detail' }), band('Skirt', [[0.013, 0.071], [0.021, 0.062], [0.023, 0.06], [0.02, 0.066], [0.013, 0.075]], { smooth: true, color: '#fbf6e8', role: 'detail' }), band('Gills', [[0.012, 0.084], [0.05, 0.08], [0.052, 0.083], [0.012, 0.09]], { color: '#efe2c4', role: 'detail' }),
      turned('Cap', [[0.046, 0.0805], [0.0545, 0.079], [0.056, 0.084], [0.05, 0.1], [0.034, 0.115], [0.015, 0.122], [0.001, 0.1235]], { smooth: true, color: t.main('#cf1f1b'), roughness: 0.2, role: 'main' }),
      ...([[0, 0, 0.0095], [0.023, 20, 0.009], [0.026, 90, 0.008], [0.022, 165, 0.0095], [0.027, 235, 0.0085], [0.024, 300, 0.008], [0.043, 0, 0.0085], [0.044, 52, 0.007], [0.043, 118, 0.0085], [0.044, 200, 0.0075], [0.042, 262, 0.0088], [0.044, 325, 0.007]] as const).map(([r, a, s], i) => ball(`Spot ${i + 1}`, [s * 1.3, s * 1.3, s * 0.6], polar(r, a, 0.1238 - 4 * r ** 2 - 2600 * r ** 4), { rotation: [0, r * 950, a], color: '#fdf8ec', roughness: 0.7, role: 'detail' }))
    ]
  },
  flower: {
    ar: 'زهرة', words: 'زهرة|زهره|أقحوانة|flower|daisy', look: 'Common daisy',
    parts: (t) => [
      pipe('Stem', [[0, 0, 0], [0.006, 0, 0.09], [-0.004, 0, 0.19], [0, -0.004, 0.28]], [0.0042, 0.0038, 0.0035, 0.004], { color: '#3d8230', role: 'detail' }), ...[0, 1].map((i) => plate(`Leaf ${i + 1}`, [[0, 0], [0.018, 0.02], [0.024, 0.05], [0.014, 0.085], [0, 0.11], [-0.014, 0.085], [-0.024, 0.05], [-0.018, 0.02]], 0.0016, { smooth: true, rotation: [38, 0, i ? 95 : -80], location: [0, 0, 0.07 + i * 0.035], color: '#4a9539', roughness: 0.5, role: 'detail' })),
      ...[0, 1].flatMap((layer) => Array.from({ length: 13 }, (_, i) => { const a = i * 27.7 + layer * 13.8; const r = 0.041; return ball(`Petal ${layer + 1}-${i + 1}`, [0.052, 0.0035, 0.0175], [r * Math.cos(a * up), -0.006 - layer * 0.003, 0.285 + r * Math.sin(a * up)], { rotation: [0, -a, 0], color: t.main(layer ? '#ffffff' : '#f4f2f4'), roughness: 0.5, role: 'main' }) })),
      ball('Heart', [0.034, 0.018, 0.034], [0, -0.011, 0.285], { color: t.second('#f2b71c'), roughness: 0.8, role: 'accent' })
    ]
  },
  rose: {
    ar: 'وردة', words: 'وردة|ورده|وردة حمراء|وردة جورية|جوري|جورية|rose', look: 'Rose',
    parts: (t) => {
      const layer = (name: string, n: number, r: number, z: number, lean: number, w: number, h: number, turn: number): Part[] => Array.from({ length: n }, (_, i) => ball(`${name} ${i + 1}`, [w * 0.24, w, h], polar(r, turn + (i * 360) / n, z), { rotation: [0, lean, turn + (i * 360) / n], color: t.main(i % 2 ? '#b5101f' : '#c4142a'), roughness: 0.5, role: 'main' }))
      return [
        pipe('Stem', [[0, 0, 0], [0.008, 0, 0.12], [-0.004, 0, 0.25], [0, 0, 0.345]], [0.0042, 0.0038, 0.0036, 0.0045], { color: '#2f6e2b', role: 'detail' }), ...[[0.006, 0.08, 20], [-0.001, 0.19, 200], [0.006, 0.13, 250]].map(([x, z, a], i) => turned(`Thorn ${i + 1}`, [[0.0028, 0], [0.0008, 0.005], [0.0002, 0.009]], { location: [x!, 0, z!], rotation: [0, 70, a!], color: '#47702c', role: 'detail' })),
        ...[[0.12, -60], [0.17, 115], [0.215, 10]].map(([z, a], i) => plate(`Leaf ${i + 1}`, [[0, 0], [0.02, 0.018], [0.027, 0.045], [0.017, 0.075], [0, 0.1], [-0.017, 0.075], [-0.027, 0.045], [-0.02, 0.018]], 0.0016, { smooth: true, rotation: [32, 0, a!], location: [0.002, 0, z!], color: i % 2 ? '#2f7030' : '#3a8038', roughness: 0.45, role: 'detail' })),
        ...Array.from({ length: 5 }, (_, i) => ball(`Sepal ${i + 1}`, [0.006, 0.013, 0.038], polar(0.016, i * 72, 0.347), { rotation: [0, 62, i * 72], color: '#3a7a33', roughness: 0.5, role: 'detail' })),
        ball('Heart', [0.03, 0.03, 0.046], [0, 0, 0.378], { color: t.main('#9c0c1a'), roughness: 0.5, role: 'main' }), ...layer('Inner Petal', 3, 0.0095, 0.381, 5, 0.036, 0.048, 0), ...layer('Middle Petal', 4, 0.0165, 0.377, 14, 0.044, 0.05, 30), ...layer('Petal', 5, 0.0245, 0.372, 26, 0.05, 0.052, 10), ...layer('Outer Petal', 6, 0.033, 0.363, 46, 0.054, 0.05, 40)
      ]
    }
  },
  cactus: {
    ar: 'صبار', words: 'صبار|صبارة|كاكتوس|cactus', look: 'Cactus',
    parts: (t) => {
      const green = { color: t.main('#3f8a45'), roughness: 0.55, role: 'main' } as const
      const rib = { color: '#2f6e38', roughness: 0.6, role: 'detail' } as const
      return [
        turned('Pot', [[0.001, 0], [0.05, 0], [0.066, 0.075], [0.074, 0.076], [0.074, 0.092], [0.066, 0.092], [0.064, 0.082], [0.001, 0.082]], { color: t.second('#c0643a'), roughness: 0.75, role: 'accent' }), turned('Soil', [[0.001, 0.08], [0.064, 0.08], [0.06, 0.086], [0.001, 0.09]], { color: '#4b3321', roughness: 0.95, role: 'detail' }), turned('Body', [[0.03, 0.085], [0.036, 0.12], [0.037, 0.2], [0.03, 0.245], [0.016, 0.262], [0.001, 0.266]], { smooth: true, ...green }),
        ...Array.from({ length: 12 }, (_, i) => pipe(`Rib ${i + 1}`, [polar(0.0305, i * 30, 0.088), polar(0.0365, i * 30, 0.12), polar(0.0375, i * 30, 0.2), polar(0.0305, i * 30, 0.245), polar(0.014, i * 30, 0.264)], 0.0022, rib)), pipe('Arm', [[0.03, 0, 0.15], [0.056, 0, 0.152], [0.068, 0, 0.168], [0.069, 0, 0.205], [0.069, 0, 0.214]], [0.014, 0.0145, 0.0155, 0.0145, 0.005], green), pipe('Arm 2', [[-0.03, 0, 0.125], [-0.052, 0, 0.127], [-0.063, 0, 0.143], [-0.064, 0, 0.17], [-0.064, 0, 0.178]], [0.013, 0.0135, 0.014, 0.013, 0.005], green),
        ...Array.from({ length: 7 }, (_, i) => ball(`Petal ${i + 1}`, [0.018, 0.008, 0.005], polar(0.009, i * 51.4, 0.271), { rotation: [0, -28, i * 51.4], color: '#ec4f93', role: 'detail' })), ball('Flower Heart', 0.008, [0, 0, 0.272], { color: '#f7d23c', role: 'detail' })
      ]
    }
  },
  snowman: {
    ar: 'رجل ثلج', words: 'رجل ثلج|رجل الثلج|سنومان|snowman', look: 'Snowman',
    parts: (t) => [
      ball('Lower Body', [1, 1, 0.9], [0, 0, 0.42], { color: t.main('#f8fbff'), roughness: 0.85, role: 'main' }), ball('Middle Body', [0.74, 0.74, 0.68], [0, 0, 1.08], { color: t.main('#f8fbff'), roughness: 0.85, role: 'main' }), ball('Head', 0.52, [0, 0, 1.58], { color: t.main('#f8fbff'), roughness: 0.85, role: 'main' }),
      ball('Eye', 0.055, [0.09, -0.225, 1.655], { color: '#141414', roughness: 0.2, role: 'detail', mirror: true }), ...[-0.12, -0.07, 0, 0.07, 0.12].map((x, i) => ball(`Mouth ${i + 1}`, 0.033, [x, -0.232 + Math.abs(x) * 0.18, 1.475 + Math.abs(x) * 0.3], { color: '#141414', role: 'detail' })), turned('Nose', [[0.04, 0], [0.032, 0.06], [0.001, 0.26]], { location: [0, -0.24, 1.58], rotation: ALONG, color: '#ef7a1a', role: 'detail' }), ...[0.92, 1.08, 1.24].map((z, i) => ball(`Button ${i + 1}`, 0.06, [0, -0.365 + Math.abs(z - 1.08) * 0.28, z], { color: '#141414', role: 'detail' })),
      band('Scarf', [[0.22, 1.33], [0.29, 1.34], [0.3, 1.4], [0.23, 1.43], [0.22, 1.33]], { smooth: true, color: t.second('#c8281f'), material: 'fabric', role: 'accent' }), box('Scarf End', [0.12, 0.05, 0.42], [0.14, -0.315, 1.16], { rotation: [-8, -8, 0], color: t.second('#c8281f'), material: 'fabric', role: 'accent', round: 0.02 }), rod('Hat Brim', 0.56, 0.035, [0, 0, 1.79], { color: '#1b1c1f', roughness: 0.5, role: 'detail' }), rod('Hat', 0.35, 0.34, [0, 0, 1.96], { color: '#1b1c1f', roughness: 0.5, role: 'detail' }), band('Hat Band', [[0.174, 1.81], [0.18, 1.81], [0.18, 1.87], [0.174, 1.87]], { color: t.second('#c8281f'), role: 'accent' }),
      pipe('Arm', [[0.33, 0, 1.15], [0.6, -0.03, 1.32], [0.86, -0.02, 1.47]], [0.02, 0.016, 0.01], { material: 'wood', color: '#58391f', role: 'detail', mirror: true }), pipe('Finger', [[0.74, -0.025, 1.4], [0.8, -0.03, 1.55]], [0.011, 0.007], { smooth: false, material: 'wood', color: '#58391f', role: 'detail', mirror: true }), pipe('Finger 2', [[0.72, -0.025, 1.39], [0.88, -0.05, 1.37]], [0.01, 0.006], { smooth: false, material: 'wood', color: '#58391f', role: 'detail', mirror: true })
    ]
  },
  cloud: { ar: 'غيمة', words: 'غيمة|غيمه|سحابة|cloud', look: 'Cloud', parts: (t) => ([[0, 0, 0.5, 1.3], [-0.72, 0.05, 0.38, 0.95], [0.75, 0, 0.4, 1], [-1.25, 0, 0.27, 0.6], [1.28, 0.03, 0.28, 0.62], [-0.35, -0.22, 0.72, 0.92], [0.38, -0.12, 0.8, 0.95], [0.02, 0.28, 0.5, 1]] as const).map(([x, y, z, d], i) => ball(`Puff ${i + 1}`, [d, d * 0.85, d * 0.82], [x, y, z], { color: t.main('#ffffff'), roughness: 1, role: 'main' })) },
  duck: {
    ar: 'بطة', words: 'بطة|بطه|بطة مطاطية|duck|rubber duck', look: 'Rubber duck',
    parts: (t) => {
      const yellow = { color: t.main('#f9cf1f'), roughness: 0.16, role: 'main' } as const
      return [ball('Body', [0.076, 0.1, 0.056], [0, 0.004, 0.029], yellow), ball('Chest', [0.062, 0.056, 0.05], [0, -0.022, 0.034], yellow), turned('Tail', [[0.019, 0], [0.013, 0.02], [0.001, 0.036]], { smooth: true, location: [0, 0.042, 0.037], rotation: [-52, 0, 0], ...yellow }), ball('Wing', [0.018, 0.056, 0.034], [0.036, 0.01, 0.036], { rotation: [14, 10, 6], ...yellow, mirror: true }), ball('Head', [0.052, 0.052, 0.05], [0, -0.03, 0.078], yellow), ball('Upper Beak', [0.026, 0.026, 0.0075], [0, -0.06, 0.0755], { rotation: [8, 0, 0], color: t.second('#ee7414'), roughness: 0.2, role: 'accent' }), ball('Lower Beak', [0.021, 0.019, 0.006], [0, -0.057, 0.0705], { rotation: [-8, 0, 0], color: t.second('#ee7414'), roughness: 0.2, role: 'accent' }), ball('Eye White', [0.0105, 0.006, 0.0125], [0.0125, -0.0515, 0.0865], { rotation: [12, 0, 22], color: '#ffffff', roughness: 0.1, role: 'detail', mirror: true }), ball('Pupil', [0.006, 0.004, 0.0078], [0.0128, -0.0545, 0.0868], { rotation: [12, 0, 22], color: '#101010', roughness: 0.03, role: 'detail', mirror: true })]
    }
  },
  fish: {
    ar: 'سمكة', words: 'سمكة|سمكه|سمك|fish', look: 'Clownfish',
    parts: (t) => {
      const orange = { color: t.main('#f0731a'), roughness: 0.25, role: 'main' } as const
      const fin = { color: t.main('#d95d0e'), roughness: 0.35, role: 'main' } as const
      return [
        ball('Body', [0.106, 0.03, 0.056], [0, 0, 0.06], orange),
        ...([[-0.03, 0.0232, 0.0128], [0.004, 0.028, 0.0153], [0.037, 0.0198, 0.0108]] as const).map(([x, h, w], i) => ball(`Stripe ${i + 1}`, [0.0105, w * 2.06, h * 2.06], [x, 0, 0.06], { color: t.second('#ffffff'), roughness: 0.25, role: 'accent' })),
        plate('Tail', [[0, -0.008], [0.03, -0.026], [0.036, -0.012], [0.032, 0], [0.036, 0.012], [0.03, 0.026], [0, 0.008]], 0.003, { smooth: true, rotation: UPRIGHT, location: [0.045, 0, 0.06], ...fin }), plate('Top Fin', [[-0.03, 0], [-0.018, 0.014], [0.002, 0.016], [0.022, 0.011], [0.03, -0.006]], 0.003, { smooth: true, rotation: UPRIGHT, location: [0, 0, 0.085], ...fin }), plate('Bottom Fin', [[-0.005, 0], [0.008, -0.015], [0.022, -0.012], [0.026, 0.006]], 0.003, { smooth: true, rotation: UPRIGHT, location: [0, 0, 0.037], ...fin }), ...[-1, 1].map((s, i) => plate(`Side Fin ${i + 1}`, [[0, 0], [0.014, 0.01], [0.022, 0], [0.014, -0.01]], 0.0022, { smooth: true, rotation: [90, 0, s * 30], location: [-0.012, s * 0.014, 0.054], ...fin })),
        ...[-1, 1].flatMap((s, i) => [ball(`Eye ${i + 1}`, [0.009, 0.0045, 0.009], [-0.0385, s * 0.0095, 0.0655], { color: '#ffffff', roughness: 0.1, role: 'detail' }), ball(`Pupil ${i + 1}`, [0.0055, 0.0035, 0.0055], [-0.0392, s * 0.0112, 0.0655], { color: '#101010', roughness: 0.03, role: 'detail' })])
      ]
    }
  },

  // ── Things of every day ──
  axe: {
    ar: 'فأس', words: 'فأس|فاس|بلطة|axe', look: 'Axe',
    parts: (t) => [
      pipe('Handle', [[0.02, 0, 0], [0, 0, 0.14], [0.006, 0, 0.35], [0, 0, 0.62]], [0.0195, 0.0155, 0.015, 0.0165], { flat: 0.72, material: 'wood', color: t.second('#a8733f'), role: 'accent' }), plate('Head', [[0.034, 0.035], [-0.03, 0.03], [-0.085, 0.07], [-0.11, 0.078], [-0.122, 0], [-0.11, -0.082], [-0.08, -0.06], [-0.03, -0.028], [0.034, -0.03]], 0.034, { rotation: UPRIGHT, location: [0, 0, 0.58], material: 'metal', color: t.main('#9b2a22'), roughness: 0.35, role: 'main', round: 0.008 }), plate('Edge', [[-0.083, 0.0705], [-0.1105, 0.0785], [-0.1225, 0], [-0.1105, -0.0825], [-0.079, -0.061], [-0.094, 0]], 0.0365, { rotation: UPRIGHT, location: [0, 0, 0.58], material: 'metal', color: '#dfe3e6', roughness: 0.12, role: 'detail', round: 0.004 }), box('Wedge', [0.026, 0.006, 0.006], [0, 0, 0.621], { material: 'metal', color: STEEL, role: 'detail' })
    ]
  },
  hammer: {
    ar: 'مطرقة', words: 'مطرقة|مطرقه|شاكوش|hammer', look: 'Hammer',
    parts: (t) => [
      pipe('Handle', [[0, 0, 0], [0, 0, 0.08], [0, 0, 0.18], [0, 0, 0.31]], [0.0165, 0.0175, 0.0125, 0.0115], { flat: 0.78, material: 'wood', color: t.second('#b07a42'), role: 'accent' }), box('Head', [0.045, 0.028, 0.03], [0, 0, 0.305], { material: 'metal', color: t.main('#6d7379'), role: 'main', round: 0.005 }), rod('Neck', 0.022, 0.03, [0.034, 0, 0.305], { rotation: ACROSS, material: 'metal', color: t.main('#6d7379'), role: 'main' }), rod('Face', 0.032, 0.02, [0.056, 0, 0.305], { rotation: ACROSS, material: 'metal', color: '#c9cdd1', roughness: 0.18, role: 'detail', round: 0.003 }),
      ...[-1, 1].map((s, i) => pipe(`Claw ${i + 1}`, [[-0.016, s * 0.005, 0.307], [-0.045, s * 0.0085, 0.304], [-0.07, s * 0.0115, 0.288], [-0.083, s * 0.0135, 0.264]], [0.0125, 0.0095, 0.0075, 0.0028], { flat: 0.75, material: 'metal', color: t.main('#6d7379'), role: 'main' }))
    ]
  },
  shield: {
    ar: 'درع', words: 'درع|ترس حرب|شيلد|shield', look: 'Heater shield',
    parts: (t) => {
      const outline = (k: number): [number, number][] => [[-0.3 * k, 0.34 * k], [0, 0.37 * k], [0.3 * k, 0.34 * k], [0.305 * k, 0.05 * k], [0.24 * k, -0.17 * k], [0.12 * k, -0.33 * k], [0, -0.43 * k], [-0.12 * k, -0.33 * k], [-0.24 * k, -0.17 * k], [-0.305 * k, 0.05 * k]]
      return [
        plate('Rim', outline(1), 0.035, { rotation: UPRIGHT, location: [0, 0, 0.44], material: 'metal', color: '#c9a24a', roughness: 0.25, role: 'detail', round: 0.01 }), plate('Face', outline(0.9), 0.045, { rotation: UPRIGHT, location: [0, -0.003, 0.44], color: t.main('#1f3f86'), roughness: 0.3, role: 'main', round: 0.006 }), box('Cross', [0.075, 0.05, 0.69], [0, -0.006, 0.42], { material: 'metal', color: t.second('#e5e8ea'), role: 'accent', round: 0.004 }), box('Cross Bar', [0.53, 0.05, 0.075], [0, -0.006, 0.55], { material: 'metal', color: t.second('#e5e8ea'), role: 'accent', round: 0.004 }), ball('Boss', [0.13, 0.07, 0.13], [0, -0.026, 0.55], { material: 'gold', role: 'detail' }),
        ...([[-0.255, 0.33], [0.255, 0.33], [-0.275, 0.05], [0.275, 0.05], [0, -0.385]] as const).map(([x, z], i) => ball(`Stud ${i + 1}`, [0.028, 0.02, 0.028], [x, -0.018, 0.44 + z], { material: 'metal', color: '#f1e6c4', role: 'detail' }))
      ]
    }
  },
  key: {
    ar: 'مفتاح', words: 'مفتاح|مفتاح قديم|key', look: 'Skeleton key',
    parts: (t) => {
      const metal = { material: t.material('gold'), color: t.main('#c9962f'), role: 'main' } as const
      return [...[90, 210, 330].map((a, i) => ring(`Bow ${i + 1}`, [0.021, 0.021, 0.006], [-0.034 + 0.0085 * Math.cos(a * up), 0.0085 * Math.sin(a * up), 0.005], metal)), pipe('Shaft', [[-0.022, 0, 0.005], [0.048, 0, 0.005]], 0.0028, { smooth: false, ...metal }), ring('Collar', [0.0095, 0.0095, 0.0045], [-0.018, 0, 0.005], { rotation: ACROSS, ...metal }), ring('Collar 2', [0.0085, 0.0085, 0.004], [-0.0125, 0, 0.005], { rotation: ACROSS, ...metal }), ball('Tip', 0.0068, [0.049, 0, 0.005], metal), box('Bit', [0.0045, 0.015, 0.0035], [0.031, -0.0085, 0.005], metal), box('Bit 2', [0.0045, 0.012, 0.0035], [0.0375, -0.007, 0.005], metal), box('Bit 3', [0.0045, 0.015, 0.0035], [0.044, -0.0085, 0.005], metal), box('Bit Bar', [0.0175, 0.0035, 0.0035], [0.0375, -0.0145, 0.005], metal)]
    }
  },
  umbrella: {
    ar: 'مظلة', words: 'مظلة|مظله|شمسية|شمسيه|umbrella', look: 'Umbrella',
    parts: (t) => [
      turned('Canopy', [[0.001, 0.905], [0.17, 0.874], [0.33, 0.785], [0.43, 0.68], [0.5, 0.555], [0.497, 0.552], [0.425, 0.673], [0.325, 0.778], [0.168, 0.867], [0.001, 0.898]], { smooth: true, color: t.main('#c8281f'), roughness: 0.55, role: 'main' }), band('Edge Band', [[0.463, 0.625], [0.503, 0.553], [0.5055, 0.5545], [0.4655, 0.6265]], { color: t.second('#f4f1ea'), roughness: 0.55, role: 'accent', round: 0 }),
      ...Array.from({ length: 8 }, (_, i) => pipe(`Rib ${i + 1}`, [polar(0.01, i * 45, 0.905), polar(0.17, i * 45, 0.874), polar(0.33, i * 45, 0.785), polar(0.455, i * 45, 0.65), polar(0.52, i * 45, 0.535)], 0.0035, { material: 'metal', color: '#3b3e42', role: 'detail' })), rod('Shaft', 0.013, 0.86, [0, 0, 0.5], { material: 'metal', color: '#3b3e42', role: 'detail' }), turned('Tip', [[0.008, 0.9], [0.006, 0.94], [0.001, 0.97]], { material: 'metal', color: '#3b3e42', role: 'detail' }), pipe('Handle', [[0, 0, 0.15], [0, 0, 0.05], [0.012, 0, 0.015], [0.04, 0, 0.002], [0.068, 0, 0.015], [0.078, 0, 0.045]], 0.0125, { material: 'wood', color: '#6b3f20', role: 'detail' })
    ]
  },
  hourglass: {
    ar: 'ساعة رملية', words: 'ساعة رملية|ساعه رمليه|ساعة رمل|hourglass', look: 'Hourglass',
    parts: (t) => [
      ...[0.01, 0.23].map((z, i) => rod(`Plate ${i + 1}`, 0.14, 0.02, [0, 0, z], { material: 'wood', color: t.main('#6b3f20'), role: 'main', round: 0.005 })), turned('Post', [[0.006, 0.02], [0.008, 0.03], [0.0045, 0.045], [0.0065, 0.12], [0.0045, 0.195], [0.008, 0.21], [0.006, 0.22]], { smooth: true, location: [0.056, 0, 0], around: 4, material: 'gold', role: 'detail' }), turned('Glass', [[0.032, 0.02], [0.042, 0.035], [0.042, 0.065], [0.026, 0.098], [0.0045, 0.12], [0.026, 0.142], [0.042, 0.175], [0.042, 0.205], [0.032, 0.22]], { smooth: true, material: 'glass', color: '#ffffff', roughness: 0.01, role: 'detail' }),
      turned('Sand Below', [[0.001, 0.022], [0.033, 0.022], [0.0395, 0.035], [0.039, 0.048], [0.02, 0.066], [0.001, 0.077]], { smooth: true, color: t.second('#e0b15a'), roughness: 0.95, role: 'accent' }), turned('Sand Above', [[0.002, 0.123], [0.022, 0.143], [0.033, 0.16], [0.02, 0.158], [0.001, 0.15]], { smooth: true, color: t.second('#e0b15a'), roughness: 0.95, role: 'accent' }), rod('Stream', 0.0022, 0.055, [0, 0, 0.099], { color: t.second('#e0b15a'), role: 'accent' })
    ]
  },
  telescope: {
    ar: 'تلسكوب', words: 'تلسكوب|تليسكوب|منظار|telescope', look: 'Telescope',
    parts: (t) => {
      const lean: Vec3 = [62, 0, 0]
      const along = (d: number): Vec3 => [0, -d * Math.sin(62 * up), 1.35 + d * Math.cos(62 * up)]
      return [
        rod('Tube', 0.13, 0.78, along(0.05), { rotation: lean, color: t.main('#f3f3f0'), roughness: 0.2, role: 'main' }), rod('Shade', 0.155, 0.2, along(0.5), { rotation: lean, color: t.second('#1f2a44'), role: 'accent' }), rod('Lens', 0.135, 0.012, along(0.6), { rotation: lean, color: '#20476b', roughness: 0.02, role: 'detail' }), rod('Focuser', 0.085, 0.18, along(-0.4), { rotation: lean, color: t.second('#1f2a44'), role: 'accent' }), rod('Eyepiece', 0.045, 0.13, along(-0.53), { rotation: lean, color: '#17181a', role: 'detail' }), ...[-0.2, 0.25].map((d, i) => rod(`Band ${i + 1}`, 0.142, 0.03, along(d), { rotation: lean, material: 'gold', role: 'detail' })),
        rod('Finder', 0.035, 0.28, [0.085, along(-0.1)[1], along(-0.1)[2] + 0.06], { rotation: lean, color: '#17181a', role: 'detail' }), rod('Mount', 0.075, 0.17, [0, 0, 1.22], { material: 'metal', color: '#4a4f55', role: 'detail' }), ball('Joint', 0.11, [0, 0, 1.15], { material: 'metal', color: '#4a4f55', role: 'detail' }), pipe('Leg', [polar(0.03, 30, 1.14), polar(0.5, 30, 0.01)], [0.022, 0.016], { smooth: false, around: 3, material: 'wood', color: '#8a5a33', role: 'detail' }), pipe('Brace', [polar(0.02, 30, 0.62), polar(0.245, 30, 0.62)], 0.008, { smooth: false, around: 3, material: 'metal', color: '#4a4f55', role: 'detail' }), ball('Leg Foot', 0.045, polar(0.5, 30, 0.022), { around: 3, ...RUBBER, role: 'detail' })
      ]
    }
  },
  phone: {
    ar: 'هاتف', words: 'جوال|موبايل|هاتف|تلفون|تليفون|آيفون|ايفون|موبيل|phone|smartphone|mobile', look: 'Smartphone',
    parts: (t) => [
      box('Body', [0.0745, 0.0085, 0.155], [0, 0, 0.0805], { rotation: [-8, 0, 0], material: 'metal', color: t.main('#3a3f47'), roughness: 0.25, role: 'main', round: 0.004 }), box('Screen', [0.0705, 0.0087, 0.151], [0, -0.0004, 0.0805], { rotation: [-8, 0, 0], color: '#0a0b0d', roughness: 0.03, role: 'detail', round: 0.0035 }), box('Display', [0.067, 0.0005, 0.1465], [0, -0.0049, 0.0799], { rotation: [-8, 0, 0], material: 'emission', color: '#2b62c9', role: 'detail', round: 0.0002 }), box('Island', [0.019, 0.0006, 0.0052], [0, 0.0041, 0.147], { rotation: [-8, 0, 0], color: '#050505', role: 'detail', round: 0.00029 }),
      ...Array.from({ length: 20 }, (_, i) => { const x = -0.0235 + (i % 4) * 0.0157, h = 0.128 - Math.floor(i / 4) * 0.018 - (i > 15 ? 0.02 : 0); const z = (h - 0.0805) * Math.cos(8 * up) + 0.0799; return box(`App ${i + 1}`, [0.0112, 0.0005, 0.0112], [x, -0.0053 + (h - 0.0805) * Math.sin(8 * up), z], { rotation: [-8, 0, 0], color: ['#f25c54', '#f7b538', '#3fb56f', '#ffffff', '#8e5bd6', '#35a7e0'][(i * 5) % 6]!, roughness: 0.3, role: 'detail', round: 0.0002 }) }),
      box('Button', [0.0012, 0.003, 0.02], [0.0377, 0.0025, 0.1], { rotation: [-8, 0, 0], material: 'metal', color: '#2b2f35', role: 'detail' }), plate('Stand', [[-0.03, 0], [0.045, 0], [0.045, 0.005], [-0.02, 0.005], [-0.02, 0.014], [-0.03, 0.014]], 0.05, { rotation: SIDEWAYS, location: [0, 0.005, -0.004], color: '#e4e4e0', role: 'detail' }), pipe('Stand Back', [[0, 0.04, 0.001], [0, 0.03, 0.05], [0, 0.0125, 0.075]], 0.004, { color: '#e4e4e0', role: 'detail' })
    ]
  },
  robot: {
    ar: 'روبوت', words: 'روبوت|انسان آلي|رجل آلي|robot', look: 'Robot',
    parts: (t) => {
      const shell = { color: t.main('#e9edf0'), material: t.material('plastic'), roughness: 0.22, role: 'main' } as const
      const trim = { color: t.second('#1f7fc4'), roughness: 0.25, role: 'accent' } as const
      const joint = { material: 'metal', color: '#4b5157', role: 'detail' } as const
      return [
        box('Head', [0.44, 0.36, 0.34], [0, 0, 1.52], { ...shell, round: 0.1 }), box('Face', [0.36, 0.05, 0.22], [0, -0.17, 1.52], { color: '#0d1116', roughness: 0.04, role: 'detail', round: 0.024 }), ball('Eye', [0.075, 0.03, 0.095], [0.085, -0.19, 1.54], { material: 'emission', color: '#38d5ff', role: 'detail', mirror: true }), pipe('Smile', [[-0.055, -0.197, 1.468], [0, -0.198, 1.45], [0.055, -0.197, 1.468]], 0.007, { material: 'emission', color: '#38d5ff', role: 'detail' }), rod('Ear', 0.14, 0.06, [0.235, 0, 1.53], { rotation: ACROSS, ...trim, mirror: true }), rod('Antenna', 0.018, 0.13, [0, 0, 1.75], joint), ball('Antenna Ball', 0.055, [0, 0, 1.83], { material: 'emission', color: '#ff5a3c', role: 'detail' }),
        rod('Neck', 0.13, 0.12, [0, 0, 1.31], joint), box('Chest', [0.56, 0.36, 0.44], [0, 0, 1.05], { ...shell, round: 0.1 }), box('Chest Panel', [0.3, 0.04, 0.2], [0, -0.175, 1.08], { ...trim, round: 0.019 }), ...[-0.085, 0, 0.085].map((x, i) => ball(`Light ${i + 1}`, [0.045, 0.02, 0.045], [x, -0.2, 1.1], { material: 'emission', color: ['#ff5a3c', '#ffc93c', '#4be37a'][i]!, role: 'detail' })), box('Panel Line', [0.2, 0.01, 0.015], [0, -0.197, 1.03], { color: '#0d1116', role: 'detail' }), rod('Waist', 0.28, 0.11, [0, 0, 0.79], joint), box('Hip', [0.44, 0.3, 0.17], [0, 0, 0.68], { ...shell, round: 0.07 }),
        ball('Shoulder', 0.19, [0.36, 0, 1.17], { ...trim, mirror: true }), rod('Upper Arm', 0.1, 0.2, [0.39, 0, 1.03], { ...joint, mirror: true }), ball('Elbow', 0.12, [0.395, 0, 0.91], { ...joint, mirror: true }), box('Forearm', [0.145, 0.155, 0.25], [0.4, -0.01, 0.77], { ...shell, round: 0.05, mirror: true }), ...[-0.045, 0, 0.045].map((y, i) => box(`Finger ${i + 1}`, [0.035, 0.032, 0.11], [0.425, y - 0.01, 0.6], { ...joint, mirror: true })), box('Thumb', [0.032, 0.035, 0.08], [0.365, -0.03, 0.615], { ...joint, mirror: true }),
        rod('Thigh', 0.12, 0.22, [0.12, 0, 0.52], { ...joint, mirror: true }), ball('Knee', 0.16, [0.12, -0.005, 0.41], { ...trim, mirror: true }), box('Shin', [0.17, 0.19, 0.25], [0.12, 0, 0.24], { ...shell, round: 0.055, mirror: true }), box('Foot', [0.2, 0.34, 0.1], [0.12, -0.05, 0.05], { ...trim, round: 0.04, mirror: true })
      ]
    }
  },
  football: {
    ar: 'كرة قدم', words: 'كرة قدم|كورة قدم|طابة قدم|فوتبول|football|soccer ball', look: 'Ball (association football)',
    parts: (t) => {
      const g = (1 + Math.sqrt(5)) / 2, n = Math.hypot(1, g)
      const points: Vec3[] = [-1, 1].flatMap((a) => [-1, 1].flatMap((b) => [[0, a / n, (b * g) / n], [a / n, (b * g) / n, 0], [(b * g) / n, 0, a / n]] as Vec3[]))
      const turnTo = ([x, y, z]: Vec3): Vec3 => [0, Math.acos(z) / up, Math.atan2(y, x) / up]
      const edge = 2 / n
      const near = points.flatMap((p, i) => points.slice(i + 1).filter((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < edge * 1.01).map((q) => [p, q] as const))
      const on = (p: Vec3, q: Vec3, k: number, r: number): Vec3 => { const v = p.map((c, i) => c + (q[i]! - c) * k) as Vec3; const l = Math.hypot(...v); return [(v[0] * r) / l, (v[1] * r) / l, 0.11 + (v[2] * r) / l] }
      return [
        ball('Ball', 0.22, [0, 0, 0.11], { color: t.main('#f7f7f5'), roughness: 0.3, role: 'main' }),
        ...points.map((p, i) => turned(`Patch ${i + 1}`, [[0.001, 0.1108], [0.02, 0.109], [0.0372, 0.1043], [0.0372, 0.1], [0.001, 0.1]], { smooth: false, location: [0, 0, 0.11], rotation: turnTo(p), color: t.second('#161719'), roughness: 0.3, role: 'accent' })),
        ...near.map(([p, q], i) => pipe(`Seam ${i + 1}`, [0.33, 0.42, 0.5, 0.58, 0.67].map((k) => on(p, q, k, 0.1096)), 0.0011, { color: '#55585c', role: 'detail' }))
      ]
    }
  },
  basketball: {
    ar: 'كرة سلة', words: 'كرة سلة|كورة سلة|كرة سله|طابة سلة|باسكت|باسكتبول|basketball', look: 'Basketball (ball)',
    parts: (t) => {
      const line = { color: '#1b1512', roughness: 0.6, role: 'detail' } as const
      const curve = (s: number): Vec3[] => Array.from({ length: 24 }, (_, i) => { const a = (i * 15) * up; const x = s * (0.062 + 0.016 * Math.cos(2 * a)); const r = Math.sqrt(0.12 ** 2 - x * x); return [x, r * Math.cos(a), 0.12 + r * Math.sin(a)] })
      return [ball('Ball', 0.24, [0, 0, 0.12], { color: t.main('#d2691e'), roughness: 0.65, role: 'main', material: 'leather' }), ...[0, 90].map((a, i) => pipe(`Circle ${i + 1}`, Array.from({ length: 32 }, (_, k) => { const b = k * 11.25 * up; const p: Vec3 = a ? [0.1202 * Math.cos(b), 0, 0.12 + 0.1202 * Math.sin(b)] : [0.1202 * Math.cos(b), 0.1202 * Math.sin(b), 0.12]; return p }), 0.0021, { closed: true, ...line })), ...[1, -1].map((s, i) => pipe(`Curve ${i + 1}`, curve(s), 0.0021, { closed: true, ...line }))]
    }
  },
  dice: {
    ar: 'نرد', words: 'نرد|زهر نرد|حجر نرد|زهر|dice|die', look: 'Dice',
    parts: (t) => {
      const white = { color: t.main('#f7f6f2'), roughness: 0.12, role: 'main' } as const
      const pips: Record<string, [number, number][]> = { one: [[0, 0]], two: [[-1, 1], [1, -1]], three: [[-1, 1], [0, 0], [1, -1]], five: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]], four: [[-1, -1], [1, -1], [-1, 1], [1, 1]], six: [[-1, -1], [-1, 0], [-1, 1], [1, -1], [1, 0], [1, 1]] }
      const die = (n: string, x: number, y: number, faces: [string, string, string]): Part[] => [box(`Die ${n}`, [0.018, 0.018, 0.018], [x, y, 0.009], { ...white, round: 0.0028 }), ...pips[faces[0]]!.map(([a, b], i) => ball(`${n} Top ${i + 1}`, [0.0034, 0.0034, 0.0008], [x + a * 0.0046, y + b * 0.0046, 0.018], { color: t.second('#141414'), role: 'accent' })), ...pips[faces[1]]!.map(([a, b], i) => ball(`${n} Front ${i + 1}`, [0.0034, 0.0008, 0.0034], [x + a * 0.0046, y - 0.009, 0.009 + b * 0.0046], { color: t.second('#141414'), role: 'accent' })), ...pips[faces[2]]!.map(([a, b], i) => ball(`${n} Side ${i + 1}`, [0.0008, 0.0034, 0.0034], [x + 0.009, y + a * 0.0046, 0.009 + b * 0.0046], { color: t.second('#141414'), role: 'accent' }))]
      return [...die('A', -0.014, 0, ['five', 'three', 'one']), ...die('B', 0.014, 0.011, ['six', 'two', 'four'])]
    }
  },
  chess_king: {
    ar: 'ملك شطرنج', words: 'ملك شطرنج|قطعة شطرنج|حجر شطرنج|شطرنج|chess|chess piece|chess king', look: 'King (chess)',
    parts: (t) => {
      const wood = { material: t.material('wood'), color: t.main('#3b2314'), role: 'main' } as const
      return [turned('King', [[0.001, 0], [0.019, 0], [0.0195, 0.005], [0.017, 0.008], [0.0172, 0.011], [0.0125, 0.016], [0.0085, 0.028], [0.007, 0.05], [0.0082, 0.06], [0.0118, 0.0615], [0.0118, 0.0635], [0.0092, 0.065], [0.0102, 0.067], [0.0092, 0.069], [0.0115, 0.085], [0.0125, 0.0865], [0.0115, 0.089], [0.005, 0.0925], [0.001, 0.0935]], wood), box('Cross', [0.0034, 0.0034, 0.0125], [0, 0, 0.099], { ...wood, round: 0.0007 }), box('Cross Bar', [0.0095, 0.0034, 0.0034], [0, 0, 0.1005], { ...wood, round: 0.0007 }), turned('Felt', [[0.001, -0.0012], [0.0185, -0.0012], [0.0185, 0.0002], [0.001, 0.0002]], { color: '#1f5a36', roughness: 0.95, role: 'detail' })]
    }
  },
  crown: {
    ar: 'تاج', words: 'تاج|تاج ملك|كراون|crown', look: 'Crown (headgear)',
    parts: (t) => {
      const gold = { material: t.material('gold'), color: t.main('#e0ac38'), role: 'main' } as const
      return [band('Band', [[0.088, 0], [0.094, 0.002], [0.094, 0.03], [0.088, 0.032], [0.088, 0]], gold), ...[0.003, 0.029].map((z, i) => ring(`Edge ${i + 1}`, [0.194, 0.194, 0.007], [0, 0, z], gold)), ...Array.from({ length: 8 }, (_, i) => plate(`Point ${i + 1}`, [[-0.033, 0], [0.033, 0], [0.012, 0.03], [0, 0.07], [-0.012, 0.03]], 0.005, { rotation: [90, 0, i * 45 + 90], location: polar(0.0905, i * 45, 0.028), ...gold })), ball('Pearl', 0.0155, polar(0.0905, 0, 0.1), { around: 8, color: '#fbf7ee', roughness: 0.1, role: 'detail' }), ball('Ruby', [0.011, 0.017, 0.017], polar(0.0935, 0, 0.0165), { around: 4, color: t.second('#b3122a'), roughness: 0.03, role: 'accent' }), ball('Sapphire', [0.01, 0.015, 0.015], polar(0.0935, 45, 0.0165), { around: 4, color: '#1f46b8', roughness: 0.03, role: 'detail' }), turned('Velvet', [[0.085, 0.006], [0.086, 0.04], [0.07, 0.066], [0.03, 0.078], [0.001, 0.08]], { smooth: true, material: 'fabric', color: t.second('#8d1228'), role: 'accent' }), ball('Fur', 0.023, polar(0.0935, 0, -0.006), { around: 38, color: '#fbfaf7', roughness: 1, role: 'detail' })]
    }
  },
  ring: {
    ar: 'خاتم', words: 'خاتم|خاتم ألماس|خاتم الماس|خاتم زواج|diamond ring|ring', look: 'Engagement ring',
    parts: (t) => [band('Band', [[0.0086, -0.0011], [0.0098, -0.0012], [0.0102, 0], [0.0098, 0.0012], [0.0086, 0.0011], [0.0086, -0.0011]], { smooth: false, location: [0, 0, 0.0102], rotation: ALONG, material: t.material('gold'), color: t.main('#dca93b'), role: 'main' }), turned('Setting', [[0.0011, 0.0195], [0.0019, 0.0205], [0.0031, 0.0229], [0.0025, 0.0229], [0.0013, 0.0208]], { material: t.material('gold'), color: t.main('#dca93b'), role: 'main' }), ...[45, 135, 225, 315].map((a, i) => pipe(`Claw ${i + 1}`, [polar(0.0014, a, 0.02), polar(0.003, a, 0.0228), polar(0.0032, a, 0.0241)], 0.00036, { material: t.material('gold'), color: t.main('#dca93b'), role: 'main' })), plate('Diamond Crown', circle(0.0034, 8), 0.0012, { taper: 0.6, location: [0, 0, 0.0245], material: 'glass', color: t.second('#dff3ff'), roughness: 0, role: 'accent', round: 0 }), plate('Diamond', circle(0.0034, 8), 0.0034, { taper: 0.05, rotation: [180, 0, 0], location: [0, 0, 0.0222], material: 'glass', color: t.second('#dff3ff'), roughness: 0, role: 'accent', round: 0 })]
  },
  diamond: {
    ar: 'ألماسة', words: 'ألماسة|الماسة|ألماس|الماس|جوهرة|دايموند|diamond|gem', look: 'Diamond (gemstone)',
    parts: (t) => [plate('Crown', circle(0.5, 8), 0.2, { taper: 0.58, location: [0, 0, 0.72], material: t.material('glass'), color: t.main('#8fd8ff'), roughness: 0, role: 'main', round: 0.004 }), plate('Girdle', circle(0.503, 8), 0.025, { location: [0, 0, 0.612], material: t.material('glass'), color: t.main('#8fd8ff'), roughness: 0, role: 'main', round: 0.003 }), plate('Pavilion', circle(0.5, 8), 0.6, { taper: 0.015, rotation: [180, 0, 0], location: [0, 0, 0.3], material: t.material('glass'), color: t.main('#8fd8ff'), roughness: 0, role: 'main', round: 0.003 })]
  },
  gift: {
    ar: 'هدية', words: 'هدية|هديه|علبة هدية|صندوق هدية|gift|gift box|present', look: 'Gift wrapping',
    parts: (t) => {
      const ribbon = { color: t.second('#f4c542'), roughness: 0.25, role: 'accent' } as const
      const loop = (a: number, s: number): Vec3[] => ([[0, 0], [0.035, 0.035], [0.085, 0.05], [0.115, 0.022], [0.085, -0.002], [0.035, 0.002]] as const).map(([r, z]) => polar(r * s, a, 0.262 + z * s))
      return [box('Box', [0.26, 0.26, 0.2], [0, 0, 0.1], { color: t.main('#c4262e'), roughness: 0.35, role: 'main', round: 0.004 }), box('Lid', [0.28, 0.28, 0.06], [0, 0, 0.23], { color: t.main('#c4262e'), roughness: 0.35, role: 'main', round: 0.005 }), box('Ribbon', [0.045, 0.264, 0.2], [0, 0, 0.1], ribbon), box('Ribbon 2', [0.264, 0.045, 0.2], [0, 0, 0.1], ribbon), box('Lid Ribbon', [0.045, 0.285, 0.063], [0, 0, 0.231], ribbon), box('Lid Ribbon 2', [0.285, 0.045, 0.063], [0, 0, 0.231], ribbon), ...[20, 110, 200, 290].map((a, i) => pipe(`Bow ${i + 1}`, loop(a, 1), [0.008, 0.016, 0.02, 0.018, 0.016, 0.008], { flat: 0.16, ...ribbon })), ...[65, 245].map((a, i) => pipe(`Small Bow ${i + 1}`, loop(a, 0.75), [0.007, 0.013, 0.016, 0.014, 0.012, 0.007], { flat: 0.16, ...ribbon })), ball('Knot', [0.045, 0.045, 0.032], [0, 0, 0.272], ribbon)]
    }
  },
  balloon: { ar: 'بالون', words: 'بالون|بالونة|بالونات|balloon|balloons', look: 'Balloon', parts: (t) => ([[0, 0, 1.55, t.main('#d8242f'), 'main'], [-0.27, 0.08, 1.35, t.second('#2a7de0'), 'accent'], [0.27, 0.05, 1.38, t.accent('#f5bd1f'), 'detail']] as const).flatMap(([x, y, z, color, role], i) => [turned(`Balloon ${i + 1}`, [[0.004, -0.2], [0.03, -0.17], [0.1, -0.075], [0.143, 0.035], [0.125, 0.125], [0.07, 0.175], [0.001, 0.19]], { smooth: true, location: [x, y, z], color, roughness: 0.08, role }), turned(`Knot ${i + 1}`, [[0.016, -0.222], [0.005, -0.2], [0.001, -0.196]], { location: [x, y, z], color, roughness: 0.2, role }), pipe(`String ${i + 1}`, [[x, y, z - 0.215], [x * 0.75 + 0.02, y, z * 0.62], [x * 0.3 - 0.01, 0, z * 0.32], [0, 0, 0.02]], 0.0018, { color: '#e8e8e8', role: 'detail' })]) },
  pencil: {
    ar: 'قلم رصاص', words: 'قلم|قلم رصاص|قلم رصاص|pencil|pen', look: 'Pencil',
    parts: (t) => [plate('Body', circle(0.004, 6), 0.15, { rotation: ACROSS, location: [0.01, 0, 0.0036], color: t.main('#f2b418'), roughness: 0.3, role: 'main', round: 0.0006 }), plate('Cone', circle(0.0039, 24), 0.019, { taper: 0.22, rotation: [0, -90, 0], location: [-0.0744, 0, 0.0036], material: 'wood', color: '#dcb27c', role: 'detail', round: 0 }), plate('Lead', circle(0.00095, 16), 0.0048, { taper: 0.1, rotation: [0, -90, 0], location: [-0.0862, 0, 0.0036], color: '#2a2b2d', roughness: 0.35, role: 'detail', round: 0 }), rod('Ferrule', 0.0082, 0.013, [0.0915, 0, 0.0036], { rotation: ACROSS, material: 'metal', color: '#c9cdd1', role: 'detail' }), ...[0.0875, 0.0945].map((x, i) => ring(`Groove ${i + 1}`, [0.0088, 0.0088, 0.001], [x, 0, 0.0036], { rotation: ACROSS, material: 'metal', color: '#9aa0a6', role: 'detail' })), rod('Eraser', 0.0074, 0.011, [0.1025, 0, 0.0036], { rotation: ACROSS, color: t.second('#e98a96'), roughness: 0.8, role: 'accent', round: 0.0018 })]
  },
  traffic_light: {
    ar: 'إشارة مرور', words: 'إشارة مرور|اشارة ضوئية|إشارة ضوئية|اشارة|traffic light', look: 'Traffic light',
    parts: (t) => [turned('Foot', [[0.001, 0], [0.22, 0], [0.22, 0.05], [0.09, 0.09], [0.001, 0.09]], { color: '#2b2e31', role: 'detail' }), rod('Pole', 0.11, 2.5, [0, 0, 1.3], { material: 'metal', color: '#5b6167', role: 'detail' }), box('Housing', [0.36, 0.26, 1.02], [0, -0.02, 3], { color: t.main('#1f2b22'), roughness: 0.4, role: 'main', round: 0.05 }), box('Back Plate', [0.5, 0.03, 1.18], [0, 0.11, 3], { color: '#141617', role: 'detail', round: 0.013 }), ...(['#ff2a1c', '#ffb21c', '#27e06a'] as const).flatMap((color, i) => [ball(`Lamp ${i + 1}`, [0.235, 0.13, 0.235], [0, -0.145, 3.31 - i * 0.31], { color, material: 'emission', role: 'detail' }), turned(`Hood ${i + 1}`, [[0.126, 0], [0.13, 0.085]], { wall: 0.006, location: [0, -0.135, 3.31 - i * 0.31], rotation: ALONG, color: t.main('#1f2b22'), role: 'main' })])]
  },
  traffic_cone: { ar: 'مخروط مرور', words: 'مخروط مرور|قمع مرور|كون مرور|traffic cone', look: 'Traffic cone', parts: (t) => [box('Base', [0.4, 0.4, 0.035], [0, 0, 0.0175], { color: '#1e1f21', roughness: 0.8, role: 'detail', round: 0.012 }), turned('Cone', [[0.135, 0.035], [0.128, 0.05], [0.03, 0.68], [0.024, 0.7]], { wall: 0.006, color: t.main('#f0590f'), roughness: 0.45, role: 'main' }), ...[[0.28, 0.4], [0.47, 0.55]].map(([a, b], i) => band(`Band ${i + 1}`, [[0.1295 - (a! - 0.05) * 0.1556, a!], [0.1295 - (b! - 0.05) * 0.1556, b!]], { wall: 0.003, color: t.second('#f8f8f6'), roughness: 0.25, role: 'accent', round: 0 }))] },
  dumbbell: { ar: 'دمبل', words: 'دمبل|دمبلز|أثقال|اثقال|حديد رياضة|dumbbell|weights', look: 'Dumbbell', parts: (t) => [pipe('Grip', [[-0.075, 0, 0.055], [0, 0, 0.055], [0.075, 0, 0.055]], [0.0135, 0.0165, 0.0135], { material: 'metal', color: STEEL, role: 'detail' }), plate('Head', circle(0.058, 6), 0.075, { rotation: ACROSS, location: [0.108, 0, 0.0505], color: t.main('#24272a'), roughness: 0.6, role: 'main', round: 0.01, mirror: true }), rod('Cap', 0.07, 0.006, [0.1455, 0, 0.0505], { rotation: ACROSS, material: 'metal', color: t.second('#c9352b'), role: 'accent', mirror: true })] },
  bell: { ar: 'جرس', words: 'جرس|جرس ذهبي|bell', look: 'Bell', parts: (t) => [turned('Bell', [[0.078, 0], [0.08, 0.004], [0.066, 0.022], [0.054, 0.06], [0.047, 0.095], [0.033, 0.115], [0.001, 0.12]], { smooth: true, material: t.material('gold'), color: t.main('#d9a338'), role: 'main' }), band('Inner Rim', [[0.07, -0.001], [0.079, -0.001], [0.079, 0.003], [0.07, 0.003], [0.07, -0.001]], { material: 'gold', role: 'detail' }), ...[0.018, 0.088].map((z, i) => ring(`Line ${i + 1}`, [i ? 0.102 : 0.143, i ? 0.102 : 0.143, 0.004], [0, 0, z], { material: 'gold', role: 'detail' })), ball('Clapper', 0.026, [0, 0, 0.004], { material: 'metal', color: '#5d5247', role: 'detail' }), turned('Neck', [[0.012, 0.118], [0.01, 0.125], [0.001, 0.13]], { material: 'gold', role: 'detail' }), ring('Loop', [0.036, 0.036, 0.009], [0, 0, 0.14], { rotation: ALONG, material: t.material('gold'), color: t.main('#d9a338'), role: 'main' })] },
  gear: {
    ar: 'مسنن', words: 'مسنن|مسننات|ترس|تروس|جير|gear|cog', look: 'Gear',
    parts: (t) => { const n = 16, r = 0.5; const outline = Array.from({ length: n }, (_, i) => { const a = (i * 2 * Math.PI) / n, w = Math.PI / n; return ([[r * 0.84, -0.92], [r, -0.42], [r, 0.42], [r * 0.84, 0.92]] as const).map(([d, k]) => [d * Math.cos(a + k * w), d * Math.sin(a + k * w)] as [number, number]) }).flat(); const metal = { material: t.material('metal'), color: t.main('#9aa1a8'), role: 'main' } as const; return [plate('Gear', outline, 0.14, { rotation: UPRIGHT, location: [0, 0, 0.5], round: 0.008, ...metal }), ...[-1, 1].map((s, i) => band(`Recess ${i + 1}`, [[0.15, -0.002], [0.36, -0.002], [0.36, 0.002], [0.15, 0.002], [0.15, -0.002]], { location: [0, s * 0.071, 0.5], rotation: ALONG, material: 'metal', color: '#6b7178', role: 'detail' })), rod('Hub', 0.28, 0.22, [0, 0, 0.5], { rotation: ALONG, ...metal }), rod('Axle', 0.13, 0.26, [0, 0, 0.5], { rotation: ALONG, material: 'metal', color: '#2f3337', role: 'detail' }), ...Array.from({ length: 6 }, (_, i) => rod(`Bolt ${i + 1}`, 0.055, 0.17, [0.25 * Math.cos(i * 60 * up), 0, 0.5 + 0.25 * Math.sin(i * 60 * up)], { rotation: ALONG, material: 'metal', color: '#d0d4d8', role: 'detail' }))] }
  },
  heart: { ar: 'قلب', words: 'قلب|قلب أحمر|هارت|heart', look: 'Heart symbol', parts: (t) => [plate('Heart', Array.from({ length: 36 }, (_, i) => { const a = (i * Math.PI) / 18; return [0.031 * 16 * Math.sin(a) ** 3, 0.031 * (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))] as [number, number] }), 0.46, { smooth: true, puff: true, rotation: UPRIGHT, location: [0, 0, 0.55], color: t.main('#d3122e'), material: t.material('plastic'), roughness: 0.08, role: 'main' })] },
  star: { ar: 'نجمة', words: 'نجمة|نجمه|نجوم|star', look: 'Star polygon', parts: (t) => [plate('Star', star(0.5, 0.235), 0.16, { rotation: UPRIGHT, location: [0, 0, 0.42], material: t.material('gold'), color: t.main('#f2b91f'), role: 'main', round: 0.035 })] },
  speaker: { ar: 'مكبر صوت', words: 'سبيكر|سماعة كبيرة|مكبر صوت|مكبر الصوت|speaker|loudspeaker', look: 'Loudspeaker', parts: (t) => [box('Cabinet', [0.24, 0.26, 0.4], [0, 0, 0.215], { material: t.material('wood'), color: t.main('#4a2d1a'), role: 'main', round: 0.008 }), box('Front', [0.222, 0.012, 0.382], [0, -0.128, 0.215], { color: '#17181a', roughness: 0.6, role: 'detail', round: 0.005 }), ...([[0.145, 0.19], [0.317, 0.085]] as const).flatMap(([z, d], i) => [band(`Ring ${i + 1}`, [[d * 0.46, 0], [d * 0.56, 0], [d * 0.56, 0.008], [d * 0.48, 0.01], [d * 0.46, 0]], { location: [0, -0.131, z], rotation: ALONG, material: 'metal', color: STEEL, role: 'detail' }), turned(`Membrane ${i + 1}`, [[0.001, -0.018], [d * 0.16, -0.016], [d * 0.4, 0.003], [d * 0.47, 0.004]], { location: [0, -0.136, z], rotation: ALONG, color: t.second('#c9a227'), roughness: 0.5, role: 'accent' }), ball(`Centre ${i + 1}`, [d * 0.3, d * 0.16, d * 0.3], [0, -0.13, z], { color: '#0d0e0f', roughness: 0.2, role: 'detail' })]), rod('Foot', 0.035, 0.015, [0.09, -0.09, 0.0075], { ...RUBBER, role: 'detail', mirror: true }), rod('Foot 2', 0.035, 0.015, [0.09, 0.09, 0.0075], { ...RUBBER, role: 'detail', mirror: true })] },
  headphones: {
    ar: 'سماعات', words: 'سماعات|سماعة|سماعه|هيدفون|هيدسيت|headphones|headset', look: 'Headphones',
    parts: (t) => [pipe('Band', [[-0.082, 0, 0.085], [-0.08, 0, 0.13], [-0.05, 0, 0.178], [0, 0, 0.195], [0.05, 0, 0.178], [0.08, 0, 0.13], [0.082, 0, 0.085]], [0.0045, 0.006, 0.0085, 0.0095, 0.0085, 0.006, 0.0045], { flat: 1.5, color: t.main('#26292d'), material: t.material('plastic'), roughness: 0.35, role: 'main' }), pipe('Padding', [[-0.045, 0, 0.17], [0, 0, 0.185], [0.045, 0, 0.17]], [0.007, 0.0095, 0.007], { flat: 1.8, material: 'leather', color: '#1a1b1d', role: 'detail' }), rod('Cup', 0.075, 0.026, [0.085, 0, 0.055], { rotation: ACROSS, color: t.main('#26292d'), material: t.material('plastic'), roughness: 0.3, role: 'main', round: 0.01, mirror: true }), rod('Cup Plate', 0.052, 0.004, [0.0995, 0, 0.055], { rotation: ACROSS, material: 'metal', color: t.second('#d0a545'), role: 'accent', mirror: true }), ring('Cushion', [0.08, 0.08, 0.026], [0.066, 0, 0.055], { rotation: ACROSS, material: 'leather', color: '#1a1b1d', role: 'detail', mirror: true }), box('Yoke', [0.008, 0.02, 0.045], [0.084, 0, 0.097], { material: 'metal', color: t.second('#d0a545'), role: 'accent', mirror: true })]
  },
  roblox_logo: { ar: 'شعار روبلوكس', words: 'شعار روبلوكس|لوغو روبلوكس|لوجو روبلوكس|شعار روبلكس|roblox logo', look: 'Roblox', parts: (t) => { const bar = (name: string, size: Vec3, x: number, z: number): Part => box(name, size, [x * Math.cos(15 * up) + z * Math.sin(15 * up), 0, 0.64 - x * Math.sin(15 * up) + z * Math.cos(15 * up)], { rotation: [0, 15, 0], color: t.main('#16181b'), material: t.material('plastic'), roughness: 0.2, role: 'main', round: 0.012 }); return [bar('Left', [0.39, 0.26, 1], -0.305, 0), bar('Right', [0.39, 0.26, 1], 0.305, 0), bar('Top', [0.24, 0.26, 0.39], 0, 0.305), bar('Bottom', [0.24, 0.26, 0.39], 0, -0.305)] } }
}

export type ThingName = string
export const THING_NAMES = Object.keys(THINGS_BUILT) as [string, ...string[]]

export function buildThing(name: string, wish: { color?: string; second?: string; accent?: string; material?: Material } = {}): Part[] {
  return THINGS_BUILT[name]!.parts({ main: (u) => wish.color ?? u, second: (u) => wish.second ?? u, accent: (u) => wish.accent ?? u, material: (u) => wish.material ?? u })
}
