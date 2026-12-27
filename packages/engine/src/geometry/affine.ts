import { EngineFault, issue } from '../result.js'
import { transform, type Vec3 } from '../spatial/index.js'

export type Vector = readonly number[]
export type Vectors = readonly Vector[]
/** Raise a structured geometry error at the offending source path. */
export function reject(code: string, ...path: (string | number)[]): never {
  throw Object.assign(new EngineFault(issue(code, { path })), { code })
}
/** Copy a vector after checking its exact size and finite components. */
export function vector(v: Vector, n = 3): number[] {
  if (v.length !== n || !Array.from(v).every(Number.isFinite)) reject('geometry.vector')
  return Array.from(v)
}
/** Compute a dot product of equal-length vectors. */
export const dot = (a: Vector, b: Vector) => a.reduce((s, x, i) => s + x * b[i], 0)
/** Compute a right-handed cross product of two three-component vectors. */
export const cross = (a: Vector, b: Vector) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
/** Add matching vector components. */
export const add = (a: Vector, b: Vector) => a.map((v, i) => v + b[i])
/** Subtract matching vector components. */
export const sub = (a: Vector, b: Vector) => a.map((v, i) => v - b[i])
/** Scale each vector component by the same scalar. */
export const mul = (a: Vector, s: number) => a.map((v) => v * s)
/** Normalize a direction and reject lengths at or below 1e-12. */
export function unit(a: Vector) {
  const n = Math.hypot(...a)
  if (!Number.isFinite(n) || n <= 1e-12) reject('animation.direction')
  return mul(a, 1 / n)
}
/** Prepare point, inverse-transpose normal and tangent transforms from an invertible affine matrix. */
export function affine(m: Vector) {
  if (
    m.length !== 16 ||
    !Array.from(m).every(Number.isFinite) ||
    m[3] !== 0 ||
    m[7] !== 0 ||
    m[11] !== 0 ||
    m[15] !== 1
  )
    reject('animation.matrix')
  const x = m.slice(0, 3),
    y = m.slice(4, 7),
    z = m.slice(8, 11)
  const s = Math.max(...[...x, ...y, ...z].map(Math.abs))
  if (!s) reject('animation.singular')
  const a = mul(x, 1 / s),
    b = mul(y, 1 / s),
    c = mul(z, 1 / s)
  const co = [cross(b, c), cross(c, a), cross(a, b)]
  const det = dot(a, co[0])
  if (!Number.isFinite(det) || Math.abs(det) <= 1e-10) reject('animation.singular')
  const sign = Math.sign(det)
  const point = (p: Vector) => transform.applyPoint(m, p as Vec3)
  const normal = (n: Vector) =>
    unit([0, 1, 2].map((i) => sign * (co[0][i] * n[0] + co[1][i] * n[1] + co[2][i] * n[2])))
  const tangent = (t: Vector, n: Vector) => {
    const t1 = transform.applyVector(m, t.slice(0, 3) as unknown as Vec3)
    return [...unit(sub(t1, mul(n, dot(t1, n)))), sign * t[3]]
  }
  return { point, normal, tangent, sign }
}
