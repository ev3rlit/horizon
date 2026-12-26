/** A small world that uses every kind of pass, policy and lifetime of the foundation once. It is
 * also a scene for `tools/render.ts`: `inspect graph --scene tests/gpu/foundation.scene.ts`. */
import {
  bilinearResolve,
  frame,
  frameDebug,
  gbufferWrites,
  present,
  simpleToneMap,
} from '../../src/features'
import {
  axisRotation,
  boxMesh,
  lookAt,
  planeMesh,
  sceneData,
  sceneHost,
  sphereMesh,
  type Camera,
  type HostModule,
  type RenderScene,
  type RenderWorld,
  type Vec3,
} from '../../src/host'
import {
  cycle,
  extent,
  f32,
  feature,
  input,
  lever,
  lifetime,
  material,
  module,
  pass,
  read,
  render,
  sampler,
  slot,
  texture,
  update,
  vec3f,
  wgsl,
  write,
} from '../../src/index'

export const constants = {
  size: [640, 360] as const,
  sun: { direction: [-0.4, -1, -0.55] as Vec3, color: [1, 0.95, 0.85] as Vec3, illuminance: 1e5 },
  /** cd/m^2 of the sky at a time in seconds, and its colour. */
  sky: (t: number) => 4000 + 1000 * Math.sin(3 * t),
  skyColor: [0.55, 0.75, 1] as Vec3,
  /** 1/m */
  haze: 0.02,
  skyRate: 8,
  skyParts: 4,
}

const geometry = feature(
  'test.geometry',
  { category: 'geometry', description: 'Draws the world into the G-buffer.' },
  slot('material.surface', {
    description: 'Colour of a surface at a place of its mesh.',
    signature: 'fn material_surface(p: vec3f, base: vec3f) -> vec3f',
    fallback: 'return base;',
  }),
  pass.raster('test.geometry', {
    materials: 'opaque',
    reads: [read('scene.surfaces', { as: 'surfaces' }), read('scene.instances', { as: 'instances' })],
    writes: gbufferWrites(),
    depth: { resource: 'scene.depth', stage: 'opaque', clear: 0 },
    vertices: [
      {
        buffer: 'scene.vertices',
        attributes: [
          { location: 0, field: 'position' },
          { location: 1, field: 'normal' },
        ],
      },
    ],
    indices: 'scene.indices',
    draw: { kind: 'indirect', args: 'scene.draws', count: input('scene.draws.count') },
    program: {
      uses: [
        'scene.transforms',
        'scene.batching',
        'scene.directions',
        'gbuffer.codec',
        'material.surface',
      ],
      code: wgsl`
        struct Vertex {
          @builtin(position) position: vec4f,
          @location(0) local: vec3f,
          @location(1) normal: vec3f,
          @location(2) now: vec3f,
          @location(3) before: vec3f,
          @location(4) @interpolate(flat) surface: u32,
        }
        @vertex
        fn vertex(
          @location(0) p: vec3f,
          @location(1) n: u32,
          @builtin(instance_index) i: u32,
        ) -> Vertex {
          let id = scene_member(draw.index, i);
          let place = vec4f(scene_position(id, p), 1.0);
          let earlier = vec4f(scene_previous_position(id, p), 1.0);
          return Vertex(
            view.viewProjection * place,
            p,
            scene_normal(id, scene_direction(n)),
            (view.stableViewProjection * place).xyw,
            (view.previousViewProjection * earlier).xyw,
            instances[id].surface,
          );
        }
        @fragment
        fn fragment(in: Vertex) -> Out {
          let surface = surfaces[in.surface];
          let moved = (in.now.xy / in.now.z - in.before.xy / in.before.z) * vec2f(0.5, -0.5);
          return Out(
            vec4f(material_surface(in.local, surface.baseColor.rgb), 1.0),
            gbuffer_pack_normal(normalize(in.normal), surface.roughness, surface.metallic),
            gbuffer_pack_material(MODEL_STANDARD, 0.0, 0.0, 0.0),
            vec4f(moved, 0.0, 0.0),
          );
        }
      `,
    },
  }),
)

