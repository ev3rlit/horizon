import { geometry, affine, reject, sample, type Geometry, type Vector } from '../geometry/index.js'
import type { Mesh } from '../geometry/tessellation/types.js'

// Rendering vertices split at every hard normal and UV seam. Preserve these
// attributes at corners, and recover one indexed point at a watertight joint.
export function indexed(mesh: Mesh) {
  const { positions: p, indices, normals: n, uvs: uv } = mesh
  if (!indices.length) reject('geometry.empty')
  const positions: number[][] = [],
    ids = new Map<string, number>()
  const corners: number[] = [],
    normals: number[][] = [],
    coords: number[][] = []
  for (const i of indices) {
    const at = 3 * i
    const point = [p[at], p[at + 1], p[at + 2]]
    const key = point.join(',')
    let index = ids.get(key)
    if (index === undefined) {
      index = positions.push(point) - 1
      ids.set(key, index)
    }
    corners.push(index)
    normals.push([n[at], n[at + 1], n[at + 2]])
    if (uv) coords.push([uv[i * 2], uv[i * 2 + 1]])
  }
  return geometry.create({ key: mesh.id, positions, corners, normals, ...(uv && { uv: coords }) })
}

export function transformed(g: Geometry, matrix: Vector) {
  const a = affine(matrix)
  const normals = g.normals?.map(a.normal)
  return sample(g, g.positions.map(a.point), {
    normals,
    tangents: g.tangents?.map((t, i) => a.tangent(t, normals![i])),
    winding: g.winding.map((w) => w * a.sign),
  })
}
export type Shape = Geometry & { readonly material?: string }

/** Join indexed geometry without fusing coincident points from different parts. */
export function merged(parts: readonly Shape[]): Shape {
  if (!parts.length) reject('geometry.empty')
  const positions: Vector[] = [],
    corners: number[] = [],
    pointKeys: string[] = [],
    cornerKeys: string[] = [],
    faceKeys: string[] = []
  const normals: Vector[] = [],
    uv: Vector[] = [],
    tangents: Vector[] = []
  const { space, stage, material } = parts[0]
  if (stage !== 'bind') reject('geometry.stage')
  for (const [index, p] of parts.entries()) {
    if (space !== p.space || p.stage !== stage) reject('geometry.space', index)
    if (material !== p.material) reject('geometry.material', index)
    if (
      ['normals', 'uv', 'tangents'].some((k) => !!p[k as keyof Shape] !== !!parts[0][k as keyof Shape])
    )
      reject('geometry.attributes', index)
    const base = positions.length
    const id = (s: string) => index + '_' + s
    for (const [i, pt] of p.positions.entries()) {
      positions.push(pt)
      pointKeys.push(id(p.pointKeys[i]))
    }
    for (const [f, key] of p.faceKeys.entries()) {
      faceKeys.push(id(key))
      for (const j of p.winding[f] > 0 ? [0, 1, 2] : [0, 2, 1]) {
        const c = f * 3 + j
        corners.push(base + p.corners[c])
        cornerKeys.push(id(p.cornerKeys[c]))
        if (p.normals) normals.push(p.normals[c])
        if (p.uv) uv.push(p.uv[c])
        if (p.tangents) tangents.push(p.tangents[c])
      }
    }
  }
  const g = geometry.create({
    key: 'merge',
    space,
    positions,
    corners,
    pointKeys,
    cornerKeys,
    faceKeys,
    ...(normals.length && { normals }),
    ...(uv.length && { uv }),
    ...(tangents.length && { tangents }),
  })
  return material ? { ...g, material } : g
}
