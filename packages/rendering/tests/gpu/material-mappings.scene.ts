/** One small texture of round studs laid over planes and a sphere by every mapping, to look at. */
import {
  bilinearResolve,
  clusteredLights,
  deferredLighting,
  environmentSlots,
  frame,
  geometry,
  lightingSlots,
  present,
  simpleToneMap,
  surfaces,
  surfaceShading,
} from '../../src/features'
import {
  boxMesh,
  lookAt,
  planeMesh,
  sceneData,
  sceneHost,
  type RenderScene,
  type TextureData,
  type Vec3,
} from '../../src/host'
import { render } from '../../src/index'
import { defineMaterial, mapping, surface, type Mapping } from '../../src/features/material'

const side = 512
const repeat = 0.5
const depth = 0.05
/** Studs at random places. The texture tiles, and one stud is red to give the repetition away. */
const studs = Array.from({ length: 22 }, (_, i) => {
  const random = (k: number) => (Math.abs(Math.sin(i * 127.1 + k * 311.7) * 43758.5453) % 1) * 1
  return { u: random(1), v: random(2), radius: 0.06 + 0.06 * random(3), top: 0.5 + 0.5 * random(4) }
})
const wrap = (d: number) => d - Math.round(d)
const stud = (u: number, v: number) => {
  let [level, which] = [0, -1]
  studs.forEach(({ u: cu, v: cv, radius, top }, i) => {
    const r = Math.hypot(wrap(u - cu), wrap(v - cv)) / radius
    const h = r < 1 ? top * Math.min(1, (1 - r) * 3) : 0
    if (h > level) [level, which] = [h, i]
  })
  return { level, which }
}
const image = (id: string, encoding: 'color' | 'data', f: (u: number, v: number) => readonly number[]) =>
  ({
    id,
    width: side,
    height: side,
    encoding,
    pixels: Uint8Array.from(
      Array.from({ length: side * side }, (_, i) =>
        f(((i % side) + 0.5) / side, (Math.floor(i / side) + 0.5) / side),
      ).flatMap((texel) => [...texel, 1].map((value) => Math.round(255 * value))),
    ),
  }) satisfies TextureData
const textures = [
  image('color', 'color', (u, v) => {
    const { which } = stud(u, v)
    return which < 0 ? [0.3, 0.32, 0.36] : which === 0 ? [0.75, 0.2, 0.15] : [0.72, 0.7, 0.66]
  }),
  image('height', 'data', (u, v) => [0, 1, 2].map(() => stud(u, v).level)),
  image('normal', 'data', (u, v) => {
    const e = 1 / side
    const k = depth / repeat / (2 * e)
    const x = (stud(u - e, v).level - stud(u + e, v).level) * k
    const y = (stud(u, v + e).level - stud(u, v - e).level) * k
    const long = Math.hypot(x, y, 1)
    return [0.5 + (0.5 * x) / long, 0.5 + (0.5 * y) / long, 0.5 + 0.5 / long]
  }),
]
const planar = mapping.planar({ size: repeat })
const mappings: Readonly<Record<string, Mapping>> = {
  repeated: planar,
  stochastic: mapping.stochastic(planar, { patches: 2, turning: 1 }),
  parallax: mapping.parallax(planar, { depth }),
  triplanar: mapping.triplanar({ size: repeat }),
}
const names = Object.keys(mappings)
const eye: Vec3 = [0, 2.6, 6.2]
export default {
  document: render.define(
    'material.mappings',
    sceneData({ textureSize: side }),
    frame(),
    environmentSlots(),
    surfaces(),
    geometry(),
    lightingSlots(),
    surfaceShading(),
    deferredLighting(),
    clusteredLights(),
    bilinearResolve(),
    simpleToneMap(),
    present(),
    ...names.map((name) => defineMaterial(name, surface.standard({ mapping: mappings[name], depth }))),
  ),
  world: {
    id: 'mappings',
    revision: 1,
    meshes: [planeMesh('plane', { width: 1.9, depth: 3 }), boxMesh('box', [1.1, 1.1, 1.1])],
    textures,
    surfaces: names.map((name) => ({
      id: name,
      program: name,
      metallic: 0,
      roughness: 0.55,
      textures: { baseColor: 'color', normal: 'normal', height: 'height' },
    })),
    instances: names.map((name, i) => ({
      id: name,
      mesh: name === 'triplanar' ? 'box' : 'plane',
      surface: name,
      position: [(i - 1.5) * 2, name === 'triplanar' ? 0.6 : 0, 0] as Vec3,
      ...(name === 'triplanar' && { rotation: [0, 0.35, 0, 0.937] as const }),
    })),
    lights: [
      {
        kind: 'directional',
        id: 'sun',
        direction: [0.7, -0.5, -0.2],
        color: [1, 0.97, 0.92],
        illuminance: 6e4,
      },
      {
        kind: 'directional',
        id: 'fill',
        direction: [-0.4, -0.6, -0.7],
        color: [0.7, 0.8, 1],
        illuminance: 1.5e4,
      },
    ],
    environment: {},
  },
  camera: {
    position: eye,
    rotation: lookAt(eye, [0, 0.1, 0]),
    fov: 0.52,
    near: 0.1,
    aperture: 11,
    shutter: 1 / 125,
    iso: 100,
  },
  size: [1920, 800],
  modules: [sceneHost()],
} satisfies RenderScene
