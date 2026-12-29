import { add, cross, dot, normalize, scaleVector, subtract } from '../../scene/math'
import type { Mesh, Vec3 } from '../../scene/types'
import { fail } from '../../ir/fault'
import { within } from './node'
import { paintCoverage, type MaterialStroke } from './painting'
import { checkedChannel, materialPixelCount, saturateMask } from './image-channel'
import { imageMaskField } from './image-mask'
import { meshDistance, xyz } from './geometry-distance'

function checkMesh(mesh: Mesh) {
  const count = mesh.positions.length / 3
  if (
    !Number.isInteger(count) ||
    !count ||
    !mesh.indices.length ||
    mesh.indices.length % 3 ||
    !mesh.positions.every(Number.isFinite) ||
    !mesh.normals.every(Number.isFinite) ||
    mesh.normals.length !== 3 * count ||
    mesh.indices.some((i) => i >= count)
  )
    fail(
      'material.geometry',
      [mesh.id],
      'Provide a nonempty finite indexed triangle mesh with vertex normals',
    )
  return count
}

/** Vertex-domain masks over a mesh (including a modeling ArtifactMesh). Axes and the contact
 * mesh must share a coordinate system. Thickness in metres is zero where the inward ray escapes. */
export function materialMeshAttributes(
  mesh: Mesh,
  options: Readonly<{
    contact?: Mesh
    contactRangeM?: number
    up?: Vec3
    materialIds?: readonly number[]
  }> = {},
) {
  const count = checkMesh(mesh)
  const ids = options.materialIds
  if (ids && ids.length !== mesh.indices.length / 3)
    fail('material.geometry', ['materialIds'], 'Expected one material ID per triangle')
  const up = normalize(options.up ?? [0, 1, 0])
  const contactRangeM = within(options.contactRangeM ?? 0.05, 'contactRangeM', 1e-7, 1e6)
  const thicknessRay = meshDistance(mesh)
  if (options.contact) checkMesh(options.contact)
  const terrain = options.contact && meshDistance(options.contact)
  const neighbors = Array.from({ length: count }, () => new Set<number>())
  const edges = new Map<number, { a: number; b: number; part: number; count: number }>()
  const mask = () => new Float32Array(count)
  const height = mask(),
    slope = mask(),
    curvature = mask(),
    edge = mask(),
    boundary = mask(),
    cavity = mask(),
    contact = mask(),
    thickness = mask(),
    thicknessM = mask(),
    occlusion = mask(),
    aspect = mask()
  for (let i = 0; i < mesh.indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = mesh.indices[i + j],
        b = mesh.indices[i + ((j + 1) % 3)]
      if (a === b) continue
      neighbors[a].add(b)
      neighbors[b].add(a)
      const key = Math.min(a, b) * count + Math.max(a, b)
      const part = ids?.[i / 3] ?? 0
      const previous = edges.get(key)
      if (previous) {
        previous.count++
        if (previous.part !== part) boundary[a] = boundary[b] = 1
      } else edges.set(key, { a, b, part, count: 1 })
    }
  }
  for (const item of edges.values()) if (item.count !== 2) boundary[item.a] = boundary[item.b] = 1
  let bottom = Infinity,
    top = -Infinity,
    thickest = 0
  for (let i = 0; i < count; i++) {
    const p = xyz(mesh.positions, i),
      n = normalize(xyz(mesh.normals, i))
    height[i] = dot(p, up)
    bottom = Math.min(bottom, height[i])
    top = Math.max(top, height[i])
    slope[i] = 1 - Math.abs(dot(n, up))
    aspect[i] = 0.5 + Math.atan2(n[2], n[0]) / (2 * Math.PI)
    let convex = 0,
      concave = 0,
      blocked = 0
    for (const j of neighbors[i]) {
      const delta = subtract(xyz(mesh.positions, j), p)
      if (Math.hypot(...delta) < 1e-8) continue
      const angle = dot(n, normalize(delta))
      concave = Math.max(concave, angle)
      convex = Math.max(convex, -angle)
      blocked += Math.max(0, angle)
    }
    edge[i] = saturateMask(convex)
    cavity[i] = saturateMask(concave)
    curvature[i] = saturateMask(0.5 + 0.5 * (convex - concave))
    occlusion[i] = 1 - saturateMask(blocked / Math.max(1, neighbors[i].size))
    const distance = thicknessRay(p, scaleVector(n, -1))
    thicknessM[i] = Number.isFinite(distance) ? distance : 0
    thickest = Math.max(thickest, thicknessM[i])
    if (terrain) contact[i] = saturateMask(1 - terrain(p, undefined, contactRangeM) / contactRangeM)
  }
  for (let i = 0; i < count; i++) {
    height[i] = top === bottom ? 0 : (height[i] - bottom) / (top - bottom)
    thickness[i] = thickest > 0 ? thicknessM[i] / thickest : 0
  }
  return {
    height,
    slope,
    curvature,
    edge,
    cavity,
    contact,
    thickness,
    thicknessM,
    occlusion,
    boundary,
    aspect,
  }
}

