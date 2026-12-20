import { lineDetail, siteDetail, slopeDistance, type Sample } from './detail.js'
import type { World } from './world.js'
import type { ElevationGrid } from './elevation.js'

export interface TerrainSurface {
  positions: Float32Array
  indices: Uint32Array
  shelter?: Float32Array
  runoff?: Float32Array
  windShadow?: Float32Array
}

export interface TerrainMesh extends TerrainSurface {
  // The optional drawing surface includes the central mesh at the start
  // of its arrays. Height queries and terrain tools use the centre alone.
  surround?: TerrainSurface
  // Preorder binary triangle forest. At each branch the left child follows
  // immediately, the right child's offset is stored. Leaves store ~faceStart.
  branches?: Int32Array
}
export type Ground = Pick<TerrainMesh, 'positions'> &
  Partial<Pick<TerrainMesh, 'branches' | 'indices' | 'shelter' | 'runoff' | 'windShadow'>>

// Regular triangle bintree (RTIN) with view-independent density. Split
// when edge L > pitch(midpoint). Both faces sharing that edge agree. A
// child midpoint is L/(2 sqrt(2)) from its parent and its base is L/sqrt(2).
// Keeping |grad pitch| below 2(sqrt(2)-1) ensures that a requested split
// also requests every ancestor. No T-junctions or stitching skirts needed.
export function adaptive(world: World, cells: number, grid: ElevationGrid, sample: Sample): TerrainMesh {
  const [cx, cz] = world.terrain.elevation!.focus ?? [0, 0]
  const detail = siteDetail(world.terrain.elevation!.detailSites, cells, sample)
  const line = lineDetail(world.terrain.elevation!.detailLine)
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
    const local = detail ? detail(x, z, primary) : primary
    return line ? Math.min(local, line(x, z, scale)) : local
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
  const measure = () =>
    count(-16000, -16000, -16000, 16000, 16000, -16000, 0) +
    count(16000, 16000, 16000, -16000, -16000, 16000, 0)
  for (let i = 0; i < 6; i++) {
    tris = measure()
    if (Math.abs(tris - requested) <= requested * 0.009 || i === 5) break
    // Number of 2D cells scales approximately as the inverse square of pitch.
    scale = Math.max(0.32, scale * Math.sqrt(tris / requested))
  }
  // Long flat strips can cross a dyadic subdivision threshold all at once.
  // If the area estimate oscillates above budget, bracket a feasible scale
  // and approach it from the sparse side. Count is monotone in scale.
  if (line && tris > requested * 1.05) {
    let low = scale
    for (let i = 0; i < 8 && tris > requested; i++) {
      scale *= 1.5
      tris = measure()
    }
    let high = scale
    for (let i = 0; i < 8; i++) {
      scale = (low + high) * 0.5
      const faces = measure()
      if (faces > requested) low = scale
      else {
        high = scale
        tris = faces
      }
    }
    scale = high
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

// The two RTIN legs are orthogonal and have equal length. A disk crossing
// a split needs both children. At each intersected leaf bound the complete
// sphere against the triangle's plane, not just its height at the centre.
export function belowTerrain(mesh: Ground, x: number, y: number, z: number, radius: number) {
  const { branches, indices, positions } = mesh
  if (!branches || !indices || Math.max(Math.abs(x), Math.abs(z)) + radius > 16000) return false
  const u = (z + 16000) / 32000
  const v = (x + 16000) / 32000
  const r = radius / 32000
  function below(k: number, a: number, b: number, reach: number): boolean {
    const child = branches![k]
    const c = 1 - a - b
    if (child >= 0) {
      const next = reach * Math.SQRT2
      return (
        (b - a > next || below(k + 1, c, a - b, next)) && (a - b > next || below(child, b - a, c, next))
      )
    }
    const face = ~child
    const h = positions[indices![face] * 3 + 1]
    const da = positions[indices![face + 1] * 3 + 1] - h
    const db = positions[indices![face + 2] * 3 + 1] - h
    const gap = h + a * da + b * db - y
    return gap > radius && gap * gap > radius * radius + reach * reach * (da * da + db * db)
  }
  return (
    (u + v - 1 > r * Math.SQRT2 || below(1, u, v, r)) &&
    (1 - u - v > r * Math.SQRT2 || below(branches[0], 1 - u, 1 - v, r))
  )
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
