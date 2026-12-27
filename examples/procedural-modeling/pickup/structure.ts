import { hubs, springs, wheels } from './running-gear'
import { gate, bumper } from './tail'
import { pair, section, single } from './assembly'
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
        [side * 443, d.clearance + 80, (d.end + start) / 2],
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
export const chassis = [backbone, hubs, springs, wheels, bedSides, bulkhead, wheelTubs, gate, bumper]
