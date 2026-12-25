import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three/webgpu'
import { leafBatch, stems } from '../../../src/three/foliage'
import { projectionScale, reference } from '../../../packages/engine/src/policy'
import type { Tuft } from '../../../packages/engine/src/meadow'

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

test('Authoring groups own their lifted root attributes without taking ownership of the source', () => {
  const source = stems('sedge', true)
  const material = new T.MeshBasicMaterial()
  const a = leafBatch([plant(19, 0.21), plant(-16, 0.11)], material, source, (x, z) => ({
    habitat: x > 0 && z === -100 ? 0.75 : 0.25,
  }))
  const b = leafBatch([plant(2, 0.08)], material, source, () => ({ habitat: 0.5 }))
  const old = leafBatch([plant(19, 0.21), plant(-16, 0.11)], material, source)
  assert.notEqual(a.geometry, b.geometry)
  assert.equal(old.geometry, source)
  assert.equal(source.hasAttribute('stemRoot'), false)
  assert.deepEqual(
    [...a.geometry.getAttribute('stemRoot').array],
    [19, 17, -100, 0.75, -16, 17, -100, 0.25],
  )
  assert.deepEqual([...b.geometry.getAttribute('stemRoot').array], [2, 17, -100, 0.5])
  a.computeBoundingSphere()
  old.computeBoundingSphere()
  assert.ok(a.boundingSphere!.radius >= old.boundingSphere!.radius + 0.42)
  const vertical = a.boundingSphere!.center.clone()
  vertical.y += a.boundingSphere!.radius + 226
  a.updateVisibility(vertical, 1000, 225)
  assert.equal(a.visible, false)
  vertical.y -= 2
  a.updateVisibility(vertical, 1000, 225)
  assert.equal(a.visible, true)
  let releases = 0,
    shared = 0
  source.addEventListener('dispose', () => shared++)
  a.geometry.addEventListener('dispose', () => releases++)
  b.geometry.addEventListener('dispose', () => releases++)
  a.dispose()
  b.dispose()
  old.dispose()
  assert.deepEqual([shared, releases], [0, 2])
  source.dispose()
  material.dispose()
})
