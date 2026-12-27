/** Parametric surface operations. U follows the profile and V the sections, path or rotation. @module */
import { unit, vector, type Vector as V } from '../geometry/affine.js'
import { kernel, type Argument } from './kernel.js'
import type { Curve3 } from './curve-kernel.js'
import { check } from './curve-kernel.js'
import * as geom from './surface-kernel.js'
import type { Surface3 } from './surface-kernel.js'
export type { Edge, Surface3 } from './surface-kernel.js'

const k = kernel('surface')
/** Pure query links used to evaluate the saved surface nodes. */
export const surfacePorts = k.ports
/** Bilinear patch from the four corners in perimeter order 00, 10, 11, 01. */
export const patch = k.define('patch', (a: V, b: V, c: V, d: V) =>
  geom.bezier([
    [a, b],
    [d, c],
  ]),
)
/** Tensor-product Bézier control rows. U traverses each row. */
export const bezier = k.define('bezier', geom.bezier)
/** Rational control net with positive weights and clamped U and V knot vectors. */
export const nurbs = k.define('nurbs', geom.nurbs)
/** Interpolate the given sections at equal v intervals with cubic tangents. */
export const loft = k.define('loft', geom.loft)
/** Connect points with equal parameters by straight rulings. */
export const ruled = k.define('ruled', (a: Curve3, b: Curve3) => geom.loft([a, b]))
/** Four compatible boundaries, oriented along increasing u (bottom/top) or v (left/right). */
export const coonsPatch = k.define('coonsPatch', geom.coonsPatch)
const lathe = k.define('revolve', geom.revolve)
/** Rotate the profile around a directed axis by the given radians. */
export function revolve(
  profile: Argument<Curve3>,
  origin: Argument<V>,
  axis: Argument<V>,
  angle: Argument<number> = 2 * Math.PI,
) {
  return lathe(profile, origin, axis, angle)
}
const along = k.define('sweep', geom.sweep)
/** Sweep a local XY profile along a path using 64 rotation-minimizing transport steps. Up must not parallel the first tangent. */
export function sweep(profile: Argument<Curve3>, path: Argument<Curve3>, up: Argument<V> = [0, 1, 0]) {
  return along(profile, path, up)
}
/** Sample a point in normalized surface coordinates. */
export const evaluate = k.define('evaluate', (s: Surface3, u: number, v: number) =>
  vector(geom.position(s, u, v)),
)
/** Oriented unit normal from the cross product of U and V derivatives. */
export const normal = k.define('normal', (s: Surface3, u: number, v: number) =>
  geom.normalOf(geom.frame(s, u, v)),
)
const direction = k.define('tangent', (s: Surface3, u: number, v: number, axis: 'u' | 'v') => {
  check(axis === 'u' || axis === 'v', 'surface.axis')
  const j = geom.frame(s, u, v)
  return unit(axis === 'u' ? j.du : j.dv)
})
/** Return a unit U tangent by default, or choose V explicitly. */
export function tangent(
  s: Argument<Surface3>,
  u: Argument<number>,
  v: Argument<number>,
  axis: Argument<'u' | 'v'> = 'u',
) {
  return direction(s, u, v, axis)
}
/** Signed mean, Gaussian and principal curvatures. Derived patches use numerical differences. */
export const curvature = k.define('curvature', geom.curvature)
/** Offset by the given distance along the local normal. */
export const offset = k.define('offset', geom.offset)
/** Restrict a patch to [u0,u1] x [v0,v1] and normalize its parameters again. */
export const trim = k.define('trim', geom.trim)
/** Continue tangentially from one edge by a positive fraction of its parameter span. */
export const extend = k.define('extend', geom.extend)
const bridge = k.define('blend', geom.blend)
/** Hermite bridge from A's v=1 edge to B's v=0 edge along their V tangents. */
export function blend(a: Argument<Surface3>, b: Argument<Surface3>, tension: Argument<number> = 1) {
  return bridge(a, b, tension)
}
const seam = k.define('stitch', geom.stitch)
/** Share the v=1 and v=0 edges after checking 65 points and every requested seam sample. */
export function stitch(
  a: Argument<Surface3>,
  b: Argument<Surface3>,
  tolerance: Argument<number> = 1e-9,
) {
  return seam(a, b, tolerance)
}
const mesh = k.define('tessellate', geom.tessellate)
/** Produce an indexed Geometry with corner normals and UVs. Supply an even row count for a stitched pair. */
export function tessellate(
  s: Argument<Surface3>,
  columns: Argument<number>,
  rows: Argument<number>,
  key: Argument<string> = 'surface',
) {
  return mesh(s, columns, rows, key)
}
