import { validate, weightAt, type Point2, type Grid, type Boundary } from './grid.js'
import { visitPairs } from './moments.js'
export function quantile(
  sorted: ArrayLike<number>,
  p: number,
  rule: 'linear' | 'nearest' | 'rank' = 'linear',
) {
  if (!(p >= 0 && p <= 1) || !sorted.length) throw RangeError('quantile.sample')
  const pos = p * (sorted.length - 1),
    lo = Math.floor(pos)
  if (rule === 'nearest') return sorted[Math.round(pos)]
  if (rule === 'rank') return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]
  return sorted[lo] + (sorted[Math.ceil(pos)] - sorted[lo]) * (pos - lo)
}
export function percentile(g: Grid, p: number) {
  validate(g)
  if (!(p >= 0 && p <= 1)) throw RangeError('quantile.p')
  const points: number[] = []
  for (let i = 0; i < g.values.length; i++)
    if (weightAt(g, i)) {
      if (points.length && weightAt(g, i) !== weightAt(g, points[0])) throw RangeError('quantile.mass')
      points.push(i)
    }
  return points.length
    ? quantile(
        points.map((i) => g.values[i]).sort((a, b) => a - b),
        p,
      )
    : null
}
function check(edges: readonly number[]) {
  if (edges.length < 2 || edges.some((v, i) => !Number.isFinite(v) || (i && v <= edges[i - 1])))
    throw RangeError('histogram.edges')
}
export function bin(value: number, edges: readonly number[]) {
  let lo = 0,
    hi = edges.length - 1
  if (value < edges[lo]) return -1
  if (value > edges[hi]) return hi
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1
    if (value < edges[mid]) hi = mid
    else lo = mid
  }
  return lo
}
export type Histogram = { edges: readonly number[]; mass: number[]; below: number; above: number }
export function histogram(g: Grid, edges: readonly number[]): Histogram {
  validate(g)
  check(edges)
  const mass = Array<number>(edges.length - 1).fill(0)
  let below = 0,
    above = 0
  for (let i = 0; i < g.values.length; i++) {
    const w = weightAt(g, i)
    if (!w) continue
    const k = bin(g.values[i], edges)
    if (k < 0) below += w
    else if (k >= mass.length) above += w
    else mass[k] += w
  }
  return { edges: [...edges], mass, below, above }
}
export function mergeHistogram(a: Histogram, b: Histogram): Histogram {
  if (a.edges.length !== b.edges.length || a.edges.some((v, i) => v !== b.edges[i]))
    throw RangeError('histogram.support')
  return {
    edges: [...a.edges],
    mass: a.mass.map((v, i) => v + b.mass[i]),
    below: a.below + b.below,
    above: a.above + b.above,
  }
}
export function joint(
  a: Grid,
  b: Grid,
  offset: Point2,
  edge: Boundary,
  xEdges: readonly number[],
  yEdges: readonly number[],
) {
  check(xEdges)
  check(yEdges)
  const width = xEdges.length - 1,
    height = yEdges.length - 1,
    mass = Array<number>(width * height).fill(0)
  let count = 0,
    outside = 0
  visitPairs(a, b, offset, edge, undefined, (x, y, w) => {
    const i = bin(x, xEdges),
      j = bin(y, yEdges)
    if (i < 0 || i >= width || j < 0 || j >= height) outside += w
    else mass[j * width + i] += w
    count++
  })
  return { width, height, mass, count, outside }
}
function total(a: ArrayLike<number>) {
  let sum = 0
  for (let i = 0; i < a.length; i++) {
    if (!(a[i] >= 0 && Number.isFinite(a[i]))) throw RangeError('distribution.mass')
    sum += a[i]
  }
  if (!Number.isFinite(sum)) throw RangeError('distribution.range')
  return sum
}
const information = (p: number) => (p ? -p * Math.log2(p) : 0)
export function entropy(a: ArrayLike<number>) {
  const s = total(a)
  if (!s) return null
  let value = 0
  for (let i = 0; i < a.length; i++) value += information(a[i] / s)
  return value
}
/** Distances over common ordered point masses, with gaps in physical units. */
export function distributionDistance(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  support?: readonly number[],
) {
  if (a.length !== b.length || (support && support.length !== a.length))
    throw RangeError('distribution.support')
  if (support && support.length > 1) check(support)
  const x = total(a),
    y = total(b)
  if (!x || !y) return null
  let tv = 0,
    intersection = 0,
    js = 0,
    cumulative = 0,
    wasserstein = 0
  const delta: number[] = []
  for (let i = 0; i < a.length; i++) {
    const p = a[i] / x,
      q = b[i] / y
    tv += Math.abs(q - p) / 2
    intersection += Math.min(p, q)
    js += information((p + q) / 2) - (information(p) + information(q)) / 2
    delta.push(q - p)
    cumulative += q - p
    if (i + 1 < a.length)
      wasserstein += Math.abs(cumulative) * (support ? support[i + 1] - support[i] : 1)
  }
  return { tv, intersection, jensenShannon: Math.sqrt(Math.max(0, js)), wasserstein, delta }
}
export function vectorDistance(a: ArrayLike<number>, b: ArrayLike<number>) {
  if (a.length !== b.length) throw RangeError('vector.length')
  let dot = 0,
    x = 0,
    y = 0,
    squared = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    x += a[i] ** 2
    y += b[i] ** 2
    squared += (a[i] - b[i]) ** 2
  }
  if (![dot, x, y, squared].every(Number.isFinite)) throw RangeError('vector.range')
  return {
    euclidean: Math.sqrt(squared),
    cosine: x && y ? 1 - Math.min(1, Math.max(-1, dot / Math.sqrt(x) / Math.sqrt(y))) : null,
  }
}
