/** Three-dimensional curves with a normalized parameter and angles in radians. @module */
import {
  cross,
  dot,
  mul,
  sub,
  unit,
  vector,
  type Vector as V,
  type Vectors,
} from '../geometry/affine.js'
import { kernel, type Argument } from './kernel.js'
import * as geom from './curve-kernel.js'
import type { Curve3 } from './curve-kernel.js'
export type { Curve3 } from './curve-kernel.js'

const k = kernel('curve')
/** Pure query links used to evaluate the saved curve nodes. */
export const curvePorts = k.ports

/** A straight segment, including both endpoints. */
export const line = k.define('line', (a: V, b: V) => geom.bezier([a, b]))
const circular = k.define('arc', geom.arc)
/** Circular arc in radians around a plane normal. Zero points along projected X (or Y near X). */
export function arc(
  center: Argument<V>,
  radius: Argument<number>,
  start: Argument<number>,
  end: Argument<number>,
  normal: Argument<V> = [0, 0, 1],
) {
  return circular(center, radius, start, end, normal)
}
/** Bézier with two to 33 control points. */
export const bezier = k.define('bezier', geom.bezier)
/** Quadratic Bézier segment through two endpoints with one tangent control. */
export const quadraticBezier = k.define('quadraticBezier', (a: V, b: V, c: V) => geom.bezier([a, b, c]))
/** Cubic Bézier with two interior controls. */
export const cubicBezier = k.define('cubicBezier', (a: V, b: V, c: V, d: V) => geom.bezier([a, b, c, d]))
/** Uniform Catmull-Rom through the given points using the engine's scalar endpoint tangents. */
export const catmullRom = k.define('catmullRom', geom.catmull)
/** Clamped B-spline. Supply n + degree + 1 knots, normalized automatically. */
export const bSpline = k.define('bSpline', (points: Vectors, degree: number, knots: V) =>
  geom.spline(
    points,
    points.map(() => 1),
    geom.axis(points.length, degree, knots),
  ),
)
/** Rational clamped B-spline with positive weights and degree 1 through 32. */
export const nurbs = k.define('nurbs', (points: Vectors, weights: V, degree: number, knots: V) =>
  geom.spline(points, weights, geom.axis(points.length, degree, knots)),
)

/** Evaluate a point for t in [0,1]. */
export const evaluate = k.define('evaluate', geom.point)
/** Unit tangent at t. Singular tangents are errors. */
export const tangent = k.define('tangent', (c: Curve3, t: number) => unit(geom.jet(c, t).d))
/** Frenet normal at t. Reject a straight or stationary point. */
export const normal = k.define('normal', (c: Curve3, t: number) => {
  const { d, dd } = geom.jet(c, t),
    T = unit(d)
  return unit(sub(dd, mul(T, dot(T, dd))))
})
/** Unsigned curvature in inverse model units. */
export const curvature = k.define('curvature', (c: Curve3, t: number) => {
  const { d, dd } = geom.jet(c, t)
  return Math.hypot(...cross(unit(d), dd)) / dot(d, d)
})
/** Sample equal parameter steps, including both ends (segments + 1 points). */
export const sample = k.define('sample', (c: Curve3, segments: number) =>
  Array.from({ length: geom.segments(segments) + 1 }, (_, i) => geom.point(c, i / segments)),
)
/** Sample equal arc distances, including both endpoints. */
export const resample = k.define('resample', geom.resample)
/** Integrate arc length over each span separately with adaptive Gauss quadrature. */
export const length = k.define('length', geom.arcLength)
/** Reverse the parameter direction, preserving the shape. */
export const reverse = k.define('reverse', (c: Curve3) => geom.interval(c, 1, 0))
/** Map the interval from start to end onto [0,1]. A reversed interval is allowed. */
export const trim = k.define('trim', geom.interval)
/** Split at an interior parameter into independently usable subcurves. */
export const split = k.define(
  'split',
  (c: Curve3, t: number) => [geom.interval(c, 0, t), geom.interval(c, t, 1)] as const,
)
const concatenate = k.define('join', geom.join)
/** Join connected curves in order and give each an equal parameter interval. */
export function join(curves: Argument<readonly Curve3[]>, tolerance: Argument<number> = 1e-9) {
  return concatenate(curves, tolerance)
}
const parallel = k.define('offset', (source: Curve3, distance: number, plane: V): Curve3 => {
  geom.check(Number.isFinite(distance), 'curve.distance')
  return { curve: 'offset', source, distance, plane: unit(vector(plane)) }
})
/** Offset along the normalized cross product of plane normal and tangent. */
export function offset(c: Argument<Curve3>, distance: Argument<number>, plane: Argument<V> = [0, 0, 1]) {
  return parallel(c, distance, plane)
}
/** Return just the circular fillet joining the two legs of a three-point corner. */
export const fillet = k.define('fillet', geom.fillet)
