import { roundOutline } from '../../../packages/rendering/src/host'
import { hubs, springs, wheels } from './running-gear'
import { gate, bumper } from './tail'
import { pair, section, single } from './assembly'
import { front, frontWallDepth, nose } from './parameters'
import { mix, pi, type Pair } from './forming'

export const backbone = section(
  'frame',
  '프레임과 크로스멤버',
  ['end', 'sill', 'cabEnd', 'half', 'clearance', 'rear', 'radius'],
  single,
  (g, d) => {
    const start = nose + 115
    // Side elevation of a boxed ladder rail. Step above each half shaft, then
    // return into the bumper carrier instead of presenting an open square end.
    const kick = Math.max(205, d.radius + 68 - d.clearance)
    const stations = [
      [start, 177, 116],
      [front - 465, 180, 120],
      [front - 215, kick, 90],
      [front + 177, kick, 90],
      [front + 630, 0, 160],
      [d.rear - 673, 0, 160],
      [d.rear - 168, kick, 90],
      [d.rear + 188, kick, 90],
      [d.end - 206, 186, 121],
      [d.end, 186, 113],
    ]
    const web: Pair[] = [
      ...stations.map(([z, y]): Pair => [z, y]),
      ...stations.map(([z, y, h]): Pair => [z, y + h]).reverse(),
    ]
    for (const side of [-1, 1]) {
      g.panel('liner', [side * 443, d.clearance, 0], web, 104, 24, 5, [0, -pi / 2, 0])
    }
    for (const [z, h] of [
      [start + 100, 237],
      [front + 560, 133],
      [d.cabEnd - 70, 111],
      [d.rear + 555, 266],
      [d.end - 50, 245],
    ]) {
      g.pad('dark', [0, d.clearance + h, z], [1050, 94, 95], 11, 3)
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
// One forming die cuts the inside wall, caps the well, and rolls into its
// inner side. There is no bottom plate across the moving wheel.
function wheelPress(d: { radius: number; floor: number; archGap: number }, preview: boolean) {
  const z = d.radius + 64
  const h = Math.max(116, 2 * d.radius + d.archGap + 28 - d.floor)
  const profile: Pair[] = [
    [-z, -38],
    [z, -38],
    [z, 4],
    [z - 112, h - 30],
    [z - 200, h],
    [-z + 200, h],
    [-z + 112, h - 30],
    [-z, 4],
  ]
  const steps = preview ? 2 : 4
  const upper = roundOutline(profile, 28, steps)
    .slice(2 * (steps + 1))
    .reverse()
  return { profile, upper, z }
}
export const bedSides = section(
  'inside',
  '적재함 측벽과 바닥 날개',
  ['half', 'floor', 'rail', 'start', 'end', 'rear', 'tread', 'radius', 'archGap'],
  pair,
  (g, d) => {
    const wall = d.half - 150,
      inner = d.half - d.tread - 60
    const { upper, z } = wheelPress(d, g.preview)
    const a = d.start - d.rear,
      b = d.end - d.rear
    g.panel(
      'liner',
      [wall + 16, d.floor, d.rear],
      [[a, -18], [-z, -18], ...upper, [z, -18], [b, -18], [b, d.rail - d.floor], [a, d.rail - d.floor]],
      32,
      0,
      0,
      [0, -pi / 2, 0],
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
  ['half', 'start', 'floor', 'rail', 'sill'],
  single,
  (g, d) => {
    g.pad(
      'body',
      [0, (d.sill + d.rail) / 2, d.start - frontWallDepth / 2],
      [d.half * 2 - 98, d.rail - d.sill, frontWallDepth],
      22,
      7,
    )
    g.pad(
      'liner',
      [0, (d.floor + d.rail) / 2, d.start - 1],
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
    const { profile, upper } = wheelPress(d, g.preview)
    g.panel('liner', [inner + 7, d.floor, 0], profile, 14, 28, 5, [0, -pi / 2, 0])
    const skin: Pair[] = [...upper].reverse()
    const underside = upper.map(([z, h]): Pair => [z * 0.972, h - 14])
    g.panel('liner', [(inner + wall) / 2, d.floor, 0], [...skin, ...underside], wall - inner, 0, 0, [
      0,
      -pi / 2,
      0,
    ])
    for (const s of [-1, 1]) {
      const [z, h] = s < 0 ? upper[0] : upper.at(-1)!
      g.pad(
        'liner',
        [(inner + wall) / 2, d.floor + mix(-38, h, 0.5), z - s * 6],
        [wall - inner, h + 38, 12],
      )
    }
  },
)
export const chassis = [backbone, hubs, springs, wheels, bedSides, bulkhead, wheelTubs, gate, bumper]