const kernel = (body: string) => wgsl`
  fn kernel(id: vec3u) -> Out {
    let texel = vec2i(id.xy);
    ${body}
  }
`
const skySize = extent.fixed(64, 16)
/** Light of the sky, made 8 times per second over four frames and blended in between. */
const sky = feature(
  'test.sky',
  { category: 'lighting', description: 'A sky that changes slowly.' },
  slot('sky.radiance', {
    description: 'Luminance of the sky.',
    signature: 'fn sky_radiance(direction: vec3f, roughness: f32) -> vec3f',
    fallback: 'return vec3f(1000.0);',
    unit: 'cd/m^2',
  }),
  texture('test.skyRaw', { format: 'rgba16float', size: skySize }),
  texture('test.sky', { format: 'rgba16float', size: skySize }),
  cycle('test.sky', {
    update: update.frequency(constants.skyRate),
    parts: constants.skyParts,
    interpolate: true,
  }),
  pass.image('test.skyMake', {
    cycle: 'test.sky',
    writes: [write('test.skyRaw', { as: 'color' })],
    uniforms: { seconds: f32(input('time.seconds'), 's') },
    program: kernel('return Out(vec4f(vec3f(4.0 + sin(3.0 * u.seconds)), u.seconds));'),
  }),
  pass.image('test.skyScale', {
    cycle: 'test.sky',
    reads: [read('test.skyRaw', { as: 'raw' })],
    writes: [write('test.sky', { as: 'color' })],
    program: kernel('return Out(textureLoad(raw, texel, 0) * vec4f(vec3f(1000.0), 1.0));'),
  }),
  module('test.skyLookup', {
    description: 'Reads the sky that is shown now.',
    reads: [read('test.sky', { as: 'sky', blend: true })],
    code: wgsl`
      fn sky_texel(texel: vec2i) -> vec4f {
        return mix(textureLoad(sky, texel, 0), textureLoad(sky_next, texel, 0), mix_sky);
      }
    `,
  }),
  module('test.skyRadiance', {
    description: 'Fills the sky of the lighting.',
    fills: 'sky.radiance',
    uses: ['test.skyLookup'],
    code: wgsl`
      fn sky_radiance(direction: vec3f, roughness: f32) -> vec3f {
        return sky_texel(vec2i(8, 8)).rgb * vec3f(${constants.skyColor.map((v) => v.toFixed(3)).join(', ')});
      }
    `,
  }),
  // Shows consumers' view of the sky, so that a test can see an unfinished one.
  texture('test.skyShown', { format: 'rgba16float', size: skySize, lifetime: lifetime.frame() }),
  pass.image('test.skyShow', {
    effect: true,
    writes: [write('test.skyShown', { as: 'color' })],
    program: { uses: ['test.skyLookup'], code: kernel('return Out(sky_texel(texel));') },
  }),
)

const shade = feature(
  'test.shade',
  { category: 'lighting', description: 'Lights the G-buffer with the sun and an even sky.' },
  pass.image('test.shade', {
    reads: [read('scene.depth', { as: 'depth' })],
    writes: [write('scene.color', { as: 'color', stage: 'lighting' })],
    uniforms: {
      sun_direction: vec3f(input('sun.direction')),
      sun_illuminance: vec3f(input('sun.illuminance'), 'lx'),
    },
    program: {
      uses: ['gbuffer.surface', 'sky.radiance'],
      code: kernel(wgsl`
        let sky = sky_radiance(vec3f(0.0, 1.0, 0.0), 1.0);
        if (textureLoad(depth, texel, 0) == 0.0) { return Out(vec4f(sky, 1.0)); }
        let surface = gbuffer_load(texel);
        let sun = u.sun_illuminance * max(dot(surface.normal, u.sun_direction), 0.0) / 3.14159265;
        return Out(vec4f(surface.albedo * (sun + sky), 1.0));
      `),
    },
  }),
)

