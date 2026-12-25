import { OrthographicCamera, PerspectiveCamera } from 'three'
import type { ProjectionPlan } from '../../../src/engine/projection'

export type ViewCamera = OrthographicCamera | PerspectiveCamera

export function createCamera(plan: ProjectionPlan): ViewCamera {
  const { projection, aspect, near, far, left, right, top, bottom } = plan
  return projection.kind === 'orthographic'
    ? new OrthographicCamera(left, right, top, bottom, near, far)
    : new PerspectiveCamera(projection.fov, aspect, near, far)
}

/** Never silently reinterpret a lens. Changing kind requires a new camera. */
export function applyProjection(camera: ViewCamera, plan: ProjectionPlan) {
  const { projection, aspect, near, far, left, right, top, bottom } = plan
  if ('fov' in camera && projection.kind === 'perspective')
    Object.assign(camera, { fov: projection.fov, aspect })
  else if ('top' in camera && projection.kind === 'orthographic')
    Object.assign(camera, { left, right, top, bottom })
  else throw new TypeError('Camera and projection kinds differ')
  camera.near = near
  camera.far = far
  camera.updateProjectionMatrix()
}

/** Pixels per metre at unit depth. Only a perspective lens needs division by depth. */
export function pixelScale(camera: ViewCamera, height: number) {
  return 'fov' in camera
    ? height / (2 * Math.tan((camera.fov * Math.PI) / 360))
    : (height * camera.zoom) / (camera.top - camera.bottom)
}
