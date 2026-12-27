import assert from 'node:assert/strict'
import test from 'node:test'
import { sphereMesh } from '../src/scene/meshes'
import type { Mesh } from '../src/scene/types'
import { buildVirtualMesh } from '../src/virtual/builder'
import { decodeGeometryPage, pageHash } from '../src/virtual/codec'

const triangle: Mesh = {
  id: 'triangle',
  positions: Float32Array.of(0, 0, 0, 1, 0, 0, 0, 0, 1),
  normals: Float32Array.of(0, 1, 0, 0, 1, 0, 0, 1, 0),
  indices: Uint32Array.of(0, 1, 2),
}

test('a page is independently decodable, with optional attributes and no archive retention', async () => {
  const decorated = {
    ...triangle,
    colors: Float32Array.of(1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1),
    tangents: Float32Array.of(1, 0, 0, 1, 1, 0, 0, -1, 1, 0, 0, 1),
    uvs: Float32Array.of(0, 0, 1, 0, 0, 1),
  }
  for (const source of [triangle, decorated]) {
    const { mesh, payloads } = await buildVirtualMesh(source)
    const page = mesh.pages[0]
    const data = payloads.get(page.id)!
    assert.equal(mesh.pages.length, 1)
    assert.equal(page.error, 0)
    assert.equal(page.bytes, data.length)
    assert.deepEqual(decodeGeometryPage(page, data), source)
    const archive = new Uint8Array(data.length * 2)
    archive.set(data, 3)
    const decoded = decodeGeometryPage(page, archive.subarray(3, 3 + data.length))
    archive.fill(0)
    assert.deepEqual(decoded, source)
    assert.equal(decoded.positions.buffer.byteLength, page.bytes)
    assert.equal(decoded.indices.buffer, decoded.positions.buffer)
  }
})

test('truncation, wrong manifest and corrupt geometry never yield a drawable page', async () => {
  const { mesh, payloads } = await buildVirtualMesh(triangle)
  const page = mesh.pages[0]
  const data = payloads.get(page.id)!
  assert.throws(() => decodeGeometryPage(page, data.subarray(4)))
  assert.throws(() => decodeGeometryPage({ ...page, triangles: 2 }, data))
  assert.throws(() => decodeGeometryPage({ ...page, hash: page.hash ^ 1 }, data))
  // A matching checksum does not prove that lengths, attributes or indices are valid.
  for (const offset of [0, 4, 12, 16, data.length - 4]) {
    const bad = data.slice()
    new DataView(bad.buffer).setUint32(offset, 0xffffffff, true)
    assert.throws(() => decodeGeometryPage({ ...page, hash: pageHash(bad) }, bad))
  }
})

test('a deterministic spatial hierarchy encloses every descendant in source space', async () => {
  const source = sphereMesh('globe', { segments: 32 })
  const build = () => buildVirtualMesh(source, { leafTriangles: 250 })
  const first = await build()
  assert.deepEqual(first, await build())
  const { mesh, payloads } = first
  const root = mesh.pages[0]
  assert.equal(root.id, source.id)
  assert.equal(mesh.pages.length, 7)
  assert.ok(root.error > 0)
  assert.ok(root.triangles < source.indices.length / 3)
  const pages = new Map(mesh.pages.map((p) => [p.id, p]))
  function check(id: string, ancestors: typeof mesh.pages): number {
    const page = pages.get(id)!
    const data = decodeGeometryPage(page, payloads.get(id)!)
    const path = [...ancestors, page]
    for (const parent of path) {
      assert.ok(parent.error >= page.error)
      const [x, y, z] = parent.center
      const p = data.positions
      for (let i = 0; i < p.length; i += 3)
        assert.ok(Math.hypot(p[i] - x, p[i + 1] - y, p[i + 2] - z) <= parent.radius + 1e-10)
    }
    if (!page.children.length) {
      assert.equal(page.error, 0)
      return page.triangles
    }
    return page.children.reduce((n, child) => n + check(child, path), 0)
  }
  assert.equal(check(mesh.root, []), source.indices.length / 3)
})

test('invalid meshes and invalid partition policies fail before simplification', async () => {
  await assert.rejects(buildVirtualMesh({ ...triangle, indices: Uint32Array.of(0, 1, 3) }))
  await assert.rejects(buildVirtualMesh(triangle, { leafTriangles: 0 }))
  await assert.rejects(buildVirtualMesh(triangle, { reduction: 1 }))
})
