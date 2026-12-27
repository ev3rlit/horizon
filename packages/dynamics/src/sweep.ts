import {
  add,
  sub,
  mul,
  dot,
  cross,
  vector,
  reject,
  type Vector,
  type Vectors,
} from 'everlight-engine/geometry'
import type { Vec3 } from 'everlight-engine/spatial'

export type Feature = 'vertexFace' | 'edgeEdge'
export type SweepHit = Readonly<{
  feature: Feature
  time: number
  distance: number
  normal: Vec3
  weights: Vector
  coefficients: Vector
}>
type Nearest = { delta: Vector; distance: number; coefficients: Vector }
const clamp = (s: number) => Math.max(0, Math.min(1, s))
const sq = (p: Vector) => dot(p, p)
const len = (p: Vector) => Math.hypot(...p)
function direction(p: Vector): Vec3 {
  const k = len(p)
  if (!Number.isFinite(k) || !k) reject('dynamics.normal')
  return [p[0] / k, p[1] / k, p[2] / k]
}
// Test the interior stationary point and the complete boundary. A collapsed
// triangle becomes three segments and a collapsed segment becomes a point.
function nearest(feature: Feature, x: Vectors): Nearest {
  let best: Nearest | undefined
  function consider(coefficients: Vector) {
    const delta = coefficients.reduce((v, k, i) => add(v, mul(x[i], k)), [0, 0, 0]),
      distance = len(delta)
    if (!Number.isFinite(distance)) reject('dynamics.range')
    if (!best || distance < best.distance) best = { delta, distance, coefficients }
  }
  function endpoint(i: number, j: number, k: number, sign: number) {
    const v = sub(x[k], x[j]),
      norm = sq(v)
    const t = norm ? clamp(dot(sub(x[i], x[j]), v) / norm) : 0
    const w = [0, 0, 0, 0]
    w[i] = sign
    w[j] = (t - 1) * sign
    w[k] = -sign * t
    consider(w)
  }
  const [a, b, c, d] = x
  if (feature === 'vertexFace') {
    const u = sub(c, b),
      v = sub(d, b),
      w = sub(a, b),
      n = cross(u, v),
      area = sq(n)
    if (area) {
      const s = dot(cross(w, v), n) / area,
        t = dot(cross(u, w), n) / area
      if (s >= 0 && t >= 0 && s + t <= 1) consider([1, s + t - 1, -s, -t])
    }
    endpoint(0, 1, 2, 1)
    endpoint(0, 2, 3, 1)
    endpoint(0, 3, 1, 1)
  } else {
    const u = sub(b, a),
      v = sub(d, c),
      w = sub(c, a),
      n = cross(u, v),
      area = sq(n)
    if (area) {
      const s = dot(cross(w, v), n) / area,
        t = dot(cross(w, u), n) / area
      if (s >= 0 && s <= 1 && t >= 0 && t <= 1) consider([1 - s, s, t - 1, -t])
    } else if (sq(u) && sq(v)) {
      // Parallel overlap has many minimizers. Use its midpoint to avoid a spurious torque.
      const i = dot(w, u) / sq(u),
        j = dot(sub(d, a), u) / sq(u)
      const lo = Math.max(Math.min(i, j), 0),
        hi = Math.min(Math.max(i, j), 1)
      if (hi >= lo && i !== j) {
        const s = (lo + hi) / 2,
          t = (s - i) / (j - i)
        consider([1 - s, s, t - 1, -t])
        return best!
      }
    }
    endpoint(0, 2, 3, 1)
    endpoint(1, 2, 3, 1)
    endpoint(2, 0, 1, -1)
    endpoint(3, 0, 1, -1)
  }
  return best!
}
function fallback(feature: Feature, x: Vectors, velocity: Vectors, coefficients: Vector) {
  const u = sub(x[1], x[feature === 'vertexFace' ? 2 : 0]),
    v = sub(x[3], x[2])
  const n = cross(u, v)
  const relative = coefficients.reduce((s, k, i) => add(s, mul(velocity[i], k)), [0, 0, 0])
  if (len(n) > 0) return direction(mul(n, dot(n, relative) > 0 ? -1 : 1))
  const axis = len(u) > len(v) ? u : v
  if (!sq(axis)) return len(relative) ? direction(mul(relative, -1)) : ([1, 0, 0] as Vec3)
  const perp = sub(mul(axis, dot(axis, relative) / sq(axis)), relative)
  if (len(perp)) return direction(perp)
  return direction(cross(axis, Math.abs(axis[0]) < 0.9 * len(axis) ? [1, 0, 0] : [0, 1, 0]))
}
/** Find first contact of a point and triangle or two segments moving linearly over [0,1].
 * Supply four points in feature order and a positive surface clearance in the same frame.
 * Endpoint, edge, coplanar and collapsed features use the same closed distance predicate. */
