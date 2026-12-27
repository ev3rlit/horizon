import { type Car, type V, mix, pi, path } from './parts'
import { outerRib } from './fender'
type Panel = (u: number, v: number) => V
export function cabin(car: Car) {
  const roof = car.group('Top')
  const shell: Panel = (u, v) => {
    const a = u * 2 - 1,
      b = v * 2 - 1
    return [
      a * (665 - 31 * b * b),
      1390 - 32 * b * b - 29 * a * a - 16 * a ** 8,
      -393 + b * (742 - a * a * 47),
    ]
  }
  roof.surface('Roof', 'ivory', shell, 50, 52)
  const seal = (tag: string, fn: Panel, role: string, group = roof, r = 12) => {
    group.surface(tag, role, fn, 40, 24)
    for (const e of [0, 1]) {
      group.tube(
        tag + 'Foot' + e,
        'ink',
        Array.from({ length: 41 }, (_, i) => fn(i / 40, e)),
        r,
      )
      group.tube(
        tag + 'Jamb' + e,
        'ink',
        Array.from({ length: 33 }, (_, i) => fn(e, i / 32)),
        r,
      )
    }
  }
  for (const end of [-1, 1]) {
    const h = end > 0 ? 'Screen' : 'RearGlass'
    const screen: Panel = (u, v) => {
      const a = u * 2 - 1
      const p = shell(u, end === 1 ? 1 : 0)
      return [
        mix(a * 736, p[0], v),
        mix(end > 0 ? 897 : 842, p[1], v) + 14 * v * (1 - v),
        mix(end > 0 ? 781 - a * a * 71 : -1570 + a * a * 95, p[2], v) + end * 54 * v * (1 - v),
      ]
    }
    seal(h, screen, 'glass')
    roof.tube(
      h + 'Moulding',
      'chrome',
      Array.from({ length: 49 }, (_, i) => {
        const [x, y, z] = screen(i / 48, 0)
        return [x, y + 8, z + 8 * end]
      }),
      3,
    )
    for (const side of [-1, 1]) {
      const e = side < 0 ? 0 : 1
      roof.tube(
        h + 'Pillar' + side,
        'body',
        Array.from({ length: 38 }, (_, i) => screen(e, i / 37)),
        end > 0 ? 30 : 48,
        16,
      )
      if (end < 0)
        roof.surface(
          'Sail' + side,
          'body',
          (u, v) => {
            const [x, y, z] = screen(e, v)
            return [
              mix(side * mix(791, 647, v), x, u),
              mix(mix(858, 1290, v), y, u),
              mix(mix(-1350, -956, v), z, u),
            ]
          },
          20,
          18,
        )
    }
  }
  for (const s of [-1, 1]) {
    const id = s === 1 ? 'Right' : 'Left',
      fixed = car.group(id + 'Body'),
      d = car.group(id + 'Door', 'door' + s)
    const flank: Panel = (u, v) => {
      const z = mix(-826, 826, u)
      const [x, y] = outerRib(v, z)
      return [s * (x + 5 * Math.sin(pi * u) * Math.sin(pi * v)), y, z]
    }
    const skin =
      (a: number, b: number): Panel =>
      (u, v) =>
        flank((mix(a, b, u) + 826) / 1652, v)
    const a = -478,
      b = 706
    fixed.surface('RearQuarter', 'body', skin(-826, a - 3.5), 26, 32, s < 0)
    fixed.surface('FrontQuarter', 'body', skin(b + 3.5, 826), 18, 32, s < 0)
    const door = skin(a, b)
    d.surface('Skin', 'body', door, 52, 36, s < 0)
    // The roundel is a printed patch, following the crown of the pressed steel.
    d.surface(
      'Number',
      'number',
      (u, v) => {
        const a = u * 2 - 1,
          b = v * 2 - 1
        const [x, y, z] = door(
          0.49 - s * a * Math.sqrt(1 - b * b * 0.5) * 0.17,
          0.32 - b * Math.sqrt(1 - a * a * 0.5) * 0.253,
        )
        return [x + s * 1.15, y, z]
      },
      36,
      28,
    )
    const lower = (z: number, u: number): V => [s * (847 - 37 * u ** 2), 326 - 166 * u, z]
    fixed.surface('Rocker', 'body', (u, v) => lower(1652 * u - 826, v), 32, 16, s > 0)
    fixed.tube('Sill', 'chrome', [lower(-817, 0.73), lower(817, 0.73)], 5)
    d.box('Backing', 'leather', [s * 781, 559, 115], [63, 511, 1171], 30)
    d.box('Inset', 'saddle', [s * 745, 580, 113], [18, 291, 1012], 9)
    d.box('Arm', 'leather', [s * 709, 541, 65], [80, 55, 402], 22)
    d.tube(
      'Pull',
      'chrome',
      [
        [s * 731, 550, 168],
        [s * 683, 550, 168],
        [s * 684, 686, 290],
        [s * 725, 686, 290],
      ],
      11,
    )
    d.box('Latch', 'steel', [s * 790, 587, -476], [71, 69, 19], 6)
    for (const j of [0, 1]) {
      const z = j ? b : a
      fixed.tube(
        'Seal' + j,
        'ink',
        Array.from({ length: 29 }, (_, i) => skin(z + (j ? 1.75 : -1.75), z)(0, i / 28)),
        2.5,
      )
      fixed.box('Jamb' + j, 'body', [s * 800, 566, z + (j ? 17 : -17)], [78, 521, 25], 11)
      d.box('Return' + j, 'body', [s * 818, 554, z + (j ? -10 : 10)], [59, 450, 14], 7)
      const p: V = [s * 825, j ? 739 : 411, 718]
      d.lathe(
        'Pin' + j,
        'brass',
        p,
        [
          [0.1, -34],
          [11, -34],
          [11, 34],
          [0.1, 34],
        ],
        [0, 0, 0],
        16,
      )
      fixed.box('Hinge' + j, 'steel', [s * 818, p[1], 742], [45, 37, 56], 5)
    }
    d.tube(
      'LowerGap',
      'ink',
      [
        [s * 846, 325, a],
        [s * 846, 325, b],
      ],
      3,
    )
    d.box('HandleBase', 'dark', [s * 846, 708, -338], [21, 38, 177], 10)
    d.box('Handle', 'chrome', [s * 863, 708, -336], [27, 20, 176], 9)
    d.ball('Lock', 'chrome', [s * 853, 650, -386], [9, 13, 13])
    const pane: Panel = (u, v) => {
      const z = mix(-476, mix(699, 267, v), u)
      return [
        s * (mix(772, 652, v) + 14 * Math.sin(v * pi) + 9 * Math.sin(pi * u)),
        mix(875 + 4 * u, 1317 - 20 * u ** 4, v),
        z,
      ]
    }
    const quarter: Panel = (u, v) => [
      s * mix(770, 655, v),
      mix(865 - 19 * (1 - u), 1313 - 38 * (1 - u) ** 3, v),
      mix(mix(-1433, -1000, v), -509, u),
    ]
    seal('Window', pane, 'glass', d, 14)
    seal('Quarter', quarter, 'glass', fixed, 15)
    fixed.tube(
      'Pillar',
      'body',
      [
        [s * 773, 868, -494],
        [s * 654, 1316, -494],
      ],
      21,
    )
    fixed.tube(
      'Gutter',
      'chrome',
      Array.from({ length: 51 }, (_, i) => shell(s < 0 ? 0 : 1, i / 50)),
      9,
      12,
    )
    fixed.tube(
      'RoofRail',
      'ivory',
      Array.from({ length: 51 }, (_, i) => {
        const [x, y, z] = shell(s < 0 ? 0 : 1, i / 50)
        return [x, y + 7, z]
      }),
      10,
      12,
    )
    for (const [g, f] of [
      [d, pane],
      [fixed, quarter],
    ] as const) {
      g.tube(
        'Waistline',
        'chrome',
        Array.from({ length: 41 }, (_, i) => {
          const [x, y, z] = f(i / 40, 0)
          return [x + s * 12, y - 6, z]
        }),
        5,
      )
      g.tube(
        'WindowTop',
        'chrome',
        Array.from({ length: 41 }, (_, i) => {
          const [x, y, z] = f(i / 40, 1)
          return [x + s * 14, y + 3, z]
        }),
        4,
      )
    }
    const mirror = car.group(id + 'Mirror', 'mirror' + s)
    mirror.tube(
      'Stem',
      'chrome',
      path(
        [
          [s * 796, 816, 533],
          [s * 836, 834, 534],
          [s * 893, 897, 539],
          [s * 954, 906, 545],
        ],
        16,
      ),
      13,
    )
    mirror.box('Shell', 'chrome', [s * 968, 911, 539], [152, 96, 77], 35, [0, s * 0.18, 0])
    mirror.box('Rubber', 'ink', [s * 969, 911, 502], [139, 85, 16], 8, [0, s * 0.18, 0])
    mirror.box('Mirror', 'chrome', [s * 969, 911, 494], [125, 75, 7], 3, [0, s * 0.18, 0])
    roof.tube(
      'Wiper' + s,
      'ink',
      path(
        [
          [s * 502, 917, 751],
          [s * 348, 945, 762],
          [s * 167, 944, 761],
        ],
        18,
      ),
      6,
    )
    roof.box('Blade' + s, 'dark', [s * 320, 947, 756], [480, 12, 12], 5, [0, s * 0.06, -s * 0.048])
  }
  roof.box('Cowl', 'body', [0, 863, 749], [1480, 72, 128], 30)
  roof.box('Shelf', 'leather', [0, 805, -1244], [1450, 41, 645], 20)
}