/** Haze at half resolution. The distance travels along, because the enlarged result must not
 * leak across the outline of an object. */
const haze = feature(
  'test.haze',
  { category: 'volume', description: 'Even haze at half resolution.' },
  texture('test.hazeLow', { format: 'rgba16float', size: extent.render(1, 2) }),
  texture('test.hazeDistance', { format: 'r32float', size: extent.render(1, 2) }),
  pass.image('test.hazeMarch', {
    reads: [read('scene.depth', { as: 'depth' })],
    writes: [write('test.hazeLow', { as: 'haze' }), write('test.hazeDistance', { as: 'distance' })],
    uniforms: { density: f32(constants.haze, '1/m') },
    program: {
      uses: ['frame.position', 'sky.radiance'],
      code: kernel(wgsl`
        let size = vec2f(textureDimensions(depth, 0));
        let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
        let at = vec2i(uv * size);
        let d = textureLoad(depth, at, 0);
        let distance = select(1e6, length(frame_position((vec2f(at) + 0.5) / size, d)), d > 0.0);
        let through = select(1.0, exp(-u.density * distance), d > 0.0);
        let light = sky_radiance(vec3f(0.0, 1.0, 0.0), 1.0) * (1.0 - through);
        return Out(vec4f(light, through), vec4f(distance));
      `),
    },
  }),
  pass.image('test.hazeApply', {
    reads: [
      read('scene.depth', { as: 'depth' }),
      read('test.hazeLow', { as: 'low' }),
      read('test.hazeDistance', { as: 'low_distance' }),
    ],
    writes: [
      write('scene.color', { as: 'color', stage: 'volume', mode: 'modify', blend: 'premultiplied' }),
    ],
    program: {
      uses: ['frame.position'],
      code: kernel(wgsl`
        let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
        let d = textureLoad(depth, texel, 0);
        if (d == 0.0) { return Out(vec4f(0.0)); }
        let distance = length(frame_position(uv, d));
        let size = round(vec2f(textureDimensions(low, 0)) * scale_low);
        let at = uv * size - 0.5;
        let part = fract(at);
        var sum = vec4f(0.0);
        var weights = 0.0;
        for (var i = 0; i < 4; i++) {
          let step = vec2i(i & 1, i >> 1);
          let texel_low = clamp(vec2i(floor(at)) + step, vec2i(0), vec2i(size) - 1);
          let near = mix(1.0 - part, part, vec2f(step));
          let gap = abs(textureLoad(low_distance, texel_low, 0).r - distance) / distance;
          let weight = (near.x * near.y + 1e-3) / (gap * gap + 1e-5);
          sum += textureLoad(low, texel_low, 0) * weight;
          weights += weight;
        }
        let haze = sum / weights;
        return Out(vec4f(haze.rgb, 1.0 - haze.a));
      `),
    },
  }),
  lever('test.hazeScale', {
    description: 'Share of the half resolution that the haze renders.',
    controls: { kind: 'scale', resources: ['test.hazeLow', 'test.hazeDistance'] },
    levels: [0.5, 1],
  }),
)

const memory = feature(
  'test.memory',
  { category: 'temporal', description: 'Counts frames in a history and in persistent storage.' },
  texture('test.trail', {
    format: 'rgba16float',
    size: extent.fixed(8, 8),
    lifetime: lifetime.history(1),
  }),
  texture('test.wear', {
    format: 'r32float',
    size: extent.fixed(8, 8),
    lifetime: lifetime.persistent(),
  }),
  pass.image('test.trail', {
    effect: true,
    reads: [read('test.trail', { as: 'before', previous: 1 })],
    writes: [write('test.trail', { as: 'count' })],
    program: kernel(
      'return Out(select(vec4f(1.0), textureLoad(before, texel, 0) + 1.0, valid_before));',
    ),
  }),
  pass.image('test.wear', {
    effect: true,
    reads: [read('test.wear', { as: 'old' })],
    writes: [write('test.wear', { as: 'wear', mode: 'modify' })],
    program: kernel('return Out(textureLoad(old, texel, 0) + vec4f(f32(id.x + 1u)));'),
  }),
)

