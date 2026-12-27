import { aft, axleSites, pair, section, single } from './assembly'
import { front, nose } from './parameters'
import { pi } from './forming'

export const backbone = section(
  'frame',
  '프레임과 크로스멤버',
  ['end', 'sill', 'cabEnd', 'half', 'clearance', 'rear'],
  single,
  (g, d) => {
    const start = nose + 115
    for (const side of [-1, 1]) {
      g.pad(
        'liner',
        [side * 443, d.clearance + 98, (d.end + start) / 2],
        [104, 160, d.end - start],
        15,
        4,
      )
    }
    for (const z of [start + 100, front + 560, d.cabEnd - 70, d.rear + 555, d.end - 50]) {
      g.pad('dark', [0, d.clearance + 125, z], [1050, 94, 95], 11, 3)
    }
    const floor = front + 540
    g.pad(
      'liner',
      [0, d.sill + 40, (floor + d.cabEnd) / 2],
      [2 * d.half - 133, 118, d.cabEnd - floor],
      25,
      12,
    )
  },
)
export const hubs = section(
  'axle',
  '차축과 브레이크',
  ['track', 'tread', 'rimRadius'],
  axleSites,
  (g, d) => {
    const rotor = d.rimRadius * 0.7
    g.spin(
      'dark',
      [0, 0, 0],
      [
        [50, -d.track],
        [50, 0],
        [0, 0],
      ],
      24,
      undefined,
      false,
    )
    g.spin(
      'rotor',
      [0, 0, 0],
      [
        [51, 14],
        [rotor, 14],
        [rotor, 39],
        [51, 39],
      ],
      56,
    )
    g.spin(
      'ink',
      [0, 0, 0],
      [
        [0, 8],
        [87, 8],
        [88, 57],
        [0, 57],
      ],
      40,
      undefined,
      false,
    )
    g.pad('caliper', [45, 12, -rotor + 15], [62, rotor * 1.04, 58], 15, 8, [0.09, 0, 0])
  },
)
export const wheels = section(
  'wheel',
  '타이어와 휠',
  ['radius', 'tread', 'rimRadius'],
  axleSites,
  (g, d) => {
    const r = d.radius,
      h = d.tread / 2,
      b = d.rimRadius
    g.spin(
      'rubber',
      [0, 0, 0],
      [
        [b, -h * 0.77],
        [b + 23, -h * 0.92],
        [r - 71, -h],
        [r - 32, -h * 0.95],
        [r - 8, -h * 0.8],
        [r, -h * 0.65],
        [r, h * 0.65],
        [r - 8, h * 0.8],
        [r - 32, h * 0.95],
        [r - 71, h],
        [b + 23, h * 0.92],
        [b, h * 0.77],
      ],
      96,
    )
    g.spin(
      'alloy',
      [0, 0, 0],
      [
        [b - 15, -h * 0.78],
        [b, -h * 0.78],
        [b + 6, h * 0.78],
        [b + 4, h * 0.84],
        [b - 10, h * 0.84],
        [b - 16, h * 0.78],
      ],
      72,
    )
    g.spin(
      'dark',
      [0, 0, 0],
      [
        [0, 52],
        [61, 52],
        [66, 82],
        [56, 90],
        [0, 90],
      ],
      48,
      undefined,
      false,
    )
    for (let i = 0; i < 6; i++) {
      const a = (i * pi) / 3,
        y = (b + 40) / 2
      g.pad('alloy', [h * 0.58, y * Math.cos(a), y * Math.sin(a)], [48, b - 43, 45], 7, 3, [a, 0, 0])
    }
  },
)
export const bedSides = section(
  'inside',
  '적재함 측벽과 바닥 날개',
  ['half', 'floor', 'rail', 'start', 'end', 'rear', 'tread', 'radius'],
  pair,
  (g, d) => {
    const wall = d.half - 150,
      inner = d.half - d.tread - 60
    g.pad(
      'liner',
      [wall + 16, (d.floor + d.rail) / 2, (d.start + d.end) / 2],
      [32, d.rail - d.floor, d.end - d.start],
      8,
      4,
    )
    for (const [start, end] of [
      [d.start, d.rear - d.radius - 64],
      [d.rear + d.radius + 64, d.end],
    ]) {
      g.pad(
        'liner',
        [(inner + wall) / 2, d.floor - 19, (start + end) / 2],
        [wall - inner, 38, end - start],
      )
    }
  },
)
export const bulkhead = section(
  'bulkhead',
  '적재함 앞벽',
  ['half', 'cabEnd', 'floor', 'rail', 'sill'],
  single,
  (g, d) => {
    g.pad(
      'body',
      [0, (d.sill + d.rail) / 2, d.cabEnd + 50],
      [d.half * 2 - 98, d.rail - d.sill, 58],
      22,
      7,
    )
    g.pad(
      'liner',
      [0, (d.floor + d.rail) / 2, d.cabEnd + 79],
      [d.half * 2 - 300, d.rail - d.floor, 10],
      5,
      2,
    )
  },
)
export const wheelTubs = section(
  'tub',
  '적재함 휠하우스',
  ['half', 'radius', 'floor', 'tread', 'archGap'],
  {
    depends: ['rear'],
    place: (d) => [-1, 1].map((side) => ({ id: side > 0 ? 'R' : 'L', side, at: [0, 0, d.rear] })),
  },
  (g, d) => {
    const inner = d.half - d.tread - 60,
      wall = d.half - 115
    const height = Math.max(d.floor + 116, 2 * d.radius + d.archGap + 28) - d.floor
    const z = d.radius + 64
    g.panel(
      'liner',
      [(inner + wall) / 2, d.floor, 0],
      [
        [-z, -38],
        [z, -38],
        [z, 4],
        [z - 112, height - 30],
        [z - 200, height],
        [-z + 200, height],
        [-z + 112, height - 30],
        [-z, 4],
      ],
      wall - inner,
      28,
      13,
      [0, -pi / 2, 0],
    )
  },
)
export const gate = section('gate', '테일게이트', ['half', 'rail', 'floor'], aft, (g, d) => {
  const h = d.rail - d.floor
  g.pad('body', [0, d.rail - h / 2, -49], [2 * d.half - 286, h, 98], 19, 10)
  g.pad('liner', [0, d.rail - h / 2, -96], [2 * d.half - 302, h - 24, 10], 8, 2)
})
export const bumper = section('step', '뒤 범퍼와 발판', ['half', 'floor', 'sill'], aft, (g, d) => {
  g.pad('dark', [0, d.sill + 85, 23], [2 * d.half - 60, 215, 162], 38, 15)
})
export const chassis = [backbone, hubs, wheels, bedSides, bulkhead, wheelTubs, gate, bumper]
