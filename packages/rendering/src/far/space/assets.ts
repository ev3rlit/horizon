import { fail } from '../../ir/fault'
import { pageDirectory } from '../../virtual/source'
import { mergeMeshes } from '../../engine'
import type { VirtualMesh } from '../../virtual/types'
import type { Instance, Mesh, Vec3 } from '../../scene/types'
import { add, rotate, subtract } from '../../scene/math'
import { withLevels } from '../../features/geometry/simplify'
import { spaceProjection, type SpaceEye } from './hierarchy'

export { openGeometrySource } from '../../virtual/source'
/** Pack once per source generation. Roots index the same descriptor stream for every placement. */
export function assetForest(meshes: readonly VirtualMesh[], placements: readonly Instance[]) {
  const pages = [...pageDirectory(meshes).values()]
  const index = new Map(pages.map((p, i) => [p.id, i]))
  const assets = new Set(meshes.map((m) => m.id))
  const children = pages.map((p) => Uint32Array.from(p.children, (id) => index.get(id)!))
  const roots = Uint32Array.from(placements, (i) => {
    if (!assets.has(i.mesh)) fail('farAsset', [i.id], 'Unknown asset root.')
    return index.get(i.mesh)!
  })
  return { pages, children, roots, placements }
}

export function assetCut(
  forest: ReturnType<typeof assetForest>,
  placement: number,
  eye: SpaceEye,
  errorPx: number,
  resident: (id: string) => boolean,
) {
  const { pages, children, placements, roots } = forest
  const instance = placements[placement]
  if (!instance) fail('farAsset', [], 'Unknown placement.')
  const scale = instance.scale ?? 1
  const s: Vec3 = typeof scale === 'number' ? [scale, scale, scale] : scale
  const max = Math.max(...s.map(Math.abs))
  const project = spaceProjection(eye)
  const selected: number[] = [],
    needs: string[] = [],
    overLimit: string[] = []
  const stack = [roots[placement]]
  let visited = 0
  while (stack.length) {
    const k = stack.pop()!
    visited++
    const p = pages[k]
    const c: Vec3 = [p.center[0] * s[0], p.center[1] * s[1], p.center[2] * s[2]]
    const center = add(instance.position, instance.rotation ? rotate(instance.rotation, c) : c)
    const projection = project({ center, radius: p.radius * max })
    if (!projection.visible) continue
    if (children[k].length && projection.errorPx(p.error * max) > errorPx) {
      const before = needs.length
      for (const child of p.children) if (!resident(child)) needs.push(child)
      if (before === needs.length) {
        for (let j = children[k].length - 1; j >= 0; j--) stack.push(children[k][j])
        continue
      }
      overLimit.push(p.id)
    }
    if (!resident(p.id)) fail('farCover', [p.id], 'Missing resident mesh ancestor.')
    selected.push(k)
  }
  return { visited, selected, needs, overLimit }
}

/** Topology splits are ordered edits over a shared full-detail vertex dictionary. */
export function applySplits(
  base: Mesh,
  splits: readonly {
    sequence: number
    at: number
    before: readonly number[]
    after: readonly number[]
  }[],
): Mesh {
  const indices = Array.from(base.indices)
  for (const [i, s] of splits.entries()) {
    if (
      s.sequence !== i ||
      !Number.isSafeInteger(s.at) ||
      s.at < 0 ||
      s.at > indices.length ||
      s.before.some((n, k) => indices[s.at + k] !== n) ||
      s.after.some((n) => !Number.isInteger(n) || n < 0 || n >= base.positions.length / 3) ||
      (s.after.length - s.before.length) % 3 !== 0
    )
      fail('farSplit', [i], 'Invalid split sequence, topology or vertex.')
    indices.splice(s.at, s.before.length, ...s.after)
  }
  return { ...base, indices: Uint32Array.from(indices), levels: undefined }
}

/** Compact triangles into indexed meshlets. An over-budget page is drawn in its entirety. */
export function clusterPage(mesh: Mesh, limit = 64, maxClusters = Infinity) {
  if (!Number.isInteger(limit) || limit < 3 || limit > 256)
    fail('farMeshlet', [], 'Expected 3 to 256 local vertices.')
  const clusters: { vertices: Uint32Array; indices: Uint8Array; center: Vec3; radius: number }[] = []
  const local = new Map<number, number>()
  const indices: number[] = []
  function flush() {
    const vertices = Uint32Array.from(local.keys())
    const center: [number, number, number] = [0, 0, 0]
    for (const v of vertices)
      for (let j = 0; j < 3; j++) center[j] += mesh.positions[v * 3 + j] / vertices.length
    let radius = 0
    for (const v of vertices)
      radius = Math.max(radius, Math.hypot(...center.map((n, j) => n - mesh.positions[v * 3 + j])))
    clusters.push({ vertices, indices: Uint8Array.from(indices), center, radius })
    local.clear()
    indices.length = 0
  }
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const triangle = mesh.indices.subarray(i, i + 3)
    if (local.size + triangle.filter((n) => !local.has(n)).length > limit) flush()
    if (clusters.length >= maxClusters) return { fallback: mesh, clusters: [] }
    for (const n of triangle) {
      if (!local.has(n)) local.set(n, local.size)
      indices.push(local.get(n)!)
    }
  }
  if (indices.length) flush()
  return { clusters }
}

/** Single-material aggregate in local coordinates. The zero-simplification path preserves
 * holes and hard normals. Geometric distances alone cannot certify a reduced proxy. */
export function bakeProxy(
  id: string,
  origin: Vec3,
  instances: readonly Instance[],
  meshes: ReadonlyMap<string, Mesh>,
  levels = 0,
) {
  if (!instances.length || new Set(instances.map((i) => i.surface)).size !== 1)
    fail('farProxy', [id], 'One material per aggregate is required.')
  const parts = instances.map((i) => ({
    mesh: meshes.get(i.mesh) ?? fail('farAsset', [i.id], 'Missing source mesh.'),
    rotation: i.rotation,
    scale: i.scale,
    position: subtract(i.position, origin),
  }))
  const mesh = mergeMeshes(id, parts)
  return {
    mesh: levels > 0 ? withLevels(mesh, { levels }) : mesh,
    instance: { id, mesh: id, position: origin, surface: instances[0].surface },
    owners: instances.map((i) => i.id),
  }
}

export function rankRequests(
  rows: readonly {
    page: string
    view: string
    priority: 'ancestor' | 'visible' | 'predict'
    score: number
  }[],
) {
  const order = { ancestor: 0, visible: 1, predict: 2 }
  const result = new Map<string, { page: string; views: Set<string>; priority: number; score: number }>()
  for (const row of rows) {
    const priority = order[row.priority],
      r = result.get(row.page)
    if (!r)
      result.set(row.page, { page: row.page, views: new Set([row.view]), priority, score: row.score })
    else {
      r.views.add(row.view)
      if (priority < r.priority || (priority === r.priority && row.score > r.score)) {
        r.priority = priority
        r.score = row.score
      }
    }
  }
  return [...result.values()].sort(
    (a, b) => a.priority - b.priority || b.score - a.score || (a.page < b.page ? -1 : 1),
  )
}
