/** A row of things from near to far with small lights behind them, for the effects of the camera. */
import {
  boxMesh,
  lookAt,
  planeMesh,
  sceneData,
  sphereMesh,
  type Camera,
  type Instance,
  type RenderWorld,
  type Vec3,
} from '../../src/host'
import { geometry, standardMaterial, temporalResolve } from '../../src/features'
import { remove, render, type Document, type DocumentPart } from '../../src/index'
import { lit, sun, testSky } from './lighting.world'
import { tiled, tiles } from './temporal.world'

const lamps: readonly Instance[] = Array.from({ length: 24 }, (_, i) => ({
  id: `lamp${i}`,
  mesh: 'ball',
  surface: `lamp${i % 3}`,
  position: [-9 + (i % 12) * 1.6, 1.4 + Math.floor(i / 12) * 1.5 + ((i * 7) % 5) * 0.15, -16] as Vec3,
  scale: [0.12, 0.12, 0.12] as Vec3,
}))
export const rowWorld = (ball: Vec3 = [0.55, 0.5, 0], light = 6e5): RenderWorld => ({
  id: 'row',
  revision: 1 + Math.round((ball[0] + 50) * 1e4),
  meshes: [
    boxMesh('box', 1),
    planeMesh('ground', { width: 60, depth: 60 }),
    sphereMesh('ball', { radius: 0.5, segments: 48 }),
  ],
  textures: [tiles('tiles', 128)],
  surfaces: [
    {
      ...{ id: 'ground', program: 'tiled', baseColor: [0.8, 0.8, 0.8, 1], roughness: 0.8, metallic: 0 },
      textures: { baseColor: 'tiles' },
    },
    { id: 'pale', program: 'standard', baseColor: [0.75, 0.72, 0.68, 1], roughness: 0.7, metallic: 0 },
    { id: 'dark', program: 'standard', baseColor: [0.05, 0.06, 0.09, 1], roughness: 0.8, metallic: 0 },
    { id: 'red', program: 'standard', baseColor: [0.75, 0.08, 0.05, 1], roughness: 0.5, metallic: 0 },
    { id: 'blue', program: 'standard', baseColor: [0.05, 0.2, 0.7, 1], roughness: 0.5, metallic: 0 },
    ...[
      [1, 0.75, 0.4],
      [1, 0.95, 0.9],
      [0.5, 0.75, 1],
    ].map((color, i) => ({
      ...{ id: `lamp${i}`, program: 'glowing', baseColor: [0, 0, 0, 1] as const },
      ...{ roughness: 1, metallic: 0, emissive: color.map((v) => v * light) as unknown as Vec3 },
    })),
  ],
  instances: [
    { id: 'ground', mesh: 'ground', surface: 'ground', position: [0, 0, 0] },
    { id: 'wall', mesh: 'box', surface: 'dark', position: [0, 3, -17], scale: [40, 9, 0.5] },
    // In focus, with a fine edge against what is far behind.
    { id: 'red', mesh: 'ball', surface: 'red', position: ball },
    ...[0, 1, 2, 3, 4].map((i) => ({
      ...{ id: `rod${i}`, mesh: 'box', surface: 'pale' },
      ...{ position: [-0.9 + i * 0.16, 0.6, 0] as Vec3, scale: [0.02, 1.2, 0.02] as Vec3 },
    })),
    { id: 'far', mesh: 'ball', surface: 'blue', position: [2.6, 0.5, -5] },
    { id: 'post', mesh: 'box', surface: 'pale', position: [-2.4, 1, -6], scale: [0.3, 2, 0.3] },
    // Close to the lens.
    {
      ...{ id: 'near', mesh: 'box', surface: 'blue', position: [-0.42, 0.9, 4.2] as Vec3 },
      scale: [0.1, 0.5, 0.05],
    },
    ...lamps,
  ],
  lights: [{ ...sun, illuminance: 2e4 }],
  environment: {},
})
const eye: Vec3 = [0, 0.95, 6.5]
/** 85 mm at f/0.7 on full frame, focused on the red ball. */
export const portrait: Camera = {
  position: eye,
  rotation: lookAt(eye, [0, 0.75, 0]),
  fov: 2 * Math.atan(12 / 85),
  near: 0.05,
  aperture: 0.7,
  shutter: 1 / 8000,
  iso: 100,
  focus: 6.5,
}

export const photograph = (...effects: readonly DocumentPart[]): Document =>
  render.define(
    'photograph',
    lit(
      'photograph',
      testSky,
      sceneData({ textureSize: 128 }),
      tiled,
      standardMaterial('glowing', { emissive: true }),
      geometry({ pixelError: 0, transition: 0, counters: false }),
    ),
    remove('resolve.bilinear', 'feature'),
    temporalResolve(),
    ...effects,
  )
