import * as modeling from 'everlight-engine/modeling'
import * as progressive from 'everlight-engine/progressive'

import * as animation from 'everlight-engine/animation'
import * as operation from 'everlight-engine/operation'
import { z } from 'zod'

// Rest placement of the head, shared by its procedural shape and coat.
export const headYaw = -0.53
export const pollZ = -0.53

// Body and legs
export const body = [
  modeling.group(
    'barrel',
    '둥근 가슴과 엉덩이',
    modeling.sweep(
      'coat',
      'z',
      [
        [0, 899, -465, 0.1, 0.1],
        [0, 890, -448, 76, 104],
        [0, 896, -388, 162, 198],
        [0, 902, -283, 221, 266],
        [0, 885, -153, 244, 282],
        [0, 854, 4, 250, 274],
        [0, 842, 134, 238, 251],
        [0, 848, 256, 226, 242],
        [0, 849, 365, 187, 218],
        [0, 850, 428, 124, 160],
        [0, 856, 462, 59, 86],
        [0, 860, 472, 0.1, 0.1],
      ],
      60,
      6,
    ),
  ),
]

// Ankles taper into the dark cloven hooves. Hocks point back and the knees point forward.
function pair(front: boolean) {
  return modeling.mirrors((side) => {
    const x = side * (front ? 133 : 135)
    const z = front ? -263 : 261
    const foot = z + (front ? side * 58 - 28 : side * 49 + 34)
    const shin = (u: number) => foot + (z - foot) * u
    const upper = front
      ? ([
          [x, 468, z - 18, 56, 60],
          [x, 540, z - 9, 59, 66],
          [x, 676, z + 6, 79, 96],
          [x * 0.91, 807, z + 7, 108, 134],
          [x * 0.8, 912, z + 5, 108, 119],
          [x * 0.77, 1020, z, 54, 75],
          [x * 0.74, 1045, z, 0.15, 0.15],
        ] as const)
      : ([
          [x, 466, z + 57, 51, 52],
          [x, 548, z + 23, 54, 70],
          [x, 641, z - 12, 79, 108],
          [x * 0.96, 735, z - 6, 111, 138],
          [x * 0.88, 864, z + 5, 115, 144],
          [x * 0.79, 960, z, 97, 125],
          [x * 0.72, 1022, z, 40, 60],
          [x * 0.65, 1031, z, 0.15, 0.15],
        ] as const)
    const joint = front ? -21 : 58
    const limb = modeling.sweep(
      'coat',
      'y',
      [
        [x, 62, foot, 0.1, 0.1],
        [x, 78, foot, 48, 53],
        [x, 119, foot + 12, 52, 54],
        [x, 155, shin(0.21) + 10, 45, 44],
        [x, 303, shin(0.71) + joint * 0.52, 38, 40],
        [x, 382, z + joint, 50, 53],
        [x, 410, z + joint, 54, 57],
        ...upper.map(([x, y, z, w, d]): [number, number, number, number, number] => [x, y, z, w, d]),
      ],
      36,
    )
    const footZ = foot - 11
    const hoof = modeling.sweep(
      'hoof',
      'y',
      [
        [x, 0, footZ, 0.1, 0.1],
        [x, 1, footZ, 44, 63],
        [x, 7, footZ, 55, 74],
        [x, 19, footZ, 57, 74],
        [x, 59, foot - 2, 53, 60],
        [x, 78, foot, 46, 52],
        [x, 80, foot, 0.1, 0.1],
      ],
      32,
      3,
    )
    const split = modeling.tube(
      'line',
      [
        [x, 7, footZ - 74],
        [x, 19, footZ - 74],
        [x, 43, footZ - 62],
        [x, 62, footZ - 47],
      ],
      2.3,
    )
    return modeling.parts(limb, hoof, split)
  })
}
export const legs = [
  modeling.group('forelegs', '앞다리와 무릎', pair(true)),
  modeling.group('hindlegs', '뒷다리와 발굽', pair(false)),
]

// Neck, head, face and finishing details

// The withers stay still while the poll, face and mane follow the neck input.
const delta: modeling.ModelTerm = ['-', '$neckLength', 565]
const height = (y: number, fraction = 1) => modeling.add(y, modeling.multiply(delta, fraction))
const pt = (x: modeling.ModelTerm, y: number, z: number): modeling.ModelPoint => [x, height(y), z]
const anchor = { neckLength: 'length.mm' }
export const neck = [
  modeling.group(
    'withers',
    '어깨에서 이어지는 긴 목',
    modeling.sweep(
      'coat',
      'y',
      [
        [0, 787, -274, 0.1, 0.1],
        [0, 835, -289, 132, 129],
        [0, 908, -303, 180, 164],
        [0, 982, -306, 191, 165],
        [0, height(1062, 0.04), -317, 180, 168],
        [0, height(1141, 0.17), -347, 153, 154],
        [0, height(1260, 0.382), -399, 131, 137],
        [0, height(1390, 0.615), -449, 116, 122],
        [0, height(1512, 0.845), -491, 109, 113],
        [0, height(1594), -516, 110, 108],
        [0, height(1660), -532, 92, 85],
        [0, height(1702), -540, 0.1, 0.1],
      ],
      52,
      5,
    ),
    undefined,
    anchor,
  ),
]

