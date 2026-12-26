/** What the water tests draw. An experiment is made in the page from plain settings. */
import {
  bilinearResolve,
  declareField,
  declareWaves,
  deferredLighting,
  environmentSlots,
  fieldHost,
  frame,
  geometry,
  gerstnerWaves,
  lightingSlots,
  present,
  skyBackground,
  spectralWaves,
  standardMaterial,
  surfaces,
  surfaceShading,
  terrainSlots,
  toneMapping,
  waterBodies,
  waterCaustics,
  waterHost,
  waterMesh,
  waterMirror,
  waterShading,
  waterSlots,
  windSea,
  type WaveDeclaration,
} from '../../src/features'
import {
  boxMesh,
  lookAt,
  sceneData,
  sceneHost,
  type Camera,
  type RenderWorld,
  type Vec3,
} from '../../src/host'
import {
  extent,
  feature,
  module,
  pass,
  read,
  render,
  texture,
  wgsl,
  write,
  type DocumentPart,
} from '../../src/index'
import type { Experiment } from './water.entry'

export type Settings = Readonly<Record<string, number | string | boolean>>
const degree = Math.PI / 180

const sea = { systems: [windSea({ wind: [9, 3], fetch: 5e4 })], seed: 4 }
const spectral = { count: 3, resolution: 64, largest: null, smallest: 6 }
/** The waves of the tests, which the CPU evaluates as well. */
export const waves = {
  spectral: { ...declareWaves(sea), kind: 'spectral', ...spectral } as WaveDeclaration,
  trains: { ...declareWaves(sea), kind: 'trains', count: 20 } as WaveDeclaration,
}
const source = (kind: string) =>
  kind === 'trains' ? gerstnerWaves({ ...sea, count: 20 }) : spectralWaves({ ...sea, spectral })

/** A sky of the same luminance everywhere, cd/m^2. */
const evenSky = (luminance: number) =>
  feature(
    'test.sky',
    { category: 'sky', description: 'The same light from everywhere.' },
    module('test.sky', {
      description: 'Radiance.',
      fills: 'sky.radiance',
      code: `fn sky_radiance(direction: vec3f, roughness: f32) -> vec3f { return vec3f(${luminance.toFixed(3)}); }\n`,
    }),
    module('test.skyLight', {
      description: 'Irradiance.',
      fills: 'sky.irradiance',
      code: `fn sky_irradiance(normal: vec3f) -> vec3f { return vec3f(${(luminance * Math.PI).toFixed(3)}); }\n`,
    }),
  )
/** Ground at a height, for the slot only. */
const ground = (height: number) =>
  declareField('terrain.height', height, { range: [-1e4, 1e4], unit: 'm' })

const camera = (position: Vec3, azimuth: number, pitch: number, fov = 60): Camera => ({
  position,
  rotation: lookAt(position, [
    position[0] + Math.cos(pitch * degree) * Math.cos(azimuth * degree),
    position[1] + Math.sin(pitch * degree),
    position[2] + Math.cos(pitch * degree) * Math.sin(azimuth * degree),
  ]),
  fov: fov * degree,
  near: 0.1,
})
const world = (change: Partial<RenderWorld> = {}, sun?: readonly [number, number]): RenderWorld => ({
  ...{
    id: 'water',
    revision: 1,
    meshes: [boxMesh('box', 1)],
    textures: [],
    surfaces: [],
    instances: [],
  },
  environment: {},
  lights: sun
    ? [
        {
          ...{ kind: 'directional', id: 'sun', color: [1, 1, 1], illuminance: sun[1] },
          direction: [-Math.cos(sun[0] * degree), -Math.sin(sun[0] * degree), 0],
        },
      ]
    : [],
  ...change,
})
const documentOf = (id: string, ...parts: readonly DocumentPart[]) =>
  render.define(
    id,
    sceneData({ textureSize: 4 }),
    frame(),
    environmentSlots(),
    surfaces(),
    standardMaterial('black'),
    standardMaterial('glowing', { emissive: true }),
    geometry(),
    lightingSlots(),
    surfaceShading(),
    deferredLighting(),
    skyBackground(),
    terrainSlots(),
    waterSlots(),
    bilinearResolve(),
    toneMapping(),
    present(),
    ...parts,
  )
