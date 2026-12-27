import { type Car, type V, mix, pi, path } from './parts'
import { outerRib, hood } from './fender'
type Panel = (u: number, v: number) => V
export function cabin(car: Car) {
  const roof = car.group('Top')
  const shell: Panel = (u, v) => {
    const a = u * 2 - 1,
      b = v * 2 - 1
    return [
      a * (650 - 20 * b * b),
      1390 -
        (b < 0 ? 44 : 11) * b * b -
        (b < 0 ? 48 : 57) * b ** 4 -
        37 * a * a -
        39 * a ** 8 +
        43 * a * a * b * b,
      -393 + b * (742 - a * a * 47),
    ]
  }
  roof.surface('Roof', 'ivory', shell, 50, 52)
  roof.surface(
    'Headliner',
    'leather',
    (u, v) => {
      const [x, y, z] = shell(u, v)
      return [x, y - 8, z]
    },
    40,
    36,
    true,
  )
  // A shallow boxed crossmember ties both painted sill ends together below the foot wells.
  roof.box('Crossmember', 'body', [0, 207, -790], [1490, 94, 56], 8)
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
        mix(a * 765, p[0], v),
        mix(end > 0 ? 897 : 886, p[1], v) + (end > 0 ? 14 : 50) * v * (1 - v),
        mix(end > 0 ? 829 - a * a * 60 : -1744 + a * a * 48, p[2], v) + end * 54 * v * (1 - v),
      ]
    }
    seal(h, screen, 'glass')
    if (end > 0)
      roof.surface(
        'Scuttle',
        'body',
        (u, v) => {
          const [x, y, z] = screen(u, 0)
          const cowl = 850 - 49 * (x / 756) ** 2
          return [mix(x, x * 1.057, v), mix(y, hood(cowl) - 8, v), mix(z, cowl, v)]
        },
        48,
        8,
      )
    if (end < 0)
      roof.surface(
        'BacklightReturn',
        'body',
        (u, v) => {
          const [x, y, z] = screen(u, 0)
          const drop = z - 141
          return [mix(x, x * 0.92, v), mix(y, hood(drop) - 2, v) + 8 * Math.sin(pi * v), mix(z, drop, v)]
        },
        48,
        6,
        true,
      )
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
        end > 0 ? 26 : 29,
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
      b = 659
    fixed.surface('RearQuarter', 'body', skin(-826, a - 3.5), 26, 32, s < 0)
    fixed.surface('FrontQuarter', 'body', skin(b + 3.5, 826), 18, 32, s < 0)
    const base = skin(a, b)
    const door: Panel = (u, v) => base(u, 0.005 + 0.995 * v)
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
    const lower = (z: number, u: number): V => [
      s * (847 + 105 * u * (1 - u) - 105 * u ** 2),
      326 - 166 * (1 - (1 - u) ** 2.35),
      z,
    ]
    fixed.surface('Rocker', 'body', (u, v) => lower(1652 * u - 826, v), 32, 16, s > 0)
    // A folded steel return closes the rocker against the floor at the pinch weld.
    fixed.surface(
      'PinchWeld',
      'body',
      (u, v) => [s * (742 - 53 * v), 160 + 5 * v, 1652 * u - 826],
      32,
      3,
      s > 0,
    )
    // Flanged end plates close the pressed sill inside the wheel housings.
    for (const end of [-1, 1]) {
      fixed.surface(
        'SillEnd' + end,
        'body',
        (u, v) => {
          const [x, y] = lower(end * 826, v)
          return [mix(x, s * 715, u), y, end * (826 - 3 * u)]
        },
        8,
        24,
        end * s < 0,
      )
    }
    fixed.tube('Sill', 'chrome', [lower(-817, 0.73), lower(817, 0.73)], 5)
    fixed.box('Threshold', 'body', [s * 793, 298, 86], [86, 56, 1166], 12)
    d.box('Backing', 'leather', [s * 757, 556, 90], [32, 444, 1115], 15)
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
    d.box('Latch', 'steel', [s * 790, 587, -463], [71, 69, 19], 6)
    for (const j of [0, 1]) {
      const z = j ? b : a
      fixed.tube(
        'Seal' + j,
        'ink',
        Array.from({ length: 29 }, (_, i) => skin(z + (j ? 1.75 : -1.75), z)(0, i / 28)),
        2.5,
      )
      fixed.box('Jamb' + j, 'body', [s * 800, 566, z + (j ? 17 : -17)], [78, 521, 25], 11)
      d.box('Return' + j, 'body', [s * 809, 548, z + (j ? -13 : 10)], [56, 421, 14], 7)
      const h = j ? 638 : 411
      d.box('HingeLeaf' + j, 'steel', [s * 799, h, 630], [57, 122, 12], 5)
      d.box('HingeRib' + j, 'steel', [s * 801, h, 616], [39, 50, 19], 4)
      d.lathe(
        'HingeBarrel' + j,
        'chrome',
        [s * 793, h, 605],
        [
          [0.1, -30],
          [8, -30],
          [11, -25],
          [11, -16],
          [10, -15],
          [10, 15],
          [11, 16],
          [11, 25],
          [8, 30],
          [0.1, 30],
        ],
        [0, 0, 0],
        16,
      )
      d.lathe(
        'HingeKnuckle' + j,
        'brass',
        [s * 793, h, 605],
        [
          [9, -12],
          [12, -12],
          [12, 12],
          [9, 12],
        ],
        [0, 0, 0],
        16,
      )
      for (const sign of [-1, 1]) {
        const y = h + sign * 42
        d.lathe(
          'HingeRing' + j + sign,
          'chrome',
          [s * 806, y, 621],
          [
            [6, -3],
            [10, -3],
            [10, 3],
            [6, 3],
          ],
          [Math.PI / 2, 0, 0],
          16,
        )
        d.lathe(
          'HingeBolt' + j + sign,
          'brass',
          [s * 806, y, 614],
          [
            [0.1, -5],
            [7, -5],
            [7, 5],
            [0.1, 5],
          ],
          [Math.PI / 2, 0, 0],
          6,
        )
      }

      const p: V = [s * 825, j ? 540 : 411, 718]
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
        [s * 846, 327, a],
        [s * 846, 327, b],
      ],
      3,
    )
    d.box('HandleBase', 'dark', [s * 846, 708, -338], [21, 38, 177], 10)
    d.box('Handle', 'chrome', [s * 863, 708, -336], [27, 20, 176], 9)
    d.ball('Lock', 'chrome', [s * 853, 650, -386], [9, 13, 13])
    const pane: Panel = (u, v) => {
      const z = mix(-473, mix(659, 250, v), u)
      return [
        s * (mix(772, 642, v) + 14 * Math.sin(v * pi) + 9 * Math.sin(pi * u)),
        mix(875 + 4 * u, 1293 - 20 * u ** 4, v),
        z,
      ]
    }
    const quarter: Panel = (u, v) => [
      s * mix(770, 643, v),
      mix(865 - 19 * (1 - u), 1295 - 38 * (1 - u) ** 3, v),
      mix(mix(-1433, -1000, v), -534, u),
    ]
    // Fold the header under the rain gutter. Its lower edge is covered by the moving seals.
    const edge = (z: number) => shell(s < 0 ? 0 : 1, ((z + 393) / 695 + 1) / 2)
    for (const [label, window] of [
      ['Side', pane],
      ['Rear', quarter],
    ] as const) {
      fixed.surface(
        label + 'Header',
        'body',
        (u, v) => {
          const [x, y, z] = window(u, 1),
            [rx, ry] = edge(z)
          return [mix(x - s * 8, rx, v), mix(y + 7, ry, v), z]
        },
        36,
        6,
        s < 0,
      )
    }
    fixed.surface(
      'PostWeb',
      'body',
      (u, v) => {
        const a = quarter(1, v),
          b = pane(0, v)
        return [mix(a[0], b[0] - s * 9, u), mix(a[1], b[1], u), mix(a[2], b[2] - 21, u)]
      },
      10,
      18,
      s < 0,
    )
    fixed.surface(
      'QuarterWeb',
      'body',
      (u, v) => {
        const [x, y, z] = quarter(0, v)
        return [
          mix(x, s * mix(791, 647, v), u),
          mix(y, mix(858, 1290, v), u),
          mix(z, mix(-1350, -956, v), u),
        ]
      },
      6,
      20,
      s < 0,
    )
    fixed.surface(
      'FrontWeb',
      'body',
      (u, v) => {
        const [x, y, z] = pane(1, v)
        return [
          mix(x - s * 10, s * mix(765, 630, v), u),
          mix(y, mix(897, 1289, v) + 14 * v * (1 - v), u),
          mix(z + 12, mix(769, 302, v) + 54 * v * (1 - v), u),
        ]
      },
      12,
      28,
      s < 0,
    )
    d.surface(
      'WaistReturn',
      'body',
      (u, v) => {
        const [x, y, z] = pane(u, 0)
        const p = door((z - a) / (b - a), 1)
        return [mix(p[0], x, v), mix(p[1], y, v), z]
      },
      42,
      7,
      s > 0,
    )
    fixed.surface(
      'QuarterReturn',
      'body',
      (u, v) => {
        const [x, y, z] = quarter(u, 0)
        return [mix(s * 656, x, v), mix(hood(z), y, v), z]
      },
      35,
      7,
      s > 0,
    )
    seal('Window', pane, 'glass', d, 14)
    seal('Quarter', quarter, 'glass', fixed, 15)
    fixed.tube(
      'Pillar',
      'body',
      [
        [s * 773, 868, -516],
        [s * 636, 1298, -516],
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
        return [x, y + 1, z]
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
  roof.box('Cowl', 'body', [0, 863, 758], [1422, 72, 128], 30)
  roof.box('Shelf', 'leather', [0, 805, -1244], [1450, 41, 645], 20)
}
