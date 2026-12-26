/** What the scenes of the lighting tests share: a sky with an exact formula and simple worlds. */
import {
  bilinearResolve,
  clusteredLights,
  deferredLighting,
  environmentSlots,
  frame,
  frameDebug,
  geometry,
  imageBasedLighting,
  lightingSlots,
  present,
  simpleToneMap,
  skyBackground,
  standardMaterial,
  surfaces,
  surfaceShading,
} from '../../src/features'
import {
  lookAt,
  planeMesh,
  sceneData,
  sphereMesh,
  type Camera,
  type RenderWorld,
  type Vec3,
} from '../../src/host'
import { feature, module, render, wgsl, type DocumentPart } from '../../src/index'

/** cd/m^2 */
export const skyTones = {
  zenith: [1600, 3200, 7000],
  horizon: [6500, 7600, 8800],
  ground: [900, 800, 700],
}
const vector = (values: readonly number[]) => `vec3f(${values.map((v) => v.toFixed(4)).join(', ')})`

/** A clear sky over a plain. */
export const testSky = feature(
  'test.sky',
  { category: 'sky', description: 'A smooth gradient, brighter at the horizon.' },
  module('test.skyRadiance', {
    description: 'Fills the sky.',
    fills: 'sky.radiance',
    code: wgsl`
      fn sky_radiance(direction: vec3f, roughness: f32) -> vec3f {
        let up = direction.y;
        let above = mix(${vector(skyTones.horizon)}, ${vector(skyTones.zenith)}, pow(saturate(up), 0.5));
        return mix(${vector(skyTones.ground)}, above, smoothstep(-0.02, 0.0, up));
      }
    `,
  }),
)

/** The parts of a lit frame. A later part with the same id takes the place of an earlier one. */
export const lit = (id: string, ...parts: readonly DocumentPart[]) => {
  const base: readonly DocumentPart[] = [
    sceneData({ textureSize: 4 }),
    frame(),
    environmentSlots(),
    surfaces(),
    standardMaterial(),
    geometry(),
    lightingSlots(),
    surfaceShading(),
    deferredLighting(),
    clusteredLights(),
    imageBasedLighting(),
    skyBackground(),
    bilinearResolve(),
    simpleToneMap(),
    present(),
    frameDebug(),
  ]
  const own = new Set(parts.map((part) => ('id' in part ? part.id : '')))
  return render.define(id, ...base.filter((part) => !('id' in part && own.has(part.id))), ...parts)
}

export const sun = {
  kind: 'directional',
  id: 'sun',
  direction: [-0.5, -0.6, -0.62] as Vec3,
  color: [1, 0.93, 0.82] as Vec3,
  illuminance: 9e4,
} as const
const steps = [0, 1, 2, 3, 4, 5, 6, 7, 8]
/** Rows from dielectric to metal, columns from smooth to rough. */
export const sphereWorld = (): RenderWorld => ({
  id: 'spheres',
  revision: 1,
  meshes: [
    sphereMesh('ball', { radius: 0.46, segments: 96 }),
    planeMesh('ground', { width: 400, depth: 400 }),
  ],
  textures: [],
  surfaces: [
    { id: 'ground', program: 'standard', baseColor: [0.18, 0.18, 0.18, 1], roughness: 0.9, metallic: 0 },
    ...steps.flatMap((x) =>
      [0, 1, 2, 3, 4].map((y) => ({
        id: `${x},${y}`,
        program: 'standard',
        baseColor: [0.95, 0.64, 0.4, 1] as const,
        roughness: x / 8,
        metallic: y / 4,
      })),
    ),
  ],
  instances: [
    { id: 'ground', mesh: 'ground', surface: 'ground', position: [0, -2.6, 0] },
    ...steps.flatMap((x) =>
      [0, 1, 2, 3, 4].map((y) => ({
        id: `${x},${y}`,
        mesh: 'ball',
        surface: `${x},${y}`,
        position: [x - 4, y - 2, 0] as Vec3,
      })),
    ),
  ],
  lights: [sun],
  environment: {},
})
const eye: Vec3 = [0, 0.6, 9]
export const sphereCamera: Camera = {
  position: eye,
  rotation: lookAt(eye, [0, 0, 0]),
  fov: 0.62,
  near: 0.1,
}
