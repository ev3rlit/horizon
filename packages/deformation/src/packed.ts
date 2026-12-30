import { fail } from './field.js'
import type { Vector } from 'everlight-engine/geometry'

type Packed = { positions: Float32Array; normals: Float32Array; tangents?: Float32Array }
export type PositionField = (x: number, y: number, z: number, index: number) => Vector

/**
 * Map packed positions and transform their normals and optional tangent frames.
 * @param source - Float32 XYZ positions and normals, optionally with one XYZW tangent per vertex.
 * @param field - Return the new position. The same index is sampled four times, so keep the mapping pure and orientation preserving.
 * @param step - Finite positive distance for forward differences, default 1e-5 in local units.
 * @returns The original attributes with new position and direction buffers. Singular or reflected mappings throw.
 */
export function mapVertices<T extends Packed>(source: T, field: PositionField, step = 1e-5): T {
  const positions = source.positions.slice(),
    normals = source.normals.slice(),
    tangents = source.tangents?.slice()
  if (
    !(step > 0) ||
    !Number.isFinite(step) ||
    positions.length % 3 ||
    normals.length !== positions.length ||
    (tangents && tangents.length !== (positions.length / 3) * 4)
  )
    fail('animation.direction')
  const k = 1 / step
  for (let i = 0, j = 0, q = 0; i < positions.length; i += 3, j += 4, q++) {
    const x = positions[i],
      y = positions[i + 1],
      z = positions[i + 2]
    const p = field(x, y, z, q),
      u = field(x + step, y, z, q),
      v = field(x, y + step, z, q),
      w = field(x, y, z + step, q)
    const a = k * (u[0] - p[0]),
      b = k * (u[1] - p[1]),
      c = k * (u[2] - p[2])
    const d = k * (v[0] - p[0]),
      e = k * (v[1] - p[1]),
      f = k * (v[2] - p[2])
    const g = k * (w[0] - p[0]),
      h = k * (w[1] - p[1]),
      l = k * (w[2] - p[2])
    const ax = e * l - f * h,
      ay = f * g - d * l,
      az = d * h - e * g,
      det = a * ax + b * ay + c * az
    const scale = Math.max(
      Math.abs(a),
      Math.abs(b),
      Math.abs(c),
      Math.abs(d),
      Math.abs(e),
      Math.abs(f),
      Math.abs(g),
      Math.abs(h),
      Math.abs(l),
    )
    if (!Number.isFinite(det) || Math.abs(det) <= 1e-10 * scale ** 3)
      fail('animation.singular', ['positions', q])
    // A packed stream has a fixed index buffer. A reflection needs a surface with explicit winding.
    if (det < 0) fail('morph.fold', ['positions', q])
    positions[i] = p[0]
    positions[i + 1] = p[1]
    positions[i + 2] = p[2]
    if (!Number.isFinite(positions[i] + positions[i + 1] + positions[i + 2]))
      fail('animation.direction', ['positions', q])
    const nx = normals[i],
      ny = normals[i + 1],
      nz = normals[i + 2]
    const r = ax * nx + (h * c - l * b) * ny + (b * f - c * e) * nz
    const s = ay * nx + (l * a - g * c) * ny + (c * d - a * f) * nz
    const t = az * nx + (g * b - h * a) * ny + (a * e - b * d) * nz
    const length = Math.sqrt(r * r + s * s + t * t)
    if (!(length > 1e-12) || !Number.isFinite(length)) fail('animation.direction', ['normals', q])
    normals[i] = r / length
    normals[i + 1] = s / length
    normals[i + 2] = t / length
    if (tangents) {
      const tx = tangents[j],
        ty = tangents[j + 1],
        tz = tangents[j + 2]
      tangents[j] = a * tx + d * ty + g * tz
      tangents[j + 1] = b * tx + e * ty + h * tz
      tangents[j + 2] = c * tx + f * ty + l * tz
      orthogonal(normals, i, tangents, j)
    }
  }
  return { ...source, positions, normals, ...(tangents && { tangents }) }
}

function orthogonal(n: Float32Array, i: number, t: Float32Array, j: number) {
  const dp = n[i] * t[j] + n[i + 1] * t[j + 1] + n[i + 2] * t[j + 2]
  const x = t[j] - dp * n[i],
    y = t[j + 1] - dp * n[i + 1],
    z = t[j + 2] - dp * n[i + 2]
  const l = Math.sqrt(x * x + y * y + z * z)
  if (!(l > 1e-12) || !Number.isFinite(l) || Math.abs(t[j + 3]) !== 1)
    fail('animation.direction', ['tangents', j / 4])
  t[j] = x / l
  t[j + 1] = y / l
  t[j + 2] = z / l
}