const skull = modeling.sweep(
  'honey',
  'z',
  [
    [0, height(1596), -847, 0.1, 0.1],
    [0, height(1604), -817, 81, 67],
    [0, height(1615), -772, 109, 90],
    [0, height(1646), -728, 139, 116],
    [0, height(1668), -678, 174, 151],
    [0, height(1684), -615, 187, 168],
    [0, height(1689), -546, 179, 164],
    [0, height(1694), -491, 152, 143],
    [0, height(1690), -441, 102, 102],
    [0, height(1684), -416, 56, 58],
    [0, height(1681), -408, 0.1, 0.1],
  ],
  64,
  6,
)
const muzzle = modeling.sweep(
  'velvet',
  'z',
  [
    [0, height(1571), -931, 0.1, 0.1],
    [0, height(1572), -926, 52, 34],
    [0, height(1576), -904, 101, 67],
    [0, height(1577), -864, 123, 86],
    [0, height(1578), -813, 124, 91],
    [0, height(1580), -773, 111, 85],
    [0, height(1589), -737, 97, 70],
    [0, height(1605), -713, 0.1, 0.1],
  ],
  56,
  5,
)
// A single folded shell per ear, rooted inside the temporal region.
// Both keep the same UV direction from root to tip.
function leaf(side: number) {
  const stations = [
    [0, 1735, -561, 25, 32],
    [0.14, 1739, -555, 49, 52],
    [0.27, 1749, -544, 48, 46],
    [0.38, 1762, -531, 43, 36],
    [0.53, 1777, -518, 54, 35],
    [0.7, 1792, -501, 60, 35],
    [0.88, 1812, -490, 54, 30],
    [1.04, 1834, -489, 36, 23],
    [1.12, 1849, -492, 15, 12],
    [1.14, 1853, -494, 0.1, 0.1],
  ]
  return modeling.sweep(
    'velvet',
    'x',
    stations.map(([t, y, z, w, d]) => [
      modeling.multiply(side, modeling.add(119, modeling.multiply('$earSpan', t))),
      height(y),
      z,
      side * w,
      d,
    ]),
    48,
    5,
    1.28,
  )
}
const ears = modeling.mirrors(leaf)
const horns = modeling.mirrors((s) =>
  modeling.parts(
    modeling.sweep(
      'honey',
      'y',
      [
        [s * 62, height(1796), -589, 31, 38],
        [s * 64, height(1831), -582, 33, 35],
        [s * 68, height(1860), -573, 23, 26],
        [s * 71, height(1904), -566, 20, 22],
        [s * 75, height(1922), -563, 27, 30],
        [s * 75, height(1934), -563, 0.1, 0.1],
      ],
      32,
    ),
    modeling.ellipsoid('tuft', pt(s * 76, 1930, -563), [34, 33, 34], -0.14 * s),
  ),
)
// All face groups turn around one point at the top of the neck.
const gaze = [
  modeling.site(
    'poll',
    [-1000 * pollZ * Math.sin(headYaw), 0, -1000 * pollZ * (Math.cos(headYaw) - 1)],
    [1, 1, 1],
    [0, headYaw, 0],
  ),
]
export const head = [
  modeling.group('head', '둥근 이마와 짧은 주둥이', modeling.parts(skull, muzzle), gaze, anchor),
  modeling.group('ears', '너비를 바꾸는 귀', ears, gaze, { ...anchor, earSpan: 'length.mm' }),
  modeling.group('ossicones', '솜털이 덮인 두 뿔', horns, gaze, anchor),
]
// Draw a local portrait plane on each cheek. Positive depth points away from the skull.
function eye(side: number) {
  const r = (k: number) => modeling.multiply('$eyeSize', k)
  const at = (u: number, v: number, d: number): modeling.ModelPoint => [
    modeling.multiply(side, modeling.add(137, r(0.74 * u + 0.673 * d))),
    modeling.add(height(1699), r(v)),
    modeling.add(-714, r(0.673 * u - 0.74 * d)),
  ]
  const lens = (role: string, u: number, v: number, d: number, w: number, h: number, depth: number) => {
    const a = modeling.multiply(2 * Math.PI, '$u'),
      b = modeling.multiply(Math.PI - 0.0001, modeling.add('$v', -0.5))
    const along = modeling.multiply(r(w), modeling.multiply(['cos', a], ['cos', b])),
      rise = modeling.multiply(r(h), ['sin', b]),
      out = modeling.multiply(r(depth), modeling.multiply(['sin', a], ['cos', b]))
    const [x, y, z] = at(u, v, d)
    return modeling.sheet(
      role,
      36,
      22,
      modeling.list(
        modeling.add(
          x,
          modeling.multiply(
            side,
            modeling.add(modeling.multiply(0.74, along), modeling.multiply(0.673, out)),
          ),
        ),
        modeling.add(y, rise),
        modeling.add(z, modeling.add(modeling.multiply(0.673, along), modeling.multiply(-0.74, out))),
      ),
      side > 0,
    )
  }
  return modeling.parts(
    lens('brow', 0, 0, -0.23, 1.49, 1.41, 0.47),
    lens('line', 0, 0.025, -0.13, 1.12, 1.05, 0.58),
    lens('iris', 0, 0, -0.01, 1, 0.95, 0.52),
    lens('eye', -0.065, 0.04, 0.158, 0.88, 0.88, 0.407),
    lens('pupil', -0.08, 0.07, 0.26, 0.71, 0.79, 0.32),
    modeling.ellipsoid('glint', at(side * 0.26 - 0.08, 0.355, 0.545), [7.4, 8.25, 7.4], 0, 18, 0.00045),
    modeling.ellipsoid('glint', at(side * -0.29 - 0.08, -0.25, 0.55), [3.4, 3.4, 3.4], 0, 14, 0.00065),
    ...[0, 1, 2].map((i) =>
      modeling.tube(
        'line',
        [
          at(0.48 + 0.16 * i, 0.77 - 0.16 * i, 0.16),
          at(0.83 + 0.18 * i, 0.86 - 0.17 * i, 0.18),
          at(0.98 + 0.18 * i, 1 - 0.21 * i, 0.28),
        ],
        2.45 - 0.24 * i,
      ),
    ),
  )
}
const nose = modeling.mirrors((s) =>
  modeling.parts(
    modeling.ellipsoid('nose', pt(54 * s, 1601, -917), [17, 10.5, 8], s * 0.48),
    modeling.ellipsoid('freckle', pt(81 * s, 1578, -913), [3.5, 3.5, 3.5], 0, 12),
    modeling.ellipsoid('freckle', pt(67 * s, 1570, -919), [3.6, 3.6, 3.6], 0, 12),
    modeling.ellipsoid('freckle', pt(84 * s, 1562, -910), [2.8, 2.8, 2.8], 0, 12),
  ),
)
const smile = modeling.tube(
  'nose',
  [-1, -0.85, -0.65, -0.4, 0, 0.4, 0.65, 0.85, 1].map((t) =>
    pt(78 * t, 1543 + 10 * t ** 2, -927 + 13 * t ** 2),
  ),
  2.4,
  10,
)
export const face = [
  modeling.group('eyes', '밤색 눈과 속눈썹', modeling.mirrors(eye), gaze, {
    ...anchor,
    eyeSize: 'length.mm',
  }),
  modeling.group('nose', '콧구멍과 입매', modeling.parts(nose, smile), gaze, anchor),
]
// A short brush follows the same variable rise as the poll. Each lock overlaps
// the next at its base, with an uneven free edge along the back of the neck.
const mane = modeling.parts(
  ...Array.from({ length: 23 }, (_, i) => {
    const t = i / 22,
      y = 1114 + 519 * t,
      z = -179 - 250 * t - 24 * Math.sin(Math.PI * t)
    const y0 = height(y, Math.min(1, 0.116 + t * 0.954))
    const length = (58 + 7 * Math.sin(i * 7.82)) * (0.76 + 0.24 * Math.sin(Math.PI * t))
    const x = 3.7 * Math.sin(i * 1.94)
    return modeling.sweep(
      i % 4 === 1 ? 'umber' : 'mane',
      'z',
      [
        [0, modeling.add(y0, -14), z - 48, 0.1, 0.1],
        [x * 0.4, modeling.add(y0, -9), z - 23, 32, 27],
        [x, modeling.add(y0, 5), z + 9, 30, 24],
        [x * 1.3, modeling.add(y0, 13), z + length * 0.71, 20, 16],
        [x * 2, modeling.add(y0, 18), z + length * 0.95, 10, 8],
        [x * 2.3, modeling.add(y0, 21), z + length, 0.1, 0.1],
      ],
      20,
      3,
    )
  }),
)
const tuft = modeling.parts(
  ...[-1, 0, 1].map((s) =>
    modeling.sweep(
      s ? 'mane' : 'umber',
      'y',
      [
        [s * 23, height(1822), -606, 0.1, 0.1],
        [s * 24, height(1840), -604, 26, 40],
        [s * 26 + 5, height(1863), -611, 22, 32],
        [s * 29 + 11, height(1880), -615, 14, 25],
        [s * 26 + 22, height(1888 + (s ? 1 : 13)), -628, 0.1, 0.1],
      ],
      24,
      4,
    ),
  ),
)
const tail = modeling.parts(
  modeling.sweep(
    'honey',
    'y',
    [
      [95, 525, 577, 0.1, 0.1],
      [96, 552, 581, 17, 16],
      [82, 618, 579, 16, 17],
      [47, 720, 553, 17, 20],
      [21, 840, 521, 19, 22],
      [5, 914, 491, 21, 26],
      [0, 970, 444, 28, 28],
      [0, 991, 402, 32, 25],
      [0, 994, 380, 0.1, 0.1],
    ],
    28,
  ),
  modeling.sweep(
    'tuft',
    'y',
    [
      [124, 410, 627, 0.1, 0.1],
      [118, 427, 619, 16, 19],
      [105, 470, 603, 38, 39],
      [97, 512, 590, 34, 33],
      [96, 551, 581, 22, 20],
      [92, 574, 580, 0.1, 0.1],
    ],
    28,
  ),
)
export const finish = [
  modeling.group('mane', '목선을 따르는 짧은 갈기', mane, undefined, anchor),
  modeling.group('forelock', '이마의 작은 앞머리', tuft, gaze, anchor),
  modeling.group('tail', '휘어진 꼬리와 끝털', tail),
]

