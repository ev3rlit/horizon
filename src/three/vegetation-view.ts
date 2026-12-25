import type { ViewCamera } from '../../packages/scene/src/camera'
import * as T from 'three/webgpu'
import type { Vec3 } from '../../packages/engine/src/world'

// Every plant belongs to the main view. The planar reflection can also
// sample root bounds reflected in the water plane, even behind the eye.
// Camera-relative transforms never enter persistent tile coordinates.
export const bladeLayer = 3
export function vegetationView(level: number | undefined) {
  const projection = new T.Matrix4(),
    translation = new T.Matrix4()
  const lens = new T.Frustum(),
    reflection = new T.Frustum()
  const mirror =
    level === undefined ? undefined : new T.Matrix4().makeScale(1, -1, 1).setPosition(0, 2 * level, 0)
  const bounds = new T.Box3()
  return {
    align(camera: ViewCamera, origin: T.Vector3) {
      camera.updateMatrixWorld()
      translation.makeTranslation(-origin.x, -origin.y, -origin.z)
      projection
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(translation)
      lens.setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth)
      if (mirror)
        reflection.setFromProjectionMatrix(
          projection.multiply(mirror),
          camera.coordinateSystem,
          camera.reversedDepth,
        )
    },
    visible(
      [x, y, z]: Vec3,
      bx: number,
      bz: number,
      size: number,
      low: number,
      high: number,
      inner: number,
      outer: number,
      pad: number,
      shadowRadius = 0,
    ) {
      const hx = bx + size,
        hz = bz + size
      const a = Math.max(bx - x, 0, x - hx),
        b = Math.max(bz - z, 0, z - hz),
        h = Math.max(low - y, 0, y - high)
      if (a * a + b * b + h * h > outer * outer) return false
      if (shadowRadius > 0 && a * a + b * b + h * h <= shadowRadius * shadowRadius) return true
      if (inner > 0) {
        const xmax = Math.max(Math.abs(bx - x), Math.abs(hx - x))
        const zmax = Math.max(Math.abs(bz - z), Math.abs(hz - z))
        const ymax = Math.max(Math.abs(low - y), Math.abs(high - y))
        if (xmax * xmax + zmax * zmax + ymax * ymax < inner * inner) return false
      }
      bounds.min.set(bx - pad, low - pad, bz - pad)
      bounds.max.set(hx + pad, high + pad, hz + pad)
      return lens.intersectsBox(bounds) || !!(mirror && reflection.intersectsBox(bounds))
    },
  }
}
export type VegetationView = ReturnType<typeof vegetationView>
