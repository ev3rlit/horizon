/** Scenes of plain ground for the terrain tests. */
import {
  bilinearResolve,
  cascadedShadows,
  declareField,
  deferredLighting,
  environmentSlots,
  fieldHost,
  fields,
  frame,
  geometry,
  gridOf,
  imageBasedLighting,
  lightingSlots,
  present,
  rasterizeField,
  shadowHost,
  shadowMask,
  simpleToneMap,
  skyBackground,
  surfaces,
  surfaceShading,
  terrain,
  terrainHost,
  terrainMaterial,
  terrainShadows,
  type Raster,
  type RasterSource,
  type TerrainOptions,
} from '../../src/features'
import { color, defineMaterial, surface } from '../../src/features/material'
import { sceneData, sceneHost, type RenderScene } from '../../src/host'
import {
  extent,
  f32,
  feature,
  input,
  lifetime,
  module,
  pass,
  render,
  texture,
  wgsl,
  write,
  type DocumentPart,
} from '../../src/index'

/** Mountains with detail at all sizes, which is hard for levels of detail. */
export const mountains = (cells = 1024, spacing = 8): Raster =>
  rasterizeField(
    fields.add(
      fields.multiply(
        fields.power(fields.ridged({ size: 2600, octaves: 8, gain: 0.4, seed: 3 }), 3),
        900,
      ),
      fields.multiply(fields.fbm({ size: 4000, octaves: 3, seed: 8 }), 200),
    ),
    gridOf({ size: [cells * spacing, cells * spacing], spacing }),
  )
/** Level sky light, so that shapes and shadows show. */
const sky = feature(
  'test.sky',
  { category: 'sky', description: 'Blue above, grey below.' },
  module('test.sky', {
    description: 'Fills the sky.',
    fills: 'sky.radiance',
    code: wgsl`
      fn sky_radiance(direction: vec3f, roughness: f32) -> vec3f {
        return mix(vec3f(2600.0, 2900.0, 3300.0), vec3f(1200.0, 2100.0, 4200.0),
          smoothstep(-0.1, 0.9, direction.y));
      }
    `,
  }),
)
export const ground = terrainMaterial(
  defineMaterial('ground', surface.of({ color: color.rgb(0.3, 0.27, 0.23), roughness: 0.9 })),
)
export type TerrainSceneOptions = Readonly<{
  heights: RasterSource
  options?: TerrainOptions
  size?: readonly [number, number]
  camera: RenderScene['camera']
  parts?: readonly DocumentPart[]
  sun?: readonly [number, number, number]
  shadows?: boolean
  cells?: number
}>
export function terrainScene(given: TerrainSceneOptions): RenderScene {
  const { heights, options, camera, parts = [], size = [960, 540] } = given
  const { sun = [-0.6, -0.45, -0.35], shadows = true, cells = 1024 } = given
  return {
    document: render.define(
      'ground',
      sceneData({ textureSize: 64 }),
      frame(),
      environmentSlots(),
      surfaces(),
      geometry(),
      lightingSlots(),
      surfaceShading(),
      deferredLighting(),
      imageBasedLighting(),
      sky,
      skyBackground(),
      terrain({ size: [cells + 1, cells + 1], ...options }),
      ...(shadows
        ? [
            cascadedShadows({ count: 5, distance: 6000, nearest: 40, resolution: 2048 }),
            shadowMask(),
            terrainShadows({ cascades: 5 }),
          ]
        : []),
      bilinearResolve(),
      simpleToneMap(),
      present(),
      ground,
      ...parts,
    ),
    world: {
      id: 'ground',
      revision: 1,
      meshes: [],
      textures: [],
      surfaces: [],
      instances: [],
      lights: [
        { id: 'sun', kind: 'directional', color: [1, 0.95, 0.88], illuminance: 90000, direction: sun },
      ],
      environment: {},
    },
    camera,
    size,
    modules: [
      sceneHost(),
      shadowHost({ changes: ['terrain.casters.changes'] }),
      fieldHost({ rasters: { 'terrain.heights': heights } }),
      terrainHost({ material: 'ground' }),
    ],
  }
}

export const probeSize = 40
/** Metres between two probes. */
export const probeStep = 2.3
/** Asks the slots of the ground around the camera, with a detail that waves. */
export const probeParts: readonly DocumentPart[] = [
  declareField('terrain.detail', fields.multiply(fields.noise({ size: 6 }), 0.4), {
    unit: 'm',
    range: [-1, 1],
  }),
  feature(
    'test.probes',
    { category: 'test', description: 'Writes heights and normals into textures.' },
    ...(['height', 'normal'] as const).flatMap((name) => [
      texture(`probe.${name}`, {
        format: 'rgba32float',
        size: extent.fixed(probeSize, probeSize),
        lifetime: lifetime.frame(),
      }),
      pass.image(`probe.${name}`, {
        effect: true,
        writes: [write(`probe.${name}`, { as: 'value' })],
        uniforms: { on: f32(input('probe.on')) },
        program: {
          uses: [`terrain.${name}`],
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              let p = (vec2f(id.xy) - ${(probeSize / 2).toFixed(1)}) * ${probeStep.toFixed(3)};
              return Out(${name === 'height' ? 'vec4f(terrain_height(p) * u.on)' : 'vec4f(terrain_normal(p) * u.on, 1.0)'});
            }
          `,
        },
      }),
    ]),
  ),
]
