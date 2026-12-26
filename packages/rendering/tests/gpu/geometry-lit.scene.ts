/** 100,000 rocks with the lighting and the shadows of the engine: levels, impostors, occlusion and
 * the lists of the cascades at once. */
import {
  bilinearResolve,
  cascadedShadows,
  deferredLighting,
  environmentSlots,
  frame,
  frameDebug,
  geometry,
  imageBasedLighting,
  lightingSlots,
  present,
  shadowHost,
  shadowMask,
  simpleToneMap,
  skyBackground,
  standardMaterial,
  surfaceShading,
  surfaces,
} from '../../src/features'
import { sceneData, sceneHost, type RenderScene } from '../../src/host'
import { render } from '../../src/index'
import { eye, rockField } from './geometry.world'

const world = rockField(100000)
export default {
  document: render.define(
    'lit',
    sceneData({ textureSize: 4 }),
    frame(),
    environmentSlots(),
    surfaces(),
    standardMaterial(),
    geometry({ impostorPixels: 24, pixelError: 1 }),
    lightingSlots(),
    surfaceShading(),
    deferredLighting(),
    cascadedShadows(),
    shadowMask(),
    imageBasedLighting(),
    skyBackground(),
    bilinearResolve(),
    simpleToneMap(),
    present(),
    frameDebug(),
  ),
  world: { ...world, surfaces: world.surfaces.map((item) => ({ ...item, program: 'standard' })) },
  camera: eye([6, 7, 120], [0, 0, 60]),
  size: [1280, 720],
  modules: [sceneHost(), shadowHost()],
} satisfies RenderScene
