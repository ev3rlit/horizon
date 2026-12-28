import { type Car, type V, axle, pi, X, transform, Z } from './parts'
const around = (n: number, fn: (a: number, i: number) => void) => {
  for (let i = 0; i < n; i++) fn((i * 2 * pi) / n, i)
}
export function wheels(car: Car) {
  for (const side of [-1, 1])
    for (const end of [-1, 1]) {
      const tag = axle(side, end),
        hub = tag + 'Hub'
      const { ring, box, lathe, ball } = car.group(tag, hub)
      const r = car.state.wideRim ? 215.9 : 203.2
      const axis: V = [0, 0, (-side * pi) / 2]
      const pos = (x: number): V => [side * x, 0, 0]
      lathe(
        'Tire',
        'rubber',
        Z,
        [
          [r, -81],
          ...(car.kit
            ? [
                [r + 3, -85],
                [r + 5, -75],
              ]
            : []),
          [259, -100],
          [281, -102],
          [300, -99],
          [314, -92],
          [322, -81],
          [325, -69],
          [326, -53],
          [326, -39],
          [320, -37],
          [320, -31],
          [326, -30],
          [326, -4],
          [321, -3],
          [321, 3],
          [326, 4],
          [326, 30],
          [320, 31],
          [320, 37],
          [326, 39],
          [326, 56],
          [325, 68],
          [321, 82],
          [315, 91],
          [304, 97],
          [283, 102],
          [252, 100],
          [230, 97],
          ...(car.kit
            ? [
                [r + 7, 94],
                [r + 7, 87],
                [r + 2, 81],
              ]
            : [
                [r + 3, 92],
                [r, 83],
              ]),
        ],
        axis,
        car.kit ? 192 : 96,
        true,
      )
      for (const [i, v] of [r + 18, r + 25, 246, 286, 290, 298].entries())
        ring('Bead' + i, 'tread', pos(i < 3 ? 97 : i < 5 ? 101 : 98), v, i < 3 ? 1.8 : 1, X, 96)
      // Four staggered rows of individual shoulder and centre lugs.
      around(56, (a, i) => {
        for (const j of [-1, 1]) {
          const t = a + j * 0.019
          box(
            'Lug' + i + 's' + j,
            'tread',
            [j * 64, 322 * Math.cos(t), 322 * Math.sin(t)],
            [53, 5, 22],
            1.6,
            [t, j * 0.32, 0],
          )
        }
      })
      lathe(
        'Wheel',
        'alloy',
        Z,
        [
          [r - 19, -85],
          [r + 3, -85],
          [r + 5, -75],
          [r + 2, 81],
          [r + 7, 87],
          [r + 7, 94],
          [r + 1, 96],
          [r - 3, 94],
          [r - 5, 87],
          [r - 11, 82],
          [r - 13, 59],
          [r - 21, 53],
        ],
        axis,
        96,
        true,
      )
      ring('Rim', 'chrome', pos(94), r + 3, 2.5, X, 96)
      ring('Barrel', 'dark', pos(51), r - 15, 4, X, 80)
      lathe(
        'Rotor',
        'rotor',
        pos(9),
        [
          [56, -9],
          [155, -9],
          [157, 0],
          [155, 9],
          [56, 9],
        ],
        axis,
        80,
        true,
      )
      for (const rad of [90, 105, 139, 150]) ring('Track' + rad, 'steel', pos(18), rad, 1, X)
      around(24, (a, i) =>
        ball('Vent' + i, 'dark', [side * 18, 129 * Math.cos(a), 129 * Math.sin(a)], [0.7, 5, 5]),
      )
      const brake = car.group(tag + 'Brake', tag + 'Knuckle')
      // A fork straddles the swept disc. Keep the bridge outside the rotor and inside the barrel.
      brake.box('Casting', 'caliper', [side * 32, 7, -139], [19, 108, 49], 9, [-0.06, 0, 0])
      brake.box('Inner', 'caliper', [-side * 13.5, 7, -139], [18, 108, 49], 8, [-0.06, 0, 0])
      brake.box('Bridge', 'caliper', [side * 9, 8, -166], [48, 77, 11], 5)
      brake.box('Plate', 'brass', [side * 43, 12, -136], [3, 65, 18], 1, [-0.12, 0, 0])
      lathe(
        'Boss',
        'alloy',
        pos(57),
        [
          [0.1, -36],
          [65, -27],
          [72, -2],
          [69, 16],
          [59, 25],
          [31, 28],
          [0.1, 28],
        ],
        axis,
      )
      around(8, (a, i) => {
        const spoke = car.group(tag + 'Blade' + i, hub, transform(Z, [a, 0, 0]))
        spoke.tube(
          'Cast',
          'alloy',
          [
            [side * 59, 48, 0],
            [side * 73, 87, 0],
            [side * 77, 116, 0],
            [side * 75, r - 54, 0],
            [side * 61, r - 9, 0],
          ],
          17,
          16,
        )
        if (i % 2 === 0) {
          const b = a + pi / 8
          const p: V = [side * 83, 47 * Math.cos(b), 47 * Math.sin(b)]
          ring('Socket' + i, 'dark', p, 10, 3, X, 20)
          lathe(
            'Bolt' + i,
            'chrome',
            p,
            [
              [0.1, 0],
              [10, 0],
              [10, 11],
              [8, 13],
              [0.1, 13],
            ],
            axis,
            6,
          )
        }
      })
      ball('Cap', 'chrome', pos(85), [16, 32, 32])
      ring('Seal', 'ink', pos(100), 15, 1.5, X, 32)
    }
}
