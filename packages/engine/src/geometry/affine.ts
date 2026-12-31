import { transform, type Vec3 } from '../spatial/index.js'
import { cross, dot, mul, reject, sub, unit, type Vector } from './vector.js'

export * from './vector.js'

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
