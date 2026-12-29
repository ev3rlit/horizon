import * as modeling from 'everlight-engine/modeling'

const origin: modeling.ModelPoint = [0, 0, 0]

// Each section supplies the station, centre height and two elliptical radii.
// A Catmull-Rom section curve and a circular span stay editable in the saved module.
type Section = [number, number, number, number]
function loft(
  role: string,
  profile: Section[],
  shift: modeling.ModelTerm = 0,
  band?: [number, number],
  groove = 4,
) {
  const sections = modeling.list(...profile.map((row) => modeling.list(...row)))
  const n = profile.length - 1
  const sample = (i: number) => ['at', '$stations', ['max', 0, ['min', n, modeling.add('$index', i)]]]
  const axis = (i: number) => [
    '+',
    ...['A', 'B'].map((k, j) =>
      modeling.add(
        modeling.multiply('$w' + k, ['at', '$' + k, i]),
        modeling.multiply('$w' + (j ? 'D' : 'C'), ['at', j ? '$D' : '$C', i]),
      ),
    ),
  ]
  const crown: modeling.ModelTerm = ['max', 0, '$s']
  const ridge =
    role === 'saddle'
      ? modeling.multiply(
          modeling.multiply(crown, crown),
          modeling.multiply(-groove, ['**', ['cos', modeling.multiply(Math.PI / 33, axis(0))], 8]),
        )
      : 0
  const lift =
    role === 'saddle'
      ? modeling.add(modeling.multiply(shift, modeling.add(0.5, modeling.multiply(0.5, '$s'))), ridge)
      : shift
  const pt = [
    'let',
    [
      ['pos', modeling.multiply(n, '$v')],
      ['index', ['min', n - 1, ['max', 0, ['round', ['-', '$pos', 0.5]]]]],
      ['t', ['-', '$pos', '$index']],
      ['t2', modeling.multiply('$t', '$t')],
      ['t3', modeling.multiply('$t2', '$t')],
      ['A', sample(-1)],
      ['B', sample(0)],
      ['C', sample(1)],
      ['D', sample(2)],
      ['wA', modeling.multiply(-0.5, modeling.add(['-', '$t', modeling.multiply(2, '$t2')], '$t3'))],
      [
        'wB',
        modeling.add(1, modeling.add(modeling.multiply(-2.5, '$t2'), modeling.multiply(1.5, '$t3'))),
      ],
      [
        'wC',
        modeling.add(
          modeling.multiply(0.5, '$t'),
          modeling.add(modeling.multiply(2, '$t2'), modeling.multiply(-1.5, '$t3')),
        ),
      ],
      ['wD', modeling.multiply(0.5, ['-', '$t3', '$t2'])],
      [
        'angle',
        band
          ? modeling.add(band[0], modeling.multiply(band[1] - band[0], '$u'))
          : modeling.multiply(-(2 * Math.PI), '$u'),
      ],
      ['s', ['sin', '$angle']],
      ['c', ['cos', '$angle']],
    ],
    modeling.list(
      modeling.multiply(
        modeling.add(axis(2), band ? 1 : 0),
        modeling.multiply('$c', ['-', 1, modeling.multiply(0.15, '$s')]),
      ),
      modeling.add(
        modeling.add(axis(1), lift),
        modeling.multiply(modeling.add(axis(3), band ? 1 : 0), '$s'),
      ),
      axis(0),
    ),
  ]
  return [
    'let',
    [['stations', sections]],
    modeling.sheet(role, band ? 8 : 64, role === 'saddle' ? 192 : n * 6, pt),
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
const tank = modeling.parts(
  loft('body', tankProfile),
  loft('ivory', tankProfile, 0, [0.32, 0.155]),
  loft('ivory', tankProfile, 0, [Math.PI - 0.155, Math.PI - 0.32]),
  loft('ink', tankProfile, 0, [0.1, 0.062]),
  loft('ink', tankProfile, 0, [Math.PI - 0.062, Math.PI - 0.1]),
  modeling.ring('ink', [0, 958, -213], 52, 1, 10, 44, origin),
  modeling.ring('flute', [0, 966, -213], 47, 1, 9, 44, origin),
  modeling.ring('dark', [0, 970, -213], 35, 1, 4, 44, origin),
  modeling.pad('steel', [0, 975, -213], [19, 5, 36], 2, 0.6),
)
const height: modeling.ModelTerm = ['-', '$saddleHeight', 790]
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
export function seat(trim?: modeling.ModelTerm) {
  return modeling.parts(
    loft('saddle', seatProfile, height, undefined, trim ? 8 : 4),
    trim ??
      modeling.mirrors((s) =>
        modeling.tube(
          'thread',
          [
            [s * 108, modeling.add(modeling.multiply(0.5, height), 768), 89],
            [s * 153, modeling.add(modeling.multiply(0.5, height), 750), 180],
            [s * 164, modeling.add(modeling.multiply(0.5, height), 750), 305],
            [s * 168, modeling.add(modeling.multiply(0.5, height), 765), 452],
            [s * 156, modeling.add(modeling.multiply(0.5, height), 787), 537],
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
    modeling.pad('red', [0, modeling.add(height, 780), 834], [155, 26, 25], 10, 6),
    modeling.pad('ink', [0, modeling.add(height, 745), 718], [222, 41, 180], 17, 7, [0.055, 0, 0]),
  )
}
const side = modeling.mirrors((s) =>
  modeling.parts(
    [
      'make',
      'panel',
      'dark',
      modeling.list(s * 117, 580, 288),
      modeling.list(
        modeling.list(-178, 114),
        modeling.list(-23, -97),
        modeling.list(48, -98),
        modeling.list(120, 109),
      ),
      17,
      24,
      6,
      modeling.list(0, -Math.PI / 2, 0),
    ],
    modeling.ring('steel', [s * 133, 603, 248], 51, 1, 9),
    modeling.ring('ink', [s * 140, 603, 248], 46, 1, 7),
    ...[-1, 0, 1].map((n) =>
      modeling.pad('ivory', [s * 145, 603 + n * 11, 248], [3, 5, 55 - n * n * 11], 1, 0, [0.19, 0, 0]),
    ),
  ),
)
export const body = [
  modeling.group('tank', '연료 탱크와 핀스트라이프', tank),
  modeling.group('saddle', '가죽 시트와 테일 카울', seat(), undefined, { saddleHeight: 'length.mm' }),
  modeling.group('sideCovers', '사이드 커버', side),
]
