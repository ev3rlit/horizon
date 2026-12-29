import * as modeling from 'everlight-engine/modeling'

const drive = modeling.mirrors((s) => {
  const cover = (y: number, z: number, r: number, x: number) => {
    const center: modeling.ModelPoint = [x * s, y, z]
    return modeling.parts(
      modeling.spin('grille', center, [
        [1, -42],
        [r - 6, -42],
        [r, -32],
        [r, 32],
        [r - 6, 42],
        [1, 42],
      ]),
      modeling.ring('alloy', [s * (x + 42), y, z], r - 5, r - 9, 3),
      modeling.ring('dark', [s * (x + 45), y, z], r - 18, 0.5, 10),
      modeling.ring('steel', [s * (x + 51), y, z], r - 22, r - 25, 4),
      modeling.repeatRadial(8, (a) =>
        modeling.ring(
          'flute',
          [s * (x + 43), y + (r - 13) * Math.sin(a), z + (r - 13) * Math.cos(a)],
          5,
          0.6,
          7,
          6,
        ),
      ),
    )
  }
  return modeling.parts(
    cover(320, -118, 109, 161),
    cover(321, 45, 86, 137),
    modeling.ring('alloy', [s * 213, 320, -118], 29, 0.3, 6),
    modeling.ring('grille', [s * 217, 320, -118], 24, 0.3, 5),
    ...[-1, 0, 1].map((n) =>
      modeling.pad('brass', [s * 221, 320 + n * 7, -118], [2, 3, 23 - n * n * 5], 0, 0, [0.19, 0, 0]),
    ),
    modeling.pad('steel', [s * 118, 364, 138], [38, 130, 88], 16, 7, [-0.2, 0, 0]),
    modeling.pad('grille', [s * 136, 451, 46], [38, 158, 122], 15, 7, [0.08, 0, 0]),
  )
})
const cylinder = modeling.mirrors((s) => {
  const x = 85 * s
  return modeling.parts(
    modeling.pad('grille', [x, 483, -152], [154, 212, 167], 19, 8, [-0.14, 0, 0]),
    ...Array.from({ length: 12 }, (_, i) =>
      modeling.parts(
        modeling.pad('dark', [x, 408 + i * 15, -146 - i * 2], [161, 11, 193], 4, 1.6, [-0.135, 0, 0]),
        modeling.pad('flute', [x, 412 + i * 15, -146 - i * 2], [164, 3, 194], 1.2, 0.55, [-0.135, 0, 0]),
      ),
    ),
    modeling.pad('steel', [x, 595, -174], [167, 58, 201], 22, 10, [-0.135, 0, 0]),
    modeling.pad('grille', [x, 625, -178], [159, 40, 191], 16, 7, [-0.135, 0, 0]),
    ...[-1, 1].map((v) =>
      modeling.parts(
        modeling.ring('alloy', [152 * s, 601, -168 + 48 * v], 27, 2, 37),
        modeling.ring('dark', [172 * s, 601, -168 + 48 * v], 22, 1, 6),
        modeling.ring('flute', [s * 175, 601, -168 + 48 * v], 8, 0.4, 9, 6),
      ),
    ),
    modeling.tube(
      'chrome',
      [
        [s * 152, 390, -88],
        [s * 151, 574, -115],
      ],
      9,
    ),
    modeling.tube(
      'ink',
      modeling.curvePath(
        [
          [x, 628, -147],
          [s * 133, 674, -124],
          [s * 114, 640, 25],
          [74 * s, 565, 69],
        ],
        22,
      ),
      5,
    ),
    modeling.tube(
      'grille',
      [
        [x, 559, -99],
        [x, 536, 13],
        [x, 541, 127],
      ],
      43,
      24,
    ),
    modeling.tube(
      'alloy',
      [
        [x, 543, -33],
        [x, 536, 1],
      ],
      47,
      24,
    ),
    modeling.tube(
      'dark',
      [
        [x, 535, 48],
        [x, 542, 115],
      ],
      56,
      24,
    ),
    modeling.tube(
      'flute',
      [
        [x, 536, 109],
        [x, 542, 122],
      ],
      59,
      24,
    ),
    modeling.pad('steel', [x, 483, 7], [75, 58, 82], 12, 5),
  )
})
const exhaust = modeling.mirrors((s) => {
  const bend = modeling.curvePath(
    [
      [s * 87, 550, -236],
      [s * 104, 527, -303],
      [s * 161, 473, -356],
      [s * 168, 355, -361],
      [s * 167, 220, -321],
      [s * 169, 170, -260],
      [s * 169, 157, -146],
      [s * 175, 160, 91],
      [s * 180, 187, 267],
      [s * 187, 212, 333],
    ],
    48,
  )
  const point = (z: number): modeling.ModelPoint => [s * 188, 212 + 0.18 * (z - 333), z]
  const axis: modeling.ModelPoint = [Math.PI / 2 - 0.178, 0, 0]
  return modeling.parts(
    modeling.tube('alloy', bend, 23, 20),
    ...[3, 5, 7, 10, 13, 16, 19, 22, 25, 28].map((i) => {
      const edge = (j: number) => bend[i][j] + (bend[i + 1][j] - bend[i][j]) * 0.086
      return modeling.tube('steel', [bend[i], [edge(0), edge(1), edge(2)]], 23.6, 20)
    }),
    modeling.tube('steel', [point(305), point(340)], 28, 20),
    modeling.spin(
      'steel',
      point(525),
      [
        [17, -201],
        [26, -201],
        [33, -162],
        [58, -52],
        [61, 84],
        [58, 180],
        [55, 197],
        [33, 203],
        [20, 178],
      ],
      56,
      axis,
    ),
    modeling.spin(
      'grille',
      point(519),
      [
        [36, -134],
        [42, -140],
        [61, -52],
        [63, 72],
        [60, 164],
        [53, 167],
      ],
      48,
      axis,
    ),
    ...[472, 656, 680].map((z) =>
      modeling.ring('alloy', point(z), z === 472 ? 62 : 61, 52, 7, 48, axis),
    ),
    modeling.ring('flute', point(710), 55, 29, 13, 48, axis),
    modeling.ring('ink', point(720), 30, 1, 10, 40, axis),
    modeling.tube(
      'grille',
      [
        [s * 145, 450, 279],
        [s * 185, 257, 501],
      ],
      11,
    ),
    modeling.tube(
      'dark',
      [
        [s * 117, 292, 135],
        [s * 277, 292, 135],
      ],
      16,
    ),
    ...Array.from({ length: 8 }, (_, i) =>
      modeling.ring('rubber', [s * (215 + i * 8), 292, 135], 20, 11, 5, 16),
    ),
    modeling.tube(
      'flute',
      [
        [s * 202, 317, 129],
        [s * 221, 272, 15],
        [s * 249, 272, 15],
      ],
      6,
    ),
  )
})
export const power = [
  modeling.group(
    'motor',
    '엔진 하부와 양쪽 커버',
    modeling.parts(
      drive,
      modeling.pad('steel', [0, 291, -29], [287, 188, 342], 41, 16),
      modeling.pad('grille', [0, 224, -80], [272, 61, 243], 17, 6),
    ),
  ),
  modeling.group('cylinders', '공랭식 병렬 2기통', cylinder),
  modeling.group('exhaust', '트윈 배기와 발판', exhaust),
  modeling.group(
    'drive',
    '구동 체인',
    modeling.parts(
      modeling.ring('steel', [-87, 328, 710], 120, 98, 8),
      modeling.tube(
        'dark',
        [
          [-89, 445, 710],
          [-89, 421, 155],
        ],
        8,
      ),
      modeling.tube(
        'grille',
        [
          [-89, 211, 710],
          [-89, 294, 155],
        ],
        8,
      ),
      modeling.pad('dark', [-94, 465, 469], [55, 19, 581], 7, 2, [-0.052, 0, 0]),
    ),
  ),
]
