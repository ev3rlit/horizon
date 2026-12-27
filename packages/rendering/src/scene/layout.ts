import type {
  Buffer,
  Feature,
  HostPass,
  Id,
  Input,
  Module,
  Resource,
  Texture,
  Uniform,
} from '../ir/types'
import { cellSize } from '../shader/view'

/** The GPU scene: the one place that says what each field holds. The packer writes these
 * buffers, and every shader that draws or culls the world reads them. */

export const instanceFlag = {
  /** Unset in slots that hold no instance. */
  alive: 1,
  castShadow: 2,
  /** The scale mirrors the mesh. Its indices are already reversed to face outward. */
  mirrored: 4,
  /** The instance moved since the previous frame. */
  moving: 8,
  /** The mesh is on the GPU. Until then the instance is in no batch. */
  resident: 16,
  /** The instance moved recently. Caches of what stands still leave it out. */
  dynamic: 32,
  /** Virtual page using the opaque rigid standard surface, eligible for compute coverage. */
  virtualRaster: 64,
} as const
export const surfaceFlag = { alphaTest: 1 } as const
export const lightKind = { directional: 0, point: 1, spot: 2, rectangle: 3 } as const

const input = (id: Id): Input => ({ kind: 'input', id })
const buffer = (
  id: Id,
  struct: string,
  meaning: string,
  fields: Buffer['fields'],
  usage: Buffer['usage'],
): Buffer => ({
  kind: 'buffer',
  id,
  struct,
  fields,
  count: input(`${id}.capacity`),
  lifetime: { kind: 'external', scope: 'world' },
  usage,
  meaning,
})

