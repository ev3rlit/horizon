import { implementation } from '../../ir/compose'
import {
  buffer,
  debugView,
  extent,
  f32,
  input,
  lifetime,
  module,
  pass,
  read,
  sampler,
  texture,
  u32,
  wgsl,
  write,
} from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import type { Buffer } from '../../ir/types'
import { instanceFlag } from '../../scene/layout'
import { cullInstances } from '../common/culling'
import { casterModule, drawCasters } from './casters'
import { patternModule } from './filter'

const caster = 'shadow.localCaster'
const mostLights = 64
/** Six tiles for every light that can have a shadow. */
export const mostTiles = mostLights * 6

/** One element per tile that shows something. The place of the light belongs to the tile, because a
 * light may move on before its tile is drawn again. */
export const tileBuffer: Buffer = buffer('shadow.tiles', {
  description: 'Views of local lights into shadow.atlas.',
  struct: 'ShadowTile',
  fields: [
    { name: 'cell', type: 'vec3i' },
    /** 1 / tangent of half the angle of view. */
    { name: 'scale', type: 'f32' },
    { name: 'position', type: 'vec3f' },
    { name: 'near', type: 'f32' },
    { name: 'right', type: 'vec3f' },
    /** Width of the tile, texels. */
    { name: 'size', type: 'f32' },
    { name: 'up', type: 'vec3f' },
    /** Texels from the left and from the top of the atlas. */
    { name: 'left', type: 'f32' },
    { name: 'forward', type: 'vec3f' },
    { name: 'top', type: 'f32' },
    /** From the middle of the glowing body to its edge in two directions, m. */
    { name: 'wide', type: 'vec3f' },
    /** 1 when the body is a rectangle and 0 when it is round. */
    { name: 'square', type: 'f32' },
    { name: 'tall', type: 'vec3f' },
    { name: 'spare', type: 'f32' },
  ],
  count: mostTiles,
  lifetime: lifetime.external(),
})
export const lightBuffer: Buffer = buffer('shadow.lights', {
  description: 'Parallel to scene.lights: the tiles of each light.',
  struct: 'ShadowLight',
  fields: [
    { name: 'first', type: 'u32' },
    /** 0 without a shadow, 1 for a cone, 6 for all directions. */
    { name: 'faces', type: 'u32' },
  ],
  count: input('scene.lights.capacity'),
  lifetime: lifetime.external(),
})

/** Shadows of point, spot and area lights. It fills `light.visibility`; `shadowHost` gives the
 * largest tiles to the lights that matter most and spreads their updates over frames. A penumbra
 * grows to 1/32 of a tile on each side, so those of large bodies near their casters are too sharp. */
