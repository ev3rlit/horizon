import type { ViewCamera } from '../../../packages/scene/src/camera'
import * as T from 'three/webgpu'

// Geometry pages are in absolute survey space. Test both the primary view
// and its reflection before rebasing the draw, including reversed-Z lenses.
export function pageFrusta(waterLevel?: number) {
  const view = new T.Frustum(),
    reflection = new T.Frustum()
  const clip = new T.Matrix4(),
    translation = new T.Matrix4()
  const reflected =
    waterLevel === undefined
      ? undefined
      : new T.Matrix4().makeScale(1, -1, 1).setPosition(0, 2 * waterLevel, 0)
  const eye = new T.Vector3()
  const planes = reflected ? [...view.planes, ...reflection.planes] : view.planes
  return {
    eye,
    orthographic: false,
    planes,
    update(camera: ViewCamera, origin: T.Vector3) {
      this.orthographic = 'top' in camera
      camera.updateMatrixWorld()
      eye.copy(camera.position).add(origin)
      clip
        .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(translation.makeTranslation(-origin.x, -origin.y, -origin.z))
      view.setFromProjectionMatrix(clip, camera.coordinateSystem, camera.reversedDepth)
      if (reflected)
        reflection.setFromProjectionMatrix(
          clip.multiply(reflected),
          camera.coordinateSystem,
          camera.reversedDepth,
        )
    },
    intersects(box: T.Box3) {
      return view.intersectsBox(box) || (!!reflected && reflection.intersectsBox(box))
    },
    primary(box: T.Box3) {
      return view.intersectsBox(box)
    },
  }
}
