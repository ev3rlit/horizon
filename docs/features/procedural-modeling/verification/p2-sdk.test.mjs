// npm run build:core && node --test docs/features/procedural-modeling/verification/p2-sdk.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { materializeModel, openModelSource, pickModelFace, workshopV2 } from 'everlight-engine/modeling'

function rows(name) {
  return readFileSync(new URL('./p2/' + name + '.jsonl', import.meta.url), 'utf8')
    .trimEnd()
    .split('\n')
    .map(JSON.parse)
}
function value(result) {
  assert.ok(result.ok, JSON.stringify(result.error))
  return result.value
}

test('B03: reopen all saved sources and address CPU samples using only the built SDK', () => {
  const saved = rows('frames')
  const frames = saved.filter((row) => row.source)
  const meshes = new Map(saved.filter((row) => row.mesh).map(({ mesh }) => [mesh.id, mesh]))
  const samples = rows('cpu')
  assert.equal(meshes.size, 4)
  assert.equal(samples.length, 128)
  assert.equal(frames.length, 8)
  assert.equal(new Set(frames.map((f) => [f.seed, f.pose, f.budget].join('/'))).size, 8)
  for (const f of frames) {
    assert.equal(f.definition, workshopV2.contentId)
    assert.equal(f.source.seed, f.seed)
    const { parts } = value(openModelSource(f.source, workshopV2))
    const display = value(materializeModel(parts, f.revision))
    assert.equal(parts.length, f.budget === 'high' ? 37 : 32)
    // The source encodes the placement and extent of a head. The project's lathe
    // produces the final triangles, so compare transforms for all parts and pick the floor.
    assert.deepEqual(
      JSON.parse(
        JSON.stringify(display.instances.map(({ mesh, ...draw }) => ({ ...draw, mesh: mesh.id }))),
      ),
      f.draws,
    )
    const batch = samples.filter((s) => s.seed === f.seed && s.pose === f.pose)
    assert.equal(batch.length, 32)
    assert.equal(new Set(batch.map((s) => [s.part, s.id].join('/'))).size, 32)
    for (const row of batch) {
      const picked = value(pickModelFace(display, row))
      assert.equal(picked.part, row.part)
      assert.deepEqual(picked.face, row.face)
      const draw = f.draws.find((d) => d.id === row.instance)
      const mesh = meshes.get(draw.mesh)
      assert.deepEqual(mesh.faces[row.triangle], row.face)
      assert.deepEqual(mesh.indices.slice(3 * row.triangle, 3 * row.triangle + 3), row.vertices)
      for (let axis = 0; axis < 2; axis++) {
        const uv = row.vertices.reduce((sum, i, j) => sum + mesh.uvs[i * 2 + axis] * row.weights[j], 0)
        assert.ok(Math.abs(uv - row.rgba[axis + 2]) <= 1e-7)
      }
    }
  }
})
