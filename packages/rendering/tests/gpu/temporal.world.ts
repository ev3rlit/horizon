/** A world of things that are hard to resolve: wires, a fence, fine patterns and small highlights. */
import {
  accumulateOverTime,
  bilinearResolve,
  geometry,
  temporalResolve,
  withLevels,
} from '../../src/features'
import {
  axisRotation,
  boxMesh,
  lookAt,
  planeMesh,
  sceneData,
  sphereMesh,
  type Camera,
  type Instance,
  type RenderWorld,
  type TextureData,
  type Vec3,
} from '../../src/host'
import {
  feature,
  material,
  pass,
  read,
  texture,
  write,
  module,
  remove,
  render,
  wgsl,
  type Document,
  type DocumentPart,
  type Feature,
} from '../../src/index'
import { lit, sun, testSky } from './lighting.world'

/** Fields of different grey with thin dark lines, so that every frequency is in the picture. */
export const tiles = (id: string, edge: number): TextureData => {
  const pixels = new Uint8Array(edge * edge * 4)
  for (let y = 0; y < edge; y++)
    for (let x = 0; x < edge; x++) {
      const cell = (Math.floor(x / 16) * 7 + Math.floor(y / 16) * 13) % 5
      const line = x % 16 === 0 || y % 16 === 0
      const value = line ? 40 : 120 + cell * 26
      pixels.set([value, value * (0.86 + 0.03 * cell), value * 0.78, 255], (y * edge + x) * 4)
    }
  return { id, width: edge, height: edge, encoding: 'color', pixels }
}

const box = (id: string, position: Vec3, scale: Vec3, surface: string, turn = 0): Instance => ({
  id,
  mesh: 'box',
  surface,
  position,
  scale,
  rotation: axisRotation([0, 0, 1], turn),
})

export const hardWorld = (): RenderWorld => ({
  id: 'hard',
  revision: 1,
  meshes: [
    boxMesh('box', 1),
    planeMesh('ground', { width: 60, depth: 60 }),
    sphereMesh('ball', { radius: 0.5, segments: 48 }),
  ],
  textures: [tiles('tiles', 128)],
  surfaces: [
    {
      id: 'ground',
      program: 'tiled',
      baseColor: [0.8, 0.8, 0.8, 1],
      roughness: 0.8,
      metallic: 0,
      textures: { baseColor: 'tiles' },
    },
    { id: 'wire', program: 'standard', baseColor: [0.04, 0.04, 0.04, 1], roughness: 0.6, metallic: 0 },
    { id: 'pale', program: 'standard', baseColor: [0.75, 0.72, 0.68, 1], roughness: 0.7, metallic: 0 },
    { id: 'red', program: 'standard', baseColor: [0.75, 0.08, 0.05, 1], roughness: 0.5, metallic: 0 },
    { id: 'metal', program: 'standard', baseColor: [0.9, 0.85, 0.75, 1], roughness: 0.2, metallic: 1 },
  ],
  instances: [
    { id: 'ground', mesh: 'ground', surface: 'ground', position: [0, 0, 0] },
    // 12 mm at 8 to 14 m is a fifth of a pixel to half of one.
    ...[0, 1, 2, 3].map((i) =>
      box(`wire${i}`, [0, 2.6 + i * 0.25, -4], [16, 0.012, 0.012], 'wire', 0.02 + i * 0.015),
    ),
    ...Array.from({ length: 24 }, (_, i) =>
      box(`picket${i}`, [-5 + i * 0.16, 0.6, -2], [0.035, 1.2, 0.02], 'pale', 0.03),
    ),
    ...[-4.6, 0, 4.6].map((x, i) => box(`pole${i}`, [x, 1.8, -4], [0.1, 3.6, 0.1], 'pale')),
    { id: 'red', mesh: 'ball', surface: 'red', position: [1.4, 0.5, 0.5] },
    { id: 'metal', mesh: 'ball', surface: 'metal', position: [2.8, 0.5, -1] },
  ],
  lights: [sun],
  environment: {},
})

/** The same world a frame later, with some things elsewhere. */
export function moved(places: Readonly<Record<string, Vec3>>, frame: number): RenderWorld {
  const world = hardWorld()
  return {
    ...world,
    revision: frame + 2,
    instances: world.instances.map((item) =>
      places[item.id] ? { ...item, position: places[item.id] } : item,
    ),
  }
}

export const view = (position: Vec3 = [0, 1.7, 7], target: Vec3 = [0, 1.2, -4]): Camera => ({
  position,
  rotation: lookAt(position, target),
  fov: 0.8,
  near: 0.1,
})

export const tiled = material('tiled', {
  sets: ['opaque', 'solid'],
  modules: [
    module('tiled.surface', {
      description: 'Its texture four times per metre and tile.',
      fills: 'material.surface',
      uses: ['surface.types', 'surface.standard'],
      code: wgsl`
        fn material_surface(input: SurfaceInput) -> Surface {
          var at = input;
          at.uv = input.uv * 24.0;
          at.dx = input.dx * 24.0;
          at.dy = input.dy * 24.0;
          return surface_standard(at);
        }
      `,
    }),
  ],
})

/** The world with one of the ways to make scene.resolved: nothing but the composition differs. */
export const resolvedBy = (resolve: Feature, ...more: readonly DocumentPart[]): Document => {
  const whole = lit(
    'hard',
    testSky,
    sceneData({ textureSize: 128 }),
    tiled,
    ...(more.some((part) => 'id' in part && part.id === 'geometry')
      ? []
      : [geometry({ pixelError: 0, transition: 0, counters: false })]),
    ...more,
  )
  if (resolve.id === 'resolve.bilinear') return whole
  return render.define('hard', whole, remove('resolve.bilinear', 'feature'), resolve)
}
export const plain = (...more: readonly DocumentPart[]) => resolvedBy(bilinearResolve(), ...more)
export const temporal = (
  options: Parameters<typeof temporalResolve>[0] = {},
  ...more: readonly DocumentPart[]
) => resolvedBy(temporalResolve(options), ...more)

