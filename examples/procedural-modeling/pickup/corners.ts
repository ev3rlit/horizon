import { pair, section } from './assembly'
import { clamp, ease, mix, points, type Finish, type V } from './forming'
import { gateDepth, rearSetback, type Layout } from './parameters'
import { outer, skinWidth } from './panels'

export const cornerJoin = 163
const inputs = [...outer, 'rail'] as const
type Corner = Pick<Layout, (typeof inputs)[number]>

// This surface starts exactly where the rear wing ends and rolls around to the
// tailgate shut line. All dimensions stay local to the moving gate station.
export function cornerSurface(d: Corner) {
  const x0 = d.half - 152
  return (u: number, y: number, offset = 0): V => {
    const a = clamp(u)
    const x = skinWidth(d, y, rearSetback + gateDepth - cornerJoin, d.rail, d.rail - 85, 0, true, d)
    const dz = d.rail - y
    const z =
      -24 + 13 * ease((dz - 22) / 28) - 12 * ease((dz - 104) / 34) - 12 * (1 - ease((y - d.sill) / 49))
    // A pair of tangent handles rounds the turn without flattening the top break.
    const dx = (x - x0) * a * a,
      depth = (z + cornerJoin) * (1 - a) ** 2
    const nx = (1 - a) * (z + cornerJoin),
      nz = a * (x - x0),
      l = Math.hypot(nx, nz)
    return [x - dx + (offset * nx) / l, y, z - depth + (offset * nz) / l]
  }
}

export const corners = section(
  'corner',
  '뒤 코너와 복합 램프',
  inputs,
  {
    depends: ['tail'],
    place: (d) => pair.place(d).map((p) => ({ ...p, at: [0, 0, d.tail] })),
  },
  (g, d) => {
    const wrap = cornerSurface(d)
    const cap = (u: number, v: number, h: number): V => {
      const [x, , z] = wrap(u, Math.min(h, d.rail), h > d.rail ? 4 : 0)
      // Land on the short diagonal inside the rail instead of collapsing
      // the last row of faces onto a single point.
      return [mix(x, d.half - 151 - 5 * u, v), h, mix(z, -cornerJoin - 5 + 5 * u, v)]
    }
    g.sheet('body', 22, 30, (u, v) => wrap(u, mix(d.sill, d.rail, v)))
    g.sheet('body', 4, 30, (u, v) => {
      const y = mix(d.sill, d.rail, v),
        [x, , z] = wrap(1, y)
      return [x - 4 * Math.sin(u * Math.PI), y, mix(z, -148, u)]
    })
    g.sheet('body', 24, 2, (u, v) => cap(u, v, d.sill))
    g.sheet('dark', 24, 2, (u, v) => cap(u, v, d.rail + 16))
    g.sheet('dark', 24, 2, (u, v) => {
      const [, y] = wrap(u, d.rail)
      const [x, , z] = wrap(u, y, 4)
      return [x, mix(y - 5, y + 16, v), z]
    })
    const lens = (u: number, v: number, lift: number): V => {
      const end = ease((u - 0.05) / 0.7)
      const lo = d.rail - 432 + 62 * (1 - end),
        hi = d.rail - 38 - 10 * (1 - end)
      const y = mix(lo, hi, v)
      const r = (1 - ease(v * 7)) * 0.076 + (1 - ease((1 - v) * 11)) * 0.051
      const along = mix(0.014 + r, 0.982 - r, u)
      return wrap(along, y, lift)
    }
    // The perimeter, channels, reversing aperture and reflector all follow
    // the housing, including the portion visible from the side of the truck.
    const region = (
      role: Finish,
      a: number,
      b: number,
      lo: number,
      hi: number,
      offset: number,
      n = 30,
    ) => {
      g.sheet(role, n, 18, (u, v) => lens(mix(a, b, u), mix(lo, hi, v), offset))
    }
    region('ink', 0, 1, 0, 1, 5)
    for (const edge of [0, 1]) {
      g.sheet('ink', 28, 2, (u, v) => lens(u, edge, mix(-3, 6, v)))
      g.sheet('ink', 2, 18, (u, v) => lens(edge, v, mix(-3, 6, u)))
    }
    region('red', 0.024, 0.977, 0.022, 0.978, 8)
    region('dark', 0.155, 0.882, 0.118, 0.892, 10)
    region('ink', 0.184, 0.858, 0.151, 0.858, 11)
    region('red', 0.242, 0.503, 0.176, 0.821, 12)
    region('flute', 0.576, 0.835, 0.217, 0.342, 13, 12)
    for (let i = 0; i < 6; i++) region('red', 0.548, 0.844, 0.409 + 0.072 * i, 0.449 + 0.072 * i, 13, 10)
    for (let i = 0; i < 3; i++)
      region('chrome', 0.583, 0.826, 0.232 + 0.039 * i, 0.241 + 0.039 * i, 14, 10)
    for (const u of [0.112, 0.906])
      g.tube(
        'red',
        points(28, (v) => lens(u, mix(0.082, 0.924, v), 12)),
        7,
        8,
      )
    for (const v of [0.078, 0.922])
      g.tube(
        'red',
        points(36, (u) => lens(mix(0.108, 0.91, u), v, 12)),
        9,
        10,
      )
    region('lens', 0.016, 0.985, 0.015, 0.985, 21)
    for (const edge of [0.016, 0.985]) {
      g.sheet('lens', 30, 2, (u, v) =>
        lens(mix(0.016, 0.985, u), edge === 0.016 ? 0.015 : 0.985, mix(4, 21, v)),
      )
      g.sheet('lens', 2, 18, (u, v) => lens(edge, mix(0.015, 0.985, v), mix(4, 21, u)))
    }
    // Fold the dark bumper extension up over the pressed lower corner.
    const h = d.sill + 72
    g.sheet('dark', 24, 12, (u, v) => {
      const y = mix(d.sill, h + 47 * ease(u), v)
      const [x, , z] = wrap(u, y, 14 + 6 * Math.sin(Math.PI * v))
      return [x, y - 28 * (1 - v), z]
    })
    g.sheet('dark', 24, 3, (u, v) => wrap(u, h + 47 * ease(u), 14 * v))
    g.pad('liner', [d.half - 99, d.sill - 13, -126], [112, 46, 199], 16, 7)
  },
)
