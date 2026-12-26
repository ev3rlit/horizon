/** Passes that read several mips of one texture at once, as bloom and depth pyramids do. */
import type { RenderScene } from '../../src/host'
import {
  extent,
  feature,
  lifetime,
  module,
  pass,
  read,
  render,
  sampler,
  texture,
  write,
} from '../../src/index'

const lasting = lifetime.frame()
const smooth = sampler({ filter: 'linear', mip: 'linear' })
export const levels = 4
export const size = 16
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i)

const whole = module('mips.whole', {
  description: 'Reads any level of the chain.',
  reads: [read('mips.chain', { as: 'all_levels' })],
  code: 'fn level(p: vec2u, mip: u32) -> vec4f { return textureLoad(all_levels, p >> vec2u(mip), mip); }',
})
const mips = feature(
  'mips',
  { category: 'debug', description: 'Chains whose passes read more than one level.' },
  whole,
  texture('mips.chain', {
    format: 'rgba16float',
    size: extent.fixed(size, size),
    mips: levels,
    lifetime: lasting,
  }),
  texture('mips.up', {
    format: 'rgba16float',
    size: extent.fixed(size, size),
    mips: levels,
    lifetime: lasting,
  }),
  texture('mips.ids', {
    format: 'r32uint',
    size: extent.fixed(8, 8, 2),
    shape: '2d-array',
    mips: 3,
    lifetime: lasting,
  }),
  texture('mips.mixed', { format: 'rgba32float', size: extent.fixed(size, size), lifetime: lasting }),
  texture('mips.sums', { format: 'rgba32float', size: extent.fixed(8, 8), lifetime: lasting }),
  pass.image('mips.first', {
    writes: [write('mips.chain', { as: 'value', mip: 0 })],
    program: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(vec2f(id.xy), 1.0, f32(view.frame))); }',
  }),
  // Every level adds the two before it, so two levels are read while a third one is written.
  ...range(1, levels).map((mip) =>
    pass.image(`mips.down${mip}`, {
      reads: [
        read('mips.chain', { as: 'near', mip: mip - 1 }),
        read('mips.chain', { as: 'far', mip: Math.max(0, mip - 2) }),
      ],
      writes: [write('mips.chain', { as: 'value', mip })],
      program: `fn kernel(id: vec3u) -> Out {
        return Out(textureLoad(near, id.xy * 2u, 0) + textureLoad(far, id.xy * ${mip > 1 ? 4 : 2}u, 0));
      }`,
    }),
  ),
  ...range(0, levels - 1).map((step) => {
    const mip = levels - 2 - step
    const above = step ? 'mips.up' : 'mips.chain'
    return pass.image(`mips.up${mip}`, {
      reads: [
        read('mips.chain', { as: 'sharp', mip }),
        read('mips.chain', { as: 'blurred', mip: mip + 1 }),
        read(above, { as: 'above', mip: mip + 1 }),
      ],
      samplers: { smooth_: smooth },
      writes: [write('mips.up', { as: 'value', mip })],
      // A view of one mip has one level: asking for a higher one changes nothing.
      program: `fn kernel(id: vec3u) -> Out {
        let uv = (vec2f(id.xy / 2u) + 0.5) / vec2f(textureDimensions(blurred));
        return Out(textureLoad(sharp, id.xy, 0)
          + 2.0 * textureSampleLevel(blurred, smooth_, uv, 0.0)
          + 0.5 * textureSampleLevel(above, smooth_, uv, 5.0));
      }`,
    })
  }),
  pass.image('mips.mixed', {
    reads: [read('mips.chain', { as: 'third', mip: 2 }), read('mips.up', { as: 'top', mip: 0 })],
    writes: [write('mips.mixed', { as: 'value' })],
    program: {
      uses: ['mips.whole'],
      code: `fn kernel(id: vec3u) -> Out {
        let sizes = textureDimensions(third) + textureDimensions(all_levels, 1);
        let sum = textureLoad(third, id.xy / 4u, 0) + 10.0 * level(id.xy, 1u) + 100.0 * level(id.xy, 3u);
        return Out(vec4f(sum.xyz, f32(sizes.x)) + textureLoad(top, id.xy, 0) * vec4f(0.5, 0.5, 0.5, 0.0));
      }`,
    },
    effect: true,
  }),
  ...range(0, 3).map((mip) =>
    pass.image(`mips.id${mip}`, {
      writes: [write('mips.ids', { as: 'value', mip })],
      program: `fn kernel(id: vec3u) -> Out {
        return Out(vec4u((id.x + id.y * 8u + id.z * 100u) * ${mip + 1}u + 0x10000000u, 0u, 0u, 0u));
      }`,
    }),
  ),
  pass.image('mips.sums', {
    reads: range(0, 3).map((mip) => read('mips.ids', { as: `ids${mip}`, mip })),
    writes: [write('mips.sums', { as: 'value' })],
    program: `fn kernel(id: vec3u) -> Out {
      let layer = id.y & 1u;
      return Out(vec4f(
        f32(textureLoad(ids0, id.xy, layer, 0).x - 0x10000000u),
        f32(textureLoad(ids1, id.xy / 2u, layer, 0).x - 0x10000000u),
        f32(textureLoad(ids2, id.xy / 4u, layer, 0).x - 0x10000000u),
        f32(textureDimensions(ids1).x)));
    }`,
    effect: true,
  }),
)

export default {
  document: render.define('mips', mips),
  world: {
    id: 'empty',
    revision: 1,
    meshes: [],
    textures: [],
    surfaces: [],
    instances: [],
    lights: [],
    environment: {},
  },
  camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], fov: 1, near: 0.1 },
  size: [64, 64],
} satisfies RenderScene
