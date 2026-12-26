/** Ground, light and camera under which the skies of this folder are shown. */
import { render, type DocumentPart } from '@everlight/rendering'
import {
  autoExposure,
  bilinearResolve,
  bloom,
  cascadedShadows,
  deferredLighting,
  environmentSlots,
  fieldHost,
  fields,
  frame,
  frameDebug,
  geometry,
  gridOf,
  imageBasedLighting,
  lightingSlots,
  present,
  rasterizeField,
  sampleRaster,
  shadowHost,
  shadowMask,
  skyComposite,
  surfaces,
  surfaceShading,
  terrain,
  terrainHost,
  terrainMaterial,
  terrainShadows,
  toneMapping,
  cloudHost,
} from '@everlight/rendering/features'
import { color, defineMaterial, field, point, surface } from '@everlight/rendering/material'
import {
  lookAt,
  sceneData,
  sceneHost,
  type RenderScene,
  type RenderWorld,
  type Vec3,
} from '@everlight/rendering/host'

const cells = 1024
/** Ridges around a broad valley that runs along x. */
export const heights = rasterizeField(
  fields.add(
    fields.multiply(
      fields.power(fields.ridged({ size: 3000, octaves: 8, gain: 0.42, seed: 5 }), 2.5),
      fields.smooth(fields.absolute(fields.coordinate('z')), 300, 4000),
      1100,
    ),
    fields.multiply(fields.fbm({ size: 900, octaves: 5, seed: 12 }), 26),
  ),
  gridOf({ size: [cells * 16, cells * 16], spacing: 16 }),
)
const at = point.world()
const meadow = terrainMaterial(
  defineMaterial(
    'meadow',
    surface.of({
      color: color.mix(
        color.rgb(0.07, 0.09, 0.035),
        color.rgb(0.16, 0.14, 0.09),
        field.smooth(field.fbm({ at, size: 60, octaves: 5, seed: 3 }), -0.3, 0.4),
      ),
      roughness: 0.95,
    }),
  ),
)
const degree = Math.PI / 180

export type Stage = Readonly<{
  id: string
  /** `skySlots`, an atmosphere, and what floats in it. */
  sky: readonly DocumentPart[]
  /** Degrees above the horizon and around from +x, and lux above the air. */
  sun: Readonly<{ elevation: number; azimuth?: number; illuminance?: number; radius?: number }>
  environment?: RenderWorld['environment']
  /** Metres above the ground at x and z. */
  eye: Vec3
  /** Degrees around from +x and above the horizon. */
  look: Readonly<{ azimuth: number; pitch: number; fov?: number }>
  /** Makes the picture brighter than metered, EV. */
  compensation?: number
}>

export function skyScene(given: Stage): RenderScene {
  const { id, sky, sun, environment = {}, eye, look, compensation = 0 } = given
  const { elevation, azimuth = 0, illuminance = 128000, radius } = sun
  const flat = Math.cos(elevation * degree)
  const position: Vec3 = [eye[0], sampleRaster(heights, eye[0], eye[2]) + eye[1], eye[2]]
  const ahead = Math.cos(look.pitch * degree)
  return {
    document: render.define(
      id,
      sceneData({ textureSize: 4 }),
      frame(),
      environmentSlots(),
      surfaces(),
      geometry(),
      terrain({ size: [cells + 1, cells + 1] }),
      meadow,
      lightingSlots(),
      surfaceShading(),
      deferredLighting(),
      ...sky,
      // Clouds drift, so the light of the sky is captured again and again.
      imageBasedLighting({ rate: 2 }),
      skyComposite(),
      cascadedShadows({ count: 4, distance: 5000, nearest: 60 }),
      terrainShadows({ cascades: 4 }),
      shadowMask(),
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
          ...(radius !== undefined && { angularRadius: radius }),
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
      near: 0.2,
    },
    size: [1920, 1080],
    modules: [
      sceneHost(),
      shadowHost(),
      cloudHost(),
      fieldHost({ rasters: { 'terrain.heights': heights } }),
      terrainHost({ material: 'meadow' }),
    ],
  }
}
