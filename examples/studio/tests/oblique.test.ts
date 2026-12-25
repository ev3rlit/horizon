import test from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector4, WebGPUCoordinateSystem, WebGLCoordinateSystem } from 'three/webgpu'
import { reversedWaterProjection } from '../../../src/three/oblique'
import { clipping } from '../../../packages/engine/src/policy'

// Exercise projection math on the CPU, including the inverse used by unprojection.
test('Reflected reversed-Z clips the submerged side and preserves its far corner', () => {
  for (const api of [WebGPUCoordinateSystem, WebGLCoordinateSystem])
    for (const level of [-6, 0, 38]) {
      const source = new PerspectiveCamera(50, 2.4, clipping.near, clipping.far)
      source.projectionMatrix.makePerspective(-1, 1, 0.5, -0.5, source.near, source.far, api, true)
      const reflected = new PerspectiveCamera()
      reflected.position.set(0, level - 10, 0)
      reflected.updateMatrixWorld()
      const adjust = reversedWaterProjection(source, level)
      assert.ok(adjust(reflected))
      const project = (height: number, z = -100) =>
        new Vector4(0, height, z, 1)
          .applyMatrix4(reflected.matrixWorldInverse)
          .applyMatrix4(reflected.projectionMatrix)
      const surface = project(level)
      assert.ok(Math.abs(surface.z / surface.w - 1) < 1e-12)
      assert.ok(project(level - 1).z > surface.w)
      assert.ok(project(level + 1).z < surface.w)
      const corner = project(level - 10 + (0.5 * clipping.far) / clipping.near, -clipping.far)
      assert.ok(Math.abs(corner.z / corner.w) < 1e-12)
      const back = surface.applyMatrix4(reflected.projectionMatrixInverse)
      assert.ok(Math.abs(back.y / back.w - 10) < 1e-10)
      assert.ok(Math.abs(back.z / back.w + 100) < 1e-10)
      const first = reflected.projectionMatrix.clone()
      assert.ok(adjust(reflected))
      assert.deepEqual(first, reflected.projectionMatrix)
    }
})