export const widthControl = {
  type: 'number',
  label: '성체 목 굵기 (%)',
  min: 1,
  max: 150,
  step: 1,
  default: 76,
} as const
export const extensionMetres = 0.418
const clock = 'growth',
  library = 'giraffe@1',
  use = 'giraffe.proportions@1'
const schemas = {
  age: z.number().min(0).max(1),
  widthPct: z.int().min(widthControl.min).max(widthControl.max),
}
const age = { source: 'age', unit: 'normalized', clock } as const
const pct = { source: 'widthPct', contract: 'percent@1', clock }
export const growthContract = { clock, library, use, schemas, age, pct }
export function growthSource(): animation.AnimationSource {
  const { widthPct, age: t } = operation.inputs(schemas)
  const curve = operation.math.smoothstep(0.08, 0.95, t)
  const width = operation.math.interpolate(1, operation.math.divide(widthPct, 100), curve)
  const result = operation.compile(width, { inputs: schemas })
  if (!result.ok) throw Error(result.error.code)
  const formula = result.value.document
  const node = animation.animationCall(
    use,
    {
      id: 'proportions',
      pct: { input: 'widthPct' },
      age: { input: 'age' },
      formula: z.json().parse(formula),
      extensionMetres,
    },
    'ratio',
  )
  const recipe = animation.animationRecipe({ width: node })
  return {
    kind: 'animation.source',
    version: 1,
    id: 'giraffe',
    library,
    inputs: { age, widthPct: pct },
    program: recipe.program,
    outputs: { ...recipe.outputs, extension: { from: node.ref.from, output: 'extension' } },
  }
}

