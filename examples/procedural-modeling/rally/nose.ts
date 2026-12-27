import { type Car, type V, pi, mix, path, Z } from './parts'
import { hood } from './fender'
const curve = (fn: (t: number) => V, n = 48) => Array.from({ length: n + 1 }, (_, i) => fn(i / n))
function lamp(car: Car, side: number, aux: boolean) {
  const { ring, lathe, tube, ball, surface } = car.group(
    (side < 0 ? 'Left' : 'Right') + (aux ? 'Fog' : 'Light'),
  )
  const x = side * (aux ? 425 : 618),
    y = aux ? 406 : 591,
    z = aux ? 1940 : 1900,
    r = aux ? 66 : 133
  const c = (h: number): V => [x, y, z + h]
  const rim: V = [pi / 2, 0, 0]
  lathe(
    'Bucket',
    'dark',
    c(0),
    [
      [0.1, -120],
      [r * 0.9, -84],
      [r + 11, -61],
      [r + 10, 5],
      [r, 8],
      [r - 4, -40],
      [0.1, -60],
    ],
    rim,
    72,
  )
  ring('Seal', 'ink', c(4), r + 3, aux ? 6 : 10)
  ring('Bezel', 'chrome', c(8), r - 2, aux ? 5 : 9)
  ring('Reflector', 'alloy', c(6), r - 11, 4)
  lathe(
    'Bowl',
    aux ? 'gold' : 'chrome',
    c(0),
    [
      [0.1, -52],
      [r * 0.41, -42],
      [r * 0.76, -19],
      [r - 11, 3],
    ],
    rim,
    72,
  )
  ball('Bulb', aux ? 'amber' : 'bulb', c(-25), [r * 0.24, r * 0.24, 19])
  const rad = r - 9
  // A shallow domed lens, sampled once. The flutes sit inside the cover.
  surface(
    'Cover',
    'lens',
    (u, v) => {
      const a = (u - 0.5) * 2,
        b = (v - 0.5) * 2
      const h = a * Math.sqrt(1 - b * b * 0.5),
        k = b * Math.sqrt(1 - a * a * 0.5)
      return [x + rad * h, y + rad * k, z + 8 + (1 - h * h - k * k) * 14]
    },
    32,
    32,
    true,
  )
  for (let i = -10; i <= 10; i++) {
    const h = i / 11
    const l = Math.sqrt(1 - h * h)
    tube(
      'Flute' + (i + 10),
      aux ? 'gold' : 'flute',
      curve((u) => {
        const k = (u * 2 - 1) * l
        return [x + rad * h, y + rad * k, z + 3 + 13 * (1 - h * h - k * k)]
      }, 10),
      aux ? 1.25 : 1.7,
      5,
    )
  }
  for (let i = -1; i <= 1; i++)
    tube(
      'Wire' + (i + 1),
      'flute',
      [
        [x - rad * 0.91, y + i * 0.25 * r, z + 2],
        [x + rad * 0.91, y + i * 0.25 * r, z + 2],
      ],
      1.5,
      5,
    )
}
export function nose(car: Car) {
  const { box, tube, surface } = car.group('Bonnet')
  // The centre panel and its returns share a parametric edge. The 3.5 mm reveal is separate.
  const skin = (x: number, z: number): V => [
    x,
    hood(z) + 11 * (1 - (x / 652.5) ** 2) + 5 * Math.exp(-(((Math.abs(x) - 407) / 66) ** 2)),
    z,
  ]
  // Curl the leading edge down, around the lamp buckets and into the grille surround.
  const leading = (x: number, t: number): V => {
    const [px, h] = skin(x, 1594),
      q = x / 652.5
    const tip = 1937 - 27 * q ** 2 - 59 * q ** 6
    return [
      px,
      h - (88 - 61 * q * q) * t - (50 - 2 * q * q) * t ** 3,
      mix(1594, tip, Math.sin((t * pi) / 2)),
    ]
  }
  surface(
    'Panel',
    'body',
    (u, v) =>
      skin(mix(-652.5, 652.5, u), v < 1 / 25 ? 770 + 56 * v * 25 : 826 + (768 * (v * 25 - 1)) / 24),
    96,
    25,
  )
  for (const side of [-1, 1]) {
    tube(
      'Gap' + side,
      'ink',
      curve((t) => skin(side * 654.25, mix(770, 1594, t))),
      1.7,
      8,
    )
    surface(
      'Wrap' + side,
      'body',
      (u, v) => {
        return leading(side * v * 652.5, u)
      },
      24,
      48,
      side > 0,
    )
  }
  tube(
    'FrontGap',
    'ink',
    curve((u) => skin(mix(-654, 654, u), 1594)),
    2,
    8,
  )
  // The saddle at each lamp is an annulus joining the circular seat to the rectangular fascia.
  const front = car.group('Front')
  for (const side of [-1, 1]) {
    lamp(car, side, false)
    lamp(car, side, true)
    front.surface(
      'Fairing' + side,
      'body',
      (u, v) => {
        const a = 2 * pi * u,
          h = Math.cos(a),
          k = Math.sin(a)
        const dx = h * 147,
          dy = k * 147
        const d =
          (Math.abs(h / (h < 0 ? 170 : 178)) ** 5 + Math.abs(k / (k > 0 ? 160 : 271)) ** 5) ** (-1 / 5)
        const ox = mix(dx, h * d, v),
          oy = mix(dy, k * d, v)
        const falloff = Math.max(0, ox - 75)
        return [
          side * (618 + ox),
          591 + oy,
          1901 +
            3 * Math.sin(v * pi) -
            v * (0.0058 * falloff ** 2 + 0.19 * ox + 0.00064 * oy ** 2 + Math.max(0, oy - 100) * 0.5),
        ]
      },
      96,
      10,
      side > 0,
    )
    front.box('Overrider' + side, 'chrome', [side * 611, 322, 1890], [235, 39, 51], 18, [
      0,
      side * 0.085,
      0,
    ])
    front.box('Insert' + side, 'dark', [side * 611, 315, 1917], [216, 9, 5], 2, [0, side * 0.085, 0])
  }
  front.surface(
    'Header',
    'body',
    (u, v) => {
      const x = 938 * (u - 0.5)
      const [, y, z] = leading(x, 1)
      return [x, mix(y, 632, v), z + v * (19 - 31 * (x / 469) ** 2)]
    },
    64,
    8,
  )
  front.surface(
    'Valance',
    'body',
    (u, v) => {
      const a = 2 * u - 1
      return [
        a * (764 - 68 * v * v),
        367 - 122 * v + 39 * v * v + 17 * a * a,
        1979 - 22 * a * a - 125 * a ** 6 - 65 * v * v,
      ]
    },
    64,
    16,
  )
  front.box('Bumper', 'body', [0, 333, 1750], [1510, 151, 303], 72)
  // Split grille with turned edges, rising out of the valance into the hood.
  front.surface(
    'Divider',
    'body',
    (u, v) => {
      const a = u * 2 - 1
      return [a * (9 + 9 * (2 * v - 1) ** 4), 350 + 292 * v, 1980 - 55 * a * a - 20 * v ** 3]
    },
    14,
    28,
  )
  front.box('DividerWeb', 'grille', [0, 499, 1927], [17, 279, 67], 7)
  front.ring('Medallion', 'chrome', [0, 550, 1976], 27, 3)
  front.ball('Badge', 'ivory', [0, 550, 1976], [26, 26, 3])
  front.box('BadgeBar', 'body', [0, 550, 1979], [30, 5, 1.6], 0.7)
  // Fold the lower lip under the front body, closing the space between the corner returns.
  front.surface(
    'Chin',
    'body',
    (u, v) => {
      const a = u * 2 - 1
      return [
        a * (702 - 39 * v),
        mix(302 + 9 * a * a, 213 + 14 * a * a, v) + 9 * Math.sin(pi * v),
        1954 - 84 * a ** 4 - v * (296 - 53 * a ** 4),
      ]
    },
    64,
    18,
    true,
  )
  front.box('LowerMouth', 'ink', [0, 285, 1921], [831, 36, 16], 8)
  for (let i = 0; i < 3; i++)
    front.box('LowerGrille' + i, 'dark', [0, 273 + i * 12, 1930], [808, 5, 10], 2)
  front.box('Cooler', 'ink', [0, 502, 1870], [942, 331, 49], 22)
  const outline = (d: number) =>
    path(
      [
        [-446 - d, 351 - d, 1903],
        [-480 - d, 387, 1903],
        [-467 - d, 595, 1903],
        [-435 - d, 643 + d, 1903],
        [0, 650 + d, 1903],
        [435 + d, 643 + d, 1903],
        [467 + d, 595, 1903],
        [480 + d, 387, 1903],
        [446 + d, 351 - d, 1903],
        [0, 344 - d, 1903],
        [-446 - d, 351 - d, 1903],
      ],
      140,
    )
  front.tube('Frame', 'ink', outline(4), 15)
  front.tube(
    'Trim',
    'chrome',
    outline(7).map(([x, y, z]) => [x, y, z + 13]),
    3.7,
  )
  for (let i = 0; i < 12; i++) {
    front.box('Louver' + i, 'grille', [0, 364 + i * 24, 1901], [914, 8, 31], 3, [-0.21, 0, 0])
    front.box('Edge' + i, 'steel', [0, 365 + i * 24, 1916], [910, 1.5, 2], 0.6)
  }
  for (let i = -4; i <= 4; i++)
    front.box('Stay' + (i + 4), 'grille', [i * 98, 501, 1896], [6, 298, 15], 2)
  for (const side of [-1, 1]) {
    const x = side * 50.5
    surface(
      'Stripe' + side,
      'ivory',
      (u, v) => {
        const x0 = x + (u - 0.5) * 57
        const [px, y, z] = v < 0.65 ? skin(x0, mix(770, 1594, v / 0.65)) : leading(x0, (v - 0.65) / 0.35)
        return [px, y + 1.3, z + Math.max(0, v - 0.92) * 21]
      },
      4,
      62,
    )
    surface(
      'NoseStripe' + side,
      'ivory',
      (u, v) => {
        const x0 = x + (u - 0.5) * 57
        const [, y, z] = leading(x0, 1)
        return [x0, mix(y, 632, v), z + v * (19 - 31 * (x0 / 469) ** 2) + 1.4]
      },
      6,
      8,
    )
  }
  const rear = car.group('Rear')
  rear.surface(
    'Deck',
    'body',
    (u, v) => {
      const z = -1130 - 760 * u
      return [(v - 0.5) * 1370, hood(z) + 6 * Math.sin(v * pi), z]
    },
    32,
    36,
  )
  rear.box('Boot', 'body', [0, 530, -1830], [1470, 502, 267], 108)
  rear.surface(
    'Apron',
    'body',
    (u, v) => {
      const a = 2 * u - 1
      return [a * (754 - 45 * v * v), 421 - 159 * v + 20 * a * a, -1979 + 97 * a * a + 119 * v * v]
    },
    64,
    20,
    true,
  )
  rear.tube(
    'Brightwork',
    'chrome',
    curve((t) => {
      const a = 2 * t - 1
      return [a * 728, 366 + 19 * a * a, -1961 + 91 * a * a]
    }),
    17,
  )
  rear.box('Bumper', 'body', [0, 333, -1813], [1520, 172, 238], 71)
  rear.surface(
    'DeckReturn',
    'body',
    (u, v) => {
      const a = u * 2 - 1
      return [
        a * 656,
        768 - 70 * v - 69 * v * v - 15 * a * a,
        -1890 - (89 - 75 * a ** 4) * (1 - (1 - v) ** 2),
      ]
    },
    56,
    22,
    true,
  )
  rear.box('Plate', 'ink', [0, 527, -1974], [406, 133, 14], 7)
  for (const side of [-1, 1]) {
    rear.box('TailSeal' + side, 'ink', [side * 615, 578, -1940], [214, 167, 50], 24)
    for (const i of [-1, 1]) {
      const pos: V = [side * 615 + i * 46, 578, -1963]
      rear.ring('LightRing' + side + i, 'chrome', pos, 41, 6)
      rear.ball('Tail' + side + i, side === i ? 'amber' : 'red', pos, [39, 39, 16])
    }
    rear.lathe(
      'Exhaust' + side,
      'steel',
      [side * 529, 213, -1830],
      [
        [24, -151],
        [30, -150],
        [31, -144],
        [31, 40],
        [24, 40],
      ],
      [pi / 2, 0, 0],
      32,
      true,
    )
  }
  rear.tube(
    'DeckReveal',
    'ink',
    [
      [-600, 744, -1938],
      [600, 744, -1938],
    ],
    2,
  )
  box('Floor', 'liner', [0, 175, 0], [975, 30, 2990], 10, Z)
  box('CentreFloor', 'liner', [0, 175, 0], [1435, 30, 1550], 10, Z)
}
