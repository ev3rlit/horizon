// Offline build. Only selected nodes enter the catalogue. Every cut references
// exactly the same authoring vertices. The last step packs independent pages.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { MeshoptClusterizer as cluster, MeshoptSimplifier as simplify } from 'meshoptimizer'
import {
  type Archive,
  type Part,
  type Cut,
  stride,
  readCut,
} from '../../../../examples/studio/polar-relay/archive'
import {
  checksum,
  encodePage,
  maxPageClusters,
  maxTriangles,
  maxVertices,
  type Cluster,
} from '../../../../src/three/virtual/archive'

const source = 'artifacts/reference/polar-relay/harvest'
const out = 'examples/studio/assets/polar-relay/level'
const input = JSON.parse(readFileSync(join(source, 'harvest.json'), 'utf8'))
const archive: Archive = { version: 1, vertexBytes: 0, materialCount: input.materials.length, parts: {} }
const vertices: Buffer[] = [],
  pages: Uint8Array[] = []
let start = 0,
  pageStart = 0,
  pageOffset = 0

function encode(indices: Uint32Array, pos: Float32Array, error: number): Cut {
  const groups = cluster.buildMeshlets(indices, pos, 3, maxVertices, maxTriangles)
  const bounds = cluster.computeMeshletBounds(groups, pos, 3)
  const cut: Cut = { triangles: indices.length / 3, error, pages: [] }
  for (let first = 0; first < groups.meshletCount; first += maxPageClusters) {
    const group: Cluster[] = []
    for (let i = first; i < Math.min(first + maxPageClusters, groups.meshletCount); i++) {
      const meshlet = cluster.extractMeshlet(groups, i),
        b = bounds[i]
      group.push({
        indices: Uint16Array.from(meshlet.triangles, (t) => meshlet.vertices[t]),
        center: [b.centerX, b.centerY, b.centerZ],
        radius: b.radius,
      })
    }
    const data = encodePage(group)
    pages.push(data)
    cut.pages.push({
      offset: pageOffset,
      size: data.byteLength,
      hash: checksum(data),
      count: group.length,
      start: pageStart,
    })
    pageOffset += data.byteLength
    pageStart += group.length
  }
  return cut
}
function read(name: string, digest: string) {
  const data = readFileSync(join(source, name))
  assert.equal(createHash('sha256').update(data).digest('hex'), digest, name)
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
}

function compile(name: string, info: Pick<Part, 'asset' | 'nodes' | 'size' | 'vertices' | 'indices'>) {
  const floats = new Float32Array(read(name + '.verts', info.vertices)),
    indices = new Uint32Array(read(name + '.tris', info.indices))
  const count = floats.length / 9
  assert.ok(count < 65536 && Number.isInteger(count) && indices.length % 3 === 0)
  const pos = new Float32Array(3 * count),
    attr = new Float32Array(5 * count)
  const block = Buffer.alloc(count * stride)
  for (let i = 0; i < count; i++) {
    const at = i * stride,
      j = i * 9
    for (let k = 0; k < 3; k++) {
      const x = floats[j + k]
      pos[i * 3 + k] = x
      block.writeUInt16LE(Math.round((x / info.size[k] + 0.5) * 65535), at + 2 * k)
      block.writeInt8(Math.round(floats[j + 3 + k] * 127), at + 10 + k)
    }
    attr.set(floats.subarray(j + 3, j + 8), i * 5)
    block.writeInt16LE(Math.round(floats[j + 6] * 8192), at + 6)
    block.writeInt16LE(Math.round(floats[j + 7] * 8192), at + 8)
    block[at + 13] = floats[j + 8]
  }
  const byMaterial = new Map<number, number[]>()
  for (let i = 0; i < indices.length; i += 3) {
    const material = floats[indices[i] * 9 + 8]
    assert.equal(material, floats[indices[i + 1] * 9 + 8])
    assert.equal(material, floats[indices[i + 2] * 9 + 8])
    if (!byMaterial.has(material)) byMaterial.set(material, [])
    byMaterial.get(material)!.push(indices[i], indices[i + 1], indices[i + 2])
  }
  const cuts = [encode(indices, pos, 0)]
  const extent = Math.max(...info.size)
  for (const fraction of [0.42, 0.16, 0.057, 0.019]) {
    const merged: number[] = []
    let error = 0
    for (const group of byMaterial.values()) {
      const target = Math.max(36, Math.round((group.length * fraction) / 3) * 3)
      const [lod, e] = simplify.simplifyWithAttributes(
        Uint32Array.from(group),
        pos,
        3,
        attr,
        5,
        [0.006, 0.006, 0.006, 0.018, 0.018].map((x) => x * extent),
        null,
        Math.min(group.length, target),
        0.09 * extent,
        ['ErrorAbsolute', 'Permissive', 'Sparse'],
      )
      assert.ok(lod.length)
      for (const i of lod) merged.push(i)
      error = Math.max(error, e)
    }
    const last = cuts.at(-1)!
    if (merged.length >= last.triangles * 3 * 0.9) continue
    // The reported error is an estimate. Include a floor for very small
    // disconnected details and never admit non-monotone coarser choices.
    cuts.push(encode(Uint32Array.from(merged), pos, Math.max(error, last.error * 1.1, extent * 0.0001)))
  }
  const part: Part = { ...info, count, start, cuts }
  archive.parts[name] = part
  start += count
  vertices.push(block)
  console.log(name, count, cuts.map((c) => c.triangles + '@' + (c.error * 1000).toFixed(2)).join(' '))
}
await Promise.all([cluster.ready, simplify.ready])
for (const name of Object.keys(input.parts)) compile(name, input.parts[name])
const positions = Buffer.concat(vertices)
archive.vertexBytes = positions.byteLength
const blocks = Buffer.concat(pages)
for (const part of Object.values(archive.parts)) {
  for (let i = 0; i < part.cuts.length; i++) readCut(blocks, part, i)
}
mkdirSync(out, { recursive: true })
const payload = Buffer.concat([positions, blocks])
writeFileSync(join(out, 'hardware.bin.gz'), gzipSync(payload, { level: 9 }))
writeFileSync(join(out, 'hardware.json'), JSON.stringify(archive) + '\n')
console.log({
  assemblies: Object.keys(archive.parts).length,
  vertices: start,
  meshlets: pageStart,
  bytes: payload.byteLength,
})