/** Three steps whose first and last texture are never needed together, so they share storage. */
const small = extent.fixed(16, 16)
const chain = feature(
  'test.chain',
  { category: 'debug', description: 'A calculation over textures that share storage.' },
  ...['A', 'B', 'C'].map((id) => texture(`test.chain${id}`, { format: 'rgba16float', size: small })),
  texture('test.chain', { format: 'rgba16float', size: small, lifetime: lifetime.frame() }),
  pass.image('test.chainA', {
    writes: [write('test.chainA', { as: 'value' })],
    program: kernel('return Out(vec4f(vec2f(id.xy), 0.0, 1.0));'),
  }),
  pass.image('test.chainB', {
    reads: [read('test.chainA', { as: 'before' })],
    writes: [write('test.chainB', { as: 'value' })],
    program: kernel('return Out(textureLoad(before, texel, 0) + 1.0);'),
  }),
  pass.image('test.chainC', {
    reads: [read('test.chainB', { as: 'before' })],
    writes: [write('test.chainC', { as: 'value' })],
    program: kernel('return Out(textureLoad(before, texel, 0) * 10.0);'),
  }),
  pass.image('test.chainEnd', {
    effect: true,
    reads: [read('test.chainC', { as: 'before' })],
    writes: [write('test.chain', { as: 'value' })],
    program: kernel('return Out(textureLoad(before, texel, 0) + 0.5);'),
  }),
)

/** Measures the image on the GPU, takes the number to the CPU and hands it back as an input. */
const meter = feature(
  'test.meter',
  { category: 'debug', description: 'Average brightness of the image.' },
  texture('test.average', {
    format: 'rgba32float',
    size: extent.fixed(1, 1),
    lifetime: lifetime.frame(),
  }),
  pass.image('test.average', {
    reads: [read('display.color', { as: 'image' })],
    writes: [write('test.average', { as: 'value' })],
    samplers: { linear: sampler() },
    uniforms: { seen: f32(input('test.seen')) },
    program: wgsl`
      fn kernel(id: vec3u) -> Out {
        var sum = vec3f(0.0);
        for (var i = 0u; i < 1024u; i++) {
          let uv = (vec2f(vec2u(i % 32u, i / 32u)) + 0.5) / 32.0;
          sum += textureSampleLevel(image, linear, uv, 0.0).rgb / 1024.0;
        }
        return Out(vec4f(dot(sum, vec3f(1.0 / 3.0)), u.seen, 0.0, 1.0));
      }
    `,
  }),
  pass.readback('test.read', { from: 'test.average', to: 'test.average' }),
)
export const meterHost: HostModule = {
  id: 'test.meter',
  inputs: {
    'test.seen': (context) => {
      const found = context.readback('test.average')
      if (found) context.measure('test.average', found.pixels.data[0])
      return found?.pixels.data[0] ?? -1
    },
  },
}

const paint = (id: string, body: string) =>
  material(id, {
    sets: ['opaque'],
    modules: [
      module(`${id}.surface`, {
        description: 'A colour over the mesh.',
        fills: 'material.surface',
        code: `fn material_surface(p: vec3f, base: vec3f) -> vec3f {\n  ${body}\n}\n`,
      }),
    ],
  })
const materials = [
  paint('plain', 'return base;'),
  // The offset keeps the pattern away from edges, where rounding would decide the colour.
  paint(
    'checker',
    'let cell = floor(p + vec3f(0.25)); return base * select(0.35, 1.0, fract((cell.x + cell.z) * 0.5) < 0.25);',
  ),
]

