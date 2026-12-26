/** Worlds and documents for the tests of the geometry feature. */
import {
  bilinearResolve,
  frame,
  frameDebug,
  geometry,
  present,
  simpleToneMap,
  surfaces,
} from '../../src/features'
import { withLevels } from '../../src/features/geometry/simplify'
import {
  axisRotation,
  boxMesh,
  lookAt,
  planeMesh,
  sceneData,
  type Camera,
  type Instance,
  type RenderWorld,
  type Surface,
  type Vec3,
} from '../../src/host'
import {
  feature,
  input,
  material,
  module,
  pass,
  read,
  render,
  vec3f,
  wgsl,
  write,
  type Document,
} from '../../src/index'
import { rockMesh } from '../rock-mesh'

/** Numbers in [0, 1) that are the same in every run. */
export function randomNumbers(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rocks = [3, 7, 12].map((seed) => ({
  ...withLevels(rockMesh(`rock${seed}`, { seed, detail: 4 }), { levels: 4 }),
  impostor: true,
}))
/** A field of rocks between walls that hide most of it. */
export function rockField(count: number, change: Partial<RenderWorld> = {}): RenderWorld {
  const next = randomNumbers(5)
  const half = Math.sqrt(Math.max(count, 1)) * 0.75
  const instances: Instance[] = Array.from({ length: count }, (_, i) => {
    const size = 0.3 + 1.2 * next() ** 4
    return {
      id: `rock${i}`,
      mesh: rocks[i % rocks.length].id,
      surface: `stone${i % 5}`,
      position: [(next() * 2 - 1) * half, size * 0.2, (next() * 2 - 1) * half],
      rotation: axisRotation([next() - 0.5, next() - 0.5, next() - 0.5], next() * 6.28),
      scale: size,
    }
  })
  const walls: Instance[] = Array.from({ length: Math.ceil(count / 700) }, (_, i) => ({
    id: `wall${i}`,
    mesh: 'wall',
    surface: 'wall',
    position: [(next() * 2 - 1) * half, 2, (next() * 2 - 1) * half],
    rotation: axisRotation([0, 1, 0], next() * 6.28),
  }))
  return {
    id: 'rocks',
    revision: 1,
    meshes: [
      ...rocks,
      boxMesh('wall', [14, 5, 0.6]),
      planeMesh('ground', { width: half * 2.4, depth: half * 2.4 }),
    ],
    textures: [],
    surfaces: [
      ...Array.from({ length: 5 }, (_, i): Surface => ({
        id: `stone${i}`,
        program: i === 4 ? 'lichen' : 'stone',
        baseColor: [0.3 + i * 0.05, 0.29 + i * 0.04, 0.26 + i * 0.03, 1],
        metallic: 0,
        roughness: 0.9,
      })),
      { id: 'wall', program: 'stone', baseColor: [0.42, 0.33, 0.27, 1], metallic: 0, roughness: 0.8 },
      { id: 'ground', program: 'stone', baseColor: [0.2, 0.19, 0.15, 1], metallic: 0, roughness: 1 },
      {
        id: 'lamp',
        program: 'lamp',
        baseColor: [0.1, 0.1, 0.1, 1],
        metallic: 0,
        emissive: [30000, 14000, 4000],
      },
    ],
    instances: [
      { id: 'ground', mesh: 'ground', surface: 'ground', position: [0, 0, 0] },
      ...walls,
      ...instances,
    ],
    lights: [
      {
        kind: 'directional',
        id: 'sun',
        direction: [-0.5, -0.6, -0.45],
        color: [1, 0.93, 0.82],
        illuminance: 1e5,
      },
    ],
    environment: {},
    ...change,
  }
}
export const eye = (position: Vec3, target: Vec3, change: Partial<Camera> = {}): Camera => ({
  position,
  rotation: lookAt(position, target),
  fov: 1,
  near: 0.1,
  ...change,
})

/** Sunlight and an even sky, so that a picture shows shapes without the lighting feature. */
const shade = feature(
  'test.shade',
  { category: 'lighting', description: 'Lights the G-buffer with the sun and an even sky.' },
  pass.image('test.shade', {
    reads: [
      read('scene.depth', { as: 'depth' }),
      read('scene.color', { as: 'glow', stage: 'emissive', optional: true }),
    ],
    writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
    uniforms: {
      sun_direction: vec3f(input('sun.direction')),
      sun_illuminance: vec3f(input('sun.illuminance'), 'lx'),
    },
    program: {
      uses: ['gbuffer.surface'],
      code: wgsl`
        fn kernel(id: vec3u) -> Out {
          let texel = vec2i(id.xy);
          let up = f32(id.y) / f32(u.target_size.y);
          if (textureLoad(depth, texel, 0) == 0.0) {
            return Out(vec4f(mix(vec3f(3000.0, 5200.0, 9000.0), vec3f(9000.0, 10000.0, 11000.0), up), 1.0));
          }
          let surface = gbuffer_load(texel);
          let sun = u.sun_illuminance * max(dot(surface.normal, u.sun_direction), 0.0) / 3.14159265;
          let sky = vec3f(5000.0, 6000.0, 8000.0) * (0.5 + 0.5 * surface.normal.y);
          var glow_here = vec3f(0.0);
          if (has_glow) { glow_here = textureLoad(glow, texel, 0).rgb; }
          return Out(vec4f(surface.albedo * (sun + sky) + glow_here, 1.0));
        }
      `,
    },
  }),
)
const paint = (id: string, sets: readonly string[], change: string) =>
  material(id, {
    sets,
    modules: [
      module(`${id}.surface`, {
        description: 'A plain surface for tests.',
        fills: 'material.surface',
        uses: ['surface.types', 'surface.standard'],
        code: wgsl`
          fn material_surface(input: SurfaceInput) -> Surface {
            var surface = surface_standard(input);
            ${change}
            return surface;
          }
        `,
      }),
    ],
  })

/** The world drawn by the geometry feature with these options. */
export const drawn = (
  options: Parameters<typeof geometry>[0] = {},
  ...more: Parameters<typeof render.define>[1][]
): Document =>
  render.define(
    'geometry',
    sceneData({ textureSize: 64 }),
    frame(),
    surfaces(),
    geometry(options),
    shade,
    bilinearResolve(),
    simpleToneMap({ white: 8 }),
    present(),
    frameDebug(),
    paint('stone', ['opaque', 'solid'], ''),
    paint(
      'lichen',
      ['opaque', 'masked'],
      'surface.albedo *= vec3f(0.8, 1.1, 0.6); surface.alpha = fract((input.uv.x + input.uv.y) * 6.0) + 0.2;',
    ),
    paint('lamp', ['opaque', 'solid', 'emissive'], ''),
    ...more,
  )

/** The same document with other data in it. */
const changed = (document: Document, change: (key: string, value: unknown) => unknown): Document =>
  JSON.parse(JSON.stringify(document, (key, value: unknown) => change(key, value))) as Document
/** Without any culling: every plane lets everything through. */
export const unculled = (document: Document): Document =>
  changed(document, (key, value) =>
    key === 'planes'
      ? { ...(value as object), value: Array.from({ length: 24 }, (_, i) => (i % 4 === 3 ? 1 : 0)) }
      : value,
  )
/** As it is built for a device without compute, whatever device draws it. */
export const onHost = (document: Document): Document => ({
  ...document,
  features: document.features.map((item) =>
    item.id === 'geometry'
      ? { ...item, implementations: item.implementations.filter(({ id }) => id === 'host') }
      : item,
  ),
})
/** The same document with rocks that circle at 0.24 m, for which culling has to leave room. */
export const swaying = (document: Document): Document => ({
  ...document,
  materials: document.materials.map((item) => ({
    ...item,
    modules: [
      ...item.modules,
      module(`${item.id}.offset`, {
        description: 'Circles with time.',
        fills: 'material.offset',
        uses: ['surface.types'],
        code: wgsl`
          fn material_offset(input: VertexInput, time: f32) -> vec3f {
            let angle = time * 40.0 + f32(input.instance);
            return vec3f(sin(angle), 0.0, cos(angle)) * 0.24;
          }
        `,
      }),
    ],
  })),
})