// Assembly order and editable dimensions
const stages = { body, legs, neck, head, face, finish }
export type Stage = keyof typeof stages
export const castella = progressive.assembly(stages)
const controls = {
  widthPct: widthControl,
  neckLength: modeling.millimetres('목 길이', 345, 565, 765),
  earSpan: modeling.millimetres('귀 너비', 90, 148, 210),
  eyeSize: modeling.millimetres('눈 반지름', 26, 42, 55),
  spotSize: modeling.millimetres('얼룩 크기', 75, 166, 275),
}
const roles =
  'coat honey cream velvet rose umber mane tuft hoof eye pupil glint line nose lip blush freckle iris brow'.split(
    ' ',
  )
export const castellaModel: modeling.ModelAssembly = {
  entry: 'castella.json',
  module: 'parts.json',
  alias: 'parts',
  firstSectionSize: body.length,
  root: {
    kind: 'modeling.project',
    version: 1,
    id: 'castella',
    seed: 27,
    library: 'workshop@4',
    inputs: controls,
    presentation: growthSource(),
    values: Object.fromEntries(Object.entries(controls).map(([k, c]) => [k, c.default])),
    finishes: Object.fromEntries(roles.map((binding) => [binding, { binding, version: 1 }])),
  },
}
export function castellaProject(stage: Stage = 'finish') {
  const selected = castella.slice(0, castella.findIndex((s) => s.id === stage) + 1)
  return modeling.modelAssemblySource(
    castellaModel,
    selected.flatMap((s) => ('items' in s ? s.items : [])),
  )
}
