/** Shadows together with the geometry and lighting features that a game uses. */
import {
  cascadedShadows,
  contactShadows,
  localShadows,
  shadowHost,
  shadowMask,
} from '../../src/features'
import { sceneHost, type Light, type RenderScene } from '../../src/host'
import { eye, rockField } from './geometry.world'
import { lit, testSky } from './lighting.world'

const field = rockField(6000)
const lamps: Light[] = [
  [-6, 3, 30],
  [4, 2.5, 24],
  [12, 3, 33],
].map((position, i) => ({
  kind: 'point',
  id: `lamp${i}`,
  position: position as [number, number, number],
  color: [1, 0.6, 0.3],
  candela: 60000,
  range: 14,
  radius: 0.1,
}))
export default {
  document: lit(
    'field',
    testSky,
    cascadedShadows({ distance: 200 }),
    shadowMask(),
    contactShadows(),
    localShadows(),
  ),
  world: {
    ...field,
    surfaces: field.surfaces.map((surface) => ({ ...surface, program: 'standard' })),
    lights: [
      {
        kind: 'directional',
        id: 'sun',
        direction: [-0.75, -0.42, -0.35],
        color: [1, 0.93, 0.82],
        illuminance: 1e5,
      },
      ...lamps,
    ],
  },
  camera: eye([2, 9, 52], [2, 0, 26]),
  size: [1280, 720],
  modules: [sceneHost(), shadowHost()],
} satisfies RenderScene
