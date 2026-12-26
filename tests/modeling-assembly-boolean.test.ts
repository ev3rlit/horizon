import assert from 'node:assert/strict'
import test from 'node:test'
import { boxBoolean, type BoxOperand } from '../packages/engine/src/modeling/boolean.js'
import { solidVolume } from '../packages/engine/src/modeling/topology.js'
import { EngineFault } from '../packages/engine/src/result.js'

const block: BoxOperand = { center: [0, 0, 0], size: [4, 2, 2] }
const tool: BoxOperand = { center: [0, 0, 0], size: [1, 4, 1] }

test('P1-D: box CSG removes every internal face and opens both ends of the bore', () => {
  const union = boxBoolean('join', 'union', block, tool)
  const common = boxBoolean('common', 'intersection', block, tool)
  const cut = boxBoolean('bore', 'difference', block, tool)
  for (const [solid, expected] of [
    [union, 18],
    [common, 2],
    [cut, 14],
  ] as const) {
    assert.ok(Math.abs(solidVolume(solid) - expected) < 1e-9)
    assert.ok(Object.isFrozen(solid.faces))
    assert.equal(new Set(solid.faces.map((f) => JSON.stringify(f.key))).size, solid.faces.length)
    for (const face of solid.faces) {
      assert.ok(face.parents?.length)
      assert.equal(face.uv.length, 4)
    }
  }
  // Test a ray through the opening against every horizontal boundary quad.
  for (const face of cut.faces) {
    const pts = face.vertices.map((i) => cut.vertices[i])
    if (!pts.every((p) => p[1] === pts[0][1])) continue
    assert.ok(
      [0, 2].some((axis) => pts.every((p) => p[axis] >= 0.5) || pts.every((p) => p[axis] <= -0.5)),
    )
  }
  assert.equal(cut.faces.filter((f) => f.parents?.some((p) => p[1] === 'b')).length, 4)
})

test('CSG volumes agree with interval overlap on offset, nested and coincident boxes', () => {
  for (const b of [
    { center: [1.5, 0.75, -0.25], size: [1.75, 1.25, 1.25] },
    { center: [0, 0, 0], size: [0.5, 0.5, 0.5] },
    { center: [0.5, 0, 0], size: [1, 4, 2] },
    block,
  ] satisfies BoxOperand[]) {
    const common = b.size.reduce((volume, size, i) => {
      const half = block.size[i] / 2
      return volume * (Math.min(half, b.center[i] + size / 2) - Math.max(-half, b.center[i] - size / 2))
    }, 1)
    const union = 16 + b.size.reduce((v, n) => v * n, 1) - common
    const run = (op: Parameters<typeof boxBoolean>[1]) => solidVolume(boxBoolean('result', op, block, b))
    assert.ok(Math.abs(run('intersection') - common) < 1e-8)
    assert.ok(Math.abs(run('union') - union) < 1e-8)
    if (common < 16) assert.ok(Math.abs(run('difference') - (16 - common)) < 1e-8)
    else assert.throws(() => run('difference'), /model.emptySolid/)
  }
})

test('CSG handles face contacts and rejects empty, non-manifold or collapsed results', () => {
  const moved = (x: number, y: number, z: number): BoxOperand => ({ ...block, center: [x, y, z] })
  for (const other of [moved(4, 0, 0), moved(6, 0, 0)]) {
    const union = boxBoolean('result', 'union', block, other)
    assert.ok(Math.abs(solidVolume(union) - 32) < 1e-8)
    if (other.center[0] === 4)
      assert.ok(!union.faces.some((f) => f.vertices.every((i) => union.vertices[i][0] === 2)))
    assert.throws(() => boxBoolean('empty', 'intersection', block, other), /model.emptySolid/)
  }
  for (const other of [moved(4, 2, 0), moved(4, 2, 2)])
    assert.throws(() => boxBoolean('bad', 'union', block, other), EngineFault)
  assert.throws(() => boxBoolean('bad', 'union', block, { ...tool, size: [1, 0, 1] }), /model.boxBounds/)
})
