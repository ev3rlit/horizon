import assert from 'node:assert/strict'
import test from 'node:test'
import {
  materializeModel,
  ringSolid,
  validateSolid,
  type Solid,
} from '../packages/engine/src/modeling/index.js'
import { placed } from '../packages/engine/src/modeling/compile.js'
import { tubeMesh } from '../packages/rendering/src/scene/shapes.js'
import { car } from '../examples/procedural-modeling/gallery/car.js'
import { solid } from '../examples/procedural-modeling/gallery/kit.js'

function checkUV(s: Solid) {
  for (const {
    uv: [a, b, c],
  } of s.faces)
    assert.ok(Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) > 1e-12)
}
test('V0: eight gallery arches and lips retain usable UVs on all 160 cap triangles', () => {
  const pipes = car().filter((p) => p.shape.kind === 'pipe')
  assert.equal(pipes.length, 8)
  let caps = 0
  for (const { id, shape } of pipes) {
    assert.equal(shape.kind, 'pipe')
    caps += 2 * (shape.segments - 2)
    checkUV(solid(id, shape))
  }
  assert.equal(caps, 160)
})
test('V0: copied radial shading and independent planar caps keep a closed shape', () => {
  const data = tubeMesh('pipe', {
    points: [
      [0, 0, 0],
      [0, 0, 2],
    ],
    radius: 1,
    segments: 8,
  })
  const labels: [string, string][] = []
  for (const n of [9, 8])
    for (const r of ['a', 'b']) for (let k = 0; k < n; k++) labels.push([r, String(k % 8)])
  const smooth = ringSolid('pipe', data, labels, { smooth: true })
  assert.equal(smooth.vertices.length, 16)
  checkUV(smooth)
  assert.equal(ringSolid('pipe', data, labels).faces[0].cornerNormals, undefined)
  const out = materializeModel([{ id: 'pipe', solid: smooth, matrix: placed({}), color: '#ffffff' }], 0)
  if (!out.ok) assert.fail(out.error.code)
  const normals = out.value.meshes[0].normals
  assert.notDeepEqual(normals.slice(0, 3), normals.slice(3, 6))
  assert.equal(normals.at(-1), 1)
  for (const bad of [
    { cornerNormals: [[0, 0, 1]] },
    { cornerNormals: Array(3).fill([0, 0, 0]) },
    { chart: { source: 'p', patch: 'a', parameters: [] } },
  ]) {
    assert.throws(
      () =>
        validateSolid({
          ...smooth,
          faces: [{ ...smooth.faces[0], ...bad }, ...smooth.faces.slice(1)],
        } as Solid),
      /cornerData/,
    )
  }
})
