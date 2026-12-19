export type Point = readonly [number, number, number]
export type Contact = Readonly<{ fraction: number; normal: Point; point: Point }>

const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const offset = (a: Point, b: Point, t: number): Point => [
  a[0] + b[0] * t,
  a[1] + b[1] * t,
  a[2] + b[2] * t,
]
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const scale = (a: Point, k: number): Point => [a[0] * k, a[1] * k, a[2] * k]
const length = (a: Point) => Math.hypot(...a)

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
  const relative = minus(from, center),
    motion = minus(to, from)
  const total = radius + bodyRadius,
    travel = length(motion)
  let fraction = 0
  if (length(relative) > total) {
    if (travel === 0) return
    const axis = scale(motion, 1 / travel),
      along = -dot(relative, axis)
    if (along < 0) return
    const gap = length(offset(relative, axis, along))
    if (gap > total) return
    const entry = along - Math.sqrt((total - gap) * (total + gap))
    if (entry > travel) return
    fraction = Math.max(0, entry / travel)
  }
  const delta = offset(relative, motion, fraction),
    distance = length(delta)
  const normal: Point = distance
    ? scale(delta, 1 / distance)
    : travel
      ? scale(motion, -1 / travel)
      : [1, 0, 0]
  return { fraction, normal, point: offset(center, normal, bodyRadius) }
}
