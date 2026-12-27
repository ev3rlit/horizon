/** Moving platform anchors and convex support regions in the ground plane. @module */
import { transform, type Mat4, type Vec3 } from 'everlight-engine/spatial'
import { trajectory, xyz } from '@everlight/trajectory'
export type Ground = readonly [number, number]
export type Platform = Readonly<{ id: string; generation: number; world: Mat4 }>
export type Lock = Readonly<{ id: string; generation: number; local: Vec3 }>
function checkPlatform(s: Platform) {
  if (!s.id || !Number.isSafeInteger(s.generation) || s.generation < 0)
    throw RangeError('contact.surface')
  return transform.inverse(s.world)
}
/** Store a contact in the invertible local frame of a support. */
function lock(surface: Platform, point: Vec3): Lock {
  return {
    id: surface.id,
    generation: surface.generation,
    local: transform.applyPoint(checkPlatform(surface), point),
  }
}
/** Resolve an anchor on the same support generation. */
function project(surface: Platform, anchor: Lock) {
  if (surface.id !== anchor.id || surface.generation !== anchor.generation)
    throw RangeError('contact.stale')
  checkPlatform(surface)
  return transform.applyPoint(surface.world, anchor.local)
}
function vector(v: Vec3) {
  if (v?.length !== 3 || !Array.from(v).every(Number.isFinite)) throw RangeError('contact.vector')
  return v
}
/** Normalize a nonzero contact direction. */
function normal(n: Vec3) {
  const r = Math.hypot(...vector(n))
  if (!Number.isFinite(r) || r <= 1e-12) throw RangeError('contact.normal')
  return xyz((i) => n[i] / r)
}
/** Test point separation against a nonnegative tolerance. */
function detect(p: Vec3, surface: Vec3, tolerance: number) {
  if (!Number.isFinite(tolerance) || tolerance < 0) throw RangeError('contact.tolerance')
  return trajectory.distance(p, surface) <= tolerance
}
/** A foot moving only in the normal direction is lifting, not slipping. */
function slip(platform: Platform, anchor: Lock, p: Vec3, localNormal: Vec3 = [0, 1, 0]) {
  const target = project(platform, anchor),
    n = transform.applyNormal(platform.world, normal(localNormal))
  vector(p)
  const d = xyz((i) => p[i] - target[i]),
    perpendicular = d.reduce((sum, v, i) => sum + v * n[i], 0)
  return Math.hypot(...xyz((i) => d[i] - n[i] * perpendicular))
}
function point(p: Ground) {
  if (p?.length !== 2 || !Array.from(p).every(Number.isFinite)) throw RangeError('contact.point')
  return p
}
function cross(a: Ground, b: Ground, p: Ground) {
  const value = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
  if (!Number.isFinite(value)) throw RangeError('contact.range')
  return value
}
/** Build a convex support hull. Opt into point and segment supports for narrow footholds. */
function supportPolygon(points: readonly Ground[], allowDegenerate = false) {
  const sorted = points.map(point).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  function half(items: Ground[]) {
    const hull: Ground[] = []
    for (const p of items) {
      while (hull.length >= 2 && cross(hull.at(-2)!, hull.at(-1)!, p) <= 0) hull.pop()
      hull.push(p)
    }
    return hull.slice(0, -1)
  }
  const polygon = half(sorted).concat(half(sorted.reverse()))
  if (polygon.length < 3) {
    if (!allowDegenerate || !sorted.length) throw RangeError('contact.degenerate')
    const a = sorted.at(-1)!,
      b = sorted[0]
    return a[0] === b[0] && a[1] === b[1] ? [a] : [a, b]
  }
  return polygon
}
function boundary(points: readonly Ground[], p: Ground) {
  point(p)
  const hull = supportPolygon(points, true)
  if (hull.length === 1) {
    const distance = Math.hypot(p[0] - hull[0][0], p[1] - hull[0][1])
    if (!Number.isFinite(distance)) throw RangeError('contact.range')
    return { margin: distance === 0 ? 0 : -distance, nearest: hull[0] }
  }
  let inside = hull.length > 2,
    distance = Infinity,
    nearest = p
  for (const [i, a] of hull.entries()) {
    const b = hull[(i + 1) % hull.length],
      x = b[0] - a[0],
      y = b[1] - a[1]
    if (cross(a, b, p) < 0) inside = false
    const length = Math.hypot(x, y)
    if (!length || !Number.isFinite(length)) throw RangeError('contact.range')
    const u = Math.min(
      1,
      Math.max(0, ((p[0] - a[0]) * (x / length) + (p[1] - a[1]) * (y / length)) / length),
    )
    const q: Ground = [a[0] + u * x, a[1] + u * y],
      d = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (d < distance) {
      nearest = q
      distance = d
    }
  }
  if (!Number.isFinite(distance)) throw RangeError('contact.range')
  return { margin: inside || !distance ? distance : -distance, nearest: inside ? p : nearest }
}
/** Measure signed Euclidean distance to the support boundary, positive inside. */
function margin(points: readonly Ground[], p: Ground) {
  return boundary(points, p).margin
}
/** Average finite positions by nonnegative mass with a positive total. */
function centerOfMass(parts: readonly { mass: number; point: Vec3 }[]) {
  const total = parts.reduce((s, p) => s + p.mass, 0)
  if (!(total > 0) || !Number.isFinite(total) || parts.some((p) => p.mass < 0))
    throw RangeError('balance.mass')
  for (const p of parts) vector(p.point)
  return xyz((i) => parts.reduce((s, p) => s + (p.mass / total) * p.point[i], 0))
}
/** Return the nearest point in the support region. */
function adjust(points: readonly Ground[], p: Ground): Ground {
  return boundary(points, p).nearest
}
/** Project gravity onto a support plane and return XZ coordinates. */
function projectMass(
  p: Vec3,
  gravity: Vec3 = [0, -1, 0],
  plane: { normal: Vec3; origin: Vec3 } = { normal: [0, 1, 0], origin: [0, 0, 0] },
): Ground {
  const n = normal(plane.normal),
    d = normal(gravity)
  vector(p)
  vector(plane.origin)
  const denom = n.reduce((s, v, i) => s + v * d[i], 0)
  if (Math.abs(denom) <= 1e-12) throw RangeError('balance.parallel')
  const t = n.reduce((s, v, i) => s + v * (plane.origin[i] - p[i]), 0) / denom
  return point([p[0] + d[0] * t, p[2] + d[2] * t])
}
export type BalanceState = Readonly<{
  center: Vec3
  velocity: Vec3
  supportVelocity?: Vec3
  floor?: number
  gravity?: number
}>
/** Evaluate static support and the linear inverted pendulum capture point above a horizontal platform.
 * The model assumes constant center height and uses velocity relative to the supporting frame. */
