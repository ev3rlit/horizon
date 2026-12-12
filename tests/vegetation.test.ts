import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three/webgpu'
import { leafBatch, stems } from '../src/three/foliage'
import { projectionScale, reference } from '../src/engine/policy'
import type { Tuft } from '../src/engine/meadow'

const plant = (x: number, scale: number): Tuft => ({
  id: 'patch/' + x,
  family: 'sedge',
  center: [x, 17, -100],
  height: scale,
  width: scale * 1.3,
  yaw: 1,
})

test('The reference gate protects small plants when lowering the preview scale', () => {
  const rows = [plant(0, 0.12), plant(2, 0.4)]
  const shape = stems('sedge')
  const batch = leafBatch(rows, new T.MeshBasicMaterial(), shape)
  const scale = projectionScale(41, 2.4, 600)
  assert.equal(scale, projectionScale(41, 2.4, reference.height))
  assert.equal(scale, projectionScale(41, 2.4, 300))
  const r = batch.maxTuftRadius
  assert.ok(r > 0.4 * 1.3 * shape.boundingSphere!.radius)
  batch.computeBoundingSphere()
  const bounds = batch.boundingSphere!
  const eye = bounds.center.clone()
  eye.x += bounds.radius + 2 * r * scale - 0.01
  batch.updateVisibility(eye, scale)
  assert.ok(batch.visible)
  eye.x += 0.02
  batch.updateVisibility(eye, scale)
  assert.ok(!batch.visible)
  batch.updateVisibility(eye, projectionScale(12, 2.4, 600))
  assert.ok(batch.visible, 'telephoto')
  batch.updateVisibility(eye, projectionScale(41, 2.4, 2160))
  assert.ok(batch.visible, 'higher output resolution')
  eye.y += 8000
  eye.x = bounds.center.x
  batch.updateVisibility(eye, scale)
  assert.ok(batch.visible, 'do not cull solely from altitude')
})

test('A tiny tuft can still move 22 cm in world space after rebase', () => {
  const shape = stems('sedge')
  const rows = [plant(-3, 0.04), plant(19, 0.23)]
  const batch = leafBatch(rows, new T.MeshBasicMaterial(), shape)
  const vertex = new T.Vector3()
  const direction = new T.Vector3(1, 0, 0.36)
  const matrix = new T.Matrix4()
  for (const offset of [0, 8192, -8192]) {
    rows.forEach((row, i) => {
      batch.getMatrixAt(i, matrix)
      matrix.elements[12] = row.center[0] - offset
      batch.setMatrixAt(i, matrix)
    })
    batch.boundingSphere = null
    batch.updateVisibility(new T.Vector3(-offset, 0, 0), projectionScale(41, 2.4, 600))
    assert.ok(batch.visible)
    const bounds = batch.boundingSphere!
    const radius = bounds.radius
    batch.computeBoundingSphere()
    assert.equal(batch.boundingSphere!.radius, radius)
    rows.forEach((_, i) => {
      batch.getMatrixAt(i, matrix)
      const p = shape.getAttribute('position')
      for (let k = 0; k < p.count; k++) {
        for (const sign of [-1, 1]) {
          vertex.fromBufferAttribute(p, k).applyMatrix4(matrix)
          vertex.addScaledVector(direction, sign * 0.24 * 0.86)
          assert.ok(bounds.containsPoint(vertex))
        }
      }
    })
  }
})
