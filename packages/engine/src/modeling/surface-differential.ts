import type { XYZ } from './schema.js'
import { add, cross, dot, minus, times } from './topology.js'
import {
  edgeKeys,
  reject,
  type SurfaceNetwork,
  type SurfacePatch,
  type SurfaceSeam,
  type SurfaceSide,
} from './surface-layout.js'

const norm = (p: XYZ) => Math.hypot(...p)
function unit(p: XYZ) {
  const n = norm(p)
  if (!(n > 0 && Number.isFinite(n))) reject('derivative', [])
  return times(p, 1 / n)
}
const derivative = (p: XYZ[]) => p.slice(1).map((b, i) => times(minus(b, p[i]), p.length - 1))
function basis(n: number, t: number) {
  const a = 1 - t
  return n === 4
    ? [a * a * a, 3 * a * a * t, 3 * a * t * t, t * t * t]
    : n === 3
      ? [a * a, 2 * a * t, t * t]
      : [a, t]
}
function sample(points: XYZ[][], u: number, v: number): XYZ {
  const x = basis(points[0].length, u),
    y = basis(points.length, v)
  let a = 0,
    b = 0,
    c = 0
  for (let j = 0; j < y.length; j++)
    for (let i = 0; i < x.length; i++) {
      const p = points[j][i],
        w = x[i] * y[j]
      a += w * p[0]
      b += w * p[1]
      c += w * p[2]
    }
  return [a, b, c]
}
const dy = (p: XYZ[][]) =>
  p.slice(1).map((row, j) => row.map((q, i) => times(minus(q, p[j][i]), p.length - 1)))

// Evaluate analytic derivatives on each side before smoothing any display normals.
export function differential(points: SurfaceNetwork['points'], patch: SurfacePatch, index: number) {
  const p = patch.net.map((row) => row.map((k) => points[k]))
  const x = p.map(derivative),
    y = dy(p),
    xx = x.map(derivative),
    xy = dy(x),
    yy = dy(y)
  return (u: number, v: number) => {
    const position = sample(p, u, v),
      du = sample(x, u, v),
      dv = sample(y, u, v)
    const n = cross(du, dv),
      length = norm(n)
    if (!(length > 1e-12 * norm(du) * norm(dv) && Number.isFinite(length)))
      reject('derivative', ['patches', index, 'net'], { patch: patch.id, u, v })
    const normal = times(n, 1 / length)
    return {
      position,
      normal,
      du,
      dv,
      curvatures: (t: XYZ) => {
        const b = cross(normal, t)
        const uu = dot(normal, sample(xx, u, v)),
          uv = dot(normal, sample(xy, u, v)),
          vv = dot(normal, sample(yy, u, v))
        // Resolve each world unit direction in the non-orthogonal tangent basis.
        return [t, b, unit(add(t, b))].map((d) => {
          const i = dot(cross(d, dv), normal) / length,
            j = dot(cross(du, d), normal) / length
          return uu * i * i + 2 * uv * i * j + vv * j * j
        })
      },
    }
  }
}

function split(p: XYZ[], t: number) {
  const mix = (a: XYZ, b: XYZ) => add(times(a, 1 - t), times(b, t))
  const a = mix(p[0], p[1]),
    b = mix(p[1], p[2]),
    c = mix(p[2], p[3])
  const d = mix(a, b),
    e = mix(b, c),
    mid = mix(d, e)
  return [
    [p[0], a, d, mid],
    [mid, e, c, p[3]],
  ]
}
const chord = (p: XYZ[]) => norm(minus(p[3], p[0]))
const polygon = (p: XYZ[]) => norm(minus(p[1], p[0])) + norm(minus(p[2], p[1])) + norm(minus(p[3], p[2]))

