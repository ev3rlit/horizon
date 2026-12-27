import { rearCap } from './parameters'
import { aft, section, pair, single } from './assembly'
import { ease, mix, pi, type V, type Press, type Pair, type Finish } from './forming'

// Small raised model badge. Coordinates are strokes on the actual die surface, in mm.
export function badge(g: Press, finish: Finish, at: V, scale: number, spacing: number, dir = 1) {
  const glyphs: Pair[][][] = [
    [
      [
        [-23, 24],
        [23, 24],
      ],
      [
        [0, 24],
        [0, -24],
      ],
    ],
    [
      [
        [-23, -24],
        [-4, 24],
        [4, 24],
        [23, -24],
      ],
      [
        [-16, -7],
        [16, -7],
      ],
    ],
    [
      [
        [-19, 24],
        [-19, -24],
        [19, -24],
      ],
    ],
    [
      [
        [-20, 24],
        [-20, -15],
        [-11, -24],
        [11, -24],
        [20, -15],
        [20, 24],
      ],
    ],
    [
      [
        [20, 24],
        [-13, 24],
        [-20, 17],
        [-20, 7],
        [-13, 0],
        [13, 0],
        [20, -7],
        [20, -17],
        [13, -24],
        [-20, -24],
      ],
    ],
  ]
  glyphs.forEach((glyph, j) =>
    glyph.forEach((line) => {
      for (let i = 1; i < line.length; i++) {
        const [a, b] = line[i - 1],
          [x, y] = line[i]
        g.pad(
          finish,
          [
            at[0] + dir * ((j - 2) * spacing + ((a + x) * scale) / 2),
            at[1] + ((b + y) * scale) / 2,
            at[2],
          ],
          [(Math.hypot(a - x, b - y) + 5) * scale, 8 * scale, 5 * scale],
          1.7 * scale,
          0.8 * scale,
          [0, 0, Math.atan2(y - b, dir * (x - a))],
        )
      }
    }),
  )
}
const bottom = (d: { floor: number; rail: number }) => Math.min(d.floor - 24, d.rail - 566)
export const gate = section('gate', '테일게이트와 손잡이', ['half', 'rail', 'floor'], aft, (g, d) => {
  const lo = bottom(d),
    w = d.half - 163
  const height = d.rail - lo
  // Two shoulder breaks, a broad pressed recess and folded returns. The stamping
  // fades before the outer seam so both corner lamps have a full-depth seat.
  const surface = (u: number, v: number): V => {
    const x = (u * 2 - 1) * w,
      a = Math.abs(x),
      y = mix(lo, d.rail, v)
    const line = d.rail - y
    const top = 14 * ease((line - 27) / 27) - 19 * ease((line - 97) / 24)
    const stamp =
      ease((w - 39 - a) / 48) * ease((line - 161) / 35) * (1 - ease((line - height + 107) / 34))
    const z =
      top - 23 * stamp - 21 * (a / w) ** 4 - 11 * (1 - ease(line / 32)) - 17 * (1 - ease((y - lo) / 30))
    return [x, y, z]
  }
  g.sheet('body', 54, 42, surface, true)
  for (const side of [0, 1]) {
    g.sheet('body', 4, 32, (u, v) => {
      const [x, y, z] = surface(side, v)
      return [x + (side * 2 - 1) * 4 * Math.sin(pi * u), y, mix(z, -92, u)]
    })
    g.sheet('body', 40, 4, (u, v) => {
      const [x, y, z] = surface(u, side)
      return [x, y, mix(z, -92, v)]
    })
    g.pad('ink', [(side * 2 - 1) * (w + 4), lo + height / 2, -64], [16, height - 4, 58], 4, 2)
  }
  g.pad('liner', [0, (d.floor + d.rail) / 2, -93], [w * 2 - 8, d.rail - d.floor - 18, 14], 6, 2)
  g.pad('dark', [0, d.rail + 5, -46], [w * 2 + 4, 25, 111], 8, 5)
  g.panel(
    'ink',
    [0, d.rail - 72, 12],
    [
      [-124, -34],
      [124, -34],
      [152, 31],
      [-152, 31],
    ],
    35,
    14,
    6,
  )
  g.pad('dark', [0, d.rail - 60, 34], [219, 28, 26], 8, 4)
  g.pad('steel', [0, d.rail - 49, 47], [199, 3, 4], 1)
  g.spin(
    'ink',
    [0, d.rail - 122, 1],
    [
      [0, -11],
      [18, -11],
      [17, 9],
      [0, 9],
    ],
    24,
    [pi / 2, 0, 0],
    false,
  )
  g.spin(
    'chrome',
    [0, d.rail - 122, 11],
    [
      [9, -3],
      [11, -3],
      [11, 0],
      [9, 0],
    ],
    24,
    [pi / 2, 0, 0],
  )
  badge(g, 'dark', [0, d.rail - 284, -24], 1.24, 153)
})
export const corners = section(
  'corner',
  '뒤 코너와 복합 램프',
  ['half', 'rail', 'sill', 'floor'],
  {
    depends: ['tail'],
    place: (d) => pair.place(d).map((p) => ({ ...p, at: [0, 0, d.tail] })),
  },
  (g, d) => {
    const x = d.half - 79,
      y = d.rail - 210
    const lo = bottom(d)
    g.pad('ink', [x + 78, y, -72], [29, 402, 147], 10, 4)
    g.pad('body', [x, (d.sill + d.rail) / 2, -93], [150, d.rail - d.sill, 167], 42, 23)
    g.pad('body', [x, lo + 48, -35], [146, 209, 88], 24, 12)
    g.pad('ink', [x - 1, y, -65], [154, 413, 164], 35, 21)
    g.pad('red', [x + 3, y + 2, -47], [139, 391, 143], 32, 23)
    g.pad('dark', [x - 18, y + 7, 21], [81, 299, 24], 19, 6)
    // A recessed marker and vertical light guide wrap around to the quarter.
    for (const dz of [0, 11]) {
      const path: V[] = [
        [-58, 168],
        [9, 168],
        [31, 147],
        [31, -129],
        [12, -157],
        [-51, -157],
      ].map(([a, b]) => [x + a, y + b, 29 + dz])
      g.tube(dz ? 'red' : 'ink', path, dz ? 10 : 15, 10)
    }
    for (let i = 0; i < 6; i++) g.pad('red', [x - 14, y + 113 - i * 26, 34], [54, 14, 18], 5, 3)
    g.pad('flute', [x - 13, y - 75, 34], [61, 43, 17], 7, 4)
    for (const dy of [-85, -72, -59]) g.pad('chrome', [x - 14, y + dy, 44], [48, 4, 5], 1)
    g.pad('red', [x + 82, y + 8, -67], [34, 374, 134], 8, 7)
    g.pad('dark', [x + 97, y + 8, -74], [11, 278, 64], 4, 2)
    g.pad('dark', [x - 6, d.rail + 4, -66], [154, 23, 130], 10, 6)
  },
)
export const bumper = section(
  'step',
  '뒤 범퍼와 발판',
  ['half', 'floor', 'rail', 'sill'],
  aft,
  (g, d) => {
    const h = bottom(d) - 18,
      w = d.half
    g.pad('liner', [0, (h + d.sill) / 2, -122], [w * 2 - 78, h - d.sill + 36, 165], 30, 14)
    g.pad('dark', [0, h - 160, -16], [w * 2 - 82, 220, 155], 53, 25)
    for (const s of [-1, 1]) {
      const x = (w + 288) / 2,
        sw = w - 327
      g.pad('dark', [s * x, h - 94, 17], [sw, 172, 180], 31, 24)
      g.pad('rubber', [s * x, h - 4, 12], [sw - 23, 26, 186], 11, 6)
      g.pad('steel', [s * x, h - 92, 102], [sw - 74, 94, 22], 18, 7)
      g.pad('ink', [s * (w - 241), h - 165, 91], [253, 49, 36], 16, 7)
      g.pad('red', [s * (w - 242), h - 164, 107], [210, 18, 10], 6, 3)
      for (let j = 0; j < 12; j++)
        g.pad('ink', [s * (345 + (j * (sw - 65)) / 12), h + 10, 22], [18, 4, 127])
      for (const b of [x - 161, x + 154])
        g.spin(
          'ink',
          [s * b, h - 88, rearCap - 1],
          [
            [0, -3],
            [11, -3],
            [11, 1],
            [0, 1],
          ],
          20,
          [pi / 2, 0, 0],
          false,
        )
    }
    // Lower tread recessed into the beam between the two corner steps.
    g.pad('dark', [0, h - 186, 42], [705, 58, 143], 20, 7)
    g.pad('ink', [0, h - 88, 57], [562, 147, 32], 12, 6)
    g.pad('alloy', [0, h - 88, 76], [492, 114, 8], 6, 2)
    badge(g, 'ink', [0, h - 88, 82], 0.96, 66)
    g.pad('ink', [0, h - 279, -10], [148, 110, 180], 17, 6)
    g.pad('steel', [0, h - 273, 81], [103, 87, 23], 10, 5)
    g.pad('ink', [0, h - 273, 94], [76, 64, 7], 8, 2)
  },
)
export const liner = section(
  'liner',
  '적재함 프레스와 고정 고리',
  ['half', 'tread', 'start', 'end', 'rear', 'floor', 'rail', 'radius'],
  single,
  (g, d) => {
    const inner = d.half - d.tread - 60,
      wall = d.half - 150
    for (let i = -9; i <= 9; i++) {
      const x = (i * wall) / 10
      const ranges =
        Math.abs(x) + 23 < inner
          ? [[d.start + 20, d.end - 19]]
          : [
              [d.start + 20, d.rear - d.radius - 79],
              [d.rear + d.radius + 79, d.end - 19],
            ]
      for (const [a, b] of ranges) {
        g.panel(
          'dark',
          [x, d.floor + 3, (a + b) / 2],
          [
            [-22, -5],
            [22, -5],
            [16, 6],
            [-16, 6],
          ],
          b - a,
          2,
          1.5,
        )
      }
    }
    for (let i = -6; i <= 6; i++)
      g.pad(
        'dark',
        [(i * wall) / 7, (d.rail + d.floor) / 2, d.start + 11],
        [48, d.rail - d.floor - 88, 22],
        7,
        5,
      )
    for (const side of [-1, 1]) {
      g.pad(
        'dark',
        [side * (wall - 8), d.rail - 88, (d.start + d.end) / 2],
        [27, 44, d.end - d.start - 44],
        6,
        4,
      )
      for (const z of [d.start + 60, d.end - 60]) {
        g.pad('dark', [side * (wall - 9), d.floor + 141, z], [25, 205, 103], 9, 6)
        g.tube(
          'steel',
          [
            [side * (wall - 20), d.floor + 162, z - 25],
            [side * (wall - 55), d.floor + 136, z - 19],
            [side * (wall - 55), d.floor + 136, z + 19],
            [side * (wall - 20), d.floor + 162, z + 25],
          ],
          5,
        )
      }
    }
  },
)
