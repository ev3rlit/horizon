import { EngineFault, issue, type SourcePath } from '../result.js'
import { canonical } from '../interval.js'
import type { Direction, JointTransform } from './joint.js'

export type Triple = readonly [number, number, number]

export function unitAxis(source: Direction, path: SourcePath): Triple {
  if (source === 'x') return [1, 0, 0]
  if (source === 'y') return [0, 1, 0]
  if (source === 'z') return [0, 0, 1]
  // Normalize in two steps so neither subnormal nor huge coordinates
  // can silently turn a direction into a non-unit axis.
  const scale = Math.max(...source.map(Math.abs))
  if (!scale) throw new EngineFault(issue('animation.axis', { phase: 'compile', path }))
  const x = source[0] / scale,
    y = source[1] / scale,
    z = source[2] / scale
  const length = Math.hypot(x, y, z)
  return [x / length, y / length, z / length]
}

export type Transforms = { positions: Float64Array; rotations: Float64Array }
export function transforms(size: number) {
  // One contiguous write commits both views. Their lifetime is shared, so
  // transferring one cannot leave only half of a frame accessible.
  const packed = new Float64Array(7 * size)
  return { packed, positions: packed.subarray(0, 3 * size), rotations: packed.subarray(3 * size) }
}
export function inherit({ positions: p, rotations: q }: Transforms, row: number, parent: number) {
  const a = 3 * row,
    b = 4 * row
  if (parent < 0) {
    p[a] = p[a + 1] = p[a + 2] = 0
    q[b] = q[b + 1] = q[b + 2] = 0
    q[b + 3] = 1
    return
  }
  p.copyWithin(a, 3 * parent, 3 * parent + 3)
  q.copyWithin(b, 4 * parent, 4 * parent + 4)
}
/** Apply a translation in the joint's current local frame. */
export function translate(
  { positions: p, rotations: q }: Transforms,
  row: number,
  delta: Triple,
  distance: number,
) {
  const a = row * 3,
    b = row * 4
  const x = q[b],
    y = q[b + 1],
    z = q[b + 2],
    w = q[b + 3]
  const u = delta[0] * distance,
    v = delta[1] * distance,
    t = delta[2] * distance
  p[a] += (1 - 2 * (y * y + z * z)) * u + 2 * (x * y - w * z) * v + 2 * (x * z + w * y) * t
  p[a + 1] += 2 * (x * y + w * z) * u + (1 - 2 * (x * x + z * z)) * v + 2 * (y * z - w * x) * t
  p[a + 2] += 2 * (x * z - w * y) * u + 2 * (y * z + w * x) * v + (1 - 2 * (x * x + y * y)) * t
  return Number.isFinite(p[a]) && Number.isFinite(p[a + 1]) && Number.isFinite(p[a + 2])
}
/** Right-multiply by a local rotation; keep long chains normalized. */
export function rotate(
  { rotations: q }: Transforms,
  row: number,
  axis: Triple,
  sin: number,
  cos: number,
) {
  const i = 4 * row
  const x = q[i],
    y = q[i + 1],
    z = q[i + 2],
    w = q[i + 3]
  const u = axis[0] * sin,
    v = axis[1] * sin,
    t = axis[2] * sin
  product(q, i, x, y, z, w, u, v, t, cos)
}

export type Rotation = JointTransform['rotation']
function product(
  q: { [index: number]: number },
  i: number,
  x: number,
  y: number,
  z: number,
  w: number,
  u: number,
  v: number,
  t: number,
  cos: number,
) {
  const a = w * u + x * cos + y * t - z * v
  const b = w * v + y * cos + z * u - x * t
  const c = w * t + z * cos + x * v - y * u
  const d = w * cos - x * u - y * v - z * t
  const norm = Math.sqrt(a * a + b * b + c * c + d * d)
  q[i] = a / norm
  q[i + 1] = b / norm
  q[i + 2] = c / norm
  q[i + 3] = d / norm
}
export function combine(first: Rotation, second: Rotation): Rotation {
  const result: [number, number, number, number] = [0, 0, 0, 0]
  product(result, 0, first[0], first[1], first[2], first[3], second[0], second[1], second[2], second[3])
  return result
}

/** Apply one rotation in world space, around the old joint center. A new
 * anchor permits exact placement of the solved pivot and all its children. */
export function moveBranch(
  { positions: p, rotations: q }: Transforms,
  rows: Int32Array,
  before: Triple,
  after: Triple,
  delta: Rotation,
  path: SourcePath,
) {
  const [x, y, z, w] = delta
  for (let n = 0; n < rows.length; n++) {
    const row = rows[n],
      i = 3 * row,
      k = 4 * row
    const u = p[i] - before[0],
      v = p[i + 1] - before[1],
      t = p[i + 2] - before[2]
    p[i] = after[0] + ((1 - 2 * (y * y + z * z)) * u + 2 * (x * y - w * z) * v + 2 * (x * z + w * y) * t)
    p[i + 1] =
      after[1] + (2 * (x * y + w * z) * u + (1 - 2 * (x * x + z * z)) * v + 2 * (y * z - w * x) * t)
    p[i + 2] =
      after[2] + (2 * (x * z - w * y) * u + 2 * (y * z + w * x) * v + (1 - 2 * (x * x + y * y)) * t)
    product(q, k, x, y, z, w, q[k], q[k + 1], q[k + 2], q[k + 3])
    if (
      !Number.isFinite(p[i]) ||
      !Number.isFinite(p[i + 1]) ||
      !Number.isFinite(p[i + 2]) ||
      !Number.isFinite(q[k + 3])
    )
      throw new EngineFault(issue('math.nonFinite', { path, context: { row } }))
  }
}
export function atRow({ positions: p, rotations: q }: Transforms, row: number): JointTransform {
  const a = row * 3,
    b = row * 4
  return {
    position: [canonical(p[a]), canonical(p[a + 1]), canonical(p[a + 2])],
    rotation: [canonical(q[b]), canonical(q[b + 1]), canonical(q[b + 2]), canonical(q[b + 3])],
  }
}