// A distance bound per parameter interval limits the sum of all arc errors to 1 micrometre.
// Invert each interval locally, including straight curves with nonuniform parameter speed.
function arcPoints(curve: XYZ[], index: number) {
  const spans: { start: number; end: number; low: number; high: number; curve: XYZ[] }[] = []
  let total = 0
  function visit(c: XYZ[], start: number, end: number, depth: number) {
    const low = chord(c),
      high = polygon(c)
    if (high - low <= 1e-6 * (end - start)) {
      const length = (low + high) / 2
      spans.push({ start, end, low: total, high: total + length, curve: c })
      total += length
    } else {
      if (depth >= 16) reject('limit', ['seams', index], { step: 'arc' })
      const [left, right] = split(c, 0.5),
        middle = (start + end) / 2
      visit(left, start, middle, depth + 1)
      visit(right, middle, end, depth + 1)
    }
  }
  visit(curve, 0, 1, 0)
  if (!(total > 0 && Number.isFinite(total))) reject('derivative', ['seams', index])
  const points = [0, 1]
  let span = 0
  for (let i = 1; i < 64; i++) {
    const target = (total * i) / 64
    while (span + 1 < spans.length && spans[span].high < target) span++
    const { start, end, low, curve } = spans[span]
    let a = 0,
      b = 1
    for (let step = 0; step < 42; step++) {
      const mid = (a + b) / 2,
        [piece] = split(curve, mid)
      const estimate = low + (chord(piece) + polygon(piece)) / 2
      if (Math.abs(estimate - target) <= 1e-13) {
        a = b = mid
        break
      }
      if (estimate < target) a = mid
      else b = mid
    }
    points.push(start + ((end - start) * (a + b)) / 2)
  }
  return points
}
export function sideParameter(side: SurfaceSide, t: number): [number, number] {
  const end = side[1] === '1' ? 1 : 0
  return side[0] === 'u' ? [end, t] : [t, end]
}

export function verifySeam(
  net: SurfaceNetwork,
  s: SurfaceSeam,
  index: number,
  a: number,
  b: number,
  count: number,
  surfaces: ReturnType<typeof differential>[],
) {
  const edge = edgeKeys(net.patches[a], s.a[1]).map((k) => net.points[k])
  const locations = new Set(arcPoints(edge, index))
  for (let i = 0; i <= count; i++) locations.add(i / count)
  const levels = ['G0', 'G1', 'G2']
  const limits = [0.00005, 0.25, 0.05]
  let checked = 0
  function measure(t: number) {
    if (++checked > 4097) reject('limit', ['seams', index], { step: 'samples', seam: s.id })
    const p = surfaces[a](...sideParameter(s.a[1], t)),
      q = surfaces[b](...sideParameter(s.b[1], s.reverse ? 1 - t : t))
    const gaps = [norm(minus(p.position, q.position))]
    if (s.continuity !== 'crease') {
      gaps.push((Math.atan2(norm(cross(p.normal, q.normal)), dot(p.normal, q.normal)) * 180) / Math.PI)
      if (s.continuity === 'G2') {
        const tangent = unit(s.a[1][0] === 'u' ? p.dv : p.du)
        const left = p.curvatures(tangent),
          right = q.curvatures(tangent)
        gaps.push(Math.max(...left.map((x, i) => Math.abs(x - right[i]))))
      }
    }
    gaps.forEach((actual, i) => {
      if (!(actual <= limits[i]))
        reject('continuity', ['seams', index], {
          seam: s.id,
          required: s.continuity,
          failed: levels[i],
          t,
          expected: limits[i],
          actual: Number.isFinite(actual) ? actual : null,
        })
    })
    return gaps
  }
  function check(l: number, x: number[], r: number, y: number[], depth: number) {
    const mid = (l + r) / 2
    if (mid === l || mid === r) return
    const z = measure(mid)
    if (z.some((value, i) => Math.abs(value - (x[i] + y[i]) / 2) > limits[i] * 0.1)) {
      if (depth >= 16) reject('limit', ['seams', index], { step: 'convergence', seam: s.id })
      check(l, x, mid, z, depth + 1)
      check(mid, z, r, y, depth + 1)
    }
  }
  let l = 0,
    x = measure(0)
  for (const r of [...locations].sort((a, b) => a - b).slice(1)) {
    const y = measure(r)
    check(l, x, r, y, 0)
    l = r
    x = y
  }
}
