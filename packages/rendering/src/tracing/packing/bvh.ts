/** Packed vec4 addresses are exactly representable in both shading languages. */
import { fail } from '../../ir/fault'
import { meshTree, placement } from '../../offline/geometry'
import { placementTree, type Partition } from './placement-tree'
import { cuts } from '../../offline/geometry/displace'
import type { Tree } from '../../offline/geometry/tree'
import { assetIdentity, binaryKey, byteOrder } from '../../offline/identity'
import type { Mesh, RenderWorld, Surface } from '../../scene/types'

function capacity(reason: string, needed: number, limit: number): never {
  return fail(
    'trace.capability',
    ['trace', 'packing', reason],
    'Packed scene exceeds the shared device layout',
    { needed, limit },
  )
}
export function table(rows: number) {
  if (!Number.isSafeInteger(rows) || rows < 0 || rows >= 2 ** 24)
    capacity('addresses', rows, 2 ** 24 - 1)
  return new Float32Array(4 * Math.max(1, rows))
}
export function check(data: Float32Array) {
  for (let i = 0; i < data.length; i++)
    if (!Number.isFinite(data[i]))
      fail('trace.capability', ['trace', 'packing', i], 'Non-finite f32 input')
  return data
}

// The CPU tree uses scalar node offsets and a leaf range into a permutation.
// Both GPU readers address vec4 rows instead. A negative left word encodes a
// leaf's first absolute row; the right word then gives its element count.
export function writeTree(out: Float32Array, root: number, tree: Tree, base: number, stride: number) {
  const { nodes } = tree
  const visit = (i: number, depth: number) => {
    if (depth > 31) capacity('traversalDepth', depth, 31)
    const off = 4 * root + i
    for (let k = 0; k < 3; k++) {
      const lo = nodes[i + k],
        hi = nodes[i + k + 3]
      const pad = Math.max(1, Math.abs(lo), Math.abs(hi)) * 2 ** -19
      out[off + k] = lo - pad
      out[off + 4 + k] = hi + pad
    }
    const left = nodes[i + 6],
      right = nodes[i + 7]
    if (left < 0) {
      if (right <= ~left || right > tree.keys.length)
        fail('trace.capability', ['trace', 'packing', i], 'Invalid BVH leaf range')
      out[off + 3] = -1 - (base + stride * ~left)
      out[off + 7] = right - ~left
    } else {
      out[off + 3] = root + left / 4
      out[off + 7] = root + right / 4
      visit(left, depth + 1)
      visit(right, depth + 1)
    }
  }
  if (tree.keys.length) visit(0, 1)
}
function meshKey(mesh: Mesh) {
  const cut = cuts.get(mesh)
  return binaryKey('trace.mesh.1', {
    p: assetIdentity(mesh.positions),
    n: assetIdentity(mesh.normals),
    uv: mesh.uvs && assetIdentity(mesh.uvs),
    i: assetIdentity(mesh.indices),
    rest: cut && assetIdentity(cut.positions),
    borders: cut?.borders,
    edges: cut?.height.edgeColor && mesh.colors && assetIdentity(mesh.colors),
  })
}

type MeshBlock = { root: number; tree: Tree; addresses: Uint32Array }
export type GeometryTable = {
  bytes: Float32Array
  key: string
  blocks: Map<string, MeshBlock>
  trees: Map<string, Tree>
}

/** Reuse the exact CPU split and order. Only rebuilt meshes contribute to the build counter. */
export function packMeshes(world: RenderWorld, prior?: GeometryTable) {
  const used = new Set(world.instances.map((i) => i.mesh))
  const meshes = world.meshes.filter((m) => used.has(m.id)).sort((a, b) => byteOrder(a.id, b.id))
  const keys = meshes.map(meshKey)
  const key = binaryKey(
    'trace.geometry.1',
    meshes.map((m, i) => [m.id, keys[i]]),
  )
  let builds = 0
  if (prior?.key === key) return { geometry: prior, builds }
  const blocks = new Map<string, MeshBlock>(),
    trees = new Map<string, Tree>()
  let offset = 0
  for (let i = 0; i < meshes.length; i++) {
    const m = meshes[i],
      hash = keys[i]
    let tree = trees.get(hash) ?? prior?.trees.get(hash)
    if (!tree) {
      tree = meshTree(m)
      builds++
    }
    trees.set(hash, tree)
    const root = offset + 1
    const borders = cuts.get(m)?.borders.length ?? 0
    blocks.set(m.id, { root, tree, addresses: new Uint32Array(tree.keys.length) })
    offset = root + tree.nodes.length / 4 + tree.keys.length + m.positions.length + 2 * borders
  }
  const bytes = table(offset)
  for (const mesh of meshes) {
    const { root, tree, addresses } = blocks.get(mesh.id)!
    const cut = cuts.get(mesh),
      borders = cut?.borders ?? []
    const first = root + tree.nodes.length / 4,
      vertex = first + tree.keys.length
    writeTree(bytes, root, tree, first, 1)
    const { indices, positions, normals, uvs } = mesh
    for (let i = 0; i < tree.keys.length; i++) {
      const tri = tree.keys[i],
        at = (first + i) * 4
      addresses[tri] = first + i
      for (let k = 0; k < 3; k++) bytes[at + k] = vertex + 3 * indices[3 * tri + k]
      bytes[at + 3] = tri
    }
    const rest = cut?.positions ?? positions
    for (let i = 0; i < positions.length / 3; i++) {
      const at = vertex * 4 + i * 12
      for (let k = 0; k < 3; k++) {
        bytes[at + k] = positions[3 * i + k]
        bytes[at + 4 + k] = normals[3 * i + k]
        bytes[at + 8 + k] = rest[3 * i + k]
      }
      bytes[at + 3] = cut?.height.edgeColor ? mesh.colors![i * 4] : 3.4e38
      bytes[at + 7] = uvs?.[i * 2] ?? 0
      bytes[at + 11] = uvs?.[i * 2 + 1] ?? 0
    }
    // Crease topology comes from the rest surface, never the subdivided grid.
    const start = vertex + positions.length
    bytes.set([start, borders.length], (root - 1) * 4)
    for (let j = 0; j < borders.length; j++) {
      const { a, d, d2 } = borders[j]
      bytes.set([...a, d2, ...d, 0], 4 * (start + 2 * j))
    }
  }
  return { geometry: { bytes: check(bytes), key, blocks, trees }, builds }
}

