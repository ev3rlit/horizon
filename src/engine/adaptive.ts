import type { reliefDetail } from './landform.js'
import type { Piedmont } from './piedmont.js'
import {
  lineDetail,
  siteDetail,
  reliefCost,
  slopeDistance,
  skylineDistance,
  type Sample,
} from './detail.js'
import { trailField } from './trail.js'
import { outcropPitch } from './outcrop.js'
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
  // Interleaved world-space seeds for windblown sand. No per-frame allocations.
  crests?: Float32Array
  piedmont?: Piedmont
  reliefDetail?: ReturnType<typeof reliefDetail>
  sandBudget?: { offsets: Float32Array; removed: number; deposited: number }
  sandBed?: { samples: Uint8Array; base: number; scale: number }
  // Preorder binary triangle forest. At each branch the left child follows
  // immediately, the right child's offset is stored. Leaves store ~faceStart.
  branches?: Int32Array
}
export type Ground = Pick<TerrainMesh, 'positions'> &
  Partial<Pick<TerrainMesh, 'branches' | 'indices' | 'windShadow' | 'piedmont'>>

// Regular triangle bintree (RTIN) with view-independent density. Split
// when edge L > pitch(midpoint). Both faces sharing that edge agree. A
// child midpoint is L/(2 sqrt(2)) from its parent and its base is L/sqrt(2).
// Keeping |grad pitch| below 2(sqrt(2)-1) ensures that a requested split
// also requests every ancestor. No T-junctions or stitching skirts needed.
export function adaptive(world: World, cells: number, grid: ElevationGrid, sample: Sample): TerrainMesh {
  const [cx, cz] = world.terrain.elevation!.focus ?? [0, 0]
  const detail = siteDetail(world.terrain.elevation!.detailSites, cells, sample)
  const line = lineDetail(world.terrain.elevation!.detailLine)
  const path = world.terrain.elevation!.trail
  const walkway = path && trailField(path)
  const distances = slopeDistance(grid)
  const skyline = world.terrain.elevation!.skyline ? skylineDistance(grid, cx, cz) : undefined
  const mountain = !!world.terrain.elevation!.piedmont
  const bend = mountain ? reliefCost(grid) : undefined
  const erg =
    mountain || (world.terrain.profile === 'desert' && !!world.terrain.elevation!.dunes?.transport)
  const crags = !!world.terrain.elevation!.jointing || mountain
  const formations = outcropPitch(world.terrain.elevation!.outcrops)
  const closePitch = mountain ? 0.22 : erg ? 0.135 : 0.72
  const closeSlope = mountain ? 0.04 : erg ? 0.023 : 0.027
  const reach = mountain ? 4100 : crags ? 3000 : 4650
  let scale = 576 / cells
  const requested = cells * cells * 2
  let tris = 0
  const pitch = (x: number, z: number) => {
    const r = Math.sqrt((x - cx) * (x - cx) + (z - cz) * (z - cz))
    // A low camera looking along a divide sees both facets of every
    // coarse triangle. Spend more of the same budget within the first
    // few metres of the fixed survey point, before distant slope detail.
    const near = closePitch * scale + Math.min(0.235, closeSlope * scale) * r
    const far =
      Math.min(0.24, (skyline ? 0.035 : crags ? 0.025 : 0.014) * scale) * Math.max(0, r - reach)
    const steep = (crags ? 4.6 : 7.4) * scale + Math.min(0.15, (crags ? 0.0052 : 0.008) * scale) * r
    const raw = (steep >= near ? near : Math.min(near, steep + 0.114 * distances(x, z))) + far
    // Bound this ramp's gradient by 0.42 sqrt(2) + 0.15 < 0.75.
    // Reduce tessellation behind the crests to fund their finer edges.
    const silhouette = skyline
      ? Math.min(raw, 2.5 * scale + Math.min(0.15, 0.002 * scale) * r + 0.42 * skyline(x, z))
      : raw
    // Spend part of the near-field budget on divides and gullies behind
    // the first skyline. The gradient stays below .15+.28*sqrt(2)+.24.
    const primary = bend
      ? Math.min(silhouette, 3.75 * scale + Math.min(0.15, 0.0019 * scale) * r + bend(x, z) + far)
      : silhouette
    const local = detail ? detail(x, z, primary) : primary
    const lined = line ? Math.min(local, line(x, z, scale)) : local
    const linear = formations ? formations(x, z, scale, lined) : lined
    if (!walkway) return linear
    // Keep the footpath itself and its two shoulders on the ground
    // mesh. Distance to a polyline is 1-Lipschitz. The capped lookup
    // returns the very same minimum even far outside the footprint.
    const apron = walkway.width * 0.73
    const bed = (skyline ? 0.394 : 0.424) * scale
    if (linear <= bed) return linear
    const slope = 0.451
    const d = walkway.distance(x, z, apron + (linear - bed) / slope)
    return Math.min(linear, bed + slope * Math.max(0, d - apron))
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
  if ((erg || line || walkway || skyline || formations) && tris > requested * 1.05) {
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
    const spacing = d * 0.5
    // Preserve some joint relief near the contour even as the camera
    // recedes. Retain a lower bound on sample spacing for coarse meshes.
    const pitch = skyline
      ? Math.min(spacing, Math.max(3.5, spacing * 0.42) + skyline(x, z) * 0.083)
      : spacing
    // The inset already averages over its 4 m source cells. A second
    // full-footprint low pass here rounds off small, well-sampled summits.
    vertices[3 * k + 1] = sample(x, z, mountain ? pitch * 0.43 : pitch)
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
