import {
  color,
  restoreMaterial,
  filterMaterialMask,
  type MaterialGraphFile,
  type MaterialTile,
} from '@everlight/rendering/material'

type Call = MaterialGraphFile['source']['program']['compose'][number]
export type SurfaceId =
  | 'brick'
  | 'stone'
  | 'wood'
  | 'steel'
  | 'marble'
  | 'brass'
  | 'stucco'
  | 'fabric'
  | 'soil'
  | 'clay'
  | 'bark'
  | 'leaf'
  | 'fruit'
  | 'iron'
  | 'glass'
  | 'light'
type Spec = { title: string; source: MaterialGraphFile; extent: number; focus: string }

export const resolution: Record<SurfaceId, number> = {
  brick: 768,
  stone: 512,
  wood: 512,
  steel: 512,
  marble: 384,
  brass: 384,
  stucco: 512,
  fabric: 384,
  soil: 384,
  clay: 320,
  bark: 320,
  leaf: 256,
  fruit: 256,
  iron: 256,
  glass: 256,
  light: 192,
}

const ref = (ref: string, port = 'value') => ({ ref, port })
const rgb = (hex: string) => [...color.hex(hex).literals!]
const call = (as: string, kind: string, options: Call['options']): Call => ({
  use: kind + '@1',
  options: { as, ...options },
})

// The same editable surface modifier drives every material in this courtyard.
function finish(
  id: string,
  title: string,
  extent: number,
  focus: string,
  porosity: number,
  body: Call[],
): Spec {
  const wet = call('wet', 'wet', {
    from: ref(String(body.at(-1)!.options.as)),
    input: 'weather.rain',
    amount: 0.5,
    residual: 0,
    porosity,
  })
  return {
    title,
    extent,
    focus,
    source: {
      kind: 'material.graph',
      version: 1,
      finish: 'material',
      definitions: [],
      source: {
        kind: 'rendering.source',
        version: 1,
        id,
        bindings: [],
        program: {
          version: 1,
          compose: [
            { use: 'room@1', options: {} },
            {
              use: 'finish@1',
              options: {
                id: 'material',
                body: { version: 1, compose: [...body, wet] },
                out: ref('wet'),
              },
            },
          ],
        },
      },
    },
  }
}

function mineral(seed: number, dark: string, light: string, depthM: number): Call[] {
  return [
    call('clouds', 'noise', { sizeM: 0.21, seed, octaves: 6, gain: 0.58 }),
    call('grain', 'noise', { sizeM: 0.008, seed: seed + 1, octaves: 3 }),
    call('quartz', 'combine', { op: 'multiply', left: ref('grain'), right: 0.6 }),
    call('scatter', 'combine', { op: 'add', left: ref('clouds'), right: ref('quartz') }),
    call('tone', 'remap', { from: ref('scatter'), source: [-0.7, 0.7], target: [0, 1] }),
    call('pigment', 'pigment', { mask: ref('tone'), dark: rgb(dark), light: rgb(light) }),
    call('polish', 'remap', { from: ref('tone'), source: [0, 1], target: [0.97, 0.62] }),
    call('slab', 'surface', {
      color: ref('pigment'),
      roughness: ref('polish'),
      relief: ref('tone'),
      depthM,
    }),
  ]
}

// All of these finishes expose the same pigment ramp and roughness range to
// the canvas. Specifying a scale stretches the grain in material coordinates.
function mottled(
  seed: number,
  sizeM: number,
  dark: string,
  light: string,
  roughness: [number, number],
  depthM: number,
  scale?: [number, number],
  metallic = 0,
): Call[] {
  return [
    ...(scale ? [call('grainDirection', 'transform', { scale, angle: 0, offsetM: [0, 0] })] : []),
    call('flecks', 'noise', {
      seed,
      sizeM,
      octaves: 5,
      gain: 0.58,
      ...(scale ? { at: ref('grainDirection') } : {}),
    }),
    call('tone', 'remap', { from: ref('flecks'), source: [-0.67, 0.67], target: [0, 1] }),
    call('pigment', 'pigment', { dark: rgb(dark), light: rgb(light), mask: ref('tone') }),
    call('sheen', 'remap', { from: ref('tone'), source: [0, 1], target: roughness }),
    call('base', 'surface', {
      color: ref('pigment'),
      roughness: ref('sheen'),
      metallic,
      relief: ref('tone'),
      depthM,
    }),
  ]
}