export function sweep(
  feature: Feature,
  before: Vectors,
  after: Vectors,
  minimum: number,
): SweepHit | undefined {
  if (
    (feature !== 'vertexFace' && feature !== 'edgeEdge') ||
    before.length !== 4 ||
    after.length !== 4 ||
    !(minimum > 0) ||
    !Number.isFinite(minimum)
  )
    reject('dynamics.sweep')
  // Subtract common translation before interpolation. Distance and separating axes are invariant.
  const relative = (points: Vectors) => points.map((p) => sub(vector(p), points[0]))
  const start = relative(before),
    finish = relative(after)
  const velocity = start.map((p, i) => sub(finish[i], p))
  const scale = Math.max(minimum, ...start.map(len), ...finish.map(len))
  const epsilon = 64 * Number.EPSILON * scale
  if (!Number.isFinite(scale) || minimum <= epsilon) reject('dynamics.sweepRange')
  const split = feature === 'vertexFace' ? 1 : 2
  function sample(time: number) {
    const points = start.map((p, i) => add(p, mul(velocity[i], time)))
    return { points, time, ...nearest(feature, points) }
  }
  type Sample = ReturnType<typeof sample>
  function result(x: Sample): SweepHit {
    const { distance, delta, coefficients, time } = x
    const normal =
      distance > epsilon ? direction(delta) : fallback(feature, x.points, velocity, coefficients)
    return {
      feature,
      time,
      distance,
      normal,
      coefficients,
      weights:
        feature === 'vertexFace' ? coefficients.slice(1).map((v) => -v) : coefficients.map(Math.abs),
    }
  }
  // A single separating axis valid at both ends certifies the entire interval:
  // the signed distance of every vertex pair along that axis is affine in time.
  function separates(axis: Vector, left: Vectors, right: Vectors) {
    for (const points of [left, right]) {
      for (let i = 0; i < split; i++)
        for (let j = split; j < 4; j++) {
          if (dot(axis, sub(points[i], points[j])) <= minimum + epsilon) return false
        }
    }
    return true
  }
  let nodes = 0
  function first(left: Sample, right: Sample, depth: number): SweepHit | undefined {
    if (++nodes > 8192) reject('dynamics.sweepBudget')
    if (left.distance <= minimum + epsilon) return result(left)
    if (separates(direction(left.delta), left.points, right.points)) return
    if (
      right.distance > minimum + epsilon &&
      separates(direction(right.delta), left.points, right.points)
    )
      return
    const time = (left.time + right.time) / 2
    if (time === left.time || time === right.time || depth === 60) {
      if (right.distance <= minimum + epsilon * 4) return result(right)
      reject('dynamics.sweepRange')
    }
    const mid = sample(time)
    if (mid.distance > minimum + epsilon && separates(direction(mid.delta), left.points, right.points))
      return
    return first(left, mid, depth + 1) ?? first(mid, right, depth + 1)
  }
  return first(sample(0), sample(1), 0)
}
