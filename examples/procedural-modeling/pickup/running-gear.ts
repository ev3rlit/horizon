import { axleSites, section } from './assembly'
import { pi, origin, type V, type Press, type Pair } from './forming'

const radial = (a: number, x: number, r: number, shift = 0): V => [
  x,
  r * Math.cos(a) + shift * Math.sin(a),
  r * Math.sin(a) - shift * Math.cos(a),
]
export const hubs = section('axle', '차축과 브레이크', ['track', 'rimRadius'], axleSites, (g, d) => {
  const rotor = d.rimRadius * 0.71
  g.spin(
    'dark',
    origin,
    [
      [46, -d.track],
      [46, -98],
      [73, -59],
      [73, 6],
      [0, 6],
    ],
    32,
    undefined,
    false,
  )
  g.spin(
    'liner',
    origin,
    [
      [59, -d.track],
      [112, -d.track],
      [102, 120 - d.track],
      [46, 176 - d.track],
    ],
    24,
  )
  g.spin(
    'rotor',
    origin,
    [
      [51, 13],
      [rotor - 6, 13],
      [rotor, 18],
      [rotor, 36],
      [rotor - 3, 39],
      [51, 39],
    ],
    64,
  )
  g.spin(
    'ink',
    origin,
    [
      [0, 8],
      [83, 8],
      [87, 12],
      [87, 48],
      [75, 55],
      [0, 55],
    ],
    40,
    undefined,
    false,
  )
  for (let i = 0; i < 28; i++) {
    const a = (i * pi) / 14
    for (const r of [rotor - 14, rotor - 33])
      g.pad('dark', radial(a + r * 0.0016, 39, r), [1.5, 6, 7], 0, 0, [a, 0, 0])
  }
  g.pad('caliper', [39, 12, -rotor + 18], [69, rotor * 1.02, 62], 21, 12, [0.09, 0, 0])
  for (const side of [-1, 1])
    g.pad('dark', [45, side * 56, -rotor + 14], [64, 11, 72], 4, 2, [0.09, 0, 0])
})

export const springs = section(
  'suspension',
  '서스펜션 암과 코일',
  ['sill', 'track', 'radius', 'tread'],
  axleSites,
  (g, d) => {
    const inside = d.tread * 0.5,
      seat = d.sill - d.radius + 179,
      end = 437 - d.track
    for (const side of [-1, 1]) {
      const low: V = [end, -28, side * 185],
        neck: V = [-inside - 4, -88, side * 42]
      g.tube('dark', [low, neck, [-92, -86, 0]], 21, 10)
      g.tube(
        'dark',
        [
          [end, 112, side * 128],
          [-inside - 58, 85, side * 47],
          [-99, 88, 0],
        ],
        15,
        10,
      )
    }
    g.tube(
      'steel',
      [
        [-inside - 61, -57, 0],
        [-inside - 94, seat, 0],
      ],
      18,
      12,
    )
    const spring = Array.from({ length: 85 }, (_, i): V => {
      const t = i / 84,
        a = t * 12 * pi
      return [-inside - 61 - 33 * t + 43 * Math.cos(a), -50 + t * (seat + 33), 43 * Math.sin(a)]
    })
    g.tube('grille', spring, 8, 7)
  },
)