export const sceneBuffers = {
  vertices: buffer(
    'scene.vertices',
    'SceneVertex',
    'Vertices of all meshes in mesh space, m. Directions are packed: see scene_direction.',
    [
      { name: 'position', type: 'vec3f' },
      /** Linear rgba, 8 bits each, red lowest. */
      { name: 'color', type: 'u32' },
      { name: 'normal', type: 'u32' },
      { name: 'tangent', type: 'u32' },
      { name: 'uv', type: 'vec2f' },
    ],
    ['vertex', 'storage'],
  ),
  indices: buffer(
    'scene.indices',
    'SceneIndex',
    'Triangle lists of all mesh levels. They count from the start of scene.vertices.',
    [{ name: 'vertex', type: 'u32' }],
    ['index', 'storage'],
  ),
  meshes: buffer(
    'scene.meshes',
    'SceneMesh',
    'One element per level of detail. Levels of a mesh follow each other, finest first.',
    [
      { name: 'center', type: 'vec3f' },
      { name: 'radius', type: 'f32' },
      /** Half size of the box around `center`. */
      { name: 'extent', type: 'vec3f' },
      /** Largest distance from the finest level, m. */
      { name: 'error', type: 'f32' },
      { name: 'firstIndex', type: 'u32' },
      { name: 'indexCount', type: 'u32' },
      { name: 'level', type: 'u32' },
      /** Levels of the whole mesh. */
      { name: 'levels', type: 'u32' },
    ],
    ['storage'],
  ),
  instances: buffer(
    'scene.instances',
    'SceneInstance',
    'One slot per instance, kept for as long as the instance exists. Check flags for `alive`.',
    [
      { name: 'cell', type: 'vec3i' },
      /** Element of the finest level in scene.meshes. */
      { name: 'mesh', type: 'u32' },
      { name: 'position', type: 'vec3f' },
      { name: 'surface', type: 'u32' },
      /** Rows of the rotation and scale. */
      { name: 'rowX', type: 'vec3f' },
      { name: 'flags', type: 'u32' },
      { name: 'rowY', type: 'vec3f' },
      /** Element of the finest level in scene.batches. */
      { name: 'batch', type: 'u32' },
      { name: 'rowZ', type: 'vec3f' },
      /** Random number in [0, 1) that belongs to the id of the instance. */
      { name: 'random', type: 'f32' },
      /** Bounding sphere relative to `cell`, m. */
      { name: 'center', type: 'vec3f' },
      { name: 'radius', type: 'f32' },
      /** Half size of the world aligned box around `center`, m. */
      { name: 'extent', type: 'vec3f' },
      /** Largest scale of the three axes. */
      { name: 'scale', type: 'f32' },
      { name: 'previousCell', type: 'vec3i' },
      /** Element of scene.impostors plus 1, or 0 for an instance that has none. */
      { name: 'impostor', type: 'u32' },
      { name: 'previousPosition', type: 'vec3f' },
      { name: 'previousRowX', type: 'vec3f' },
      { name: 'previousRowY', type: 'vec3f' },
      { name: 'previousRowZ', type: 'vec3f' },
    ],
    ['storage'],
  ),
  surfaces: buffer(
    'scene.surfaces',
    'SceneSurface',
    'Material values. Texture layers are -1 when the surface has no such texture.',
    [
      { name: 'baseColor', type: 'vec4f' },
      /** cd/m^2 */
      { name: 'emissive', type: 'vec3f' },
      { name: 'metallic', type: 'f32' },
      { name: 'roughness', type: 'f32' },
      { name: 'normalScale', type: 'f32' },
      { name: 'occlusion', type: 'f32' },
      { name: 'alphaCutoff', type: 'f32' },
      /** Layers: base colour (color), normal (data), metallic-roughness (data), occlusion (data). */
      { name: 'textures', type: 'vec4i' },
      /** Layers: emissive (color), height (data). */
      { name: 'moreTextures', type: 'vec2i' },
      { name: 'flags', type: 'u32' },
      { name: 'extra0', type: 'vec4f' },
      { name: 'extra1', type: 'vec4f' },
    ],
    ['storage'],
  ),
  lights: buffer(
    'scene.lights',
    'SceneLight',
    'All lights except the sun. The first scene.lights.count elements are in use.',
    [
      { name: 'cell', type: 'vec3i' },
      /** 0 directional, 1 point, 2 spot, 3 rectangle. */
      { name: 'category', type: 'u32' },
      { name: 'position', type: 'vec3f' },
      /** Metres, or the angular radius in rad of a directional light. */
      { name: 'range', type: 'f32' },
      /** Linear colour times candela, or times lux for a directional light. */
      { name: 'color', type: 'vec3f' },
      { name: 'cosInner', type: 'f32' },
      /** Where the light travels. */
      { name: 'direction', type: 'vec3f' },
      { name: 'cosOuter', type: 'f32' },
      /** Unit vector along the width of a rectangle. */
      { name: 'right', type: 'vec3f' },
      /** Radius of a sphere or half the width of a rectangle, m. 0 without a size. */
      { name: 'radius', type: 'f32' },
      /** Half the height of a rectangle, m. */
      { name: 'halfHeight', type: 'f32' },
    ],
    ['storage'],
  ),
  batches: buffer(
    'scene.batches',
    'SceneBatch',
    'What one draw record draws: a level of one mesh with one material program.',
    [
      /** Element of scene.meshes for this level. */
      { name: 'mesh', type: 'u32' },
      { name: 'level', type: 'u32' },
      /** Its instances are scene.members[first] to [first + count - 1], shadow casters first. */
      { name: 'first', type: 'u32' },
      { name: 'count', type: 'u32' },
      { name: 'casters', type: 'u32' },
    ],
    ['storage'],
  ),
  members: buffer(
    'scene.members',
    'SceneMember',
    'Elements of scene.instances, grouped by batch.',
    [
      { name: 'instance', type: 'u32' },
      /** Element of scene.batches that this one belongs to. */
      { name: 'batch', type: 'u32' },
    ],
    ['storage'],
  ),
  impostors: buffer(
    'scene.impostors',
    'SceneImpostor',
    'Pairs of a mesh and a surface that far instances may show as a picture.',
    [
      /** Element of the finest level in scene.batches. */
      { name: 'batch', type: 'u32' },
      { name: 'surface', type: 'u32' },
      /** Element of scene.impostors where the pairs of this batch begin. */
      { name: 'first', type: 'u32' },
      /** Bounding sphere in mesh space, m. */
      { name: 'radius', type: 'f32' },
      { name: 'center', type: 'vec3f' },
    ],
    ['storage'],
  ),
  draws: buffer(
    'scene.draws',
    'SceneDraw',
    'Indirect records parallel to scene.batches that draw every instance at its finest level.',
    [
      { name: 'indexCount', type: 'u32' },
      { name: 'instanceCount', type: 'u32' },
      { name: 'firstIndex', type: 'u32' },
      { name: 'baseVertex', type: 'u32' },
      { name: 'firstInstance', type: 'u32' },
    ],
    ['indirect', 'storage'],
  ),
  casterDraws: buffer(
    'scene.casterDraws',
    'SceneCasterDraw',
    'Like scene.draws, but only the instances that cast shadows.',
    [
      { name: 'indexCount', type: 'u32' },
      { name: 'instanceCount', type: 'u32' },
      { name: 'firstIndex', type: 'u32' },
      { name: 'baseVertex', type: 'u32' },
      { name: 'firstInstance', type: 'u32' },
    ],
    ['indirect', 'storage'],
  ),
} as const satisfies Record<string, Buffer>
export type SceneBufferName = keyof typeof sceneBuffers

