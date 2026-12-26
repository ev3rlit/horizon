import { debugView, extent, f32, lever, pass, read, sampler, texture, wgsl, write } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import { exposureSlot } from '../common/display'

/** Most halvings of the image. The last one is a few pixels high at any usual size. */
const deepest = 8

/** Light that the lens scatters. It takes a share of every pixel and spreads it around, so the
 * picture as a whole keeps its light and no threshold decides what glows. */
export const bloom = defineFeature({
  id: 'bloom',
  category: 'post',
  description: 'Spreads a share of all light around its place, as glass does.',
  parameters: {
    intensity: parameter.number(0.04, 'Share of the light that is scattered.', {
      minimum: 0,
      maximum: 1,
    }),
    spread: parameter.number(
      0.7,
      'How much of the scattered light goes far: 0 stays within pixels, 1 crosses the screen.',
      { minimum: 0, maximum: 1 },
    ),
    levels: parameter.integer(7, 'Halvings of the image. Each doubles the reach.', {
      minimum: 2,
      maximum: deepest,
    }),
    steady: parameter.boolean(
      true,
      'Dims single bright pixels, which would make the glow flicker when they move.',
    ),
  },
  build: ({ intensity, spread, levels, steady }) => {
    const chain = {
      format: 'rgba16float',
      size: extent.output(1, 2),
      mips: levels,
      meaning: 'scene-linear luminance, cd/m^2',
    } as const
    const samplers = { smooth_: sampler() }
    const mips = Array.from({ length: levels }, (_, i) => i)
    return [
      exposureSlot,
      texture('bloom.down', { ...chain, description: 'The image at half size and smaller.' }),
      texture('bloom.up', { ...chain, description: 'The image after the light has spread.' }),
      ...mips.map((mip) =>
        pass.image(`bloom.down${mip}`, {
          reads: [
            mip
              ? read('bloom.down', { as: 'finer', mip: mip - 1 })
              : read('scene.resolved', { as: 'finer', stage: 'motionBlur' }),
          ],
          writes: [write('bloom.down', { as: 'color', mip })],
          samplers,
          program: { ...(!mip && steady && { uses: ['exposure.factor'] }), code: down(!mip && steady) },
        }),
      ),
      ...mips
        .slice(0, -1)
        .reverse()
        .map((mip) =>
          pass.image(`bloom.up${mip}`, {
            reads: [
              read('bloom.down', { as: 'own', mip }),
              mip === levels - 2
                ? read('bloom.down', { as: 'wide', mip: mip + 1 })
                : read('bloom.up', { as: 'wide', mip: mip + 1 }),
            ],
            writes: [write('bloom.up', { as: 'color', mip })],
            samplers,
            uniforms: { spread: f32(spread) },
            program: wgsl`
              ${tent}
              fn kernel(id: vec3u) -> Out {
                let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
                return Out(mix(textureLoad(own, vec2i(id.xy), 0), tent(uv), u.spread));
              }
            `,
          }),
        ),
      pass.image('bloom.apply', {
        reads: [read('bloom.up', { as: 'wide', mip: 0 })],
        writes: [
          write('scene.resolved', { as: 'color', stage: 'bloom', mode: 'modify', blend: 'over' }),
        ],
        samplers,
        uniforms: { bloom_intensity: f32(intensity) },
        program: wgsl`
          ${tent}
          fn kernel(id: vec3u) -> Out {
            let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
            return Out(vec4f(tent(uv).rgb, u.bloom_intensity));
          }
        `,
      }),
      lever('bloom.intensity', {
        description: 'Share of the light that is scattered.',
        controls: { kind: 'uniform', pass: 'bloom.apply', name: 'bloom_intensity' },
        levels: intensity ? [0, intensity] : [0],
      }),
      debugView('bloom', {
        description: 'The scattered light alone, after the exposure.',
        resource: 'bloom.up',
        show: 'pow(saturate(value.rgb * exposure_factor()), vec3f(1.0 / 2.2))',
        uses: ['exposure.factor'],
      }),
    ]
  },
})

/** Halves an image with 13 bilinear samples (Jimenez 2014), which does not shimmer. */
const down = (steady: boolean) => wgsl`
  fn sample_at(uv: vec2f, x: f32, y: f32) -> vec3f {
    let texel = 1.0 / vec2f(textureDimensions(finer, 0));
    return textureSampleLevel(finer, smooth_, uv + vec2f(x, y) * texel, 0.0).rgb;
  }
  fn group(sum: vec3f) -> vec4f {
    let color = sum * 0.25;
    ${
      steady
        ? wgsl`
            // Karis 2013: weights that fall with luminance, in units of what the display shows.
            let weight = 1.0 / (1.0 + dot(color, vec3f(0.2126, 0.7152, 0.0722)) * exposure_factor());
            return vec4f(color * weight, weight);`
        : 'return vec4f(color, 1.0);'
    }
  }
  fn kernel(id: vec3u) -> Out {
    let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
    let a = sample_at(uv, -2.0, -2.0);
    let b = sample_at(uv, 0.0, -2.0);
    let c = sample_at(uv, 2.0, -2.0);
    let d = sample_at(uv, -2.0, 0.0);
    let e = sample_at(uv, 0.0, 0.0);
    let f = sample_at(uv, 2.0, 0.0);
    let g = sample_at(uv, -2.0, 2.0);
    let h = sample_at(uv, 0.0, 2.0);
    let i = sample_at(uv, 2.0, 2.0);
    let middle = sample_at(uv, -1.0, -1.0) + sample_at(uv, 1.0, -1.0)
      + sample_at(uv, -1.0, 1.0) + sample_at(uv, 1.0, 1.0);
    let sum = group(middle) * 0.5 + (group(a + b + d + e) + group(b + c + e + f)
      + group(d + e + g + h) + group(e + f + h + i)) * 0.125;
    return Out(vec4f(sum.rgb / sum.a, 1.0));
  }
`
/** Enlarges `wide` with a tent of three by three texels. */
const tent = wgsl`
  fn tent(uv: vec2f) -> vec4f {
    let texel = 1.0 / vec2f(textureDimensions(wide, 0));
    var sum = vec4f(0.0);
    for (var i = 0; i < 9; i++) {
      let step = vec2f(f32(i % 3) - 1.0, f32(i / 3) - 1.0);
      let weight = (2.0 - abs(step.x)) * (2.0 - abs(step.y)) / 16.0;
      sum += textureSampleLevel(wide, smooth_, uv + step * texel, 0.0) * weight;
    }
    return sum;
  }
`