const last = (count: number, ...ids: readonly string[]) => ({
  frames: count,
  take: (i: number) => (i === count - 1 ? ids : []),
})
const probe = (
  id: string,
  size: readonly [number, number],
  uses: readonly string[],
  code: string,
  reads: Parameters<typeof pass.image>[1]['reads'] = [],
) =>
  feature(
    id,
    { category: 'debug', description: 'Numbers for a test.' },
    texture(id, { format: 'rgba32float', size: extent.fixed(...size) }),
    pass.image(id, {
      effect: true,
      reads,
      writes: [write(id, { as: 'found' })],
      program: { uses, code },
    }),
  )

/** Places of `surface` relative to the camera, m. */
export const surfaceGrid = { width: 24, height: 24, step: 2.7 } as const
const surfaceProbe = probe(
  'test.surface',
  [surfaceGrid.width, surfaceGrid.height],
  ['water.surface'],
  wgsl`
    fn kernel(id: vec3u) -> Out {
      return Out(water_surface((vec2f(id.xy) - 12.0) * ${surfaceGrid.step}));
    }
  `,
)
/** Where the drawn surface lies in each pixel, relative to the camera. */
const placeProbe = feature(
  'test.place',
  { category: 'debug', description: 'Numbers for a test.' },
  texture('test.place', { format: 'rgba32float' }),
  pass.image('test.place', {
    effect: true,
    reads: [read('water.depth', { as: 'surface' })],
    writes: [write('test.place', { as: 'found' })],
    program: {
      uses: ['frame.position'],
      code: wgsl`
        fn kernel(id: vec3u) -> Out {
          let d = textureLoad(surface, id.xy, 0);
          let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
          if (d <= 0.0) { return Out(vec4f(0.0)); }
          return Out(vec4f(frame_position(uv, d), 1.0));
        }
      `,
    },
  }),
)
/** Sums over all directions of the eye: x light of the sun that comes back, y cosines. */
export const glitterGrid = 256
const glitterProbe = probe(
  'test.glitter',
  [4, 1],
  ['water.optics'],
  wgsl`
    fn kernel(id: vec3u) -> Out {
      let variance = array<f32, 4>(0.002, 0.01, 0.03, 0.06)[id.x];
      let l = normalize(vec3f(0.5, 1.0, 0.2));
      var sum = vec2f(0.0);
      for (var j = 0; j < ${glitterGrid}; j++) {
        let c = (f32(j) + 0.5) / ${glitterGrid}.0;
        for (var i = 0; i < ${2 * glitterGrid}; i++) {
          let a = 6.28318531 * (f32(i) + 0.5) / ${2 * glitterGrid}.0;
          let v = vec3f(sqrt(1.0 - c * c) * cos(a), c, sqrt(1.0 - c * c) * sin(a));
          sum += vec2f(water_glitter(vec2f(0.0), variance, l, v, 0.0047), 1.0) * c;
        }
      }
      return Out(vec4f(sum * 6.28318531 / ${2 * glitterGrid ** 2}.0, water_fresnel(l.y, 1.333), 1.0));
    }
  `,
)
/** Slopes and their lost variance, averaged over many places, for pixels of rising width. */
const varianceProbe = probe(
  'test.variance',
  [8, 1],
  ['waves.detail', 'waves.types'],
  wgsl`
    fn kernel(id: vec3u) -> Out {
      let width = 0.02 * pow(4.0, f32(id.x));
      var sum = vec3f(0.0);
      for (var i = 0; i < 4096; i++) {
        let q = fract(vec2f(0.7548777, 0.5698403) * f32(i)) * 1000.0 - 500.0;
        let wave = waves_detail(q, vec2f(width, 0.0), vec2f(0.0, width), 1.0, 1e9);
        sum += vec3f(dot(wave.gradient, wave.gradient), wave.variance, wave.foam) / 4096.0;
      }
      return Out(vec4f(sum, width));
    }
  `,
)