// The baked XY coupon is read top row first. The petiole at mesh UV (0.5,0)
// therefore starts at y = 1 of the editable paint mask. Each vein is a stroke.
function leafVeins() {
  const laterals = [0.89, 0.785, 0.66, 0.55, 0.446, 0.35, 0.254, 0.17].flatMap((row, i) =>
    [-1, 1].map((side) => {
      const y = row + side * (i % 2 === 0 ? 0.009 : -0.013)
      const span = side * Math.sin(row * Math.PI) ** 0.57
      const rise = 0.18 * Math.min(1, row * 3.3)
      return {
        points: [
          [0.5, y],
          [0.5 + span * 0.16, y - rise * 0.39],
          [0.5 + span * 0.32, y - rise * 0.65],
          [0.5 + span * 0.47, y - rise],
        ],
        radius: 0.011,
        value: 0.51,
        hardness: 0.2,
        mode: 'max',
      }
    }),
  )
  return [
    ...laterals,
    {
      points: [
        [0.5, 1],
        [0.5, 0.43],
      ],
      radius: 0.023,
      value: 1,
      hardness: 0.18,
      mode: 'max',
    },
    {
      points: [
        [0.5, 0.43],
        [0.5, 0],
      ],
      radius: 0.014,
      value: 0.86,
      hardness: 0.28,
      mode: 'max',
    },
  ]
}