const textureArray = (id: Id, encoding: string, format: Texture['format'], size: number): Texture => ({
  kind: 'texture',
  id,
  description: `Surface textures with ${encoding} texels, one per layer. The host makes them only as large as the world needs.`,
  format,
  size: { kind: 'fixed', width: size, height: size, depth: 256 },
  shape: '2d-array',
  mips: 'full',
  lifetime: { kind: 'external', scope: 'world' },
})

/** Declares a uniform that takes its value from a host input. */
const uniform = (type: Uniform['type'], id: Id, unit?: string): Uniform => ({
  type,
  value: input(id),
  ...(unit && { unit }),
})

const directions: Module = {
  kind: 'module',
  id: 'scene.directions',
  description: 'Unpacks the normal and tangent of a scene vertex.',
  code: `
fn scene_octahedral(e: vec2f) -> vec3f {
  let z = 1.0 - abs(e.x) - abs(e.y);
  let t = max(-z, 0.0);
  return normalize(vec3f(e.x - select(-t, t, e.x >= 0.0), e.y - select(-t, t, e.y >= 0.0), z));
}
fn scene_direction(bits: u32) -> vec3f {
  let e = vec2f(f32(bits & 0xffffu), f32(bits >> 16u)) / 65535.0;
  return scene_octahedral(e * 2.0 - 1.0);
}
/** xyz and handedness: the bitangent is cross(normal, tangent.xyz) * tangent.w. */
fn scene_tangent(bits: u32) -> vec4f {
  let e = vec2f(f32(bits & 0xffffu) / 65535.0, f32((bits >> 16u) & 0x7fffu) / 32767.0);
  return vec4f(scene_octahedral(e * 2.0 - 1.0), select(1.0, -1.0, (bits >> 31u) == 1u));
}
fn scene_color(bits: u32) -> vec4f {
  return vec4f(
    f32(bits & 0xffu), f32((bits >> 8u) & 0xffu), f32((bits >> 16u) & 0xffu), f32(bits >> 24u)
  ) / 255.0;
}
`,
}
const transforms: Module = {
  kind: 'module',
  id: 'scene.transforms',
  description: 'Moves points and directions from mesh space to camera relative world space.',
  reads: [{ resource: 'scene.instances', as: 'scene_instances' }],
  code: `
/** Mesh space to world space relative to the camera, m. */
fn scene_position(instance: u32, p: vec3f) -> vec3f {
  let cell = vec3f(scene_instances[instance].cell - view.cell) * ${cellSize}.0;
  let base = cell + (scene_instances[instance].position - view.origin);
  return base + vec3f(
    dot(scene_instances[instance].rowX, p),
    dot(scene_instances[instance].rowY, p),
    dot(scene_instances[instance].rowZ, p)
  );
}
/** Where the point was in the previous frame, relative to the camera of this frame, m. */
fn scene_previous_position(instance: u32, p: vec3f) -> vec3f {
  let cell = vec3f(scene_instances[instance].previousCell - view.cell) * ${cellSize}.0;
  let base = cell + (scene_instances[instance].previousPosition - view.origin);
  return base + vec3f(
    dot(scene_instances[instance].previousRowX, p),
    dot(scene_instances[instance].previousRowY, p),
    dot(scene_instances[instance].previousRowZ, p)
  );
}
/** Tangents and other directions along the surface. */
fn scene_rotate(instance: u32, v: vec3f) -> vec3f {
  return normalize(vec3f(
    dot(scene_instances[instance].rowX, v),
    dot(scene_instances[instance].rowY, v),
    dot(scene_instances[instance].rowZ, v)
  ));
}
fn scene_world_tangent(instance: u32, t: vec4f) -> vec4f {
  let mirrored = (scene_instances[instance].flags & 4u) != 0u;
  return vec4f(scene_rotate(instance, t.xyz), select(t.w, -t.w, mirrored));
}
/** Normals. The cofactor matrix keeps them perpendicular under uneven scale. */
fn scene_normal(instance: u32, n: vec3f) -> vec3f {
  let x = scene_instances[instance].rowX;
  let y = scene_instances[instance].rowY;
  let z = scene_instances[instance].rowZ;
  let c = cross(y, z);
  let side = select(1.0, -1.0, dot(x, c) < 0.0);
  return normalize(vec3f(dot(c, n), dot(cross(z, x), n), dot(cross(x, y), n)) * side);
}
`,
}
const members: Module = {
  kind: 'module',
  id: 'scene.batching',
  description: 'Finds the instance that a draw of scene.draws or scene.casterDraws is about.',
  reads: [
    { resource: 'scene.batches', as: 'scene_batches' },
    { resource: 'scene.members', as: 'scene_members' },
  ],
  code: `
/** \`record\` is draw.index and \`index\` is @builtin(instance_index). */
fn scene_member(record: u32, index: u32) -> u32 {
  return scene_members[scene_batches[record].first + index].instance;
}
`,
}
const surfaces: Module = {
  kind: 'module',
  id: 'scene.surfaceTextures',
  description: 'Samples the texture layers of a surface.',
  reads: [
    { resource: 'scene.colorTextures', as: 'scene_color_textures' },
    { resource: 'scene.dataTextures', as: 'scene_data_textures' },
  ],
  samplers: {
    scene_sampler: { filter: 'linear', mip: 'linear', address: 'repeat', anisotropy: 8 },
  },
  code: `
/** Linear colour of a layer, or \`missing\` when the layer is negative. */
fn scene_color_texture(layer: i32, uv: vec2f, dx: vec2f, dy: vec2f, missing: vec4f) -> vec4f {
  let texel = textureSampleGrad(scene_color_textures, scene_sampler, uv, max(layer, 0), dx, dy);
  return select(missing, texel, layer >= 0);
}
fn scene_data_texture(layer: i32, uv: vec2f, dx: vec2f, dy: vec2f, missing: vec4f) -> vec4f {
  let texel = textureSampleGrad(scene_data_textures, scene_sampler, uv, max(layer, 0), dx, dy);
  return select(missing, texel, layer >= 0);
}
`,
}
const lights: Module = {
  kind: 'module',
  id: 'scene.lightSamples',
  description: 'Reads the lights of the world other than the sun.',
  reads: [{ resource: 'scene.lights', as: 'scene_lights' }],
  uniforms: { scene_light_count: uniform('u32', 'scene.lights.count') },
  code: `
/** A light as if all of it came from its centre. */
struct LightSample {
  /** Unit vector from the point to the light. */
  direction: vec3f,
  /** Illuminance on a surface that faces the light, lx. */
  illuminance: vec3f,
}
/** Centre of a light relative to the camera, m. Directional lights have none. */
fn scene_light_center(index: u32) -> vec3f {
  let light = scene_lights[index];
  return vec3f(light.cell - view.cell) * ${cellSize}.0 + (light.position - view.origin);
}
fn scene_light(index: u32, p: vec3f) -> LightSample {
  let light = scene_lights[index];
  if (light.category == 0u) { return LightSample(-light.direction, light.color); }
  let to = scene_light_center(index) - p;
  let squared = max(dot(to, to), 1e-4);
  let direction = to * inverseSqrt(squared);
  // Inverse square law with the window of Karis 2013, which reaches 0 at the range.
  let ratio = squared / (light.range * light.range);
  let window = saturate(1.0 - ratio * ratio);
  var falloff = window * window / squared;
  if (light.category == 2u) {
    let c = dot(-direction, light.direction);
    let t = saturate((c - light.cosOuter) / max(light.cosInner - light.cosOuter, 1e-4));
    falloff *= t * t;
  }
  if (light.category == 3u) { falloff *= max(dot(-direction, light.direction), 0.0); }
  return LightSample(direction, light.color * falloff);
}
`,
}

