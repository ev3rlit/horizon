import { roundOutline } from '../../../packages/rendering/src/host'
import { section, pair, single } from './assembly'
import { guardFace, nose } from './parameters'
import { badge } from './tail'
import { mix, pi, type Pair, type V, type Press } from './forming'

// The grille has a rolled outer edge and a recessed throat. Four sections share
// the same break points, so the mesh terminates inside the return at any height.
function bezel(g: Press, width: number, high: number, low: number) {
  const profile = (inset: number): Pair[] => {
    const w = width - inset,
      a = low + inset,
      b = high - inset
    return [
      [-w + 93, a],
      [w - 93, a],
      [w - 32, a + 38],
      [w, b - 88],
      [w - 49, b],
      [-w + 49, b],
      [-w, b - 88],
      [-w + 32, a + 38],
    ]
  }
  const depth = [41, -32, -57, -58, -12] as const
  for (let step = 0; step < 4; step++) {
    const inset = [0, 6, 21, 38, 56]
    const a = profile(inset[step]),
      b = profile(inset[step + 1])
    for (let j = 0; j < a.length; j++) {
      const k = (j + 1) % a.length
      g.sheet(step === 1 ? 'steel' : step === 2 ? 'dark' : 'grille', 1, 1, (u, v) => [
        mix(mix(a[j][0], a[k][0], u), mix(b[j][0], b[k][0], u), v),
        mix(mix(a[j][1], a[k][1], u), mix(b[j][1], b[k][1], u), v),
        nose + mix(depth[step], depth[step + 1], v),
      ])
    }
  }
  g.panel('ink', [0, 0, nose + 10], profile(27), 42, 24, 7)
  // Staggered expanded metal sits behind the centre blade. The clipped ends
  // of each strip tuck under the rim rather than jutting out from the fascia.
  const height = high - low - 94,
    rows = 8
  for (let j = 0; j < rows; j++) {
    const y = low + 47 + (j * height) / rows
    const w = width - 86 + 24 * Math.sin((Math.PI * j) / rows)
    for (let k = 0; k < 32; k++) {
      const t = (2 * w) / 32,
        h = height / rows
      const a = (k + j) % 2 ? 1 : -1
      g.pad('grille', [-w + (k + 0.5) * t, y + h / 2, nose - 23], [Math.hypot(t, h) + 2, 6, 17], 0, 0, [
        0,
        0,
        a * Math.atan2(h, t),
      ])
    }
    if (j % 2 === 1) g.pad('dark', [0, y, nose - 30], [2 * w, 9, 24], 3, 2)
  }
  const y = high - 143
  g.pad('dark', [0, y, nose - 49], [width * 2 - 21, 84, 33], 12, 7)
  g.pad('steel', [0, y + 36, nose - 65], [width * 2 - 62, 6, 7], 2, 1)
  g.pad('ink', [0, y, nose - 64], [458, 81, 12], 20, 4)
  badge(g, 'flute', [0, y, nose - 71], 1, 84, -1)
}