export const surfaces: Record<SurfaceId, Spec> = {
  // Exactly 6 bricks x 20 courses so the half-brick bond meets on repeat.
  brick: finish('brick', '적벽돌과 이끼', 1.62, 'blocks', 0.95, [
    call('blocks', 'brickPattern', {
      seed: 47,
      widthM: 0.27,
      heightM: 0.081,
      mortarM: 0.007,
      bevelM: 0.0045,
      chipM: 0.0028,
      shift: 0.5,
    }),
    call('grit', 'noise', { sizeM: 0.03, octaves: 5, gain: 0.71, seed: 31 }),
    call('dust', 'combine', { left: ref('grit'), op: 'multiply', right: 0.37 }),
    call('firing', 'combine', { left: ref('blocks', 'cellId'), op: 'add', right: ref('dust') }),
    call('kiln', 'remap', { from: ref('firing'), source: [-0.04, 1.05], target: [0, 1] }),
    call('clay', 'pigment', { mask: ref('kiln'), dark: rgb('#722e20'), light: rgb('#d67445') }),
    call('lime', 'mixColor', {
      dark: ref('clay'),
      light: rgb('#c7b28d'),
      mask: ref('blocks', 'mortar'),
    }),
    call('joints', 'remap', { from: ref('blocks', 'brick'), source: [0, 1], target: [0.38, 1] }),
    call('depth', 'remap', { from: ref('blocks', 'brick'), source: [0, 1], target: [0.1, 0.87] }),
    call('pits', 'combine', { left: ref('grit'), op: 'multiply', right: 0.15 }),
    call('relief', 'combine', { left: ref('depth'), op: 'add', right: ref('pits') }),
    call('wall', 'surface', {
      color: ref('lime'),
      roughness: 0.86,
      occlusion: ref('joints'),
      relief: ref('relief'),
      depthM: 0.01,
    }),
    call('cracks', 'crack', {
      from: ref('wall'),
      seed: 59,
      amount: 0.75,
      sizeM: 0.31,
      widthM: 0.003,
      depthM: 0.002,
    }),
    call('grooves', 'combine', {
      op: 'maximum',
      left: ref('blocks', 'mortar'),
      right: ref('cracks', 'mask'),
    }),
    call('growth', 'moss', {
      from: ref('cracks'),
      mask: ref('grooves'),
      seed: 71,
      amount: 0.94,
      sizeM: 0.22,
      color: '#5b6c2e',
      depthM: 0.0025,
    }),
  ]),
  stone: finish('stone', '청회색 판석', 1.21, 'pigment', 1, [
    ...mineral(8, '#434a51', '#a7acae', 0.0036),
    call('aggregate', 'aggregate', {
      from: ref('slab'),
      sizeM: 0.009,
      seed: 27,
      amount: 0.42,
      depthM: 0.0006,
      color: '#b4afa7',
    }),
    call('chips', 'crack', {
      from: ref('aggregate'),
      seed: 142,
      sizeM: 0.46,
      amount: 0.52,
      widthM: 0.0036,
      depthM: 0.002,
      color: '#25262b',
    }),
  ]),
  wood: finish('wood', '참나무', 0.86, 'oak', 0.88, [
    call('oak', 'wood', { seed: 22 }),
    ...mottled(305, 0.016, '#79644f', '#ad9575', [0.72, 0.57], 0.00032, [0.09, 1]),
    call('weathered', 'coat', { base: ref('oak'), top: ref('base'), share: 0.72, follow: 0 }),
    call('knots', 'knot', {
      from: ref('weathered'),
      seed: 78,
      amount: 0.3,
      sizeM: 0.29,
      color: '#5d4937',
    }),
    call('sawn', 'woodFiber', {
      from: ref('knots'),
      sizeM: 0.0075,
      seed: 37,
      amount: 0.44,
      color: '#7d634b',
      roughness: 0.59,
      depthM: 0.00032,
    }),
    call('oil', 'tone', { from: ref('sawn'), gain: 0.98 }),
  ]),
  steel: finish('steel', '녹슨 청록 도장 강판', 1.3, 'paint', 0.68, [
    call('paint', 'surface', { color: rgb('#23736b'), roughness: 0.48, metallic: 0.2 }),
    call('fading', 'weathering', {
      from: ref('paint'),
      color: '#609887',
      sizeM: 0.092,
      amount: 0.72,
      seed: 14,
      roughness: 0.61,
    }),
    call('wear', 'spall', { amount: 0.61, seed: 63 }),
    call('metal', 'rust', { seed: 27 }),
    call('peel', 'coat', { base: ref('fading'), top: ref('metal'), share: ref('wear') }),
  ]),
  marble: finish('marble', '상아색 대리석', 1.42, 'veins', 0.38, [
    call('veins', 'marble', { seed: 45 }),
  ]),
  brass: finish('brass', '무광 황동', 0.31, 'alloy', 0.22, [
    call('alloy', 'surface', { color: rgb('#d8a156'), roughness: 0.51, metallic: 0.95 }),
    call('grain', 'brushing', {
      from: ref('alloy'),
      seed: 41,
      sizeM: 0.002,
      amount: 0.79,
      color: '#f3cf82',
      roughness: 0.28,
    }),
  ]),
  stucco: finish('stucco', '회반죽', 1.14, 'pigment', 0.98, [
    ...mineral(73, '#b48350', '#ffe7b6', 0.0026),
    call('flecks', 'grain', {
      from: ref('slab'),
      seed: 19,
      amount: 0.66,
      sizeM: 0.007,
      depthM: 0.001,
      color: '#ffedc2',
    }),
  ]),
  fabric: finish('fabric', '아마포', 0.24, 'threads', 0.94, [
    call('threads', 'weavePattern', { seed: 35, sizeM: 0.00375, lift: 0.3 }),
    call('linen', 'pigment', {
      dark: rgb('#cfba96'),
      light: rgb('#fff6df'),
      mask: ref('threads', 'over'),
    }),
    call('cloth', 'surface', {
      color: ref('linen'),
      roughness: 0.91,
      relief: ref('threads', 'relief'),
      depthM: 0.00053,
    }),
  ]),
  soil: finish('soil', '황토와 잔돌', 0.9, 'pigment', 1, [
    ...mineral(561, '#473126', '#967047', 0.0064),
    call('gravel', 'aggregate', {
      from: ref('slab'),
      seed: 803,
      sizeM: 0.023,
      amount: 0.48,
      color: '#af9571',
      roughness: 0.83,
      depthM: 0.0037,
    }),
    call('loam', 'grain', {
      from: ref('gravel'),
      seed: 41,
      sizeM: 0.008,
      amount: 0.83,
      color: '#453222',
      roughness: 0.98,
      depthM: 0.0011,
    }),
  ]),
  clay: finish('clay', '테라코타', 0.52, 'pigment', 0.87, [
    ...mottled(814, 0.048, '#99482a', '#b96641', [0.87, 0.73], 0.00049, [0.61, 1.45]),
    call('wheel', 'strata', {
      from: ref('base'),
      seed: 45,
      sizeM: 0.012,
      amount: 0.36,
      color: '#c67e57',
      roughness: 0.72,
      depthM: 0.00036,
    }),
    call('pores', 'pore', {
      from: ref('wheel'),
      seed: 54,
      sizeM: 0.005,
      amount: 0.36,
      roughness: 0.89,
      depthM: 0.00018,
      color: '#814224',
    }),
  ]),
  bark: finish('bark', '나무껍질과 줄기', 0.48, 'pigment', 0.93, [
    ...mottled(891, 0.016, '#392c24', '#897663', [0.93, 0.72], 0.0024, [1, 0.135]),
    call('ridges', 'bark', {
      from: ref('base'),
      seed: 93,
      sizeM: 0.027,
      color: '#918172',
      roughness: 0.84,
      depthM: 0.0025,
      amount: 0.53,
    }),
    call('splits', 'bark', {
      from: ref('ridges'),
      seed: 52,
      sizeM: 0.01,
      color: '#554335',
      roughness: 0.94,
      depthM: 0.0009,
      amount: 0.38,
    }),
  ]),
  leaf: finish('leaf', '잎맥과 잎 표면', 0.16, 'pigment', 0.44, [
    call('flecks', 'noise', { seed: 56, sizeM: 0.041, octaves: 6, gain: 0.59 }),
    call('tone', 'remap', { from: ref('flecks'), source: [-0.68, 0.68], target: [0, 1] }),
    call('pigment', 'pigment', { dark: rgb('#193b29'), light: rgb('#607e41'), mask: ref('tone') }),
    call('veins', 'imageMask', { width: 64, height: 64, strokes: leafVeins(), extentM: [0.16, 0.16] }),
    call('rib', 'mixColor', { dark: ref('pigment'), light: rgb('#91a362'), mask: ref('veins') }),
    call('bloom', 'remap', { from: ref('tone'), source: [0, 1], target: [0.54, 0.36] }),
    call('cuticle', 'surface', {
      color: ref('rib'),
      roughness: ref('bloom'),
      relief: ref('veins'),
      depthM: 0.00031,
    }),
  ]),
  fruit: finish('fruit', '귤껍질', 0.18, 'pigment', 0.49, [
    ...mottled(911, 0.014, '#db6414', '#f7961d', [0.51, 0.36], 0.00023),
    call('pores', 'pore', {
      from: ref('base'),
      seed: 83,
      sizeM: 0.0026,
      amount: 0.44,
      color: '#bd5311',
      roughness: 0.57,
      depthM: 0.00016,
    }),
  ]),
  iron: finish('iron', '검게 벼린 철', 0.42, 'pigment', 0.37, [
    ...mottled(347, 0.033, '#252528', '#4b4842', [0.64, 0.4], 0.00043, undefined, 0.8),
    call('patina', 'oxidation', {
      from: ref('base'),
      seed: 68,
      amount: 0.32,
      sizeM: 0.047,
      color: '#624331',
      roughness: 0.69,
    }),
  ]),
  glass: finish('glass', '청록빛 창유리', 0.65, 'pigment', 0.27, [
    ...mottled(236, 0.15, '#21363d', '#283e42', [0.23, 0.16], 0.00005, [1, 0.15], 0.38),
  ]),
  light: finish('light', '호박빛 등갓', 0.24, 'pigment', 0.28, [
    ...mottled(408, 0.043, '#de8f44', '#ffe7a0', [0.49, 0.36], 0.00012),
  ]),
}
// Secondary finishes are ordinary editable material graphs. The footprint of
// each application lives on the part, independently of this repeating grain.
export const coatSize = 128
export const coatExtent = 0.32
function deposit(id: string, title: string, porosity: number, ...args: Parameters<typeof mottled>) {
  return finish(id, title, coatExtent, 'pigment', porosity, mottled(...args))
}
export const coats = {
  burnish: finish('burnish', '손때로 닳은 황동', coatExtent, 'pigment', 0.14, [
    ...mottled(97, 0.013, '#e9b662', '#fff0ba', [0.24, 0.13], 0.00004, [0.13, 1], 0.97),
    call('rub', 'brushing', {
      from: ref('base'),
      seed: 65,
      sizeM: 0.003,
      amount: 0.38,
      color: '#ffe3a2',
      roughness: 0.18,
    }),
  ]),
  patina: deposit(
    'patina',
    '황동 녹청',
    0.52,
    151,
    0.034,
    '#172a24',
    '#498375',
    [0.79, 0.55],
    0.00039,
    [1, 0.63],
    0.46,
  ),
  oxide: finish('oxide', '철의 붉은 녹', coatExtent, 'pigment', 0.74, [
    ...mottled(86, 0.028, '#391e14', '#a55c32', [0.94, 0.67], 0.00092, [1, 0.72], 0.08),
    call('pitting', 'pore', {
      from: ref('base'),
      seed: 9,
      sizeM: 0.005,
      amount: 0.57,
      depthM: 0.00064,
      color: '#532a16',
      roughness: 0.91,
    }),
  ]),
  rub: deposit(
    'rub',
    '드러난 쇳결',
    0.19,
    84,
    0.014,
    '#494039',
    '#a39378',
    [0.43, 0.22],
    0.00013,
    [0.19, 1],
    0.87,
  ),
  soot: deposit('soot', '그을음', 0.74, 83, 0.045, '#261d1a', '#584434', [0.9, 0.72], 0.00022),
  chalk: deposit('chalk', '석회 자국', 0.87, 19, 0.019, '#b29370', '#f3deb9', [0.94, 0.76], 0.00038),
  silt: deposit('silt', '튀어 오른 흙', 0.95, 92, 0.035, '#372b1c', '#796047', [0.96, 0.71], 0.00067),
  moss: deposit('moss', '습한 이끼', 1, 58, 0.047, '#262c1b', '#778047', [0.92, 0.75], 0.00088),
  scuff: deposit(
    'scuff',
    '발길에 닳은 돌',
    0.38,
    51,
    0.03,
    '#585852',
    '#aca699',
    [0.54, 0.32],
    0.0002,
    [1, 0.45],
  ),
  fiber: deposit(
    'fiber',
    '일어난 나뭇결',
    0.79,
    35,
    0.018,
    '#8c613c',
    '#e6c692',
    [0.92, 0.67],
    0.00046,
    [0.12, 1],
  ),
  oil: deposit(
    'oil',
    '손에 길든 목재',
    0.42,
    33,
    0.025,
    '#473022',
    '#a4774b',
    [0.5, 0.29],
    0.00017,
    [0.15, 1],
  ),
  haze: deposit(
    'haze',
    '마른 빗물 자국',
    0.45,
    206,
    0.014,
    '#655e4d',
    '#aca996',
    [0.71, 0.42],
    0.00013,
    [1, 0.12],
  ),
  sun: deposit(
    'sun',
    '볕에 바랜 섬유',
    0.83,
    209,
    0.012,
    '#bf9c72',
    '#ffeed2',
    [0.95, 0.79],
    0.00035,
    [0.4, 1],
  ),
  tip: deposit('tip', '마른 잎끝', 0.91, 915, 0.021, '#5b5421', '#b0a154', [0.78, 0.59], 0.00009),
  blush: deposit(
    'blush',
    '햇볕에 익은 껍질',
    0.55,
    916,
    0.012,
    '#bc4811',
    '#ffbe31',
    [0.61, 0.4],
    0.0002,
  ),
  loam: deposit('loam', '다져진 흙', 0.88, 55, 0.034, '#291c14', '#604428', [0.85, 0.59], 0.00074),
}
export type CoatId = keyof typeof coats
export type FinishId = SurfaceId | CoatId
export const coatIds = Object.keys(coats) as CoatId[]
export const finishes = { ...surfaces, ...coats }
export function sizeOf(id: FinishId) {
  return Object.hasOwn(coats, id) ? coatSize : resolution[id as SurfaceId]
}