// ------------------------------------------------------------------ movement and signals
/** Paths of one step per frame, whose movement on screen a test can compute. */
export const redAt = (i: number): Vec3 => [-0.4 + i * 0.06, 0.5, 0.5]
export const walk = (i: number) => ({ camera: view([i * 0.05, 1.7, 7 - i * 0.1], [i * 0.05, 1.2, -4]) })
export const turn = (i: number) => ({ camera: view([0, 1.7, 7], [i * 0.2, 1.2 + i * 0.05, -4]) })

/** Metres per second by which a material moves its vertices to the right. */
export const drift = 3
const drifting = material('drifting', {
  sets: ['opaque', 'solid'],
  modules: [
    module('drifting.surface', {
      description: 'What its row says.',
      fills: 'material.surface',
      uses: ['surface.types', 'surface.standard'],
      code: 'fn material_surface(input: SurfaceInput) -> Surface { return surface_standard(input); }\n',
    }),
    module('drifting.offset', {
      description: 'Moves evenly to the right.',
      fills: 'material.offset',
      uses: ['surface.types'],
      code: wgsl`
        fn material_offset(input: VertexInput, time: f32) -> vec3f { return vec3f(${drift}.0 * time, 0.0, 0.0); }
      `,
    }),
  ],
})
/** Where the middle of the front of the drifting box is at a time, s. */
export const driftAt = (time: number): Vec3 => [-1.5 + drift * time, 0.9, 3.3]
export const driftWorld = (): RenderWorld => {
  const world = hardWorld()
  return {
    ...world,
    surfaces: [
      ...world.surfaces,
      { id: 'drifting', program: 'drifting', baseColor: [0.5, 0.5, 0.5, 1], roughness: 1, metallic: 0 },
    ],
    instances: [...world.instances, box('drifting', [-1.5, 0.9, 3], [0.6, 0.6, 0.6], 'drifting')],
  }
}

/** Shows what `temporal.motion` finds, and averages a signal of pure noise. */
export const probes = () =>
  temporal(
    {},
    drifting,
    feature(
      'test.probes',
      { category: 'debug', description: 'Movement of all pixels and the mean of noise.' },
      texture('test.moving', {
        ...{ description: 'What temporal.motion says.', format: 'rgba16float' },
        ...{ meaning: 'xy movement, UV, z 1 / previous distance, w own movement' },
      }),
      texture('test.noise', {
        ...{ description: 'Even noise.', format: 'rgba16float', meaning: '0 to 1' },
      }),
      pass.image('test.moving', {
        effect: true,
        writes: [write('test.moving', { as: 'moving' })],
        program: {
          uses: ['temporal.motion'],
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              let found = temporal_moving(vec2i(id.xy));
              return Out(vec4f(found.motion, found.before, found.own));
            }
          `,
        },
      }),
      pass.image('test.noise', {
        writes: [write('test.noise', { as: 'noise' })],
        program: {
          uses: ['temporal.phase'],
          code: wgsl`
            fn kernel(id: vec3u) -> Out {
              var v = vec3u(id.xy, temporal_phase()) * 1664525u + 1013904223u;
              v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
              v ^= v >> vec3u(16u);
              v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
              return Out(vec4f(vec3f(v >> vec3u(8u)) / 16777216.0, 1.0));
            }
          `,
        },
      }),
      ...accumulateOverTime({
        ...{ id: 'test.mean', source: 'test.noise', frames: 16, clip: 0 },
        ...{ description: 'Mean of the noise.', meaning: '0 to 1' },
      }),
      // Something has to need the mean, or it is not computed.
      texture('test.end', { description: 'A copy.', format: 'rgba16float', meaning: 'test.mean' }),
      pass.image('test.end', {
        effect: true,
        reads: [read('test.mean', { as: 'source' })],
        writes: [write('test.end', { as: 'end' })],
        program: wgsl`
          fn kernel(id: vec3u) -> Out { return Out(textureLoad(source, vec2i(id.xy), 0)); }
        `,
      }),
    ),
  )
/** Says that the left half of the picture is covered by something without motion vectors. */
export const veil = feature(
  'test.veil',
  { category: 'debug', description: 'Marks a half of the picture.' },
  pass.image('test.veil', {
    writes: [write('scene.reactive', { as: 'reactive' })],
    program: wgsl`
      fn kernel(id: vec3u) -> Out {
        return Out(vec4f(select(0.0, 1.0, id.x < u32(u.target_size.x) / 2u)));
      }
    `,
  }),
)

// ------------------------------------------------------------------ levels of detail
const coarse = withLevels(sphereMesh('ball', { radius: 1, segments: 48 }), { levels: 1, ratio: 0.02 })
export const levelWorld = (): RenderWorld => ({
  ...hardWorld(),
  id: 'levels',
  meshes: [planeMesh('ground', { width: 60, depth: 60 }), coarse],
  instances: [
    { id: 'ground', mesh: 'ground', surface: 'ground', position: [0, 0, 0] },
    { id: 'ball', mesh: 'ball', surface: 'pale', position: [0, 1.2, 0] },
  ],
})
export const levelView = (distance: number) => view([0, 1.7, distance], [0, 1.2, 0])
export const levels = (resolve: 'plain' | 'temporal', transition: number) => {
  const look = geometry({ pixelError: 7, transition, counters: false })
  return resolve === 'plain' ? plain(look) : temporal({}, look)
}
