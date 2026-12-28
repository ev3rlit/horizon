import * as v from '../geometry/affine.js'
import { kernel } from './kernel.js'
import type { Vector as V } from '../geometry/affine.js'

const k = kernel('vector')
export const vectorPorts = k.ports
function check(a: V, n = a.length) {
  if (n < 2 || n > 4) v.reject('vector.dimension')
  return v.vector(a, n)
}
function pair(a: V, b: V) {
  check(a)
  check(b, a.length)
}
function scalar(n: number) {
  if (!Number.isFinite(n)) v.reject('math.nonFinite')
  return n
}
const along = (a: V, b: V) => {
  pair(a, b)
  const axis = v.unit(b)
  return v.mul(axis, v.dot(a, axis))
}
/** Construct an XY vector from numeric operands. */
export const vec2 = k.define('vec2', (x: number, y: number) => [scalar(x), scalar(y)] as const)
/** Construct an XYZ vector from numeric operands. */
export const vec3 = k.define(
  'vec3',
  (x: number, y: number, z: number) => [scalar(x), scalar(y), scalar(z)] as const,
)
/** Construct an XYZW vector from numeric operands. */
export const vec4 = k.define(
  'vec4',
  (x: number, y: number, z: number, w: number) => [scalar(x), scalar(y), scalar(z), scalar(w)] as const,
)
/** Add vectors of equal dimensions. */
export const add = k.define('add', (a: V, b: V) => {
  pair(a, b)
  return check(v.add(a, b))
})
/** Subtract matching components. */
export const subtract = k.define('subtract', (a: V, b: V) => {
  pair(a, b)
  return check(v.sub(a, b))
})
/** Multiply matching components. */
export const multiply = k.define('multiply', (a: V, b: V) => {
  pair(a, b)
  return check(a.map((x, i) => x * b[i]))
})
/** Divide matching components, rejecting any zero divisor. */
export const divide = k.define('divide', (a: V, b: V) => {
  pair(a, b)
  if (b.includes(0)) v.reject('vector.zeroDivisor')
  return check(a.map((x, i) => x / b[i]))
})
/** Multiply each component by a scalar. */
export const scale = k.define('scale', (a: V, s: number) => check(v.mul(check(a), scalar(s))))
/** Inner product of equal-dimensional vectors. */
export const dot = k.define('dot', (a: V, b: V) => {
  pair(a, b)
  return v.dot(a, b)
})
/** Right-handed three-dimensional cross product. */
export const cross = k.define('cross', (a: V, b: V) => check(v.cross(check(a, 3), check(b, 3))))
/** Euclidean vector length. */
export const length = k.define('length', (a: V) => Math.hypot(...check(a)))
/** Euclidean separation. */
export const distance = k.define('distance', (a: V, b: V) => {
  pair(a, b)
  return Math.hypot(...v.sub(a, b))
})
/** Normalize a vector with norm above 1e-12. */
export const normalize = k.define('normalize', (a: V) => v.unit(check(a)))
/** Interpolate (or extrapolate) matching components. */
export const lerp = k.define('lerp', (a: V, b: V, t: number) => {
  pair(a, b)
  return check(v.add(a, v.mul(v.sub(b, a), scalar(t))))
})
/** Unsigned angle between two nonzero directions in radians. */
export const angle = k.define('angle', (a: V, b: V) => {
  pair(a, b)
  return Math.acos(Math.min(1, Math.max(-1, v.dot(v.unit(a), v.unit(b)))))
})
/** Project onto a nonzero direction. */
export const project = k.define('project', (a: V, axis: V) => check(along(a, axis)))
/** Reflect about a plane through zero with the given normal. */
export const reflect = k.define('reflect', (a: V, normal: V) =>
  check(v.sub(a, v.mul(along(a, normal), 2))),
)
/** Reverse a vector. */
export const negate = k.define('negate', (a: V) => v.mul(check(a), -1))
/** First component. */
export const x = k.define('x', (a: V) => check(a)[0])
/** Second component. */
export const y = k.define('y', (a: V) => check(a)[1])
/** Third component of a 3D or 4D vector. */
export const z = k.define('z', (a: V) => {
  if (a.length < 3) v.reject('vector.dimension')
  return check(a)[2]
})
/** Fourth component of a 4D vector. */
export const w = k.define('w', (a: V) => check(a, 4)[3])
/** XY coordinates measured counterclockwise from +X. */
export const polar = k.define('polar', (radius: number, angle: number) => {
  scalar(radius)
  scalar(angle)
  return [radius * Math.cos(angle), radius * Math.sin(angle)] as const
})
/** Axial X position and a YZ circle measured from +Y toward +Z. */
export const cylindrical = k.define('cylindrical', (radius: number, angle: number, x: number) => {
  scalar(radius)
  scalar(angle)
  return [scalar(x), radius * Math.cos(angle), radius * Math.sin(angle)] as const
})
/** Longitude from +X toward +Z, elevation above the XZ plane, in radians. */
export const spherical = k.define(
  'spherical',
  (radius: number, longitude: number, elevation: number) => {
    const r = scalar(radius) * Math.cos(scalar(elevation))
    return [
      r * Math.cos(scalar(longitude)),
      radius * Math.sin(elevation),
      r * Math.sin(longitude),
    ] as const
  },
)
