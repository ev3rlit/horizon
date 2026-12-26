/** Everything between the mountains and the screen, from features of the engine. */
import { render } from '@everlight/rendering'
import {
  atmosphere,
  autoExposure,
  bilinearResolve,
  bloom,
  cascadedShadows,
  deferredLighting,
  environmentSlots,
  fieldHost,
  frame,
  frameDebug,
  geometry,
  imageBasedLighting,
  lightingSlots,
  present,
  sampleRaster,
  shadowHost,
  shadowMask,
  skyComposite,
  skySlots,
  surfaces,
  surfaceShading,
  terrain,
  terrainHost,
  terrainShadows,
  toneMapping,
} from '@everlight/rendering/features'
import { lookAt, sceneData, sceneHost, type RenderScene } from '@everlight/rendering/host'
import { cover, coverParts } from './cover'
import { ground } from './ground'
import { cells, heights } from './heights'

const cascades = 5
const document = render.define(
  'range',
  sceneData({ textureSize: 4 }),
  frame(),
  environmentSlots(),
  surfaces(),
  geometry(),
  terrain({ size: [cells + 1, cells + 1], refinement: 5 }),
  ...coverParts,
  ground,
  lightingSlots(),
  surfaceShading(),
  deferredLighting(),
  skySlots(),
  atmosphere(),
  imageBasedLighting(),
  skyComposite(),
  cascadedShadows({ count: cascades, distance: 9000, nearest: 40 }),
  terrainShadows({ cascades }),
  shadowMask(),
  bilinearResolve(),
  autoExposure({ compensation: 0.7 }),
  bloom(),
  toneMapping(),
  present(),
  frameDebug(),
)

const degree = Math.PI / 180
/** Places on the ground: world x, metres above the ground, world z. */
type Place = readonly [x: number, up: number, z: number]
const above = ([x, up, z]: Place) => [x, sampleRaster(heights, x, z) + up, z] as const

export function rangeScene(
  given: Readonly<{
    eye: Place
    target: Place
    fov?: number
    sun: readonly [elevation: number, azimuth: number]
  }>,
): RenderScene {
  const { eye, target, fov = 50, sun } = given
  const [elevation, azimuth] = sun.map((value) => value * degree)
  const position = above(eye)
  return {
    document,
    world: {
      ...{
        id: 'range',
        revision: 1,
        meshes: [],
        textures: [],
        surfaces: [],
        instances: [],
        environment: {},
      },
      lights: [
        {
          ...{ kind: 'directional', id: 'sun', color: [1, 1, 1], illuminance: 128000 },
          direction: [
            -Math.cos(elevation) * Math.cos(azimuth),
            -Math.sin(elevation),
            -Math.cos(elevation) * Math.sin(azimuth),
          ],
        },
      ],
    },
    camera: { position, rotation: lookAt(position, above(target)), fov: fov * degree, near: 0.1 },
    size: [1920, 1080],
    modules: [
      sceneHost(),
      shadowHost({ changes: ['terrain.casters.changes'] }),
      fieldHost({ rasters: { 'terrain.heights': heights, cover } }),
      terrainHost({ material: 'range' }),
    ],
  }
}
