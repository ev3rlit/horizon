import { strict as assert } from 'node:assert'
import { MeshoptClusterizer as mesh, MeshoptSimplifier as simplify } from 'meshoptimizer'
import { maxPageClusters, maxTriangles, maxVertices } from '../../../src/three/virtual/archive'
import {
  packGeometry,
  absent,
  type Directory,
  type PackedPage,
  type SourceGeometry,
  type Sphere,
} from '../../../src/three/virtual/packed'
import { compactGroup, reduceGroup } from '../../../src/three/virtual/reduce'

// A median split along the longest axis keeps page sizes bounded and
// preserves locality even where most of a scan lies on a steep cliff.
type Cluster = { indices: Uint32Array; center: Sphere; child: number }
function partition(items: Cluster[], emit: (group: Cluster[]) => void) {
  if (items.length <= maxPageClusters) return emit(items)
  let axis = 0,
    length = -1
  for (let i = 0; i < 3; i++) {
    let lo = Infinity,
      hi = -Infinity
    for (const c of items) {
      lo = Math.min(lo, c.center[i])
      hi = Math.max(hi, c.center[i])
    }
    if (hi - lo > length) {
      length = hi - lo
      axis = i
    }
  }
  items.sort((a, b) => a.center[axis] - b.center[axis])
  const half = Math.floor(items.length / 2)
  partition(items.slice(0, half), emit)
  partition(items.slice(half), emit)
}
function clusters(indices: Uint32Array, xyz: Float32Array, child: number, ids?: Uint32Array): Cluster[] {
  const set = mesh.buildMeshlets(indices, xyz, 3, maxVertices, maxTriangles)
  const bounds = mesh.computeMeshletBounds(set, xyz, 3)
  return Array.from({ length: set.meshletCount }, (_, i) => {
    const b = bounds[i],
      c = mesh.extractMeshlet(set, i)
    const list = Uint32Array.from(c.triangles, (j) => (ids ? ids[c.vertices[j]] : c.vertices[j]))
    return { indices: list, child, center: [b.centerX, b.centerY, b.centerZ, b.radius] }
  })
}
export async function buildScan(id: string, data: SourceGeometry, faces: Uint32Array, domain: Sphere) {
  await Promise.all([mesh.ready, simplify.ready])
  const dir: Directory = { bytes: 0, variants: [], pages: [] },
    pages = dir.pages,
    payloads: Uint8Array[] = []
  const welded = simplify.generatePositionRemap(data.position, 3)
  let level = clusters(faces, data.position, absent)
  let final = false
  for (let rank = 0; rank < 32; rank++) {
    console.log(
      id,
      rank,
      level.length,
      'clusters',
      level.reduce((s, c) => s + c.indices.length / 3, 0),
      'faces',
    )
    final ||= level.length <= maxPageClusters
    const next: Cluster[] = []
    partition(level, (batch) => {
      const item: PackedPage = {
        size: 0,
        offset: 0,
        hash: 0,
        start: 0,
        error: 0,
        sphere: [0, 0, 0, 1],
        children: batch.map((c) => c.child),
      }
      const index = pages.push(item) - 1
      const lists = batch.map((c) => c.indices)
      payloads.push(packGeometry(data, lists))
      if (final) return
      const group = compactGroup(data.position, lists, welded)
      const { coarse, error } = reduceGroup(simplify, group, 0.4)
      const b = mesh.computeSphereBounds(group.xyz, 3)
      const r: Sphere = [b.centerX, b.centerY, b.centerZ, b.radius + 1e-6]
      let previous = 0
      for (const c of batch)
        if (c.child !== absent) {
          const f = pages[c.child]
          const s = f.sphere
          r[3] = Math.max(r[3], Math.hypot(r[0] - s[0], r[1] - s[1], r[2] - s[2]) + s[3])
          previous = Math.max(previous, f.error)
        }
      item.sphere = r
      item.error = previous + Math.max(error, 1 / 65535)
      next.push(...clusters(coarse, group.xyz, index, group.ids))
    })
    if (final) break
    final = next.length >= level.length * 0.98
    level = next
  }
  assert.ok(final)
  pages.reverse()
  let start = 0
  for (const p of pages) {
    p.start = start
    start += p.children.length
    p.children = p.children.map((i) => (i === absent ? i : pages.length - 1 - i))
  }
  dir.variants.push({ first: 0, length: pages.length, faces: faces.length / 3, domain })
  return { dir, payloads: payloads.reverse() }
}
