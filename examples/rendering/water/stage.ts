/** Air, light and camera under which the waters of this folder are shown. */
import { render, type DocumentPart } from '@everlight/rendering'
import {
  atmosphere,
  autoExposure,
  bilinearResolve,
  bloom,
  cascadedShadows,
  cloudHost,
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
  terrainSlots,
  toneMapping,
  waterHost,
  waterMirror,
  waterSlots,
  type Raster,
} from '@everlight/rendering/features'
import {
  lookAt,
  sceneData,
  sceneHost,
  type Camera,
  type HostModule,
  type RenderScene,
  type RenderWorld,
  type Vec3,
} from '@everlight/rendering/host'
import type { Material } from '@everlight/rendering'

const degree = Math.PI / 180
export type Stage = Readonly<{
  id: string
  /** Waves, bodies, mesh, optics and foam. */
  water: readonly DocumentPart[]
  ground?: Readonly<{ heights: Raster; material: Material; rasters?: Readonly<Record<string, Raster>> }>
  /** What floats in the air. */
  sky?: readonly DocumentPart[]
  air?: Parameters<typeof atmosphere>[0]
  /** Degrees above the horizon and around from +x, and lux above the air. */
  sun: Readonly<{ elevation: number; azimuth?: number; illuminance?: number }>
  environment?: RenderWorld['environment']
  /** World x and z, and metres above 0 or, with `overGround`, above the ground. */
  eye: Vec3
  overGround?: boolean
  /** Degrees around from +x and above the horizon. */
  look: Readonly<{ azimuth: number; pitch: number; fov?: number }>
  /** Makes the picture brighter than metered, EV. */
  compensation?: number
  /** Range of the shadows, m. */
  shadows?: number
  modules?: readonly HostModule[]
}>

/** A complete picture of water under a sky. */
export function waterScene(given: Stage): RenderScene & { readonly camera: Camera } {
  const { id, water, ground, sky = [], air, sun, environment = {}, eye, look } = given
  const { compensation = 0, overGround = false, shadows = 600, modules = [] } = given
  const { elevation, azimuth = 0, illuminance = 128000 } = sun
  const flat = Math.cos(elevation * degree)
  const base = overGround && ground ? sampleRaster(ground.heights, eye[0], eye[2]) : 0
  const position: Vec3 = [eye[0], base + eye[1], eye[2]]
  const ahead = Math.cos(look.pitch * degree)
  return {
    document: render.define(
      id,
      sceneData({ textureSize: 4 }),
      frame(),
      environmentSlots(),
      surfaces(),
      geometry(),
      ...(ground
        ? [terrain({ size: [ground.heights.columns, ground.heights.rows] }), ground.material]
        : [terrainSlots()]),
      lightingSlots(),
      surfaceShading(),
      deferredLighting(),
      skySlots(),
      atmosphere(air),
      ...sky,
      imageBasedLighting({ rate: 2 }),
      skyComposite(),
      cascadedShadows({ count: 4, distance: shadows, nearest: 12 }),
      ...(ground ? [terrainShadows({ cascades: 4 })] : []),
      shadowMask(),
      waterSlots(),
      ...water,
      waterMirror(),
      bilinearResolve(),
      autoExposure({ compensation }),
      bloom(),
      toneMapping(),
      present(),
      frameDebug(),
    ),
    world: {
      ...{ id, revision: 1, meshes: [], textures: [], surfaces: [], instances: [], environment },
      lights: [
        {
          ...{ kind: 'directional', id: 'sun', color: [1, 1, 1], illuminance },
          direction: [
            -flat * Math.cos(azimuth * degree),
            -Math.sin(elevation * degree),
            -flat * Math.sin(azimuth * degree),
          ],
        },
      ],
    },
    camera: {
      position,
      rotation: lookAt(position, [
        position[0] + ahead * Math.cos(look.azimuth * degree),
        position[1] + Math.sin(look.pitch * degree),
        position[2] + ahead * Math.sin(look.azimuth * degree),
      ]),
      fov: (look.fov ?? 60) * degree,
      near: 0.1,
    },
    size: [1920, 1080],
    modules: [
      sceneHost(),
      shadowHost(),
      cloudHost(),
      fieldHost({
        rasters: { ...(ground && { 'terrain.heights': ground.heights }), ...ground?.rasters },
      }),
      ...(ground ? [terrainHost({ material: ground.material.id })] : []),
      waterHost(),
      ...modules,
    ],
  }
}
