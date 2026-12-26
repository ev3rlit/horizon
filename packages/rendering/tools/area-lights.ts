/** Fits the table of `src/features/lighting/area-table.ts`: for each roughness and view angle the
 * linear transform that turns a cosine lobe into the specular lobe (Heitz et al. 2016, "Real-Time
 * Polygonal-Light Shading with Linearly Transformed Cosines"). Run it after a change of the lobe:
 *
 *     node --import tsx tools/area-lights.ts
 */
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { format, resolveConfig } from 'prettier'
import { toHalf } from '../src/features/common/half'

type V = readonly [number, number, number]
const size = 32
const samples = 40
const { PI, max, sqrt, cos, sin, abs } = Math
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: V): V => {
  const l = 1 / Math.hypot(...a)
  return [a[0] * l, a[1] * l, a[2] * l]
}

/** GGX with height correlated Smith, without Fresnel, times the cosine. */
function lobe(v: V, l: V, alpha: number): number {
  if (l[2] <= 0) return 0
  const h = unit([v[0] + l[0], v[1] + l[1], v[2] + l[2]])
  const a2 = alpha * alpha
  const k = h[2] * h[2] * (a2 - 1) + 1
  const d = a2 / (PI * k * k)
  const g = 0.5 / (l[2] * sqrt(v[2] * v[2] * (1 - a2) + a2) + v[2] * sqrt(l[2] * l[2] * (1 - a2) + a2))
  return d * g * l[2]
}
/** Density of the directions that `sampled` makes. */
function density(v: V, l: V, alpha: number): number {
  const h = unit([v[0] + l[0], v[1] + l[1], v[2] + l[2]])
  const k = h[2] * h[2] * (alpha * alpha - 1) + 1
  return ((alpha * alpha) / (PI * k * k)) * h[2] * (1 / (4 * max(dot(v, h), 1e-9)))
}
function sampled(v: V, x: number, y: number, alpha: number): V {
  const r = alpha * sqrt(x / (1 - x))
  const h = unit([r * cos(2 * PI * y), r * sin(2 * PI * y), 1])
  const d = 2 * dot(h, v)
  return [d * h[0] - v[0], d * h[1] - v[1], d * h[2] - v[2]]
}
const grid = Array.from({ length: samples * samples }, (_, i): readonly [number, number] => [
  ((i % samples) + 0.5) / samples,
  (Math.floor(i / samples) + 0.5) / samples,
])

/** Columns x, y, z of the frame times ((a, 0, c), (0, b, 0), (0, 0, 1)). */
type Fit = { x: V; z: V; a: number; b: number; c: number }
function matrix({ x, z, a, b, c }: Fit) {
  // Everything happens in the plane of x and z; y stays apart.
  const m = [
    [a * x[0], c * x[0] + z[0]],
    [a * x[2], c * x[2] + z[2]],
  ]
  const det = m[0][0] * m[1][1] - m[0][1] * m[1][0]
  const inverse = [
    [m[1][1] / det, -m[0][1] / det],
    [-m[1][0] / det, m[0][0] / det],
  ]
  return { m, inverse, b, det: abs(det * b) }
}
function cosineLobe(l: V, { inverse, b, det }: ReturnType<typeof matrix>): number {
  const o: V = [
    inverse[0][0] * l[0] + inverse[0][1] * l[2],
    l[1] / b,
    inverse[1][0] * l[0] + inverse[1][1] * l[2],
  ]
  const n = Math.hypot(...o)
  // The Jacobian of the transform on the sphere.
  return max(o[2] / n, 0) / PI / (det * n * n * n)
}
function mismatch(fit: Fit, v: V, alpha: number, total: number): number {
  const t = matrix(fit)
  let sum = 0
  const add = (l: V) => {
    const wanted = lobe(v, l, alpha) / total
    const given = cosineLobe(l, t)
    const p = given + density(v, l, alpha)
    if (p > 0) sum += abs(wanted - given) ** 3 / p
  }
  for (const [x, y] of grid) {
    const r = sqrt(x)
    const o: V = [r * cos(2 * PI * y), r * sin(2 * PI * y), sqrt(1 - x)]
    add(unit([t.m[0][0] * o[0] + t.m[0][1] * o[2], t.b * o[1], t.m[1][0] * o[0] + t.m[1][1] * o[2]]))
    const l = sampled(v, x, y, alpha)
    if (l[2] > 0) add(l)
  }
  return sum
}