/** One CDF per mesh and absolute scale. Rotation and translation preserve area. */
function areaTable(mesh: Mesh, scale: readonly number[], addresses: Uint32Array) {
  const { indices, positions: p } = mesh
  let area = 0,
    count = 0
  const rows = table(indices.length / 3)
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i],
      b = 3 * indices[i + 1],
      c = 3 * indices[i + 2]
    const x = (p[b] - p[a]) * scale[0],
      y = (p[b + 1] - p[a + 1]) * scale[1],
      z = (p[b + 2] - p[a + 2]) * scale[2]
    const u = (p[c] - p[a]) * scale[0],
      v = (p[c + 1] - p[a + 1]) * scale[1],
      w = (p[c + 2] - p[a + 2]) * scale[2]
    const triangle = Math.hypot(y * w - z * v, z * u - x * w, x * v - y * u) / 2
    if (!triangle) continue
    area += triangle
    rows[count * 4] = area
    rows[count * 4 + 1] = addresses[i / 3]
    count++
  }
  return { area, rows: rows.subarray(0, count * 4), start: 0 }
}

export function packPlacements(
  world: RenderWorld,
  geometry: GeometryTable,
  emits: (s: Surface) => boolean,
  base: number,
  partition: Partition,
) {
  const minimum = base + world.instances.length * 4
  if (minimum >= 2 ** 24) capacity('addresses', minimum, 2 ** 24 - 1)
  const meshes = new Map(world.meshes.map((m) => [m.id, m]))
  const surfaces = new Map(world.surfaces.map((s, i) => [s.id, i]))
  let triangles = 0
  const placed = world.instances.map((i, index) => {
    const mesh = meshes.get(i.mesh)!
    triangles += mesh.indices.length / 3
    const p = placement(
      index,
      i,
      mesh,
      geometry.blocks.get(i.mesh)!.tree,
      world.surfaces[surfaces.get(i.surface)!],
    )
    if (p.reciprocal.some((x) => !Number.isFinite(Math.fround(x)) || !Math.fround(x)))
      fail('trace.capability', ['instances', i.id, 'scale'], 'The inverse must be representable in f32')
    return p
  })
  const top = placementTree(placed, partition)
  const first = base + top.nodes.length / 4
  const cdfs = new Map<string, ReturnType<typeof areaTable>>()
  const lights = placed
    .filter((p) => emits(p.surface))
    .map((p) => {
      const scale = p.scale.map(Math.abs)
      const block = geometry.blocks.get(p.mesh.id)!
      const key = [block.root, ...scale].join(',')
      let cdf = cdfs.get(key)
      if (!cdf) {
        cdf = areaTable(p.mesh, scale, block.addresses)
        cdfs.set(key, cdf)
      }
      return { p, cdf, id: world.instances[p.index].id }
    })
    .filter((l) => l.cdf.area > 0)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const emitter = first + placed.length * 4
  let end = emitter + lights.length
  for (const cdf of cdfs.values()) {
    cdf.start = end
    end += cdf.rows.length / 4
  }
  const bytes = table(end)
  writeTree(bytes, base, top, first, 4)
  const addresses = new Uint32Array(placed.length)
  for (let j = 0; j < top.keys.length; j++) {
    const index = top.keys[j],
      p = placed[index]
    const at = first + j * 4
    addresses[index] = at
    bytes.set(
      [
        ...p.position,
        geometry.blocks.get(p.mesh.id)!.root,
        ...p.rotation,
        ...p.reciprocal,
        surfaces.get(p.surface.id)!,
        index,
        0,
        p.sign,
        +(world.instances[index].castShadow !== false),
      ],
      at * 4,
    )
  }
  for (const cdf of cdfs.values()) bytes.set(cdf.rows, cdf.start * 4)
  for (let j = 0; j < lights.length; j++) {
    const { p, cdf } = lights[j]
    const addr = addresses[p.index]
    bytes[addr * 4 + 13] = cdf.area
    bytes.set([addr, cdf.start, cdf.rows.length / 4, cdf.area], (emitter + j) * 4)
  }
  const key = binaryKey('trace.placements.1', { geometry: geometry.key, instances: world.instances })
  return {
    bytes: check(bytes),
    key,
    triangles,
    root: placed.length ? base : -1,
    emitter,
    emitters: lights.length,
  }
}