export type MaterialMeshStroke = Readonly<
  Omit<MaterialStroke, 'points' | 'repeat' | 'radius'> & { center: Vec3; radiusM: number }
>
// A sample may lie strictly inside a large face. Do not snap a brush to vertices.
export function materialMeshBrush(strokes: readonly MaterialMeshStroke[]) {
  const buckets = new Map<string, MaterialMeshStroke[]>()
  const size = strokes.reduce((radius, s) => Math.max(radius, s.radiusM), 1e-6)
  const grid = (v: number) => Math.floor(v / size)
  for (const stroke of strokes) {
    within(stroke.radiusM, 'radiusM', 1e-8, 1e8)
    within(stroke.hardness ?? 0.7, 'hardness', 0, 1)
    within(stroke.value, 'value', 0, 1)
    within(stroke.opacity ?? 1, 'opacity', 0, 1)
    if (!stroke.center.every(Number.isFinite))
      fail('material.geometry', ['center'], 'Invalid brush location')
    const [x, y, z] = stroke.center,
      r = stroke.radiusM
    if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) / size > 1e12)
      fail('material.geometry', ['center'], 'Brush location exceeds supported precision')
    for (let i = grid(x - r); i <= grid(x + r); i++)
      for (let j = grid(y - r); j <= grid(y + r); j++)
        for (let k = grid(z - r); k <= grid(z + r); k++) {
          const key = i + '/' + j + '/' + k
          const bucket = buckets.get(key) ?? []
          bucket.push(stroke)
          buckets.set(key, bucket)
        }
  }
  return (position: Vec3, base = 0) => {
    const [x, y, z] = position
    const hits = buckets.get(grid(x) + '/' + grid(y) + '/' + grid(z))
    if (!hits) return base
    for (const stroke of hits) {
      const distance = Math.hypot(...subtract(position, stroke.center))
      base = paintCoverage(base, distance / stroke.radiusM, stroke)
    }
    return base
  }
}

/** Replay in mesh space across texture seams. */
export function paintMaterialMesh(
  mesh: Mesh,
  strokes: readonly MaterialMeshStroke[],
  base?: ArrayLike<number>,
) {
  const count = checkMesh(mesh)
  if (base) checkedChannel(count, base)
  const sample = materialMeshBrush(strokes)
  return Float32Array.from({ length: count }, (_, i) => sample(xyz(mesh.positions, i), base?.[i]))
}

export function materialMeshPaintMask(
  mesh: Mesh,
  strokes: readonly MaterialMeshStroke[],
  width: number,
  height: number,
) {
  const sample = materialMeshBrush(strokes)
  const p = mesh.positions
  return rasterizeAttribute(mesh, width, height, (a, b, c, u, v) => {
    const at = (k: number) => p[3 * a + k] * (1 - u - v) + p[3 * b + k] * u + p[3 * c + k] * v
    return sample([at(0), at(1), at(2)])
  })
}

/** Rasterize an attribute at texel centres. UV seams may duplicate vertices. Where multiple
 * charts overlap the greatest contribution wins independently of triangle submission order. */
