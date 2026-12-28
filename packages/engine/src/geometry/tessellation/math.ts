import type { Quaternion, Vec3 } from './types.js'

/** Adds two vectors. */
export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
/** Subtracts the second vector from the first. */
export const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
/** Multiplies a vector by a number. */
export const scaleVector = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
/** Returns the dot product of two vectors. */
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
/** Returns the right-handed cross product of two vectors. */
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
/** Scales a vector to length 1. A zero vector becomes the fallback. */
export function normalize(a: Vec3, fallback: Vec3 = [0, 1, 0]): Vec3 {
  const length = Math.hypot(a[0], a[1], a[2])
  return length > 0 ? [a[0] / length, a[1] / length, a[2] / length] : fallback
}

/** Rotates a vector by a unit quaternion. */
export function rotate(q: Quaternion, v: Vec3): Vec3 {
  const axis: Vec3 = [q[0], q[1], q[2]]
  const t = scaleVector(cross(axis, v), 2)
  return add(add(v, scaleVector(t, q[3])), cross(axis, t))
}
/** Returns the rotation that applies `b` first and then `a`. */
export const multiplyQuaternions = (a: Quaternion, b: Quaternion): Quaternion => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
]
/** Scales a quaternion to length 1. A zero quaternion becomes the identity. */
export function normalizeQuaternion(q: Quaternion): Quaternion {
  const length = Math.hypot(...q)
  return length > 0 ? [q[0] / length, q[1] / length, q[2] / length, q[3] / length] : [0, 0, 0, 1]
}
/** Returns the rotation about an axis by an angle in radians. */
export function axisRotation(axis: Vec3, angle: number): Quaternion {
  const s = Math.sin(angle / 2)
  const [x, y, z] = normalize(axis)
  return [x * s, y * s, z * s, Math.cos(angle / 2)]
}