export const mask = section('nose', '그릴과 흡기 덕트', ['half', 'hood', 'sill'], single, (g, d) => {
  const w = d.half - 57,
    upper = d.hood - 60,
    lower = d.sill + 231
  g.pad('body', [0, (d.sill + upper) / 2, nose + 151], [2 * w, upper - d.sill, 308], 74, 48)
  const width = d.half * 0.563
  bezel(g, width, upper - 2, lower)
  // Fascia corners turn back into the guards; the skid plate meets the frame.
  const mid = d.sill + 128
  g.pad('dark', [0, mid - 41, nose + 96], [d.half * 2 - 63, 269, 277], 61, 45)
  g.pad('ink', [0, mid + 28, nose - 32], [d.half * 2 - 217, 110, 54], 44, 16)
  g.panel(
    'body',
    [0, mid - 4, nose - 27],
    [
      [-523, -64],
      [523, -64],
      [584, 99],
      [-584, 99],
    ],
    73,
    27,
    13,
  )
  g.panel(
    'ink',
    [0, mid - 17, nose - 57],
    [
      [-424, -44],
      [424, -44],
      [456, 52],
      [-456, 52],
    ],
    28,
    18,
    8,
  )
  for (let i = -10; i <= 10; i++) g.pad('grille', [i * 39, mid - 16, nose - 69], [5, 85, 13])
  for (const h of [-38, -12, 14]) g.pad('dark', [0, mid + h, nose - 71], [845, 7, 17])
  g.panel(
    'steel',
    [0, mid - 117, guardFace + 5 + 87 / 2],
    [
      [-446, -62],
      [446, -62],
      [520, 54],
      [-520, 54],
    ],
    87,
    24,
    14,
  )
  for (let i = -4; i <= 4; i++) g.pad('dark', [i * 89, mid - 116, guardFace + 5], [53, 28, 10], 10, 3)
  g.pad('liner', [0, d.sill - 62, nose + 194], [859, 59, 387], 24, 15, [-0.154, 0, 0])
})
export const lamps = section(
  'lights',
  '헤드램프와 전면 모서리',
  ['half', 'hood', 'sill'],
  pair,
  (g, d) => {
    const width = d.half * 0.563
    const x = (d.half - 36 + width) / 2,
      w = (d.half - 20 - width) / 2,
      y = d.hood - 178
    const phi = 0.188
    const angle: V = [0, -phi, 0]
    const at = (u: number, v: number, depth: number): V => [
      x + u * Math.cos(phi) - depth * Math.sin(phi),
      y + v,
      nose + 38 + u * Math.sin(phi) + depth * Math.cos(phi),
    ]
    const lamp = (m: number): Pair[] => [
      [-w + 22 + m, -87 + m],
      [w - 83 - m, -114 + m],
      [w - 22 - m, -84 + m],
      [w - m, 74 - m],
      [w - 21 - m, 98 - m],
      [-w - 12 + m, 98 - m],
      [-w - 30 + m, 57 - m],
    ]
    g.panel('ink', at(0, 0, 0), lamp(0), 116, 22, 9, angle)
    g.panel('grille', at(0, 0, -53), lamp(11), 20, 19, 5, angle)
    g.panel('ink', at(0, 0, -63), lamp(18), 7, 15, 2, angle)
    // Cast reflectors, split projectors and a continuous C-shaped daytime strip.
    for (const u of [-w * 0.49, w * 0.043]) {
      const rot: V = [pi / 2, -phi, 0]
      g.spin(
        'chrome',
        at(u, -6, -72),
        [
          [31, -7],
          [32, -14],
          [44, -12],
          [47, 6],
          [32, 4],
        ],
        36,
        rot,
      )
      g.spin(
        'dark',
        at(u, -6, -74),
        [
          [0, -14],
          [33, -16],
          [35, 6],
          [0, 6],
        ],
        32,
        rot,
        false,
      )
      g.spin(
        'flute',
        at(u, -6, -75),
        [
          [0, -20],
          [13, -19],
          [23, -14],
          [26, 0],
          [0, 4],
        ],
        32,
        rot,
        false,
      )
      g.pad('bulb', at(u, 0, -95), [25, 6, 3], 2, 1, angle)
    }
    const run = [
      [-w + 12, 69],
      [w - 49, 69],
      [w - 37, 56],
      [w - 53, -54],
      [w - 76, -78],
      [w - 140, -73],
    ]
    const line = (z: number) => run.map(([u, v]) => at(u, v, z))
    g.tube('steel', line(-69), 13, 10)
    g.tube('bulb', line(-80), 8, 10)
    for (let i = 0; i < 6; i++)
      g.pad('amber', at(w - 74 - i * 1.9, 43 - i * 16, -75), [18, 9, 11], 3, 2, angle)
    const glass = lamp(9)
    // Carry the lamp mask forward to the lip of the lens. Housing and lens
    // share every perimeter sample in both detail levels.
    const rim = roundOutline(glass, 17, g.preview ? 2 : 4)
    rim.forEach(([ax, ay], i) => {
      const [bx, by] = rim[(i + 1) % rim.length]
      g.sheet('grille', 1, 1, (u, v) => at(mix(ax, bx, u), mix(ay, by, u), mix(-48, -100, v)))
    })
    g.panel('lens', at(0, 0, -101), glass, 3, 17, 1, angle)
    // A return at the side hides the inner shell from the front wheel.
    g.pad('body', [d.half - 129, d.sill + 237, nose + 123], [119, 361, 202], 39, 26, [0, -0.16, 0])
    const c = d.half - 225,
      h = d.sill + 143
    const top = y - 62,
      rise = top - h
    // Swept duct under the light, joined to the fog lamp pocket at its foot.
    const channel = (b: number): Pair[] => [
      [37 + b, 56],
      [109 - b, 91],
      [150 - b, rise - 15 - b],
      [63 + b, rise - 28 - b],
    ]
    g.panel('dark', [c, h, nose + 16], channel(0), 121, 14, 7, angle)
    g.panel('ink', [c, h, nose - 42], channel(9), 14, 12, 5, angle)
    g.pad('dark', [c + 68, h + (rise + 66) / 2, nose - 39], [9, rise - 109, 22], 3, 1, [
      -0.006,
      -phi,
      -0.117,
    ])
    g.panel(
      'body',
      [c - 92, h, nose + 7],
      [
        [-89, 98],
        [117, 98],
        [139, rise - 29],
        [-77, rise - 8],
        [-142, rise - 17],
      ],
      74,
      20,
      8,
      [0, 0.054, 0],
    )
    g.tube(
      'ink',
      [
        [c - 143, top - 13, nose - 29],
        [c - 128, h + 164, nose - 33],
        [c - 93, h + 111, nose - 39],
        [c - 7, h + 101, nose - 39],
      ],
      3,
      6,
    )
    g.panel(
      'body',
      [c, h, nose + 31],
      [
        [-176, 89],
        [-118, -114],
        [107, -94],
        [160, 53],
        [143, 142],
        [-126, 142],
      ],
      165,
      30,
      18,
      angle,
    )
    g.panel(
      'ink',
      [c, h, nose - 42],
      [
        [-133, 86],
        [-89, -86],
        [88, -75],
        [130, 86],
      ],
      50,
      22,
      12,
      angle,
    )
    const fog = [c, h + 22, nose - 65] as const
    g.pad('steel', fog, [157, 51, 13], 20, 4, angle)
    g.pad('dark', [c, h + 22, nose - 72], [145, 39, 11], 14, 3, angle)
    for (const t of [-42, 0, 42])
      g.pad('flute', [c + t, h + 22, nose - 79 + t * 0.19], [27, 23, 13], 8, 3, angle)
    for (let i = 0; i < 3; i++)
      g.pad('grille', [c, h - 18 - i * 17, nose - 64], [172 - i * 8, 6, 19], 2, 1, angle)
    g.tube(
      'steel',
      [
        [544, h - 174, nose + 74],
        [544, h - 191, nose - 39],
        [554, h - 201, nose - 58],
        [615, h - 201, nose - 58],
        [624, h - 186, nose - 28],
        [624, h - 170, nose + 65],
      ],
      13,
      12,
    )
  },
)
