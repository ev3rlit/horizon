import * as modeling from 'everlight-engine/modeling'

const rails = modeling.mirrors((s) => {
  const x = 105 * s
  return modeling.parts(
    // Steering head, cradle, rear triangle and subframe.
    modeling.tube(
      'ink',
      [
        [s * 37, 765, -405],
        [x, 660, -380],
        [x, 317, -335],
        [x, 228, -292],
        [x, 186, -245],
        [x, 178, -165],
        [x, 184, 117],
        [x, 211, 177],
        [x, 365, 218],
        [x, 714, 126],
      ],
      18,
      16,
    ),
    modeling.tube(
      'grille',
      [
        [s * 37, 787, -405],
        [x, 692, -182],
        [x, 690, 35],
        [x, 711, 128],
        [x, 732, 461],
        [x, 762, 741],
      ],
      19,
      16,
    ),
    modeling.tube(
      'ink',
      [
        [s * 34, 748, -385],
        [x, 579, -225],
        [x, 389, 176],
        [x, 344, 221],
      ],
      16,
    ),
    modeling.tube(
      'grille',
      [
        [x, 355, 212],
        [x, 397, 239],
        [x, 709, 541],
        [x, 740, 649],
      ],
      14,
    ),
    modeling.tube(
      'steel',
      [
        [x, 390, 213],
        [x, 352, 213],
        [x, 324, 227],
      ],
      36,
      24,
    ),
    modeling.pad('dark', [x, 372, 213], [22, 140, 83], 8, 3, [0.14, 0, 0]),
    // Two box section swingarms. The pivot is ahead of the spring mount.
    modeling.pad('grille', [s * 99, 343, 465], [34, 52, 504], 6, 4, [0.06, 0, 0]),
    modeling.pad('steel', [s * 101, 329, 699], [41, 59, 84], 8, 4),
    modeling.ring('alloy', [s * 125, 330, 710], 22, 7, 10, 24),
    modeling.ring('flute', [s * 131, 330, 710], 14, 1, 8, 6),
    modeling.ring('steel', [s * 146, 359, 214], 25, 6, 12),
    modeling.ring('chrome', [s * 154, 359, 214], 15, 1, 9, 6),
  )
})
const forks = modeling.mirrors((s) => {
  const x = s * 91
  const fork = (y: number): modeling.ModelPoint => [x, y, -678 + (y - 318) * 0.44]
  const segment = (role: string, lo: number, hi: number, r: number) =>
    modeling.tube(role, [fork(lo), fork(hi)], r, 28)
  return modeling.parts(
    segment('steel', 299, 364, 33),
    segment('grille', 332, 571, 31),
    segment('chrome', 570, 734, 21),
    segment('gold', 688, 925, 27),
    segment('ink', 539, 584, 33),
    segment('alloy', 564, 571, 34),
    segment('dark', 688, 718, 35),
    segment('ink', 838, 868, 34),
    segment('steel', 902, 921, 31),
    segment('chrome', 921, 930, 24),
    modeling.pad('grille', [x, 324, -698], [46, 59, 88], 12, 6),
    modeling.ring('steel', [s * 111, 318, -710], 21, 5, 10),
    modeling.ring('chrome', [s * 118, 318, -710], 13, 1, 11, 6),
    modeling.tube('steel', [fork(702), [-x, 702, -509]], 17),
    modeling.pad('caliper', [s * 69, 365, -580], [47, 110, 53], 16, 5, [-0.4, 0, 0]),
    modeling.pad('alloy', [s * 95, 365, -580], [10, 56, 21], 4, 2, [-0.4, 0, 0]),
    modeling.tube(
      'ink',
      [
        [s * 78, 417, -594],
        [s * 110, 536, -530],
        [s * 107, 738, -457],
        [s * 66, 870, -431],
        [s * 155, 914, -385],
      ],
      5,
      8,
    ),
  )
})
const shocks = modeling.mirrors((s) => {
  const x = 136 * s
  const at = (u: number, dx = 0, dz = 0): modeling.ModelPoint => [
    x + dx,
    368 + 359 * u + dz * 0.36,
    658 - 139 * u + dz * 0.932,
  ]
  const spring = Array.from({ length: 181 }, (_, i) =>
    at(
      0.25 + (0.56 * i) / 180,
      29 * Math.cos((2 * Math.PI * i) / 18),
      29 * Math.sin((2 * Math.PI * i) / 18),
    ),
  )
  return modeling.parts(
    modeling.tube('flute', [at(0), at(1)], 15, 16),
    modeling.tube('steel', [at(0.1), at(0.23)], 27, 24),
    modeling.tube('dark', [at(0.23), at(0.25)], 35, 24),
    modeling.tube('gold', [at(0.81), at(0.91)], 34, 24),
    modeling.tube('brass', [at(0.69, 0, 57), at(0.945, 0, 57)], 21, 24),
    modeling.tube('grille', [at(0.9), at(0.93, 0, 57)], 20, 20),
    modeling.tube('alloy', spring, 5, 8),
    ...[0, 1].map((u) =>
      modeling.parts(
        modeling.ring('dark', at(u), 26, 5, 48),
        modeling.ring('flute', at(u, 26 * s), 14, 1, 9, 6),
      ),
    ),
  )
})
export const frame = [
  modeling.group(
    'frame',
    '더블 크래들 프레임',
    modeling.parts(
      rails,
      modeling.tube(
        'grille',
        [
          [0, 690, -514],
          [0, 867, -436],
        ],
        55,
        28,
      ),
      modeling.tube(
        'dark',
        [
          [0, 774, -413],
          [0, 713, 84],
        ],
        37,
        20,
      ),
      modeling.tube(
        'grille',
        [
          [-105, 762, 741],
          [-99, 763, 772],
          [-72, 766, 795],
          [0, 768, 804],
          [72, 766, 795],
          [99, 763, 772],
          [105, 762, 741],
        ],
        16,
      ),
    ),
  ),
  modeling.group(
    'fork',
    '텔레스코픽 포크',
    modeling.parts(
      forks,
      modeling.pad('grille', [0, 850, -442], [255, 37, 85], 16, 7, [0.41, 0, 0]),
      modeling.pad('steel', [0, 706, -505], [238, 30, 76], 12, 6, [0.41, 0, 0]),
    ),
  ),
  modeling.group('shocks', '트윈 코일오버', shocks),
]