export const localShadows = defineFeature({
  id: 'shadow.local',
  category: 'lighting',
  description: 'Shadow maps of local lights in one atlas, sized by their importance.',
  parameters: {
    resolution: parameter.choice(4096, [1024, 2048, 4096, 8192], 'Width and height of the atlas.', {
      unit: 'texel',
    }),
    largest: parameter.choice(1024, [128, 256, 512, 1024, 2048], 'Width of the largest tile.', {
      unit: 'texel',
    }),
    smallest: parameter.choice(128, [32, 64, 128, 256], 'Width of the smallest tile.', {
      unit: 'texel',
    }),
    missing: parameter.choice(
      'open',
      ['open', 'blocked'],
      'Visibility fallback when a shadow is missing or incomplete.',
    ),
    lights: parameter.integer(16, 'Lights with a shadow at once.', {
      minimum: 1,
      maximum: mostLights,
    }),
    updates: parameter.integer(
      8,
      'Tiles to draw per frame. A new light over all directions needs six.',
      { minimum: 1, maximum: 32 },
    ),
    density: parameter.number(0.5, 'Texels per pixel of the screen that a light covers.', {
      minimum: 0.01,
      maximum: 4,
    }),
    near: parameter.number(0.05, 'Distance from a light at which casters begin.', {
      minimum: 0.001,
      maximum: 10,
      unit: 'm',
    }),
    samples: parameter.integer(12, 'Comparisons per pixel and light.', { minimum: 1, maximum: 64 }),
    rotate: parameter.boolean(true, 'Turns the samples in each pixel. Off gives bands, not noise.'),
  },
  build: ({ resolution, updates, samples, rotate, missing }) => {
    const slots = Array.from({ length: updates }, (_, i) => slotParts(i))
    return [
      casterModule(caster),
      patternModule('shadow.localPattern', 'local_shadow'),
      tileBuffer,
      lightBuffer,
      texture('shadow.atlas', {
        description: 'Depth of the nearest caster in the views of all local lights.',
        format: 'depth32float',
        size: extent.fixed(resolution, resolution),
        lifetime: lifetime.persistent(),
        stages: slots.flatMap((_, i) => [`clear${i}`, `draw${i}`]),
        meaning: 'reversed depth: near / distance along the view',
      }),
      pass.host('shadow.local.upload', {
        description: 'Tells the shaders which tiles belong to which light.',
        operation: 'shadow.local.upload',
        writes: [
          write('shadow.tiles', { as: 'tiles', mode: 'modify' }),
          write('shadow.lights', { as: 'lights', mode: 'modify' }),
        ],
      }),
      ...slots.flatMap((item) => item.shared),
      implementation('compute', { needs: ['compute'] }, ...slots.flatMap((item) => item.compute)),
      implementation('host', {}, ...slots.flatMap((item) => item.host)),
      module('shadow.localVisibility', {
        description: 'Filters the tile of a light around a point.',
        fills: 'light.visibility',
        uses: ['shadow.localPattern'],
        reads: [
          read('shadow.atlas', { as: 'shadow_atlas', compare: true }),
          read('shadow.atlas', { as: 'shadow_atlas_depth' }),
          read('shadow.tiles', { as: 'shadow_tiles' }),
          read('shadow.lights', { as: 'shadow_lights' }),
        ],
        samplers: { shadow_atlas_compare: sampler({ compare: 'greater-equal' }) },
        uniforms: { shadow_local_samples: u32(samples), shadow_atlas_size: f32(resolution, 'texel') },
        code: visibilityCode(rotate, missing),
      }),
      debugView('shadow.lampTiles', {
        description: 'Tiles of local lights: bright is near the light, blue is empty.',
        resource: 'shadow.atlas',
        show: 'select(vec3f(pow(value.x, 0.3)), vec3f(0.1, 0.2, 0.5), value.x == 0.0)',
      }),
    ]
  },
})

/** Everything that draws one tile per frame. */
function slotParts(i: number) {
  const id = `shadow.update${i}`
  const when = input(`${id}.active`)
  const viewport = input(`${id}.rectangle`)
  const list = cullInstances({
    id,
    planes: input(`${id}.planes`),
    when,
    flags: instanceFlag.castShadow,
    pad: 1,
  })
  return {
    shared: [
      ...list.shared,
      // A clear covers a whole texture, and the other tiles have to stay.
      pass.raster(`${id}.clear`, {
        description: 'Empties the tile.',
        when,
        viewport,
        draw: { kind: 'vertices', count: 3 },
        depth: { resource: 'shadow.atlas', stage: `clear${i}`, compare: 'always' },
        cull: 'none',
        program: wgsl`
          @vertex
          fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
            return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0);
          }
        `,
      }),
      ...drawCasters({
        id,
        module: caster,
        list,
        depth: { resource: 'shadow.atlas', stage: `draw${i}` },
        inputs: id,
        when,
        viewport,
        parallel: false,
      }),
    ],
    compute: list.compute,
    host: list.host,
  }
}