// A continuous carcass supports five staggered grooves. Keep the tread at
// the nominal rolling radius so changing tread width cannot move the axle.
function tyre(g: Press, r: number, h: number, b: number) {
  const turn: Pair[] = [
    [b, -h * 0.77],
    [b + 14, -h * 0.9],
    [b + 35, -h * 0.966],
    [r - 64, -h],
    [r - 34, -h * 0.965],
    [r - 18, -h * 0.9],
    [r - 10, -h * 0.77],
    [r - 10, h * 0.77],
    [r - 18, h * 0.9],
    [r - 34, h * 0.965],
    [r - 64, h],
    [b + 35, h * 0.966],
    [b + 14, h * 0.9],
    [b, h * 0.77],
  ]
  g.spin('rubber', origin, turn, 96)
  for (const [a, k] of [
    [b + 21, 0.92],
    [b + 32, 0.96],
    [r - 58, 1],
    [r - 47, 0.99],
  ]) {
    g.spin(
      'tread',
      origin,
      [
        [a - 3, h * k - 5],
        [a + 3, h * k - 5],
        [a + 3, h * k + 1],
        [a - 1, h * k + 2.5],
      ],
      80,
    )
  }
  const cuts = 56,
    step = (pi * 2) / cuts
  const height = 2 * r * Math.tan(step * 0.4)
  const shoulder = 0.66 * h
  const outer = r - 10 * Math.cos(0.095) - 0.2 * h * Math.sin(0.095)
  for (let i = 0; i < cuts; i++) {
    const a = i * step
    for (const s of [-1, 1]) {
      const stagger = (i % 2 === 0 ? 1 : -1) * s
      g.pad('tread', radial(a, s * shoulder, outer), [h * 0.4, 20, height - 4], 0, 0, [
        a,
        -s * 0.11,
        s * -0.095,
      ])
      g.pad('tread', radial(a + step * 0.21, s * h * 0.309, r - 8), [h * 0.257, 14, height], 0, 0, [
        a + step * 0.21,
        s * 0.23,
        0,
      ])
      g.pad('tread', radial(a, s * h * 0.894, r - 25.5), [h * 0.166, 15, height - 8 + stagger], 0, 0, [
        a,
        s * 0.12,
        -s * 0.64,
      ])
    }
    g.pad('tread', radial(a + step * 0.51, 0, r - 8), [h * 0.289, 14, height], 0, 0, [
      a + step * 0.51,
      (i % 2 ? 1 : -1) * 0.19,
      0,
    ])
  }
  // Marking ribs on the shoulder. The broad sidewall stays clear of the rim.
  for (let i = 0; i < 60; i++) {
    const a = (pi * i) / 30
    g.pad('rubber', radial(a, h * 0.988, r - 50), [5, 31, 5], 0, 0, [a + 0.31, 0, 0])
  }
}

function cast(g: Press, h: number, b: number) {
  const edge = h * 0.828,
    face = h * 0.714
  g.spin(
    'grille',
    origin,
    [
      [b - 17, -h * 0.76],
      [b, -h * 0.78],
      [b + 3, edge - 11],
      [b - 5, edge],
      [b - 20, edge - 11],
      [b - 26, edge - 47],
    ],
    84,
  )
  g.spin(
    'alloy',
    origin,
    [
      [b - 25, edge - 12],
      [b + 3, edge - 14],
      [b + 5, edge - 3],
      [b + 1, edge + 2],
      [b - 10, edge + 2],
      [b - 14, edge - 4],
      [b - 24, edge - 5],
    ],
    84,
  )
  g.spin(
    'dark',
    origin,
    [
      [0, 51],
      [66, 51],
      [87, face - 8],
      [79, face + 6],
      [59, face + 8],
      [0, face + 8],
    ],
    48,
    undefined,
    false,
  )
  g.spin(
    'steel',
    origin,
    [
      [0, face + 4],
      [47, face + 4],
      [44, face + 14],
      [0, face + 14],
    ],
    36,
    undefined,
    false,
  )
  g.spin(
    'ink',
    origin,
    [
      [0, face + 11],
      [32, face + 11],
      [30, face + 16],
      [0, face + 16],
    ],
    32,
    undefined,
    false,
  )
  for (let i = 0; i < 6; i++) {
    const a = (pi * i) / 3
    const turn: V = [a, pi / 2, 0]
    const spoke: Pair[] = [
      [-19, 53],
      [17, 53],
      [55, b - 34],
      [41, b - 10],
      [14, b - 13],
      [-19, 113],
    ]
    for (const s of [-1, 1]) {
      const profile = spoke.map(([u, v]): Pair => [s * u, v])
      if (s < 0) profile.reverse()
      g.panel('dark', [face - 15, 0, 0], profile, 42, 9, 4, turn)
      const polished: Pair[] = [
        [7, 71],
        [16, 72],
        [49, b - 31],
        [38, b - 13],
        [27, b - 16],
        [7, 109],
      ].map(([x, y]) => [s * x, y])
      g.panel('alloy', [face + 6, 0, 0], s < 0 ? polished.reverse() : polished, 10, 4, 2, turn)
    }
    const at = radial(a + pi / 6, face + 10, 59)
    g.spin(
      'ink',
      at,
      [
        [0, -6],
        [15, -6],
        [14, 4],
        [0, 4],
      ],
      16,
      undefined,
      false,
    )
    g.spin(
      'flute',
      at,
      [
        [0, 3],
        [10, 3],
        [10, 13],
        [8, 16],
        [0, 16],
      ],
      6,
      undefined,
      false,
    )
    g.pad('steel', radial(a, face + 16, 16), [2, 12, 3], 0, 0, [a + 0.35, 0, 0])
  }
}

export const wheels = section(
  'wheel',
  '전천후 타이어와 분기 스포크 휠',
  ['radius', 'tread', 'rimRadius'],
  axleSites,
  (g, d) => {
    tyre(g, d.radius, d.tread / 2, d.rimRadius)
    cast(g, d.tread / 2, d.rimRadius)
  },
)
