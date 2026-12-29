import * as modeling from 'everlight-engine/modeling'

const origin: modeling.ModelPoint = [0, 0, 0]

// Shared spoked alloy wheel. The two tyres have different carcass sections.
function tyre(w: number, r: number) {
  const side = [
    [231, 0.79 * w],
    [235, 0.84 * w],
    [253, 0.98 * w],
    [267, w],
    [r - 34, w * 0.973],
    [r - 24, w * 0.895],
    [r - 14, w * 0.755],
    [r - 6, w * 0.53],
    [r - 1.4, w * 0.255],
  ]
  return modeling.parts(
    modeling.spin('rubber', origin, [...side.map(([y, x]) => [y, -x]), [r, 0], ...side.reverse()], 96),
    modeling.mirrors((s) =>
      modeling.parts(
        modeling.ring('tread', [s * w, 0, 0], 272, 269, 1.5, 88),
        modeling.ring('rubber', [s * w * 0.975, 0, 0], 258, 256, 3, 88),
        modeling.spin(
          'grille',
          origin,
          [
            [205, s * 18],
            [222, s * 18],
            [232, s * w * 0.83],
            [237, s * w * 0.84],
            [237, s * w * 0.76],
            [219, 0],
            [205, 0],
          ],
          88,
        ),
        modeling.ring('alloy', [s * (w * 0.84), 0, 0], 235, 230, 2, 88),
      ),
    ),
  )
}
const atFront = modeling.site('front', [0, 318, -710]),
  atRear = modeling.site('rear', [0, 328, 710])
const spokes = modeling.mirrors((s) =>
  modeling.repeatRadial(20, (a, i) => {
    const a0 = a + s * 0.06
    const start = modeling.radial(s * 38, 51, a0 + (i % 2 === 0 ? 0.52 : -0.52))
    return modeling.parts(
      modeling.tube('flute', [start, modeling.radial(s * 9, 214, a0)], 2.25, 7),
      modeling.tube('alloy', [modeling.radial(s * 11, 193, a0), modeling.radial(s * 9, 207, a0)], 4, 8),
    )
  }),
)
const bolt = (at: modeling.ModelPoint) => modeling.ring('flute', at, 7, 0.6, 5, 6)
function brake(r: number, offset: number) {
  return modeling.parts(
    modeling.ring('rotor', [offset, 0, 0], r, r - 36, 5, 88),
    modeling.ring('steel', [offset, 0, 0], r - 4, r - 5, 5.5, 88),
    modeling.ring('dark', [offset, 0, 0], r - 33, r - 44, 6),
    modeling.repeatRadial(8, (a) =>
      modeling.parts(
        modeling.tube(
          'grille',
          [modeling.radial(offset, 38, a + 0.42), modeling.radial(offset, r - 40, a)],
          10,
        ),
        modeling.ring('brass', modeling.radial(offset + 3, r - 37, a), 8, 4, 3, 16),
        bolt(modeling.radial(offset + 4, 43, a)),
      ),
    ),
    modeling.repeatRadial(32, (a, i) =>
      modeling.ring('liner', modeling.radial(offset + 2.5, r - 10 - (i % 3) * 7, a), 3.7, 0.1, 0.42, 8),
    ),
  )
}
export const wheels = [
  modeling.group('frontTyre', '앞 타이어', tyre(54, 318), [atFront]),
  modeling.group('rearTyre', '뒤 타이어', tyre(76, 328), [atRear]),
  modeling.group(
    'wheel',
    '교차 스포크 휠',
    modeling.parts(
      modeling.ring('flute', origin, 211, 205, 34, 96),
      modeling.ring('dark', origin, 44, 10, 136),
      modeling.mirrors((s) =>
        modeling.parts(
          modeling.ring('alloy', [s * 36, 0, 0], 59, 20, 8),
          modeling.ring('flute', [s * 64, 0, 0], 27, 12, 14),
          modeling.ring('steel', [s * 74, 0, 0], 18, 1, 11, 6),
        ),
      ),
      spokes,
    ),
    [atFront, atRear],
  ),
  modeling.group('frontBrake', '앞 브레이크 디스크', brake(157, 62), [atFront]),
  modeling.group('rearBrake', '뒤 브레이크 디스크', brake(119, 75), [atRear]),
]
