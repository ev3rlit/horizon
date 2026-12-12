import type { World } from './world.js'
import type { ElevationGrid } from './elevation.js'

export interface TerrainMesh {
  positions: Float32Array
  indices: Uint32Array
  shelter?: Float32Array
  // Preorder binary triangle forest. At each branch the left child follows
  // immediately, the right child's offset is stored. Leaves store ~faceStart.
  branches?: Int32Array
}
export type Ground = Pick<TerrainMesh, 'positions'> & Partial<Pick<TerrainMesh, 'branches' | 'indices'>>
// Manhattan distance to any natural ridge steeper than a 1/4 rise.
function slopeDistance(grid: ElevationGrid) {
  const { heights: h, side: n } = grid
  const spacing = 32000 / (n - 1)
  const dist = new Uint16Array(n * n).fill(32000)
  for (let z = 1; z < n - 1; z++)
    for (let x = 1; x < n - 1; x++) {
      const i = z * n + x
      const dx = h[i + 1] - h[i - 1],
        dz = h[i + n] - h[i - n]
      if (dx * dx + dz * dz > spacing * spacing * 0.23) dist[i] = 0
    }
  for (let i = 0; i < dist.length; i++) {
    if (i >= n) dist[i] = Math.min(dist[i], dist[i - n] + 1)
    if (i % n !== 0) dist[i] = Math.min(dist[i], dist[i - 1] + 1)
  }
  for (let i = dist.length - 1; i >= 0; i--) {
    if (i < dist.length - n) dist[i] = Math.min(dist[i], dist[i + n] + 1)
    if (i % n !== n - 1) dist[i] = Math.min(dist[i], dist[i + 1] + 1)
  }
  return function (x: number, z: number) {
    const u = (x + 16000) / spacing,
      v = (z + 16000) / spacing
    const i = Math.min(n - 2, Math.floor(u)),
      j = Math.min(n - 2, Math.floor(v))
    const a = j * n + i,
      p = u - i,
      q = v - j
    const t = dist[a] * (1 - p) + dist[a + 1] * p
    const b = dist[a + n] * (1 - p) + dist[a + n + 1] * p
    return (t * (1 - q) + b * q) * spacing
  }
}
type Sample = (x: number, z: number, spacing: number) => number