/** Declares the GPU scene as a feature, so that a document can refer to its resources and to
 * the modules that decode them. `sceneHost` supplies the data. */
export function sceneData(options: Readonly<{ textureSize?: number }> = {}): Feature {
  const size = options.textureSize ?? 2048
  const textures = [
    textureArray('scene.colorTextures', 'sRGB colour', 'rgba8unorm-srgb', size),
    textureArray('scene.dataTextures', 'linear data', 'rgba8unorm', size),
  ]
  const resources: readonly Resource[] = [...Object.values(sceneBuffers), ...textures]
  const upload: HostPass = {
    kind: 'pass',
    type: 'host',
    id: 'scene.upload',
    description: 'Uploads what changed in the world since the last frame.',
    operation: 'scene.upload',
    writes: resources.map(({ id }) => ({ resource: id, as: id.replace('.', '_'), mode: 'modify' })),
  }
  return {
    kind: 'feature',
    id: 'scene.data',
    version: 1,
    category: 'scene',
    description: 'Meshes, instances, surfaces and lights of the world on the GPU.',
    parameters: {
      textureSize: {
        type: 'integer',
        description: 'Largest width and height of a surface texture. Larger ones are reduced.',
        minimum: 1,
        maximum: 8192,
        unit: 'texel',
        value: size,
      },
    },
    implementations: [
      {
        id: 'packed',
        resources,
        passes: [upload],
        modules: [directions, transforms, members, surfaces, lights],
        slots: [
          {
            kind: 'slot',
            id: 'scene.deform',
            description:
              'Current mesh position or last accepted camera-relative point. w is zero for a static mesh, negative for invalid history.',
            signature: 'fn scene_deform(vertex: u32, p: vec4f, channel: u32) -> vec4f',
            fallback: 'return p;',
          },
        ],
      },
    ],
  }
}
