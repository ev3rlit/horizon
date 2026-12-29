import { group, list, parts, ring, mirrors, origin, pad, tube, tau, type Term } from './workshop'

// Each section supplies the station, centre height and two elliptical radii.
// A Catmull-Rom section curve and a circular span stay editable in the saved module.
type Section = [number, number, number, number]
const plus = (a: Term, b: Term): Term => ['+', a, b]
const times = (a: Term, b: Term): Term => ['*', a, b]
function loft(role: string, profile: Section[], shift: Term = 0, band?: [number, number], groove = 4) {
  const sections = list(...profile.map((row) => list(...row)))
  const n = profile.length - 1
  const sample = (i: number) => ['at', '$stations', ['max', 0, ['min', n, plus('$index', i)]]]
  const axis = (i: number) => [
    '+',
    ...['A', 'B'].map((k, j) =>
      plus(
        times('$w' + k, ['at', '$' + k, i]),
        times('$w' + (j ? 'D' : 'C'), ['at', j ? '$D' : '$C', i]),
      ),
    ),
  ]
  const crown: Term = ['max', 0, '$s']
  const ridge =
    role === 'saddle'
      ? times(times(crown, crown), times(-groove, ['**', ['cos', times(Math.PI / 33, axis(0))], 8]))
      : 0
  const lift = role === 'saddle' ? plus(times(shift, plus(0.5, times(0.5, '$s'))), ridge) : shift
  const pt = [
    'let',
    [
      ['pos', times(n, '$v')],
      ['index', ['min', n - 1, ['max', 0, ['round', ['-', '$pos', 0.5]]]]],
      ['t', ['-', '$pos', '$index']],
      ['t2', times('$t', '$t')],
      ['t3', times('$t2', '$t')],
      ['A', sample(-1)],
      ['B', sample(0)],
      ['C', sample(1)],
      ['D', sample(2)],
      ['wA', times(-0.5, plus(['-', '$t', times(2, '$t2')], '$t3'))],
      ['wB', plus(1, plus(times(-2.5, '$t2'), times(1.5, '$t3')))],
      ['wC', plus(times(0.5, '$t'), plus(times(2, '$t2'), times(-1.5, '$t3')))],
      ['wD', times(0.5, ['-', '$t3', '$t2'])],
      ['angle', band ? plus(band[0], times(band[1] - band[0], '$u')) : times(-tau, '$u')],
      ['s', ['sin', '$angle']],
      ['c', ['cos', '$angle']],
    ],
    list(
      times(plus(axis(2), band ? 1 : 0), times('$c', ['-', 1, times(0.15, '$s')])),
      plus(plus(axis(1), lift), times(plus(axis(3), band ? 1 : 0), '$s')),
      axis(0),
    ),
  ]
  return [
    'let',
    [['stations', sections]],
    ['make', 'sheet', role, band ? 8 : 64, role === 'saddle' ? 192 : n * 6, ['fn', ['u', 'v'], pt]],
  ]
}
const tankProfile: Section[] = [
  [-413, 814, 3, 2],
  [-403, 815, 84, 65],
  [-368, 818, 152, 113],
  [-304, 819, 185, 134],
  [-206, 816, 196, 143],
  [-103, 808, 183, 136],
  [-10, 796, 151, 110],
  [71, 781, 117, 74],
  [127, 765, 84, 47],
  [145, 763, 54, 30],
  [151, 763, 3, 2],
]
const tank = parts(
  loft('body', tankProfile),
  loft('ivory', tankProfile, 0, [0.32, 0.155]),
  loft('ivory', tankProfile, 0, [Math.PI - 0.155, Math.PI - 0.32]),
  loft('ink', tankProfile, 0, [0.1, 0.062]),
  loft('ink', tankProfile, 0, [Math.PI - 0.062, Math.PI - 0.1]),
  ring('ink', [0, 958, -213], 52, 1, 10, 44, origin),
  ring('flute', [0, 966, -213], 47, 1, 9, 44, origin),
  ring('dark', [0, 970, -213], 35, 1, 4, 44, origin),
  pad('steel', [0, 975, -213], [19, 5, 36], 2, 0.6),
)
const height: Term = ['-', '$saddleHeight', 790]
export const seatProfile: Section[] = [
  [64, 762, 4, 2],
  [90, 760, 105, 30],
  [161, 751, 146, 41],
  [256, 748, 159, 42],
  [368, 755, 165, 45],
  [464, 767, 166, 48],
  [536, 789, 155, 49],
  [568, 803, 140, 41],
  [579, 807, 100, 25],
  [584, 807, 4, 2],
]
export function seat(trim?: Term) {
  return parts(
    loft('saddle', seatProfile, height, undefined, trim ? 8 : 4),
    trim ??
      mirrors((s) =>
        tube(
          'thread',
          [
            [s * 108, plus(times(0.5, height), 768), 89],
            [s * 153, plus(times(0.5, height), 750), 180],
            [s * 164, plus(times(0.5, height), 750), 305],
            [s * 168, plus(times(0.5, height), 765), 452],
            [s * 156, plus(times(0.5, height), 787), 537],
          ],
          2,
          8,
        ),
      ),
    loft(
      'body',
      [
        [478, 802, 4, 1],
        [505, 804, 115, 32],
        [542, 811, 149, 60],
        [602, 819, 158, 79],
        [684, 817, 152, 72],
        [768, 804, 131, 50],
        [821, 790, 92, 29],
        [839, 788, 53, 17],
        [844, 788, 2, 1],
      ],
      height,
    ),
    pad('red', [0, plus(height, 780), 834], [155, 26, 25], 10, 6),
    pad('ink', [0, plus(height, 745), 718], [222, 41, 180], 17, 7, [0.055, 0, 0]),
  )
}
const side = mirrors((s) =>
  parts(
    [
      'make',
      'panel',
      'dark',
      list(s * 117, 580, 288),
      list(list(-178, 114), list(-23, -97), list(48, -98), list(120, 109)),
      17,
      24,
      6,
      list(0, -Math.PI / 2, 0),
    ],
    ring('steel', [s * 133, 603, 248], 51, 1, 9),
    ring('ink', [s * 140, 603, 248], 46, 1, 7),
    ...[-1, 0, 1].map((n) =>
      pad('ivory', [s * 145, 603 + n * 11, 248], [3, 5, 55 - n * n * 11], 1, 0, [0.19, 0, 0]),
    ),
  ),
)
export const body = [
  group('tank', '연료 탱크와 핀스트라이프', tank),
  group('saddle', '가죽 시트와 테일 카울', seat(), undefined, { saddleHeight: 'length.mm' }),
  group('sideCovers', '사이드 커버', side),
]
