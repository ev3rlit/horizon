// Preserve the survey apertures, positions and source IDs. The new glass,
// cladding and drifts warrant their own exposure and lamp calibration.
import { mul, type Vec } from '../../../packages/reference/src/math'
import { defineScene, type Camera, type Scene } from '../../../packages/reference/src/scene'

export function winterLight(scene: Scene, camera: Camera = scene.data.camera) {
  const lights = scene.data.lights.map((lamp) => {
    const {
      corner: [x, y],
      radiance,
    } = lamp
    let gain: Vec = [1, 1, 1]
    if (x > -6 && x < -5 && Math.abs(y - 2.2) < 0.01) gain = [2.26, 1.68, 1.21]
    else if (x < -6 && radiance[0] >= 55) gain = [2.42, 1.95, 1.41]
    else if (x < -10 && radiance[0] >= 32) gain = [1.81, 1.65, 1.35]
    else if (x < -6 && y < 2 && radiance[0] === 21) gain = [1.56, 1.34, 1.12]
    return { ...lamp, radiance: mul(radiance, gain) }
  })
  return defineScene({ ...scene.data, camera, lights, environment: [0.181, 0.616, 1.069] })
}
