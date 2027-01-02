/** All materials of this folder on a sphere and on a level patch, side by side. */
import { defineMaterial } from '@everlight/rendering/material'
import {
  lookAt,
  planeMesh,
  sceneHost,
  sphereMesh,
  type RenderScene,
  type Vec3,
} from '@everlight/rendering/host'
import { made, names } from '../../../libraries/materials/all'
import { studio } from './studio'

const place = (i: number, y: number, z: number): Vec3 => [(i - (names.length - 1) / 2) * 1.12, y, z]
const eye: Vec3 = [0, 1.9, 5.6]

export default {
  document: studio('materials', ...names.map((id) => defineMaterial(id, made[id]))),
  world: {
    id: 'materials',
    revision: 1,
    meshes: [
      sphereMesh('ball', { radius: 0.5, segments: 128 }),
      planeMesh('patch', { width: 1.06, depth: 1.5 }),
    ],
    textures: [],
    surfaces: names.map((id) => ({ id, program: id })),
    instances: names.flatMap((id, i) => [
      { id: `${id} ball`, mesh: 'ball', surface: id, position: place(i, 1.02, -0.4) },
      { id: `${id} patch`, mesh: 'patch', surface: id, position: place(i, 0, 0.6) },
    ]),
    lights: [
      {
        kind: 'directional',
        id: 'sun',
        direction: [0.55, -0.62, -0.5],
        color: [1, 0.97, 0.92],
        illuminance: 6e4,
      },
    ],
    environment: {},
  },
  camera: {
    position: eye,
    rotation: lookAt(eye, [0, 0.55, 0]),
    fov: 0.5,
    near: 0.1,
    aperture: 11,
    shutter: 1 / 125,
    iso: 100,
  },
  size: [1920, 800],
  modules: [sceneHost()],
} satisfies RenderScene
