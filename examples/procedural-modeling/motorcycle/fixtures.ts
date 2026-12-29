import * as modeling from 'everlight-engine/modeling'
const forward: modeling.ModelPoint = [-Math.PI / 2, 0, 0]
const light: modeling.ModelPoint = [0, '$lampHeight', -642]
const lamp = modeling.parts(
  modeling.spin(
    'grille',
    light,
    [
      [1, -111],
      [37, -104],
      [68, -92],
      [86, -72],
      [101, -38],
      [103, 6],
      [99, 17],
      [85, 22],
      [4, 16],
    ],
    84,
    forward,
  ),
  modeling.ring('chrome', light, 105, 96, 21, 88, forward),
  modeling.ring('steel', [0, '$lampHeight', -657], 103, 90, 12, 88, forward),
  modeling.ring('ink', [0, '$lampHeight', -664], 94, 1, 7, 88, forward),
  modeling.spin(
    'bulb',
    [0, '$lampHeight', -671],
    [
      [76, -10],
      [86, -10],
      [86, 1],
      [83, 5],
      [78, 5],
      [76, 2],
    ],
    80,
    forward,
  ),
  modeling.ring('rotor', [0, '$lampHeight', -670], 70, 3, 7, 72, forward),
  modeling.ring('bulb', [0, '$lampHeight', -675], 55, 1, 10, 72, forward),
  modeling.pad('grille', [0, '$lampHeight', -682], [161, 12, 10], 5, 2),
  modeling.mirrors((s) =>
    modeling.parts(
      modeling.tube(
        'ink',
        [
          [s * 103, '$lampHeight', -631],
          [s * 111, '$lampHeight', -579],
          [s * 96, 781, -475],
        ],
        12,
        16,
      ),
      modeling.ring('steel', [s * 111, '$lampHeight', -629], 18, 1, 10, 28),
      modeling.ring('flute', [s * 119, '$lampHeight', -629], 10, 0.6, 7, 6),
      modeling.tube(
        'dark',
        [
          [s * 91, 742, -496],
          [s * 179, 740, -531],
        ],
        12,
        12,
      ),
      modeling.ring('amber', [s * 174, 740, -543], 22, 0.8, 21, 32, forward),
    ),
  ),
)
const bars = modeling.mirrors((s) => {
  const hand = (t: number): modeling.ModelPoint => [
    s * t,
    938 - 0.094 * (t - 190),
    -463 + 0.29 * (t - 190),
  ]
  const clock: modeling.ModelPoint = [0.49, 0, 0]
  const mirror: modeling.ModelPoint = [-1.25, -s * 0.5, 0]
  return modeling.parts(
    modeling.tube(
      'chrome',
      modeling.curvePath(
        [
          [0, 903, -435],
          [s * 73, 907, -440],
          [s * 155, 936, -478],
          [s * 198, 938, -461],
          [s * 347, 925, -418],
        ],
        18,
      ),
      13,
      20,
    ),
    modeling.tube('dark', [hand(168), hand(215)], 32, 24),
    modeling.tube('rubber', [hand(218), hand(348)], 20, 20),
    ...Array.from({ length: 12 }, (_, i) =>
      modeling.tube('grille', [hand(222 + 10 * i), hand(226 + 10 * i)], 21.5, 16),
    ),
    modeling.tube('steel', [hand(348), hand(367)], 22, 20),
    modeling.tube(
      'flute',
      modeling.curvePath(
        [
          [s * 168, 929, -459],
          [s * 207, 921, -523],
          [s * 234, 918, -526],
          [s * 318, 906, -492],
          [s * 364, 893, -482],
        ],
        18,
      ),
      7,
    ),
    modeling.ring('alloy', [s * 364, 893, -482], 11, 1, 13, 18),
    modeling.tube(
      'ink',
      modeling.curvePath(
        [
          [s * 188, 928, -461],
          [s * 165, 889, -534],
          [s * 114, 860, -568],
          [s * 104, 769, -537],
          [s * 79, 726, -463],
        ],
        18,
      ),
      5,
      8,
    ),
    modeling.tube(
      'ink',
      modeling.curvePath(
        [
          [s * 186, 949, -457],
          [s * 211, 978, -458],
          [s * 312, 1028, -447],
          [s * 373, 1036, -430],
        ],
        12,
      ),
      6,
      12,
    ),
    modeling.ring('grille', [s * 390, 1041, -433], 48, 0.6, 19, 48, mirror),
    modeling.ring('steel', [s * 385, 1043, -424], 43, 0.5, 4, 48, mirror),
    modeling.ring('grille', [s * 56, 922, -519], 53, 0.5, 88, 48, clock),
    modeling.ring('alloy', [s * 56, 964, -497], 55, 42, 11, 48, clock),
    modeling.ring('instrument', [s * 56, 965, -497], 47, 0.5, 4, 48, clock),
    modeling.tube(
      'steel',
      [
        [s * 55, 926, -518],
        [s * 62, 885, -443],
      ],
      10,
    ),
  )
})
// Width is swept over the circular tyre with a convex crown.
function fender(
  z: number,
  y: number,
  r: number,
  width: number,
  start: number,
  span: number,
  role: string,
) {
  const angle: modeling.ModelTerm = ['+', start, ['*', '$u', span]]
  const offset: modeling.ModelTerm = ['-', ['*', 2, '$v'], 1]
  const radius: modeling.ModelTerm = ['-', r, ['*', 19, ['**', offset, 2]]]
  return modeling.sheet(
    role,
    66,
    16,
    modeling.list(
      ['*', width, offset],
      ['+', y, ['*', radius, ['cos', angle]]],
      ['+', z, ['*', radius, ['sin', angle]]],
    ),
    true,
  )
}
export const fixtures = [
  modeling.group('lamp', '원형 전조등과 방향지시등', lamp, undefined, { lampHeight: 'length.mm' }),
  modeling.group('handlebar', '핸들바와 계기판', bars),
  modeling.group(
    'mudguards',
    '앞뒤 머드가드',
    modeling.parts(
      fender(-710, 318, 351, 71, -0.88, 2.06, 'body'),
      fender(710, 328, 363, 88, -1.15, 1.72, 'dark'),
      modeling.mirrors((s) =>
        modeling.parts(
          modeling.tube(
            'steel',
            [
              [s * 77, 412, -613],
              [s * 75, 568, -480],
              [s * 69, 568, -483],
            ],
            8,
          ),
          modeling.tube(
            'grille',
            [
              [s * 83, 464, -618],
              [s * 78, 593, -732],
              [s * 64, 631, -785],
            ],
            8,
          ),
        ),
      ),
    ),
  ),
]
