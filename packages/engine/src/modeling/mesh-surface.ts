import { cross, sub, unit } from '../geometry/affine.js'
import type { Mesh, Vec3 } from '../geometry/tessellation/types.js'

/** Join disjoint, consistently ordered index loops, advancing the nearest angular sample first.
 * Start both loops at the seam, without repeating the first vertex. Flip reverses winding. */
export function bridgeLoops(lower: readonly number[], upper: readonly number[], flip = false) {
  const m = lower.length,
    n = upper.length
  const ids = new Set<number>()
  for (const loop of [lower, upper]) {
    if (loop.length < 3) throw new RangeError('A closed loop needs at least three vertices')
    for (const index of loop) {
      if (!Number.isSafeInteger(index) || index < 0 || ids.has(index))
        throw new RangeError('Invalid or repeated loop index')
      ids.add(index)
    }
  }
  const faces: number[] = []
  for (let i = 0, j = 0; i < m || j < n;) {
    const a = lower[i % m],
      b = upper[j % n]
    const c = (i + 0.5) * n < (j + 0.5) * m ? lower[++i % m] : upper[++j % n]
    if (flip) faces.push(a, c, b)
    else faces.push(a, b, c)
  }
  return faces
}

/** Build an area-weighted sampler for a fixed mesh. An optional per-face density
 * multiplies area. Supply three values in [0,1) for face selection and barycentric sampling. */
export function surfaceSampler(
  mesh: Pick<Mesh, 'positions' | 'normals' | 'indices'>,
  density?: (a: Vec3, b: Vec3, c: Vec3, face: number) => number,
) {
  const { positions, normals, indices } = mesh
  if (positions.length % 3 || normals.length !== positions.length || indices.length % 3)
    throw new RangeError('Invalid surface buffers')
  const area = new Float64Array(indices.length / 3)
  const vertex = (i: number): Vec3 => [positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]]
  let total = 0
  for (let i = 0; i < area.length; i++) {
    const a = vertex(indices[3 * i]),
      b = vertex(indices[3 * i + 1]),
      c = vertex(indices[3 * i + 2])
    const weight = density ? density(a, b, c, i) : 1
    if (!Number.isFinite(weight) || weight < 0) throw new RangeError('Invalid surface density')
    total += weight * Math.hypot(...cross(sub(b, a), sub(c, a)))
    area[i] = total
  }
  if (!Number.isFinite(total) || total <= 0) throw new RangeError('Invalid or empty surface area')

  return (t: number, r: number, v: number) => {
    if (!(t >= 0 && t < 1 && r >= 0 && r < 1 && v >= 0 && v < 1))
      throw new RangeError('Expected samples in [0,1)')
    const target = t * total
    let lo = 0,
      hi = area.length - 1
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (area[mid] <= target) lo = mid + 1
      else hi = mid
    }
    const a = indices[3 * lo] * 3,
      b = indices[3 * lo + 1] * 3,
      c = indices[3 * lo + 2] * 3
    const u = Math.sqrt(r)
    const interpolate = (data: Float32Array) =>
      [0, 1, 2].map((k) => (1 - u) * data[a + k] + u * ((1 - v) * data[b + k] + v * data[c + k]))
    return { face: lo, point: interpolate(positions), normal: unit(interpolate(normals)) }
  }
}
