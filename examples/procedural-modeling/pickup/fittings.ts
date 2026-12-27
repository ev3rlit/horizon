import { Vector3 } from 'three'
import { pair, section, single } from './assembly'
import { cabin } from './cab'
import { frontWallDepth } from './parameters'
import { pi, mix, points, type V } from './forming'

// Separate mirror housing, gasket, reflector and indicator on the outer A-pillar foot.
const mirrors = section(
  'mirror',
  '도어 미러와 삼각 받침',
  ['half', 'cowl', 'belt', 'rake', 'cabEnd', 'roof', 'crown'],
  pair,
  (g, d) => {
    const { front, side } = cabin(d)
    const z = front(0.14) + 112
    const [x, y] = side(z, 0.11)
    g.panel(
      'ink',
      [x, y, z],
      [
        [-123, -36],
        [86, -36],
        [82, 89],
        [31, 81],
      ],
      44,
      12,
      5,
      [0, -pi / 2, 0],
    )
    g.tube(
      'dark',
      [
        [x - 18, y - 2, z - 55],
        [x + 65, y - 7, z - 39],
        [x + 126, y + 24, z - 34],
      ],
      28,
      12,
    )
    const cx = d.half + 119,
      cy = y + 56
    const outline = [
      [-132, -36],
      [-86, -66],
      [109, -65],
      [132, -29],
      [121, 79],
      [-125, 60],
    ] as const
    const angle = [0, -0.21, 0] as const
    g.panel('dark', [cx, cy, z - 15], outline, 142, 39, 19, angle)
    g.panel(
      'body',
      [cx + 6, cy + 13, z - 55],
      outline.map(([x, y]) => [x, 0.84 * y]),
      86,
      32,
      18,
      angle,
    )
    g.panel('rubber', [cx - 19, cy, z + 55], outline, 24, 37, 7, angle)
    g.panel(
      'chrome',
      [cx - 21, cy, z + 67],
      outline.map(([x, y]) => [x * 0.9, y * 0.84]),
      8,
      26,
      2,
      angle,
    )
    g.pad('flute', [cx + 37, cy - 13, z - 89], [161, 11, 20], 4, 3, angle)
  },
)
const cockpit = section(
  'cockpit',
  '스티어링과 계기판',
  ['cowl', 'half', 'belt', 'sill'],
  single,
  (g, d) => {
    const x = -0.465 * d.half,
      y = d.belt - 103,
      z = d.cowl + 441
    g.pad('ink', [0, y - 92, z - 85], [286, 328, 54], 21, 10, [-0.19, 0, 0])
    g.pad('dark', [0, y - 80, z - 52], [246, 249, 18], 14, 3, [-0.19, 0, 0])
    g.pad('instrument', [x, y - 10, z - 102], [434, 114, 147], 31, 11)
    g.spin(
      'leather',
      [x, y - 30, z],
      [
        [147, -10],
        [155, -19],
        [174, -17],
        [183, -6],
        [181, 10],
        [169, 18],
        [152, 15],
        [146, 9],
      ],
      60,
      [pi / 2 - 0.27, 0, 0],
    )
    g.pad('leather', [x, y - 27, z], [152, 112, 100], 36, 17, [-0.27, 0, 0])
    g.pad('dark', [x, y - 24, z], [318, 37, 33], 11, 6, [-0.27, 0, 0])
    g.pad('dark', [x, y - 142, z + 31], [35, 125, 21], 9, 4, [-0.27, 0, 0])
    g.pad('carpet', [0, d.sill + 228, z + 123], [260, 254, 825], 40, 18)
  },
)
// The blade, arm and cowl share the installed windscreen coordinates. Positive
// normal offset travels out of the cabin even if the glass tilts or narrows.
export const wipers = section(
  'wiper',
  '앞유리 와이퍼와 암',
  ['half', 'cowl', 'belt', 'rake', 'cabEnd', 'roof', 'crown'],
  single,
  (g, d) => {
    const { screen } = cabin(d)
    function mount(u: number, v: number, h: number, glass = true): V {
      const p = (du: number, dv: number) => new Vector3(...screen(u + du, v + dv, false, glass ? 3 : 0))
      const du = p(0.0001, 0).sub(p(-0.0001, 0))
      const n = p(0, 0.0001).sub(p(0, -0.0001)).cross(du).normalize()
      return p(0, 0).addScaledVector(n, h).toArray()
    }
    for (const [u0, u1, v] of [
      [0.081, 0.466, 0.146],
      [0.47, 0.92, 0.132],
    ]) {
      const at = (t: number, h: number) =>
        mount(mix(u0, u1, t), v + 0.038 * t + 0.005 * Math.sin(t * pi), h)
      g.tube(
        'rubber',
        points(18, (t) => at(t, 3.7)),
        4,
      )
      g.tube(
        'ink',
        points(16, (t) => at(mix(0.055, 0.945, t), 10 + 5 * Math.sin(t * pi))),
        6,
      )
      const pivot = mix(u0, u1, 0.18)
      const foot = mount(pivot, 0.034, 4, false)
      g.tube('dark', [mount(pivot, 0.034, -6, false), mount(pivot, 0.034, 17, false)], 13)
      g.tube('ink', [foot, mount(pivot, 0.034, 23, false), at(0.28, 25), at(0.51, 17)], 6.5)
    }
  },
)
const sportsBar = section(
  'hoop',
  '적재함 보호대',
  ['half', 'start', 'rail', 'roof', 'end'],
  single,
  (g, d) => {
    const x = d.half - 93,
      y = d.rail,
      z = d.start - frontWallDepth + 102 + 36
    const high = d.roof - 77
    for (const side of [-1, 1]) {
      const w = x * side
      const foot = d.end - 209
      g.pad('ink', [w, y + 22, z], [98, 30, 187], 12, 5)
      g.pad('ink', [w, y + 22, foot], [88, 30, 176], 12, 5)
      g.tube(
        'dark',
        [
          [w, y + 23, z - 20],
          [w, y + 116, z - 38],
          [w - side * 44, high - 77, z - 100],
          [w - side * 55, high - 24, z - 102],
          [w - side * 78, high, z - 102],
          [w - side * 151, high, z - 102],
        ],
        36,
        14,
      )
      g.tube(
        'dark',
        [
          [w - side * 22, y + 193, z - 45],
          [w, y + 106, z + 147],
          [w, y + 99, z + 199],
          [w, y + 99, foot - 83],
          [w, y + 86, foot - 29],
          [w, y + 30, foot + 16],
        ],
        27,
        14,
      )
      g.panel(
        'dark',
        [w, y + 44, z + 76],
        [
          [-98, -26],
          [130, -26],
          [166, 133],
          [122, 148],
          [-86, 68],
        ],
        44,
        17,
        7,
        [0, pi / 2, 0],
      )
    }
    g.tube(
      'dark',
      [
        [-x + 147, high, z - 102],
        [x - 147, high, z - 102],
      ],
      36,
      14,
    )
  },
)
export const accessories = [mirrors, cockpit, wipers, sportsBar]
