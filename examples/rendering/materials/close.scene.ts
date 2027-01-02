/** Half a metre of each material from close by. */
import { defineMaterial } from '@everlight/rendering/material'
import { lookAt, planeMesh, sceneHost, type RenderScene, type Vec3 } from '@everlight/rendering/host'
import { made, names } from '../../../libraries/materials/all'
import { studio } from './studio'

const eye: Vec3 = [0, 1.15, 0.75]
export default {
  document: studio('materials.close', ...names.map((id) => defineMaterial(id, made[id]))),
  world: {
    id: 'materials close',
    revision: 1,
    meshes: [planeMesh('patch', { width: 0.5, depth: 0.5 })],
    textures: [],
    surfaces: names.map((id) => ({ id, program: id })),
    instances: names.map((id, i) => ({
      id,
      mesh: 'patch',
      surface: id,
      position: [((i % 3) - 1) * 0.51, 0, (Math.floor(i / 3) - 0.5) * 0.51] as Vec3,
    })),
    lights: [
      {
        kind: 'directional',
        id: 'sun',
        direction: [0.7, -0.5, 0.2],
        color: [1, 0.97, 0.92],
        illuminance: 7e4,
      },
    ],
    environment: {},
  },
  camera: {
    position: eye,
    rotation: lookAt(eye, [0, 0, 0.04]),
    fov: 0.76,
    near: 0.05,
    aperture: 11,
    shutter: 1 / 125,
    iso: 100,
  },
  size: [1800, 1200],
  modules: [sceneHost()],
} satisfies RenderScene