const base = [
  sceneData({ textureSize: 4 }),
  frame(),
  geometry,
  sky,
  shade,
  memory,
  chain,
  meter,
] as const
const output = [bilinearResolve(), simpleToneMap(), present(), frameDebug(), ...materials] as const
export const document = render.define('foundation', ...base, haze, ...output)
/** The pipeline of the second world, which knows no haze. */
export const clearDocument = render.define('foundation.clear', ...base, ...output)

const surfaces: RenderWorld['surfaces'] = [
  { id: 'ground', program: 'checker', baseColor: [0.55, 0.55, 0.5, 1], roughness: 0.9, metallic: 0 },
  { id: 'red', program: 'plain', baseColor: [0.8, 0.12, 0.08, 1], roughness: 0.4, metallic: 0 },
  { id: 'blue', program: 'plain', baseColor: [0.08, 0.2, 0.75, 1], roughness: 0.6, metallic: 0 },
  { id: 'gold', program: 'plain', baseColor: [0.9, 0.65, 0.2, 1], roughness: 0.2, metallic: 1 },
]
const meshes = [
  boxMesh('box', 1.2),
  sphereMesh('ball', { radius: 0.6, segments: 96 }),
  planeMesh('ground', { width: 60, depth: 60 }),
]
const grid = [-3, -2, -1, 0, 1, 2, 3].flatMap((z) =>
  [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((x) => [x, z] as const),
)
/** A field of boxes and balls. One ball moves along x. `shift` moves everything, camera too. */
export const fieldWorld = (step = 0, shift = 0): RenderWorld => ({
  id: `field ${shift}`,
  revision: step + 1,
  meshes,
  textures: [],
  surfaces,
  instances: [
    { id: 'ground', mesh: 'ground', surface: 'ground', position: [shift, 0, 0] },
    ...grid.map(([x, z]) => {
      const ball = (x + z) % 2 !== 0
      return {
        id: `${x},${z}`,
        mesh: ball ? 'ball' : 'box',
        surface: ['red', 'blue', 'gold'][(((x * 2 + z) % 3) + 3) % 3],
        position: [shift + x * 2.4, 0.6, z * 2.4 - 3] as Vec3,
        rotation: axisRotation([0, 1, 0], ball ? 0 : (x * 3 + z) * 0.35),
      }
    }),
    { id: 'mover', mesh: 'ball', surface: 'gold', position: [shift - 2 + step * 0.05, 2.6, 1] },
  ],
  lights: [{ kind: 'directional', id: 'sun', ...constants.sun }],
  environment: {},
})
export const otherWorld = (): RenderWorld => ({
  id: 'other',
  revision: 1,
  meshes: meshes.slice(0, 1),
  textures: [],
  surfaces,
  instances: [0, 1, 2].map((i) => ({
    id: `step ${i}`,
    mesh: 'box',
    surface: ['gold', 'red', 'blue'][i],
    position: [i * 1.5 - 1.5, i * 0.8, 0],
    rotation: axisRotation([0, 1, 0], 0.5),
  })),
  lights: [{ kind: 'directional', id: 'sun', ...constants.sun }],
  environment: {},
})
export const cameraAt = (step = 0, shift = 0): Camera => {
  const position: Vec3 = [shift + step * 0.02, 5, 11]
  return { position, rotation: lookAt([0, 5, 11], [0, 0.4, -2]), fov: 0.9, near: 0.1 }
}
export const otherCamera: Camera = {
  position: [2, 3, 6],
  rotation: lookAt([2, 3, 6], [0, 0.6, 0]),
  fov: 0.8,
  near: 0.05,
}

const scene: RenderScene = {
  document,
  world: fieldWorld(),
  camera: cameraAt(),
  size: constants.size,
  modules: [sceneHost(), meterHost],
  at: (step) => ({ world: fieldWorld(step), camera: cameraAt(step) }),
}
export default scene
