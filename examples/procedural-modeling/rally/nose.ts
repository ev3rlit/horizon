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
    hood(z) + 18 * (1 - (x / 652.5) ** 2) + 9 * Math.exp(-(((Math.abs(x) - 410) / 50) ** 2)),
    z,
  ]
  surface('Panel', 'body', (u, v) => skin(mix(-652.5, 652.5, u), mix(770, 1594, v)), 96, 24)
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
        const z = 1594 + u * 297
        const [x, y] = skin(v * 652.5, 1594)
        return [side * x, y - 43 * u ** 2 - 20 * u ** 7, z]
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
        const d = 1 / Math.max(Math.abs(h) / (h < 0 ? 157 : 180), Math.abs(k) / (k > 0 ? 154 : 272))
        return [
          side * (618 + mix(dx, h * d, v)),
          591 + mix(dy, k * d, v),
          1901 - 10 * v + 10 * Math.sin(v * pi) - Math.max(0, h * d - 117) * 0.86 * v,
        ]
      },
      96,
      10,
      side > 0,
    )
    front.box('Overrider' + side, 'chrome', [side * 611, 304, 1917], [235, 39, 51], 18, [
      0,
      side * 0.085,
      0,
    ])
    front.box('Insert' + side, 'dark', [side * 611, 297, 1944], [216, 9, 5], 2, [0, side * 0.085, 0])
  }
  front.box('Header', 'body', [0, 704, 1873], [1030, 101, 61], 29)
  front.box('Valance', 'body', [0, 280, 1823], [1517, 186, 211], 79)
  front.box('LowerMouth', 'ink', [0, 225, 1930], [831, 56, 16], 8)
  for (let i = 0; i < 3; i++)
    front.box('LowerGrille' + i, 'dark', [0, 211 + i * 14, 1941], [808, 5, 10], 2)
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
        const z = 770 + v * 1121
        const [px, y] = skin(x + (u - 0.5) * 57, Math.min(z, 1594))
        const t = Math.max(0, (z - 1594) / 297)
        return [px, y + 1.3 - 43 * t * t - 20 * t ** 7, z]
      },
      4,
      62,
    )
    box('NoseStripe' + side, 'ivory', [x, 705, 1904], [57, 91, 2], 0.8)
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
  rear.box('Boot', 'body', [0, 530, -1819], [1540, 535, 260], 122)
  rear.box('Apron', 'body', [0, 298, -1844], [1540, 174, 177], 80)
  rear.box('Brightwork', 'chrome', [0, 349, -1957], [1480, 46, 42], 18)
  rear.box('Plate', 'ink', [0, 527, -1953], [406, 133, 14], 7)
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
  box('Floor', 'liner', [0, 175, 0], [1435, 30, 2990], 10, Z)
}