const visibilityCode = (rotate: boolean, missing: 'open' | 'blocked') => wgsl`
  /** Part of a tile, x to the right and y down, from its middle: a place in the atlas. */
  fn shadow_atlas_place(tile: ShadowTile, q: vec2f) -> vec2f {
    // Filters never reach into the tile of another light.
    let inner = clamp((q * vec2f(0.5, -0.5) + 0.5) * tile.size, vec2f(0.5), vec2f(tile.size - 0.5));
    return vec2f(tile.left, tile.top) + inner;
  }
  /** Half an axis of the glowing body on the tile, for a blocker one unit of 1 / m nearer to the
   * light than the point at at. */
  fn shadow_glow(tile: ShadowTile, axis: vec3f, at: vec3f) -> vec2f {
    let turned = vec3f(dot(tile.right, axis), dot(tile.up, axis), dot(tile.forward, axis));
    return (turned.xy - turned.z * at.xy / at.z) * tile.scale;
  }
  /** Point k of count on a square from -1 to 1, evenly spread (Fibonacci lattice). */
  fn shadow_square(k: u32, count: u32, spin: f32) -> vec2f {
    let shift = spin / 6.2831853;
    return fract(vec2f((f32(k) + 0.5) / f32(count), f32(k) * 0.61803399) + shift) * 2.0 - 1.0;
  }
  fn light_visibility(light: u32, p: vec3f, n: vec3f) -> f32 {
    let owner = shadow_lights[light];
    if (owner.faces == 0u) { return ${missing === 'blocked' ? '0.0' : '1.0'}; }
    var tile = shadow_tiles[owner.first];
    var d = p - (vec3f(tile.cell - view.cell) * 1024.0 + (tile.position - view.origin));
    if (owner.faces == 6u) {
      let a = abs(d);
      var face = select(5u, 4u, d.z > 0.0);
      if (a.x >= a.y && a.x >= a.z) { face = select(1u, 0u, d.x > 0.0); }
      else if (a.y >= a.z) { face = select(3u, 2u, d.y > 0.0); }
      tile = shadow_tiles[owner.first + face];
    }
    // Everything below is in the axes of the view, whose third one leads away from the light.
    var at = vec3f(dot(tile.right, d), dot(tile.up, d), dot(tile.forward, d));
    if (at.z <= tile.near) { return 1.0; }
    var normal = vec3f(dot(tile.right, n), dot(tile.up, n), dot(tile.forward, n));
    normal *= select(1.0, -1.0, dot(normal, at) > 0.0);
    let texel = 2.0 / tile.size;
    // As for the sun: one bilinear footprint above the surface, measured at the point.
    let footprint = texel * at.z / tile.scale;
    at += normal * footprint * (1.05 * (abs(normal.x) + abs(normal.y)) + 0.1);
    let center = at.xy / at.z * tile.scale;
    let plane = dot(normal, at);
    let spin = ${rotate ? 'local_shadow_spin(p)' : '0.0'};
    let count = u.shadow_local_samples;
    // As wide as the border of a tile, or it would end at the edges of the views.
    let widest = max(12.0, tile.size / 32.0) * texel;
    let least = 1.5 * texel;
    let wide = shadow_glow(tile, tile.wide, at);
    let tall = shadow_glow(tile, tile.tall, at);
    let lengths = vec2f(length(wide), length(tall));
    // A point has no axes, and any two will do.
    let along_wide = select(vec2f(1.0, 0.0), wide / lengths.x, lengths.x > 1e-6);
    let along_tall = select(vec2f(-along_wide.y, along_wide.x), tall / lengths.y, lengths.y > 1e-6);
    // Percentage closer soft shadows, Fernando 2005.
    let search = clamp(
      lengths * (1.0 / tile.near - 1.0 / at.z), vec2f(2.0 * texel), vec2f(widest));
    var width = 0.0;
    var found = 0.0;
    for (var k = 0u; k < count; k++) {
      let share = (f32(k) + 0.5) / f32(count);
      let offset = local_shadow_disc(k, count, spin) * (sqrt(share) * search);
      let q = center + along_wide * offset.x + along_tall * offset.y;
      let limit = shadow_limit(tile, normal, plane, at.z, q);
      let depth = textureLoad(shadow_atlas_depth, vec2i(shadow_atlas_place(tile, q)), 0);
      let blocker = tile.near / max(depth, 1e-9);
      if (blocker < limit) {
        // What the glowing body covers on the tile, seen from the point past the blocker.
        let nearer = 1.0 / blocker - 1.0 / at.z;
        let part = abs(offset) / (lengths * nearer + least);
        if (select(length(part), max(part.x, part.y), tile.square > 0.5) <= 1.0) {
          width += nearer;
          found += 1.0;
        }
      }
    }
    // Nothing in the whole region that could hide a part of the light.
    if (found == 0.0) { return 1.0; }
    let reach = clamp(lengths * width / found, vec2f(least), vec2f(widest));
    var open = 0.0;
    for (var k = 0u; k < count; k++) {
      var offset = local_shadow_disc(k, count, spin);
      if (tile.square > 0.5) { offset = shadow_square(k, count, spin); }
      offset *= reach;
      let q = center + along_wide * offset.x + along_tall * offset.y;
      let limit = shadow_limit(tile, normal, plane, at.z, q);
      open += textureSampleCompareLevel(shadow_atlas, shadow_atlas_compare,
        shadow_atlas_place(tile, q) / u.shadow_atlas_size, tile.near / limit);
    }
    return open / f32(count);
  }
  /** Distance along the view up to which a caster at q hides the point: neither behind the point
   * nor behind the plane of its surface. */
  fn shadow_limit(tile: ShadowTile, normal: vec3f, plane: f32, z: f32, q: vec2f) -> f32 {
    let along = dot(normal, vec3f(q / tile.scale, 1.0));
    // Both are negative on the lit side. A ray that never meets the plane keeps the point's own.
    if (along >= -1e-4) { return z; }
    return min(z, plane / along);
  }
`
