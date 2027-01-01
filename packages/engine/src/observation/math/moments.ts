import {
  aligned,
  bounds,
  indexAt,
  weightAt,
  validate,
  type Grid,
  type Boundary,
  type Box,
  type Point2,
} from './grid.js'

type Sums = {
  count: number
  mass: number
  meanX: number
  meanY: number
  xx: number
  yy: number
  xy: number
  difference2: number
}
const initial = (): Sums => ({
  count: 0,
  mass: 0,
  meanX: 0,
  meanY: 0,
  xx: 0,
  yy: 0,
  xy: 0,
  difference2: 0,
})
// The same centered update serves a sample and a translated pair. No E[x²]−E[x]² cancellation.
function add(s: Sums, x: number, y: number, w: number) {
  const dx = x - s.meanX,
    dy = y - s.meanY
  s.mass += w
  s.count++
  s.meanX += dx * (w / s.mass)
  s.meanY += dy * (w / s.mass)
  s.xx += w * dx * (x - s.meanX)
  s.yy += w * dy * (y - s.meanY)
  s.xy += w * dx * (y - s.meanY)
  s.difference2 += w * (x - y) ** 2
}
function finish(s: Sums) {
  if (!Object.values(s).every(Number.isFinite)) throw RangeError('moments.range')
  const { mass, xx, yy, xy } = s
  const constant = (xx === 0 ? 1 : 0) + (yy === 0 ? 2 : 0)
  return {
    ...s,
    constant,
    covariance: mass ? xy / mass : null,
    variogram: mass ? s.difference2 / (2 * mass) : null,
    correlation: constant ? null : Math.max(-1, Math.min(1, xy / Math.sqrt(xx) / Math.sqrt(yy))),
  }
}
/** Merge disjoint populations or disjoint pairs. Their owning rectangles must not overlap. */
export function mergePairs(a: Readonly<Sums>, b: Readonly<Sums>) {
  if (!a.mass || !b.mass) {
    const { count, mass, meanX, meanY, xx, yy, xy, difference2 } = !a.mass ? b : a
    return finish({ count, mass, meanX, meanY, xx, yy, xy, difference2 })
  }
  const mass = a.mass + b.mass,
    ratio = b.mass / mass,
    k = ratio * a.mass,
    dx = b.meanX - a.meanX,
    dy = b.meanY - a.meanY
  return finish({
    count: a.count + b.count,
    mass,
    meanX: a.meanX + ratio * dx,
    meanY: a.meanY + ratio * dy,
    xx: a.xx + b.xx + k * dx * dx,
    yy: a.yy + b.yy + k * dy * dy,
    xy: a.xy + b.xy + k * dx * dy,
    difference2: a.difference2 + b.difference2,
  })
}
export function moments(g: Grid, region?: Box) {
  validate(g)
  const s = initial()
  const [[x, y], [u, v]] = bounds(g, region)
  for (let j = y; j < v; j++)
    for (let i = x; i < u; i++) {
      const k = j * g.width + i,
        w = weightAt(g, k)
      if (w) add(s, g.values[k], g.values[k], w)
    }
  const stats = finish(s)
  const mean = s.mass ? s.meanX : null,
    variance = s.mass ? s.xx / s.mass : null
  const standardDeviation = variance === null ? null : Math.sqrt(variance)
  let m3 = 0,
    m4 = 0
  if (standardDeviation)
    for (let j = y; j < v; j++)
      for (let i = x; i < u; i++) {
        const k = j * g.width + i,
          w = weightAt(g, k)
        if (!w) continue
        const z = (g.values[k] - s.meanX) / standardDeviation
        m3 += w * z ** 3
        m4 += w * z ** 4
      }
  return {
    ...stats,
    mean,
    variance,
    standardDeviation,
    skewness: standardDeviation ? m3 / s.mass : null,
    kurtosis: standardDeviation ? m4 / s.mass : null,
  }
}
export function visitPairs(
  a: Grid,
  b: Grid,
  offset: Point2,
  boundary: Boundary,
  region: Box | undefined,
  accept: (x: number, y: number, w: number) => void,
) {
  aligned(a, b)
  if (offset.length !== 2 || !['valid', 'repeat', 'clamp'].includes(boundary))
    throw RangeError('pair.offset')
  const [[x, y], [u, v]] = bounds(a, region)
  const [dx, dy] = offset.map((d, i) => {
    const cell = d / (a.spacing?.[i] ?? 1)
    if (!Number.isSafeInteger(Math.round(cell)) || Math.abs(cell - Math.round(cell)) > 1e-10)
      throw RangeError('pair.interpolation')
    return Math.round(cell)
  })
  for (let j = y; j < v; j++)
    for (let i = x; i < u; i++) {
      const k = j * a.width + i,
        w = weightAt(a, k)
      if (!w) continue
      const p = indexAt(b, i + dx, j + dy, boundary)
      if (weightAt(b, p)) accept(a.values[k], b.values[p], w)
    }
}
export function pairs(
  a: Grid,
  b: Grid,
  offset: Point2 = [0, 0],
  boundary: Boundary = 'valid',
  region?: Box,
) {
  const s = initial()
  visitPairs(a, b, offset, boundary, region, (x, y, w) => add(s, x, y, w))
  return finish(s)
}
/** The first linearly interpolated crossing along one lag axis. A right-censored
 * observation carries only its furthest measured lower bound, never a guessed crossing. */
export function correlationLength(
  g: Grid,
  offsets: readonly Point2[],
  level = Math.exp(-1),
  edge: Boundary = 'valid',
) {
  if (!(level >= -1 && level < 1)) throw RangeError('correlation.level')
  let prior = -1
  let axis: Point2 | undefined
  for (const d of offsets) {
    const distance = Math.hypot(...d)
    if (!Number.isFinite(distance) || distance <= prior) throw RangeError('correlation.order')
    prior = distance
    if (!distance) continue
    const dir: Point2 = [d[0] / distance, d[1] / distance]
    if (axis && Math.hypot(dir[0] - axis[0], dir[1] - axis[1]) > 1e-10)
      throw RangeError('correlation.axis')
    axis = dir
  }
  let previous = 0
  let start = pairs(g, g).correlation
  if (start === null) return { value: null, lowerBound: null }
  for (const d of offsets) {
    const distance = Math.hypot(...d)
    if (!distance) continue
    const r = pairs(g, g, d, edge).correlation
    if (r === null) break
    if (r <= level)
      return {
        value: previous + ((distance - previous) * (start - level)) / (start - r),
        lowerBound: null,
      }
    start = r
    previous = distance
  }
  return { value: null, lowerBound: previous || null }
}
// Preserve the historical rendering format for constant fields and axes measured in samples.
export function pearson(a: ArrayLike<number>, b: ArrayLike<number>, width: number, dx = 0, dy = 0) {
  const g = { values: a, width, height: a.length / width }
  const result = pairs(g, a === b ? g : { ...g, values: b }, [dx, dy])
  return { constant: result.constant, coefficient: result.correlation ?? 0 }
}
export function correlationDistance(a: ReturnType<typeof pearson>, b: ReturnType<typeof pearson>) {
  if (a.constant || b.constant) return a.constant === b.constant ? 0 : 1
  return Math.abs(a.coefficient - b.coefficient)
}
