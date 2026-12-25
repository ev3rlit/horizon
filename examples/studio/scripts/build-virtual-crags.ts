import { readFile, writeFile } from 'node:fs/promises'
import { MeshoptClusterizer as mesh, MeshoptSimplifier as simplify } from 'meshoptimizer'
import { readCrags } from '../../../src/three/crags'
import {
  checksum,
  encodePage,
  maxPageClusters,
  maxTriangles,
  maxVertices,
  validateArchive,
  type Archive,
  type Cluster,
  type Refinement,
} from '../../../src/three/virtual/archive'

await Promise.all([mesh.ready, simplify.ready])
const source = Uint8Array.from(await readFile('examples/studio/assets/alpine/crags.bin'))
const scans = readCrags(source.buffer)
const manifest: Archive = { version: 1, source: checksum(source), bytes: 0, pages: [], variants: [] }
const body: Uint8Array[] = []
type Item = Cluster & { id: number; error: number; bounds: Refinement['sphere'] }
function pack(items: Item[]) {
  const data = encodePage(items)
  const page = {
    start: items[0].id,
    count: items.length,
    offset: manifest.bytes,
    size: data.length,
    hash: checksum(data),
  }
  body.push(data)
  manifest.bytes += data.length
  return manifest.pages.push(page) - 1
}
function distance(a: readonly number[], b: readonly number[]) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}
// Prefer adjoining meshlets. Spatial proximity breaks ties across atlas seams.
function partition(input: Item[], width: number) {
  const remaining = new Set(input)
  const groups: Item[][] = []
  while (remaining.size) {
    const seed = remaining.values().next().value!
    remaining.delete(seed)
    const group = [seed]
    const vertices = new Set(seed.indices)
    while (group.length < width && remaining.size) {
      let best = -Infinity,
        selected = seed
      for (const item of remaining) {
        let score = -distance(seed.center, item.center)
        for (const v of item.indices) if (vertices.has(v)) score += 2
        if (score > best) {
          best = score
          selected = item
        }
      }
      remaining.delete(selected)
      group.push(selected)
      for (const v of selected.indices) vertices.add(v)
    }
    groups.push(group)
  }
  return groups
}
for (const scan of scans.shapes.slice(-scans.variants)) {
  const points = scan.attributes.position.array as Float32Array
  const uv = scan.attributes.uv.array as Float32Array
  const welded = simplify.generatePositionRemap(points, 3)
  // Lock the physical boundary, including non-manifold seams and every UV
  // duplicate of a boundary vertex. LockBorder alone misses some scan seams.
  function locks(indices: Uint32Array) {
    const edges = new Map<number, number>()
    for (let t = 0; t < indices.length; t += 3)
      for (let k = 0; k < 3; k++) {
        const a = welded[indices[t + k]],
          b = welded[indices[t + ((k + 1) % 3)]]
        if (a === b) continue
        const key = Math.min(a, b) * 65536 + Math.max(a, b)
        edges.set(key, (edges.get(key) ?? 0) + (a < b ? 1 : -1))
      }
    const fixed = new Uint8Array(welded.length)
    for (const [key, n] of edges) if (n) fixed[key >>> 16] = fixed[key & 65535] = 1
    return Uint8Array.from(welded, (i) => fixed[i])
  }
  let next = 0
  const build = (indices: Uint32Array, error = 0, dependency?: Refinement['sphere']): Item[] => {
    const chunks = mesh.buildMeshlets(indices, points, 3, maxVertices, maxTriangles)
    return Array.from({ length: chunks.meshletCount }, (_, i) => {
      const { vertices, triangles } = mesh.extractMeshlet(chunks, i)
      const ids = Uint32Array.from(triangles, (j) => vertices[j])
      const b = mesh.computeClusterBounds(ids, points, 3)
      const center: Cluster['center'] = [b.centerX, b.centerY, b.centerZ]
      let radius = b.radius
      for (const v of vertices)
        radius = Math.max(
          radius,
          Math.hypot(
            points[3 * v] - center[0],
            points[3 * v + 1] - center[1],
            points[3 * v + 2] - center[2],
          ),
        )
      radius += 1e-6
      return {
        indices: Uint16Array.from(ids),
        center,
        radius,
        bounds: dependency ?? [...center, radius],
        error,
        id: -1,
      }
    })
  }
  const groups: Refinement[] = []
  const leaves = build(Uint32Array.from(scan.index!.array))
  let level = leaves
  while (level.length > 8) {
    const coarse: Item[] = []
    const width = Math.ceil(level.length / Math.ceil(level.length / 8))
    for (const group of partition(level, width)) {
      // IDs are assigned in storage order after regrouping. Parent references
      // are fixed up after the following level has itself been partitioned.
      for (const item of group) item.id = next++
      const page = pack(group)
      const merged = Uint32Array.from(group.flatMap((i) => Array.from(i.indices)))
      const [simple, error] = simplify.simplifyWithAttributes(
        merged,
        points,
        3,
        uv,
        2,
        [0.1, 0.1],
        locks(merged),
        Math.max(3, 3 * Math.floor((merged.length * 0.43) / 3)),
        Infinity,
        ['LockBorder', 'Sparse', 'ErrorAbsolute'],
      )
      const b = mesh.computeClusterBounds(merged, points, 3)
      const center: Cluster['center'] = [b.centerX, b.centerY, b.centerZ]
      const radius = Math.max(...group.map((i) => distance(center, i.bounds) + i.bounds[3]))
      const sphere: Refinement['sphere'] = [...center, radius]
      const accumulated = error + Math.max(...group.map((i) => i.error))
      const parents = build(simple.length ? simple : merged, accumulated, sphere)
      coarse.push(...parents)
      groups.push({
        get parents() {
          return parents.map((i) => i.id)
        },
        page,
        sphere,
        error: accumulated,
      })
    }
    if (coarse.length >= level.length && coarse.length <= maxPageClusters) {
      level = coarse
      break
    }
    if (coarse.length >= level.length) throw Error('Simplification stalled')
    level = coarse
  }
  for (const item of level) item.id = next++
  manifest.variants.push({ vertices: points.length / 3, root: pack(level), groups: groups.reverse() })
}
// Root pages form one contiguous range. Finer groups remain adjacent by scan.
const roots = new Set(manifest.variants.map((v) => v.root))
const order = [...roots, ...body.keys()].filter((i, k) => k < roots.size || !roots.has(i))
manifest.bytes = 0
for (const id of order) {
  const page = manifest.pages[id]
  page.offset = manifest.bytes
  manifest.bytes += page.size
}
validateArchive(manifest, source)
const out = 'examples/studio/assets/alpine/crags.vg'
const bin = Buffer.concat(order.map((i) => body[i]))
const table = JSON.stringify(manifest) + '\n'
if (process.argv.includes('--check')) {
  if (!(await readFile(out + '.bin')).equals(bin) || (await readFile(out + '.json', 'utf8')) !== table)
    throw Error('Stale virtual crag archive')
} else {
  await writeFile(out + '.bin', bin)
  await writeFile(out + '.json', table)
}
console.log(
  'crag variants',
  manifest.variants.length,
  'pages',
  body.length,
  'clusters',
  manifest.pages.reduce((sum, p) => sum + p.count, 0),
  'bytes',
  bin.byteLength,
)