function stability(h: readonly Ground[], state: BalanceState) {
  const center = vector(state.center),
    velocity = vector(state.velocity)
  const support = vector(state.supportVelocity ?? [0, 0, 0])
  const height = center[1] - (state.floor ?? 0),
    g = state.gravity ?? 9.80665
  if (![g, height].every(Number.isFinite) || g <= 0 || height <= 0) throw RangeError('balance.height')
  const tau = Math.sqrt(height / g)
  const capture: Ground = [
    center[0] + (velocity[0] - support[0]) * tau,
    center[2] + (velocity[2] - support[2]) * tau,
  ]
  const stat = margin(h, [center[0], center[2]])
  const dynamic = boundary(h, capture)
  return {
    capture,
    staticMargin: stat,
    dynamicMargin: dynamic.margin,
    staticStable: stat >= 0,
    dynamicStable: dynamic.margin >= 0,
    supportTarget: dynamic.nearest,
  }
}
/** Select a reachable foot step before a hand brace for a disturbed center of mass.
 * An unreachable capture point produces a fall intent with the unresolved displacement. */
function planRecovery(
  h: readonly Ground[],
  state: BalanceState,
  reach: { step: number; brace: number },
) {
  const status = stability(h, state)
  if (![reach.step, reach.brace].every((x) => Number.isFinite(x) && x >= 0))
    throw RangeError('balance.reach')
  const gap = Math.max(0, -status.dynamicMargin)
  const mode = !gap ? 'hold' : gap <= reach.step ? 'step' : gap <= reach.brace ? 'brace' : 'fall'
  return { ...status, mode, gap }
}
/** Resolve moving support anchors and tangential slip. */
export const contact = {
  lock,
  project,
  supportPolygon,
  detect,
  normal,
  slip,
  /** Remove matching generation and local-point locks. */
  release: (locks: readonly Lock[], target: Lock) =>
    locks.filter(
      (a) =>
        a.id !== target.id ||
        a.generation !== target.generation ||
        trajectory.distance(a.local, target.local) > 0,
    ),
  /** Anchor several feet on the same platform. */
  plan: (platform: Platform, feet: readonly Vec3[]) => feet.map((p) => lock(platform, p)),
  /** Predict a future point without publishing a contact. */
  predict: trajectory.predict,
}
function validate(h: readonly Ground[], p: Ground): boolean
function validate(h: readonly Ground[], p: BalanceState): ReturnType<typeof stability>
function validate(h: readonly Ground[], p: Ground | BalanceState) {
  return 'center' in p ? stability(h, p) : margin(h, p) >= 0
}
/** Evaluate static stability on a ground-plane polygon. */
export const balance = {
  stability,
  planRecovery,
  centerOfMass,
  margin,
  adjust,
  project: projectMass,
  /** Test static support including its boundary or return both margins when given body motion. */
  validate,
  /** Compute the displacement to the nearest supported location. */
  recover: (h: readonly Ground[], p: Ground): Ground => {
    const q = adjust(h, p)
    return [q[0] - p[0], q[1] - p[1]]
  },
}