const byte = (v: number) => Math.round(255 * Math.min(1, Math.max(0, v)))
const srgb = (v: number) => byte(v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)

// Crossfade the borders of non-periodic noise and cell IDs without softening
// the middle of the tile. Use the same edge weights for all packed channels.
function joinEdges(data: Uint8Array, width: number, height: number) {
  const radius = Math.max(1, Math.round(Math.min(width, height) * 0.045))
  const values = new Float32Array(width * height)
  for (let channel = 0; channel < 4; channel++) {
    for (let i = 0; i < values.length; i++) values[i] = data[4 * i + channel] / 255
    const tiled = filterMaterialMask(width, height, values, [{ kind: 'seamless', width: radius }])
    for (let i = 0; i < values.length; i++) data[4 * i + channel] = byte(tiled[i])
  }
}

/** Pack RGB albedo with baked AO and unmodified alpha roughness. Physical channels are
 * tangent-space normal X/Y, metallic and height relative to the local material depth. */
export function packTile(tile: MaterialTile, repeat = true) {
  const count = tile.width * tile.height
  const color = new Uint8Array(count * 4),
    physical = new Uint8Array(count * 4)
  for (let i = 0; i < count; i++) {
    const v = restoreMaterial(tile, i),
      j = i * 4
    for (let k = 0; k < 3; k++) color[j + k] = srgb(v.color[k] * v.occlusion)
    color[j + 3] = byte(v.roughness)
    physical[j] = byte(0.5 + v.normal[0] * 0.5)
    physical[j + 1] = byte(0.5 + v.normal[1] * 0.5)
    physical[j + 2] = byte(v.metallic)
    physical[j + 3] = byte(v.relief)
  }
  if (repeat && tile.width > 1 && tile.height > 1) {
    joinEdges(color, tile.width, tile.height)
    joinEdges(physical, tile.width, tile.height)
  }
  return { color, physical }
}
