import test from 'node:test'
import assert from 'node:assert/strict'
import { BufferAttribute, BufferGeometry, Vector3 } from 'three/webgpu'
import { refitRim } from '../src/three/rock-rim'

function patch(drop: number[], scale = 1) {
  // A level scan with its rear row folded down to cover the cut.
  const g = new BufferGeometry()
  const positions = drop.flatMap((d, i) => [(i % 2) * scale, -d * scale, Math.floor(i / 2) * scale])
  g.setAttribute('position', new BufferAttribute(Float32Array.from(positions), 3))
  g.setIndex([0, 2, 1, 1, 2, 3])
  const normals = Float32Array.from(drop.flatMap(() => [0.28, 0.96, 0]))
  refitRim(
    g,
    normals,
    Float32Array.from(drop, (x) => x * scale),
  )
  return g
}

test('A vertical skirt receives rock projection and its actual surface normal at either scale', () => {
  for (const scale of [0.1, 100]) {
    const g = patch([0, 0, 5, 5], scale)
    const expected = new Vector3(0, 1, 5).normalize()
    for (let i = 0; i < 4; i++) {
      const n = new Vector3().fromBufferAttribute(g.getAttribute('normal'), i)
      assert.ok(n.distanceTo(expected) < 1e-5)
      assert.equal(g.getAttribute('strain').getX(i), 1)
    }
  }
})

test('A rigidly translated scan keeps the measured normals and UVs', () => {
  for (const shift of [0, 7]) {
    const g = patch([shift, shift, shift, shift])
    assert.deepEqual([...g.getAttribute('strain').array], [0, 0, 0, 0])
    for (let i = 0; i < 4; i++) {
      assert.equal(g.getAttribute('normal').getX(i), Math.fround(0.28))
      assert.equal(g.getAttribute('normal').getY(i), Math.fround(0.96))
    }
  }
})
