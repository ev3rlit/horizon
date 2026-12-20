import { localAt } from './segment.js'

export type Point = readonly [number, number, number]
export type Contact = Readonly<{ fraction: number; normal: Point; point: Point }>

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const offset = (a: Point, b: Point, t: number): Point => [
  a[0] + b[0] * t,
  a[1] + b[1] * t,
  a[2] + b[2] * t,
]
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const length = (a: Point) => Math.hypot(...a)
const divide = (a: Point, n: number): Point => [a[0] / n, a[1] / n, a[2] / n]
function direction(v: Point, n: number, sign = 1): Point {
  // The reciprocal can overflow before a subnormal component is scaled.
  if (n < 1e-280) {
    const scaled = divide(v, Math.max(Math.abs(v[0]), Math.abs(v[1]), Math.abs(v[2])))
    return divide(scaled, sign * length(scaled))
  }
  return divide(v, sign * n)
}

/** First time of contact along a closed segment. The normal points out of
 * the stationary body, the point is on its surface. No scene or ECS needed. */
export function sweepSphere(
  from: Point,
  to: Point,
  radius: number,
  center: Point,
  bodyRadius: number,
): Contact | undefined {
  for (const p of [from, to, center])
    if (p.length !== 3 || !p.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e12))
      throw new RangeError('좌표 범위는 ±10¹²입니다.')
  if (!(radius >= 0 && radius <= 1e12 && bodyRadius > 0 && bodyRadius <= 1e12))
    throw new RangeError('구의 반지름과 질의 반경을 확인하세요.')
  let relative = minus(from, center),
    motion = minus(to, from)
  let total = radius + bodyRadius,
    scaled = false
  if (total < 1e-140) {
    // The contact fraction and normal are dimensionless. Normalize a tiny
    // scene before squared lengths lose all significant bits.
    const extent = Math.max(total, length(relative), length(motion))
    if (extent < 1e-140) {
      relative = divide(relative, extent)
      motion = divide(motion, extent)
      scaled = true
      total /= extent
    }
  }
  const travel = length(motion)
  let fraction = 0,
    delta = relative
  if (length(relative) > total) {
    if (travel === 0) return
    const axis = direction(motion, travel),
      along = -dot(relative, axis)
    if (along < 0) return
    // Form the closest point in a frame local to the obstacle. Using the
    // rounded hit time to reconstruct the normal loses shallow contacts.
    const t = Math.min(1, along / travel)
    const local: Point = scaled
      ? offset(relative, motion, t)
      : [
          localAt(from[0], to[0], center[0], t),
          localAt(from[1], to[1], center[1], t),
          localAt(from[2], to[2], center[2], t),
        ]
    const correction = -dot(local, axis)
    const closest = offset(local, axis, correction)
    const gap = length(closest)
    if (gap > total) return
    const chord =
      total < 1e-140
        ? Math.sqrt(total - gap) * Math.sqrt(total + gap)
        : Math.sqrt((total - gap) * (total + gap))
    const entry = correction - chord
    if (entry > (1 - t) * travel) return
    fraction = Math.max(0, Math.min(1, (t * travel + entry) / travel))
    delta = offset(closest, axis, -chord)
  }
  const distance = length(delta)
  const normal: Point = distance
    ? direction(delta, distance)
    : travel
      ? direction(motion, travel, -1)
      : [1, 0, 0]
  return { fraction, normal, point: offset(center, normal, bodyRadius) }
}