// Regular triangle bintree (RTIN) with view-independent density. Split
// when edge L > pitch(midpoint). Both faces sharing that edge agree. A
// child midpoint is L/(2 sqrt(2)) from its parent and its base is L/sqrt(2).
// Keeping |grad pitch| below 2(sqrt(2)-1) ensures that a requested split
// also requests every ancestor. No T-junctions or stitching skirts needed.
export function adaptive(world: World, cells: number, grid: ElevationGrid, sample: Sample): TerrainMesh {
  const [cx, cz] = world.terrain.elevation!.focus ?? [0, 0]
  // A fixed cone per authored site. Keep its spacing independent of the
  // primary fit so adding a site across the world keeps local resolution.
  // min() preserves the largest Lipschitz constant, here at most 0.74.
  const sites = world.terrain.elevation!.detailSites?.flat()
  const siteStep = 0.95 * (576 / cells)
  const siteSlope = Math.min(0.74, 0.12 * (576 / cells))
  const distances = slopeDistance(grid)
  let scale = 576 / cells
  const requested = cells * cells * 2
  let tris = 0
  const pitch = (x: number, z: number) => {
    const r = Math.sqrt((x - cx) * (x - cx) + (z - cz) * (z - cz))
    const near = 0.72 * scale + Math.min(0.235, 0.027 * scale) * r
    const far = Math.min(0.24, 0.014 * scale) * Math.max(0, r - 4650)
    const steep = 7.4 * scale + Math.min(0.15, 0.008 * scale) * r
    const primary = (steep >= near ? near : Math.min(near, steep + 0.114 * distances(x, z))) + far
    if (!sites?.length) return primary
    let closest = Infinity
    for (let i = 0; i < sites.length; i += 2) {
      const dx = x - sites[i],
        dz = z - sites[i + 1]
      closest = Math.min(closest, dx * dx + dz * dz)
    }
    return Math.min(primary, siteStep + siteSlope * Math.sqrt(closest))
  }
  const sizes = Float64Array.from({ length: 40 }, (_, i) => Math.SQRT2 * 32000 * 2 ** (-i / 2))
  function count(
    x: number,
    z: number,
    u: number,
    v: number,
    s: number,
    t: number,
    depth: number,
  ): number {
    const a = (u + s) * 0.5,
      b = (v + t) * 0.5
    if (sizes[depth] <= pitch(a, b)) return 1
    return count(a, b, x, z, u, v, depth + 1) + count(a, b, s, t, x, z, depth + 1)
  }
  for (let i = 0; i < 6; i++) {
    tris =
      count(-16000, -16000, -16000, 16000, 16000, -16000, 0) +
      count(16000, 16000, 16000, -16000, -16000, 16000, 0)
    if (Math.abs(tris - requested) <= requested * 0.009 || i === 5) break
    // Number of 2D cells scales approximately as the inverse square of pitch.
    scale = Math.max(0.32, scale * Math.sqrt(tris / requested))
  }
  if (tris > requested * 1.05) throw new RangeError('요청한 지형 분할 예산을 초과했습니다.')
  const vertices = new Float32Array((tris + 2) * 3)
  const indices = new Uint32Array(tris * 3)
  const branches = new Int32Array(tris * 2 - 1)
  let faces = 0,
    points = 0,
    node = 1
  // Dyadic coordinates have at most 10 fractional bits over this range.
  // This stride keeps the two coordinates disjoint and exact in a JS number.
  const ids = new Map<number, number>()
  function vertex(x: number, z: number, d: number) {
    const key = x * 33554432 + z
    const old = ids.get(key)
    if (old !== undefined) return old
    const k = points++
    vertices[3 * k] = x
    vertices[3 * k + 1] = sample(x, z, d * 0.5)
    vertices[3 * k + 2] = z
    ids.set(key, k)
    return k
  }
  function corner(x: number, z: number) {
    return vertex(x, z, pitch(x, z))
  }
  function build(c: number, a: number, b: number, depth: number) {
    const slot = node++
    const x = (vertices[3 * a] + vertices[3 * b]) * 0.5
    const z = (vertices[3 * a + 2] + vertices[3 * b + 2]) * 0.5
    const d = pitch(x, z)
    if (sizes[depth] <= d) {
      branches[slot] = ~faces
      indices[faces++] = c
      indices[faces++] = a
      indices[faces++] = b
      return
    }
    const m = vertex(x, z, d)
    build(m, c, a, depth + 1)
    branches[slot] = node
    build(m, b, c, depth + 1)
  }
  const nw = corner(-16000, -16000),
    sw = corner(-16000, 16000)
  const ne = corner(16000, -16000),
    se = corner(16000, 16000)
  build(nw, sw, ne, 0)
  branches[0] = node
  build(se, ne, sw, 0)
  if (faces !== indices.length || node !== branches.length)
    throw new Error('지형 이진 트리의 크기가 일치하지 않습니다.')
  return { positions: vertices.slice(0, points * 3), indices, branches }
}

// Descend with barycentric weights in the local triangle. This takes O(depth)
// regardless of the number of faces and agrees with rasterized positions.
export function adaptiveHeight(mesh: Ground, x: number, z: number, faceIds?: [number, number, number]) {
  const { positions, indices, branches } = mesh
  if (!indices || !branches) throw new Error('지형 삼각형 자료가 필요합니다.')
  if (Math.max(Math.abs(x), Math.abs(z)) > 16000) throw new RangeError('지형 범위를 벗어났습니다.')
  let u = (z + 16000) / 32000,
    v = (x + 16000) / 32000
  let k = 1
  if (u + v > 1) {
    u = 1 - u
    v = 1 - v
    k = branches[0]
  }
  while (branches[k] >= 0) {
    const w = 1 - u - v
    if (u >= v) {
      v = u - v
      u = w
      k++
    } else {
      u = v - u
      v = w
      k = branches[k]
    }
  }
  const face = ~branches[k]
  if (faceIds) {
    faceIds[0] = indices[face]
    faceIds[1] = indices[face + 1]
    faceIds[2] = indices[face + 2]
  }
  const h = (i: number) => positions[indices[face + i] * 3 + 1]
  return (1 - u - v) * h(0) + u * h(1) + v * h(2)
}
