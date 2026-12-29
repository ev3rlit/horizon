import {
  circle,
  group,
  mirrors,
  origin,
  parts,
  radial,
  ring,
  site,
  spin,
  tube,
  type Point,
} from './workshop'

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
  return parts(
    spin('rubber', origin, [...side.map(([y, x]) => [y, -x]), [r, 0], ...side.reverse()], 96),
    mirrors((s) =>
      parts(
        ring('tread', [s * w, 0, 0], 272, 269, 1.5, 88),
        ring('rubber', [s * w * 0.975, 0, 0], 258, 256, 3, 88),
        spin(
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
        ring('alloy', [s * (w * 0.84), 0, 0], 235, 230, 2, 88),
      ),
    ),
  )
}
const atFront = site('front', [0, 318, -710]),
  atRear = site('rear', [0, 328, 710])
const spokes = mirrors((s) =>
  circle(20, (a, i) => {
    const a0 = a + s * 0.06
    const start = radial(s * 38, 51, a0 + (i % 2 === 0 ? 0.52 : -0.52))
    return parts(
      tube('flute', [start, radial(s * 9, 214, a0)], 2.25, 7),
      tube('alloy', [radial(s * 11, 193, a0), radial(s * 9, 207, a0)], 4, 8),
    )
  }),
)
const bolt = (at: Point) => ring('flute', at, 7, 0.6, 5, 6)
function brake(r: number, offset: number) {
  return parts(
    ring('rotor', [offset, 0, 0], r, r - 36, 5, 88),
    ring('steel', [offset, 0, 0], r - 4, r - 5, 5.5, 88),
    ring('dark', [offset, 0, 0], r - 33, r - 44, 6),
    circle(8, (a) =>
      parts(
        tube('grille', [radial(offset, 38, a + 0.42), radial(offset, r - 40, a)], 10),
        ring('brass', radial(offset + 3, r - 37, a), 8, 4, 3, 16),
        bolt(radial(offset + 4, 43, a)),
      ),
    ),
    circle(32, (a, i) =>
      ring('liner', radial(offset + 2.5, r - 10 - (i % 3) * 7, a), 3.7, 0.1, 0.42, 8),
    ),
  )
}
export const wheels = [
  group('frontTyre', '앞 타이어', tyre(54, 318), [atFront]),
  group('rearTyre', '뒤 타이어', tyre(76, 328), [atRear]),
  group(
    'wheel',
    '교차 스포크 휠',
    parts(
      ring('flute', origin, 211, 205, 34, 96),
      ring('dark', origin, 44, 10, 136),
      mirrors((s) =>
        parts(
          ring('alloy', [s * 36, 0, 0], 59, 20, 8),
          ring('flute', [s * 64, 0, 0], 27, 12, 14),
          ring('steel', [s * 74, 0, 0], 18, 1, 11, 6),
        ),
      ),
      spokes,
    ),
    [atFront, atRear],
  ),
  group('frontBrake', '앞 브레이크 디스크', brake(157, 62), [atFront]),
  group('rearBrake', '뒤 브레이크 디스크', brake(119, 75), [atRear]),
]
