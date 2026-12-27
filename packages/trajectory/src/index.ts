/** Sample and constrain world-space paths without writing placement. @module */
import { curve, type Curve } from 'everlight-engine/curves'
import type { Vec3 } from 'everlight-engine/spatial'
export type Waypoint = { time: number; position: Vec3; locked?: boolean }
export type Trajectory = { space: string; clock?: string; axes: readonly [Curve, Curve, Curve] }
/** Construct a finite three-component vector from coordinate values. */
export function xyz(f: (i: number) => number): Vec3 {
  const p: Vec3 = [f(0), f(1), f(2)]
  if (!p.every(Number.isFinite)) throw RangeError('trajectory.nonFinite')
  return p
}
function finite(v: number) {
  if (!Number.isFinite(v)) throw RangeError('trajectory.nonFinite')
  return v
}
function vector(v: Vec3) {
  if (v?.length !== 3 || !Array.from(v).every(Number.isFinite)) throw RangeError('trajectory.vector')
  return v
}
function duration(v: number) {
  if (finite(v) <= 0) throw RangeError('trajectory.duration')
  return v
}
/** Construct a piecewise linear path at strictly increasing sample times. */
function define(points: readonly Waypoint[], space = 'world', clock = 's'): Trajectory {
  if (!space || !clock || points.length < 2) throw RangeError('trajectory.domain')
  for (const p of points) vector(p.position)
  const axis = (i: number) =>
    curve.keyframes(
      points.map((p) => ({ x: p.time, y: p.position[i], ...(p.locked && { locked: true }) })),
      's',
      'm',
    )
  return { space, clock, axes: [axis(0), axis(1), axis(2)] }
}
/** Evaluate a path position at the supplied time. */
function sample(t: Trajectory, s: number) {
  return xyz((i) => curve.sample(t.axes[i], s))
}
// A finite path uses the inward derivative at its last sample. Beyond its span it is held still.
/** Read path velocity with an inward derivative at the last sample. */
function velocity(t: Trajectory, s: number) {
  return xyz((i) => {
    const c = t.axes[i],
      last = c.keys.at(-1)!,
      prev = c.keys.at(-2)
    if (s === last.x && prev) {
      if (c.mode === 'linear') return (last.y - prev.y) / (last.x - prev.x)
      if (c.mode === 'hermite') return last.inSlope ?? 0
    }
    return curve.derivative(c, s)
  })
}
/** Estimate acceleration using a positive time window clipped to the path. */
function acceleration(t: Trajectory, s: number, h = 0.01) {
  duration(h)
  const keys = t.axes[0].keys
  const lo = Math.max(s - h, keys[0].x),
    hi = Math.min(s + h, keys.at(-1)!.x)
  if (s < keys[0].x || s > keys.at(-1)!.x || hi <= lo) throw RangeError('trajectory.domain')
  const a = velocity(t, lo),
    b = velocity(t, hi)
  return xyz((i) => (b[i] - a[i]) / (hi - lo))
}
/** Compute finite Euclidean distance between two positions. */
function distance(a: Vec3, b: Vec3): number
/** Return exact arc length and zero quadrature error for a piecewise linear span. */
function distance(a: readonly [number, number], b: Trajectory): { length: number; error: number }
function distance(a: Vec3 | readonly [number, number], b: Vec3 | Trajectory) {
  if ('axes' in b) {
    if (a.length !== 2) throw RangeError('trajectory.span')
    return length(b, a)
  }
  if (a.length !== 3) throw RangeError('trajectory.vector')
  vector(a)
  vector(b)
  return finite(Math.hypot(...xyz((i) => b[i] - a[i])))
}
/** Exact for the piecewise linear paths produced by define, blend and fromPath. */
function length(t: Trajectory, span?: readonly [number, number]) {
  const keys = t.axes[0].keys
  const [a, b] = span ?? [keys[0].x, keys.at(-1)!.x]
  if (
    t.axes.some((c) => c.mode !== 'linear') ||
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    a > b ||
    a < keys[0].x ||
    b > keys.at(-1)!.x
  )
    throw RangeError('trajectory.span')
  const cuts = [a, ...keys.map((k) => k.x).filter((x) => x > a && x < b), b]
  let sum = 0,
    previous = sample(t, a)
  for (const x of cuts.slice(1)) {
    const next = sample(t, x)
    sum += distance(previous, next)
    previous = next
  }
  return { length: finite(sum), error: 0 }
}
/** Time a polyline at constant positive speed or retain explicit waypoint times. */
function fromPath(points: readonly Waypoint[], space?: string): Trajectory
/** Time a polyline at constant positive speed or retain explicit waypoint times. */
function fromPath(points: readonly Vec3[], speed: number, space?: string, clock?: string): Trajectory
/** Time a polyline at constant positive speed or retain explicit waypoint times. */
function fromPath(
  points: readonly Waypoint[] | readonly Vec3[],
  speed: string | number = 'world',
  space = 'world',
  clock = 's',
) {
  if (typeof speed === 'string') return define(points as readonly Waypoint[], speed)
  duration(speed)
  let time = 0
  const path = points as readonly Vec3[]
  return define(
    path.map((position, i) => {
      if (i > 0) time += distance(path[i - 1], position) / speed
      return { time, position }
    }),
    space,
    clock,
  )
}
/** Extrapolate a point at constant acceleration over a nonnegative horizon. */
function predict(p: Vec3, v: Vec3, s: number, a: Vec3 = [0, 0, 0]) {
  vector(p)
  vector(v)
  vector(a)
  if (finite(s) < 0) throw RangeError('trajectory.horizon')
  return xyz((i) => p[i] + s * (v[i] + 0.5 * s * a[i]))
}
/** Bound speed without changing direction. */
function limit(v: Vec3, max: number) {
  vector(v)
  if (finite(max) < 0) throw RangeError('trajectory.limit')
  const r = finite(Math.hypot(...v))
  return r > max ? xyz((i) => v[i] * (max / r)) : v
}
/** Restrict the velocity change over a positive time interval. */
function limitAcceleration(v: Vec3, target: Vec3, max: number, dt: number) {
  if (finite(max) < 0) throw RangeError('trajectory.limit')
  vector(target)
  return predict(
    v,
    limit(
      xyz((i) => target[i] - v[i]),
      max * duration(dt),
    ),
    1,
  )
}
function map(t: Trajectory, fn: (axis: Curve, index: number) => Curve): Trajectory {
  return { ...t, axes: [fn(t.axes[0], 0), fn(t.axes[1], 1), fn(t.axes[2], 2)] }
}
/** Return the unit tangent in the direction of increasing time. Zero path speed is ambiguous. */
function tangent(t: Trajectory, at: number) {
  const v = velocity(t, at),
    d = Math.hypot(...v)
  if (!(d > 0 && Number.isFinite(d))) throw RangeError('trajectory.stationary')
  return xyz((i) => v[i] / d)
}
/** Project a displacement onto a path tangent or a plane. Retain the coordinate-plane mapping for a full path. */
function project(t: Trajectory, axis: 0 | 1 | 2, y: number): Trajectory
function project(t: Trajectory, at: number, intent: Vec3): Vec3
function project(t: Trajectory, plane: { normal: Vec3 }, intent: Vec3): Vec3
function project(t: Trajectory, axis: number | { normal: Vec3 }, y: number | Vec3) {
  if (typeof y !== 'number') {
    vector(y)
    const n = typeof axis === 'number' ? tangent(t, axis) : vector(axis.normal)
    const d = Math.hypot(...n)
    if (!d) throw RangeError('trajectory.normal')
    const dot = y.reduce((sum, v, i) => sum + v * (n[i] / d), 0)
    return xyz((i) => (typeof axis === 'number' ? dot * n[i] : y[i] - (dot * n[i]) / d))
  }
  if (typeof axis !== 'number') throw RangeError('trajectory.axis')
  if (![0, 1, 2].includes(axis)) throw RangeError('trajectory.axis')
  return map(t, (c, i) =>
    i !== axis
      ? c
      : curve.keyframes(
          c.keys.map((k) => ({ ...k, y })),
          c.axis,
          c.unit,
        ),
  )
}
/** Resample and mix two paths in the same space and clock. */
function blend(a: Trajectory, b: Trajectory, w: number) {
  if (a.space !== b.space) throw RangeError('trajectory.space')
  if ((a.clock ?? 's') !== (b.clock ?? 's')) throw RangeError('trajectory.clock')
  return map(a, (c, i) => curve.blend(c, b.axes[i], w))
}
/** Sample and constrain piecewise linear motion. */
export const trajectory = {
  define,
  fromPath,
  predict,
  sample,
  velocity,
  acceleration,
  distance,
  length,
  /** Generate a constant-velocity segment over a positive horizon. */
  fromVelocity: (p: Vec3, v: Vec3, d: number, space?: string) =>
    define(
      [
        { time: 0, position: p },
        { time: d, position: predict(p, v, duration(d)) },
      ],
      space,
    ),
  /** Estimate curvature away from stationary points. */
  curvature(t: Trajectory, s: number, h = 0.01) {
    const a = acceleration(t, s, h),
      v = velocity(t, s),
      r = Math.hypot(...v)
    if (!r) throw RangeError('trajectory.stationary')
    return finite(
      Math.hypot(...xyz((i) => v[(i + 1) % 3] * a[(i + 2) % 3] - v[(i + 2) % 3] * a[(i + 1) % 3])) /
        r ** 3,
    )
  },
  /** Smooth interior samples while retaining locked keys. */
  smooth: (t: Trajectory, passes = 1) => {
    if (!Number.isInteger(passes) || passes < 0 || passes > 32) throw RangeError('trajectory.passes')
    let out = t
    for (let i = 0; i < passes; i++) out = map(out, (c) => curve.smooth(c))
    return out
  },
  limitSpeed: limit,
  limitAcceleration,
  /** Reject stationary samples and return the unit travel direction. */
  tangent,
  /** Project a request onto a path tangent or plane, or flatten a trajectory along one coordinate. */
  project,
  blend,
}
