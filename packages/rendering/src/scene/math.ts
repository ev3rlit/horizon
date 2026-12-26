import { cellSize } from '../shader/view'
import type { Quaternion, Vec3 } from './types'

/** Column major 4x4 matrix in doubles. It is narrowed to 32 bits only when it is uploaded. */
export type Matrix = readonly number[]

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

/** Converts an orthonormal basis, given as columns, to a quaternion. */
function basisRotation(x: Vec3, y: Vec3, z: Vec3): Quaternion {
  // Shepperd's method: divide by the largest component so that no case loses precision.
  const trace = x[0] + y[1] + z[2]
  let q: Quaternion
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1)
    q = [(y[2] - z[1]) / s, (z[0] - x[2]) / s, (x[1] - y[0]) / s, s / 4]
  } else if (x[0] > y[1] && x[0] > z[2]) {
    const s = 2 * Math.sqrt(1 + x[0] - y[1] - z[2])
    q = [s / 4, (y[0] + x[1]) / s, (z[0] + x[2]) / s, (y[2] - z[1]) / s]
  } else if (y[1] > z[2]) {
    const s = 2 * Math.sqrt(1 + y[1] - x[0] - z[2])
    q = [(y[0] + x[1]) / s, s / 4, (z[1] + y[2]) / s, (z[0] - x[2]) / s]
  } else {
    const s = 2 * Math.sqrt(1 + z[2] - x[0] - y[1])
    q = [(z[0] + x[2]) / s, (z[1] + y[2]) / s, s / 4, (x[1] - y[0]) / s]
  }
  return normalizeQuaternion(q)
}

/** Returns the rotation of a camera at `from` that looks at `to`. */
export function lookAt(from: Vec3, to: Vec3, up: Vec3 = [0, 1, 0]): Quaternion {
  const back = normalize(subtract(from, to), [0, 0, 1])
  // Looking straight along `up` leaves the roll open, so any other axis decides it.
  let right = cross(up, back)
  if (Math.hypot(...right) < 1e-9) right = cross(Math.abs(back[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], back)
  right = normalize(right)
  return basisRotation(right, cross(back, right), back)
}

/** Multiplies two matrices; the second is applied first. */
export function multiply(a: Matrix, b: Matrix): number[] {
  const out = new Array<number>(16)
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      out[c * 4 + r] =
        a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
  return out
}
/** Applies a matrix to a homogeneous vector. */
export const transform = (m: Matrix, v: readonly [number, number, number, number]) =>
  [0, 1, 2, 3].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + m[12 + r] * v[3]) as [
    number,
    number,
    number,
    number,
  ]
/** Builds the matrix that scales, then rotates, then moves. */
export function compose(
  position: Vec3,
  rotation: Quaternion = [0, 0, 0, 1],
  scale: Vec3 = [1, 1, 1],
): number[] {
  const x = scaleVector(rotate(rotation, [1, 0, 0]), scale[0])
  const y = scaleVector(rotate(rotation, [0, 1, 0]), scale[1])
  const z = scaleVector(rotate(rotation, [0, 0, 1]), scale[2])
  return [...x, 0, ...y, 0, ...z, 0, ...position, 1]
}
/** Splits an affine matrix into position, rotation and scale. Returns null when it shears,
 * because no such triple exists. */
export function decompose(
  m: Matrix,
): Readonly<{ position: Vec3; rotation: Quaternion; scale: Vec3 }> | null {
  let x: Vec3 = [m[0], m[1], m[2]]
  const y: Vec3 = [m[4], m[5], m[6]]
  const z: Vec3 = [m[8], m[9], m[10]]
  const scale: [number, number, number] = [Math.hypot(...x), Math.hypot(...y), Math.hypot(...z)]
  if (dot(cross(x, y), z) < 0) {
    scale[0] = -scale[0]
    x = scaleVector(x, -1)
  }
  const [ux, uy, uz] = [normalize(x, [1, 0, 0]), normalize(y), normalize(z, [0, 0, 1])]
  if (Math.max(Math.abs(dot(ux, uy)), Math.abs(dot(uy, uz)), Math.abs(dot(ux, uz))) > 1e-4) return null
  return { position: [m[12], m[13], m[14]], rotation: basisRotation(ux, uy, uz), scale }
}

/** Splits a world position into its grid cell and the position inside it, in metres. */
export function splitPosition(p: Vec3): Readonly<{ cell: Vec3; local: Vec3 }> {
  const cell = p.map((v) => Math.floor(v / cellSize)) as [number, number, number]
  return { cell, local: subtract(p, scaleVector(cell, cellSize)) }
}

/** Packs a unit vector into 32 bits with the octahedral mapping. `scene_direction` in WGSL
 * reverses it. */
export function packDirection(v: Vec3): number {
  const [u, w] = octahedral(v)
  return ((quantize(w, 0xffff) << 16) | quantize(u, 0xffff)) >>> 0
}
/** Packs a tangent and its handedness into 32 bits. `scene_tangent` in WGSL reverses it. */
export function packTangent(v: Vec3, handedness: number): number {
  const [u, w] = octahedral(v)
  return (((handedness < 0 ? 1 : 0) << 31) | (quantize(w, 0x7fff) << 16) | quantize(u, 0xffff)) >>> 0
}
const quantize = (v: number, max: number) => Math.round((Math.min(1, Math.max(-1, v)) * 0.5 + 0.5) * max)
function octahedral(v: Vec3): readonly [number, number] {
  const sum = Math.abs(v[0]) + Math.abs(v[1]) + Math.abs(v[2])
  if (!(sum > 0)) return [0, 0]
  const x = v[0] / sum
  const y = v[1] / sum
  if (v[2] >= 0) return [x, y]
  return [(1 - Math.abs(y)) * (x >= 0 ? 1 : -1), (1 - Math.abs(x)) * (y >= 0 ? 1 : -1)]
}
