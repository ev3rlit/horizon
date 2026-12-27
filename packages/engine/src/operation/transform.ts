import { transform as m, quat, type Mat4, type Vec3 } from '../spatial/index.js'
import { vector, type Vector as V } from '../geometry/affine.js'
import { kernel, type Argument } from './kernel.js'
const k = kernel('transform')
export const transformPorts = k.ports
const xyz = (a: V) => vector(a) as unknown as Vec3

/** The identity affine map, in column-major order. */
export const identity = k.define('identity', m.identity)
/** Make a translation from an XYZ displacement. */
export const translate = k.define('translate', (offset: V) => m.translation(xyz(offset)))
/** Rotate around an arbitrary nonzero axis, in radians. */
export const rotate = k.define('rotate', (axis: V, angle: number) =>
  m.rotation(quat.fromAxisAngle(xyz(axis), angle)),
)
/** Rotate around +X. */
export const rotateX = (angle: Argument<number>) => rotate([1, 0, 0], angle)
/** Rotate around +Y. */
export const rotateY = (angle: Argument<number>) => rotate([0, 1, 0], angle)
/** Rotate around +Z. */
export const rotateZ = (angle: Argument<number>) => rotate([0, 0, 1], angle)
/** Uniform or independent XYZ scale. */
export const scale = k.define('scale', (factor: V | number) =>
  m.scale(typeof factor === 'number' ? [factor, factor, factor] : xyz(factor)),
)
const reflection = k.define('mirror', (normal: V, offset: number) =>
  m.reflect({ normal: xyz(normal), offset }),
)
/** Reflect across a plane at a signed distance along its normalized normal. */
export const mirror = (normal: Argument<V>, offset: Argument<number> = 0) => reflection(normal, offset)
const alignment = k.define('align', (from: V, to: V, pole: V | null) =>
  m.align(xyz(from), xyz(to), pole === null ? undefined : xyz(pole)),
)
/** Shortest rotation from one direction to another. For antipodes supply a pole. */
export const align = (from: Argument<V>, to: Argument<V>, pole: Argument<V> | null = null) =>
  alignment(from, to, pole)
/** Aim local +Z at target, with +Y facing the specified up direction. */
export const lookAt = k.define('lookAt', (origin: V, target: V, up: V) =>
  m.lookAt(xyz(origin), xyz(target), xyz(up)),
)
const product = k.define('compose', m.compose)
/** Multiply from left to right, applying the rightmost map first. */
export function compose(first: Argument<Mat4>, second: Argument<Mat4>, ...rest: Argument<Mat4>[]) {
  return rest.reduce<ReturnType<typeof product>>(
    (mat, item) => product(mat, item),
    product(first, second),
  )
}
/** Invert a nonsingular affine map. */
export const inverse = k.define('inverse', m.inverse)
/** Transform a point, including translation. */
export const point = k.define('point', (matrix: Mat4, p: V) => m.applyPoint(matrix, xyz(p)))
/** Transform a displacement without translation. */
export const direction = k.define('direction', (matrix: Mat4, d: V) => m.applyVector(matrix, xyz(d)))
/** Transform a surface normal by the inverse transpose and normalize. */
export const normal = k.define('normal', (matrix: Mat4, n: V) => m.applyNormal(matrix, xyz(n)))