export const experiments: Readonly<Record<string, (settings: Settings) => Experiment>> = {
  /** The squares of the cascades, and the surface at known places. */
  numbers: ({ kind = 'spectral', time = 100, x = 0, flow = 0 }) => ({
    document: documentOf(
      'water.numbers',
      source(String(kind)),
      waterMesh(),
      waterBodies({ range: [0, 0] }, { level: 0, ...(flow && { flow: [Number(flow), 0] }) }),
      surfaceProbe,
      varianceProbe,
    ),
    modules: [sceneHost(), fieldHost(), waterHost()],
    size: [64, 64],
    time: () => Number(time),
    at: () => ({ world: world(), camera: camera([Number(x), 5, 40], 0, -30) }),
    ...last(
      2,
      ...['test.surface', 'test.variance'],
      ...(kind === 'spectral'
        ? ['waves.displacement@0', 'waves.displacement@1', 'waves.displacement@2']
        : []),
    ),
  }),
  /** The mesh from a height, in two frames between which only the camera moves. */
  mesh: ({ height = 9, pitch = -20, kind = 'spectral', step = 0.83 }) => ({
    document: documentOf(
      'water.mesh',
      source(String(kind)),
      waterMesh({ planetRadius: 0, spacing: 0.25 }),
      waterBodies({ range: [0, 0] }, { level: 0 }),
      placeProbe,
    ),
    modules: [sceneHost(), fieldHost(), waterHost()],
    size: [640, 360],
    time: () => 50,
    at: (i) => ({
      world: world(),
      camera: camera([1000.3 + i * Number(step), Number(height), -700 + i * 0.31], 30, Number(pitch)),
    }),
    frames: 3,
    take: (i) => (i ? ['test.place'] : []),
  }),
  /** Still or moving water under a sky of luminance 1000 with nothing below it. */
  furnace: ({ absorb = 0, scatter = 0.1, waved = false, pitch = -45 }) => ({
    document: documentOf(
      'water.furnace',
      evenSky(1000),
      ...(waved ? [source('spectral')] : []),
      waterMesh(),
      waterBodies({ range: [0, 0] }, { level: 0 }),
      waterShading({
        absorption: [Number(absorb), Number(absorb), Number(absorb)],
        scattering: [Number(scatter), Number(scatter), Number(scatter)],
        forward: 0,
      }),
    ),
    modules: [sceneHost(), fieldHost(), waterHost()],
    size: [96, 96],
    time: () => 20,
    at: () => ({ world: world(), camera: camera([0, 6, 0], 0, Number(pitch), 40) }),
    ...last(3, 'scene.color'),
  }),
  /** Glowing red posts in front of water over a black bed. */
  posts: ({ mirror = false }) => ({
    document: documentOf(
      'water.posts',
      evenSky(1),
      source('spectral'),
      waterMesh(),
      waterBodies({ range: [0, 0] }, { level: 0 }),
      ground(-2),
      waterShading({ absorption: [0.01, 0.01, 0.01], scattering: [0, 0, 0] }),
      ...(mirror ? [waterMirror()] : []),
    ),
    modules: [sceneHost(), fieldHost(), waterHost()],
    size: [480, 270],
    time: () => 20,
    at: () => ({
      world: world({
        surfaces: [
          { id: 'red', program: 'glowing', baseColor: [0, 0, 0, 1], emissive: [1000, 0, 0] },
          { id: 'black', program: 'black', baseColor: [0, 0, 0, 1] },
        ],
        instances: [
          { id: 'bed', mesh: 'box', surface: 'black', position: [0, -2.5, 0], scale: [200, 1, 200] },
          ...[-3, -1, 1, 3].map((z) => ({
            ...{ id: `post ${z}`, mesh: 'box', surface: 'red' },
            // They hang above the water, so none of them is behind it.
            ...{ position: [7, 3.2, z] as Vec3, scale: [0.3, 3.4, 0.3] as Vec3 },
          })),
        ],
      }),
      camera: camera([0, 3.5, 0], 0, -18),
    }),
    ...last(3, 'scene.color', 'water.depth', 'scene.depth'),
  }),
  /** Light that waves gather on a level bed. */
  caustics: ({ depth = 2, width = 32 }) => ({
    document: documentOf(
      'water.caustics',
      source('spectral'),
      waterMesh(),
      waterBodies({ range: [0, 0] }, { level: 0 }),
      ground(-Number(depth)),
      waterShading(),
      waterCaustics({ size: Number(width), resolution: 512 }),
    ),
    modules: [sceneHost(), fieldHost(), waterHost()],
    size: [64, 64],
    time: () => 20,
    at: () => ({ world: world({}, [60, 1e5]), camera: camera([0, 3, 0], 0, -30) }),
    ...last(2, 'water.caustics'),
  }),
  glitter: () => ({
    document: documentOf('water.glitter', waterShading(), waterMesh(), glitterProbe),
    modules: [sceneHost(), fieldHost(), waterHost()],
    size: [32, 32],
    at: () => ({ world: world({}, [60, 1e5]), camera: camera([0, 3, 0], 0, -30) }),
    ...last(1, 'test.glitter'),
  }),
}
