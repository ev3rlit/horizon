import { corners, liner } from './tail'
import { pair, single, section } from './assembly'
import { front, nose, type Layout } from './parameters'
import { blend, clamp, ease, mix, pi, points, type Press, type V } from './forming'

const skinKeys = [
  'sill',
  'belt',
  'hood',
  'half',
  'cowl',
  'cabEnd',
  'radius',
  'archGap',
  'crown',
  'shoulder',
  'flare',
] as const
type Skin = Pick<Layout, (typeof skinKeys)[number]>
const bell = (v: number) => Math.exp(-v * v)
export const atBelt = (d: Pick<Skin, 'belt' | 'cowl' | 'cabEnd'>, z: number) =>
  d.belt + 38 * clamp((z - d.cowl) / (d.cabEnd - d.cowl))
export function top(d: Skin, z: number) {
  const u = clamp((z - nose) / (d.cowl - nose))
  return z < d.cowl
    ? mix(d.hood - 23, d.belt, u * (1.55 - 0.55 * u)) - 25 * (1 - ease(u * 9))
    : atBelt(d, z)
}
function flareWidth(d: Skin) {
  return d.radius + d.archGap * 0.52 + 52
}
function shoulder(d: Skin, z: number) {
  return d.belt + d.shoulder - 77 + 61 * ease((z - d.cowl + 850) / (d.cabEnd - d.cowl + 940))
}
// Evaluate door reveals and the rolled return of the wheel opening on the same skin.
// The outer arch is a rounded rectangle whose plan width is independent of body lift.
function flank(d: Skin, y: number, z: number, axle: number, upper: number, bed: boolean) {
  const h = y - d.sill
  const dy = (y - d.sill) / (d.radius * 2 + d.archGap + 52 - d.sill),
    dz = (z - axle) / flareWidth(d)
  const distance = (Math.abs(dz) ** 2.65 + Math.abs(dy) ** 2.65) ** (1 / 2.65)
  const muscle =
    (d.flare + 9) * (1 - ease((distance - 0.97) / 0.53)) * (1 - ease((y - shoulder(d, z) + 90) / 100))
  const waist = shoulder(d, z)
  const relief =
    d.crown *
    (0.58 * bell((y - waist + 30) / 147) - 0.47 * bell((h - 129) / 76) + 0.21 * bell((h - 65) / 23))
  const corner = bed ? 0 : 52 * (1 - ease((z - nose) / 223)) + 31 * ease((z - d.cabEnd + 73) / 73)
  const lower = d.half - 6 + relief + muscle - 29 * (1 - ease(h / 60)) - corner
  const crease = 9 * bell((y - waist) / 24) - 7 * bell((y - waist + 45) / 32)
  const width = mix(
    lower + crease,
    d.half - (bed ? 19 : 63) - corner,
    ease((y - upper + (bed ? 59 : 86)) / (bed ? 59 : 86)),
  )
  return width
}
function wing(
  g: Press,
  d: Skin,
  a: number,
  b: number,
  axle: number,
  cap: (z: number) => number,
  bed: boolean,
) {
  const w = flareWidth(d),
    base = d.sill
  const arch = (u: number, out: number): V => {
    const t = pi * clamp(u)
    const x = -Math.cos(t),
      y = Math.sin(t)
    const scale = (Math.abs(x) ** 2.65 + y ** 2.65) ** (-1 / 2.65)
    const z = axle + (w + out) * x * scale
    const h = base + (2 * d.radius + d.archGap + 52 - base + out) * y * scale
    return [flank(d, h, z, axle, cap(z), bed), h, z]
  }
  const surface = (at: (u: number) => V, columns: number) => {
    g.sheet('body', columns, 30, (u, v) => {
      const [, h, z] = at(u),
        high = cap(z),
        y = mix(h, high, v)
      return [flank(d, y, z, axle, high, bed), y, z]
    })
  }
  surface((u) => [0, base, mix(a, axle - w, u)], 16)
  surface((u) => arch(u, 0), 50)
  surface((u) => [0, base, mix(axle + w, b, u)], 28)
  // A formed lip, trim face, inner hem and the dark wheel-well return.
  const rim = (u: number, i: number): V => {
    const [dr, offset] = (
      [
        [0, 0],
        [-6, 7],
        [-13, 10],
        [-43, 15],
        [-49, 11],
        [-52, 4],
        [-52, -20],
        [-52, -98],
      ] as const
    )[i]
    const [x] = arch(u, 0),
      [, y, z] = arch(u, dr)
    return [x + offset, y, z]
  }
  for (let i = 0; i < 7; i++)
    g.sheet(
      i === 0 ? 'body' : i >= 5 ? 'liner' : 'dark',
      48,
      1,
      (u, v) => blend(rim(u, i), rim(u, i + 1), v),
      true,
    )
  g.sheet('liner', 44, 2, (u, v) => {
    const [x, y, z] = rim(u, 7)
    return [mix(x, d.half - 370, v), y + 32 * v, z]
  })
  // The arch returns into a closed inner wheelhouse, not through to the other side.
  g.sheet('liner', 44, 3, (u, v) => {
    const [, y, z] = rim(u, 7)
    return [d.half - 370, mix(d.sill - 46, y + 32, v), z]
  })
  for (const z of [a, b]) {
    g.sheet('body', 5, 30, (u, v) => {
      const y = mix(base, cap(z), v)
      return [
        mix(flank(d, y, z, axle, cap(z), bed), d.half - 141, u),
        y,
        z + (z === a ? -1 : 1) * Math.sin(u * pi) * 5,
      ]
    })
  }
  for (const [lo, hi] of [
    [a, axle - w],
    [axle + w, b],
  ]) {
    g.sheet('body', 22, 3, (u, v) => {
      const z = mix(lo, hi, u)
      return [flank(d, base, z, axle, cap(z), bed) - 88 * v, base - 17 * Math.sin((v * pi) / 2), z]
    })
  }
}
export const cabFlanks = section('side', '앞 펜더와 도어 외판', skinKeys, pair, (g, d) => {
  wing(g, d, nose + 36, d.cabEnd, front, (z) => top(d, z), false)
  const lower = (y: number, z: number, offset = 0): V => [
    flank(d, y, z, front, top(d, z), false) + offset,
    y,
    z,
  ]
  const mid = d.cowl + (d.cabEnd - d.cowl) * 0.54
  const first = Math.max(front + flareWidth(d) + 8, d.cowl + 141)
  for (const z of [first, mid, d.cabEnd - 85]) {
    const at = (v: number) =>
      z + (z === first ? -66 : 15) * ease((v - 0.6) / 0.4) + 18 * (1 - ease(v * 4))
    g.tube(
      'ink',
      points(48, (v) => lower(mix(d.sill + 6, top(d, at(v)), v), at(v), 1)),
      2.7,
    )
  }
  const last = d.cabEnd - 80
  g.tube(
    'ink',
    points(52, (u) => lower(d.sill + 38, mix(first + 14, last, u), 1)),
    2,
  )
  const length = last - first + 159
  g.pad('dark', [d.half - 8, d.sill - 44, (last + first) / 2], [163, 49, length], 21, 14)
  g.pad('rubber', [d.half + 24, d.sill - 17, (last + first) / 2], [107, 9, length - 72], 4, 2)
  for (const z of [mid - 167, last - 149]) {
    const y = shoulder(d, z) - 68
    g.pad('ink', lower(y, z, -2), [19, 55, 177], 9, 5)
    g.pad('body', lower(y + 4, z + 2, 9), [30, 29, 175], 13, 9)
  }
})
export const quarter = section(
  'quarter',
  '적재함 외판과 뒤 펜더',
  [...skinKeys, 'rear', 'start', 'rail', 'tail'],
  pair,
  (g, d) => {
    const a = d.start - 53,
      b = d.tail - 39
    wing(g, d, a, b, d.rear, () => d.rail, true)
    const x = d.half
    g.pad('dark', [x - 81, d.rail + 6, (a + b) / 2], [151, 20, b - a + 13], 8, 4)
    g.pad('body', [x - 77, d.rail - 40, a + 17], [117, 77, 39], 8, 4)
  },
)
export const bonnet = section('bonnet', '보닛과 파워 돔', skinKeys, single, (g, d) => {
  const at = (u: number, v: number): V => {
    const z = mix(nose + 36, d.cowl, v),
      h = top(d, z)
    const k = 2 * u - 1,
      t = Math.abs(k)
    const outer = flank(d, h, z, front, h, false)
    const dome =
      (d.crown + 14) *
      (1 - ease((t - 0.46 - 0.115 * v) / 0.16)) *
      (1 - ease((v - 0.84) / 0.16)) *
      (0.4 + 0.6 * ease(v * 4))
    const y = h + (1 - t * t) * (35 - 14 * v) + dome + 19 * bell((t - 0.79) / 0.09) * Math.sin(v * pi)
    return [k * outer, y, z - (1 - t * t) * mix(35, 93, v)]
  }
  g.sheet('body', 64, 24, at)
  for (const u of [0.091, 0.909])
    g.tube(
      'ink',
      points(36, (v) => at(u, v)),
      2.5,
    )
  g.sheet(
    'body',
    56,
    6,
    (u, v) => {
      const [x, y, z] = at(u, 0)
      return [x, y - 75 * v, z - 14 * Math.sin((v * pi) / 2)]
    },
    true,
  )
  g.tube(
    'ink',
    points(52, (u) => at(u, 1)),
    4,
  )
})
export const fascia = section('nose', '전면 마스크와 범퍼', ['half', 'hood', 'sill'], single, (g, d) => {
  const width = d.half - 65,
    top = d.hood - 80
  g.pad('body', [0, (d.sill + top) / 2, nose + 119], [2 * width, top - d.sill, 233], 75, 44)
  g.pad('dark', [0, d.sill + 54, nose + 66], [2 * width + 58, 208, 272], 55, 33)
  g.panel(
    'grille',
    [0, top - 202, nose - 7],
    [
      [-478, -204],
      [478, -204],
      [538, 92],
      [450, 200],
      [-450, 200],
      [-538, 92],
    ],
    61,
    44,
    11,
  )
  for (let i = 0; i < 7; i++) g.pad('ink', [0, top - 48 - i * 50, nose - 41], [890, 23, 32], 9, 5)
  for (const s of [-1, 1]) {
    g.pad('ink', [s * (width - 186), top - 94, nose + 6], [385, 171, 100], 30, 16)
    g.pad('flute', [s * (width - 186), top - 52, nose - 44], [343, 24, 21], 9, 6)
  }
})
export const panels = [cabFlanks, quarter, bonnet, fascia, corners, liner]