/** Nelder and Mead 1965. */
function minimize(run: (p: readonly number[]) => number, start: readonly number[], step: number) {
  let points = [start, ...start.map((_, i) => start.map((x, j) => (i === j ? x + step : x)))].map(
    (p) => ({ p, f: run(p) }),
  )
  for (let i = 0; i < 120; i++) {
    points.sort((a, b) => a.f - b.f)
    const worst = points.at(-1)!
    if (abs(worst.f - points[0].f) <= 1e-6 * (abs(worst.f) + abs(points[0].f))) break
    const center = start.map(
      (_, k) => points.slice(0, -1).reduce((s, q) => s + q.p[k], 0) / start.length,
    )
    const at = (t: number) => {
      const p = center.map((x, k) => x + t * (worst.p[k] - x))
      return { p, f: run(p) }
    }
    const mirrored = at(-1)
    if (mirrored.f < points[0].f) {
      const farther = at(-2)
      points[points.length - 1] = farther.f < mirrored.f ? farther : mirrored
    } else if (mirrored.f < points.at(-2)!.f) points[points.length - 1] = mirrored
    else {
      const nearer = at(mirrored.f < worst.f ? -0.5 : 0.5)
      if (nearer.f < Math.min(mirrored.f, worst.f)) points[points.length - 1] = nearer
      else
        points = points.map((q) => {
          const p = q.p.map((x, k) => points[0].p[k] + 0.5 * (x - points[0].p[k]))
          return { p, f: run(p) }
        })
    }
  }
  return points.sort((a, b) => a.f - b.f)[0].p
}

function fitTable(): number[][] {
  const table: number[][] = new Array(size * size)
  let top = { a: 1, b: 1 }
  for (let row = size - 1; row >= 0; row--) {
    const alpha = max((row / (size - 1)) ** 2, 0.045 ** 2)
    let last = { ...top, c: 0 }
    for (let column = 0; column < size; column++) {
      const c = Math.min(1 - (column / (size - 1)) ** 2, 1)
      const nv = max(c, 1e-3)
      const v: V = [sqrt(1 - nv * nv), 0, nv]
      let total = 0
      let mean: V = [0, 0, 0]
      for (const [x, y] of grid) {
        const l = sampled(v, x, y, alpha)
        if (l[2] <= 0) continue
        const w = lobe(v, l, alpha) / density(v, l, alpha) / grid.length
        total += w
        mean = [mean[0] + w * l[0], 0, mean[2] + w * l[2]]
      }
      const z: V = column ? unit(mean) : [0, 0, 1]
      const x: V = [z[2], 0, -z[0]]
      const floor = (value: number) => max(value, 1e-7)
      const [a, b, shear = 0] = minimize(
        // Straight from above the lobe is round, so one number is enough.
        ([a, b = a, c = 0]) => mismatch({ x, z, a: floor(a), b: floor(b), c }, v, alpha, total),
        column ? [last.a, last.b, last.c] : [last.a],
        0.05 * Math.min(1, last.a * 4),
      )
      last = { a: floor(a), b: floor(b ?? a), c: shear }
      if (!column) top = { a: last.a, b: last.b }
      const { inverse } = matrix({ x, z, ...last })
      // Scaling a transform changes nothing, so the middle element becomes 1.
      const m = [inverse[0][0], inverse[0][1], inverse[1][0], inverse[1][1]].map((e) => e * last.b)
      table[row * size + column] = m
    }
  }
  return table
}

const words = fitTable().flatMap(([a, b, c, d]) => [
  ((toHalf(b) << 16) | toHalf(a)) >>> 0,
  ((toHalf(d) << 16) | toHalf(c)) >>> 0,
])
const file = fileURLToPath(new URL('../src/features/lighting/area-table.ts', import.meta.url))
const bytes = Buffer.from(Uint32Array.from(words).buffer).toString('base64')
const text = `/** Written by tools/area-lights.ts. Elements xx, xz, zx and zz of the inverse transform, divided by
 * yy, as half floats: over sqrt(1 - n.v) in rows of ${size} and perceptual roughness down the rows. */
export const areaTable = { size: ${size}, base64:
  '${bytes}' } as const
`
writeFileSync(file, await format(text, { ...(await resolveConfig(file)), filepath: file }))
