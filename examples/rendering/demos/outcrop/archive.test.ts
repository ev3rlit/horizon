import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import test from 'node:test'
import { readPage } from './transport'
import { decodeGeometryPage, loadGltf, type Mesh, type VirtualMesh } from '@everlight/rendering/host'

const read = (file: string) => readFile(new URL(file, import.meta.url))

// Position-only directed edge balance removes internal edges, including edges
// shared by triangles with different texture coordinates at an atlas seam.
function boundary(meshes: Mesh[]) {
  const edges = new Map<string, number>()
  for (const { positions, indices } of meshes) {
    const points = Array.from({ length: positions.length / 3 }, (_, i) =>
      positions.subarray(3 * i, 3 * i + 3).join(','),
    )
    for (let i = 0; i < indices.length; i++) {
      const a = points[indices[i]]
      const b = points[indices[i % 3 === 2 ? i - 2 : i + 1]]
      if (a === b) continue
      const key = a < b ? a + '|' + b : b + '|' + a
      const balance = (edges.get(key) ?? 0) + (a < b ? 1 : -1)
      if (balance) edges.set(key, balance)
      else edges.delete(key)
    }
  }
  return edges
}

// Canonicalize vertices by all attributes, preserving winding and multiplicity.
function triangles(meshes: Mesh[], ids: Map<string, number>) {
  const faces: string[] = []
  for (const m of meshes) {
    const vertices = Array.from({ length: m.positions.length / 3 }, (_, i) => {
      const fields = [
        m.positions.subarray(3 * i, 3 * i + 3),
        m.normals.subarray(3 * i, 3 * i + 3),
        m.uvs!.subarray(2 * i, 2 * i + 2),
        m.tangents!.subarray(4 * i, 4 * i + 4),
      ]
      const key = fields.join('|')
      if (!ids.has(key)) ids.set(key, ids.size)
      return ids.get(key)!
    })
    for (let i = 0; i < m.indices.length; i += 3) {
      const [a, b, c] = m.indices.subarray(i, i + 3)
      faces.push(vertices[a] + ',' + vertices[b] + ',' + vertices[c])
    }
  }
  return faces.sort()
}

test('D01 page cuts preserve the scan boundaries, full detail and material references', async () => {
  const manifest = JSON.parse((await read('./pages/manifest.json')).toString())
  const scans = await Promise.all(
    ['rock_face_02', 'rock_moss_set_02'].map(async (prefix) =>
      loadGltf(await read(prefix + '.gltf'), {
        prefix,
        load: (uri) => read(basename(uri)),
        decode: async () => ({ width: 1, height: 1, pixels: new Uint8Array(4) }),
      }),
    ),
  )
  assert.deepEqual(
    manifest.props,
    scans.flatMap((s) => s.instances.map(({ mesh, surface }) => ({ mesh, surface }))),
  )
  assert.deepEqual(manifest.surfaces, JSON.parse(JSON.stringify(scans.flatMap((s) => s.surfaces))))
  const originals = scans.flatMap((s) => s.meshes)
  const meshes: VirtualMesh[] = manifest.meshes
  assert.equal(originals.length, 8)
  assert.deepEqual(
    meshes.map((m) => m.id),
    originals.map((m) => m.id),
  )
  for (const [i, m] of meshes.entries()) {
    const source = originals[i]
    const decoded = new Map<string, Mesh>()
    for (const p of m.pages) {
      const bytes = await read('./pages/' + p.id.replaceAll('/', '_') + '.bin')
      decoded.set(
        p.id,
        decodeGeometryPage(p, await readPage(new Response(new Uint8Array(bytes)), p.bytes)),
      )
    }
    assert.ok(decoded.get(m.root)!.indices.length < source.indices.length * 0.08)
    for (const page of m.pages)
      if (page.children.length) {
        assert.deepEqual(
          boundary([decoded.get(page.id)!]),
          boundary(page.children.map((id) => decoded.get(id)!)),
          page.id,
        )
      }
    const leaves = m.pages.filter((p) => !p.children.length).map((p) => decoded.get(p.id)!)
    const ids = new Map<string, number>()
    assert.deepEqual(triangles(leaves, ids), triangles([source], ids), m.id)
  }
})

test('a compressed transport page cannot expand beyond its declared budget or end early', async () => {
  const { meshes } = JSON.parse((await read('./pages/manifest.json')).toString())
  const first = meshes[0].pages[0]
  const data = new Uint8Array(await read('./pages/' + first.id.replaceAll('/', '_') + '.bin'))
  await assert.rejects(readPage(new Response(data), first.bytes - 4), /Oversize/)
  await assert.rejects(readPage(new Response(data), first.bytes + 4), /Truncated/)
})