export function materialVertexMask(
  mesh: Mesh,
  values: ArrayLike<number>,
  width: number,
  height: number,
) {
  checkedChannel(mesh.positions.length / 3, values)
  return rasterizeAttribute(
    mesh,
    width,
    height,
    (a, b, c, u, v) => values[a] * (1 - u - v) + values[b] * u + values[c] * v,
  )
}
function rasterizeAttribute(
  mesh: Mesh,
  width: number,
  height: number,
  sample: (a: number, b: number, c: number, u: number, v: number) => number,
) {
  const count = checkMesh(mesh)
  const uv = mesh.uvs
  if (!uv || uv.length !== count * 2 || !uv.every(Number.isFinite))
    return fail('material.geometry', ['uvs'], 'UVs are required to rasterize a vertex mask')
  const result = new Float32Array(materialPixelCount(width, height))
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]]
    const [x0, x1, x2] = [a, b, c].map((v) => uv[v * 2] * width - 0.5)
    const [y0, y1, y2] = [a, b, c].map((v) => uv[v * 2 + 1] * height - 0.5)
    const dx = x1 - x0,
      dy = y1 - y0,
      ex = x2 - x0,
      ey = y2 - y0,
      det = dx * ey - dy * ex
    if (Math.abs(det) < 1e-12) continue
    const left = Math.max(0, Math.ceil(Math.min(x0, x1, x2))),
      right = Math.min(width - 1, Math.floor(Math.max(x0, x1, x2)))
    const top = Math.max(0, Math.ceil(Math.min(y0, y1, y2))),
      bottom = Math.min(height - 1, Math.floor(Math.max(y0, y1, y2)))
    for (let y = top; y <= bottom; y++)
      for (let x = left; x <= right; x++) {
        const u = ((x - x0) * ey - (y - y0) * ex) / det,
          v = ((y - y0) * dx - (x - x0) * dy) / det
        if (u >= -1e-7 && v >= -1e-7 && u + v <= 1 + 1e-7) {
          const value = sample(a, b, c, u, v)
          const index = y * width + x
          result[index] = Math.max(result[index], saturateMask(value))
        }
      }
  }
  return result
}

export function materialAttributeField(mesh: Mesh, values: ArrayLike<number>, resolution = 64) {
  return imageMaskField(
    resolution,
    resolution,
    materialVertexMask(mesh, values, resolution, resolution),
    { mapping: 'uv' },
  )
}

/** Evaluate world-planar or blended three-axis projection in metres. */
export function projectMaterialChannel(
  sample: (u: number, v: number) => number,
  point: Vec3,
  normal: Vec3,
  options: Readonly<{ mapping: 'xy' | 'xz' | 'yz' | 'triplanar'; sizeM: number; sharpness?: number }>,
) {
  const size = within(options.sizeM, 'sizeM', 1e-6, 1e6),
    k = within(options.sharpness ?? 4, 'sharpness', 1, 64)
  const [x, y, z] = point.map((v) => v / size)
  if (options.mapping === 'xy') return sample(0.5 + x, 0.5 - y)
  if (options.mapping === 'xz') return sample(0.5 + x, 0.5 + z)
  if (options.mapping === 'yz') return sample(0.5 + z, 0.5 - y)
  const [a, b, c] = normalize(normal).map((n) => Math.abs(n) ** k)
  return (
    (a * sample(0.5 + z, 0.5 - y) + b * sample(0.5 + x, 0.5 + z) + c * sample(0.5 + x, 0.5 - y)) /
    (a + b + c)
  )
}

/** Return new vertex data. Recalculate area-weighted normals and discard stale tangents/LOD errors. */
export function displaceMaterialMesh(
  mesh: Mesh,
  values: ArrayLike<number>,
  depthM: number,
  midpoint = 0.5,
): Mesh {
  const count = checkMesh(mesh)
  checkedChannel(count, values)
  within(depthM, 'depthM', -1e6, 1e6)
  within(midpoint, 'midpoint', 0, 1)
  const positions = new Float32Array(count * 3),
    normals = new Float32Array(count * 3)
  for (let i = 0; i < count; i++)
    positions.set(
      add(
        xyz(mesh.positions, i),
        scaleVector(normalize(xyz(mesh.normals, i)), depthM * (values[i] - midpoint)),
      ),
      i * 3,
    )
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const indices = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]]
    const [a, b, c] = indices.map((j) => xyz(positions, j))
    const n = cross(subtract(b, a), subtract(c, a))
    for (const j of indices) normals.set(add(xyz(normals, j), n), j * 3)
  }
  for (let i = 0; i < count; i++) {
    const old = xyz(mesh.normals, i)
    const n = normalize(xyz(normals, i), old)
    normals.set(dot(old, n) < 0 ? scaleVector(n, -1) : n, i * 3)
  }
  const { tangents, levels, ...rest } = mesh
  return { ...rest, positions, normals }
}
