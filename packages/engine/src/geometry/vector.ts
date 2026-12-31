import { EngineFault, issue } from '../result.js'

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
