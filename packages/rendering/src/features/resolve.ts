import { pass, read, sampler, wgsl, write } from '../ir/build'
import { defineFeature } from '../ir/feature'

/** Brings `scene.color` to output size with a bilinear filter. It is the cheapest way to make
 * `scene.resolved`; a temporal resolve takes its place without a change elsewhere. */
export const bilinearResolve = defineFeature({
  id: 'resolve.bilinear',
  category: 'resolve',
  description: 'Scales the scene to output size with a bilinear filter.',
  parameters: {},
  build: () =>
    pass.image('resolve.bilinear', {
      reads: [read('scene.color', { as: 'source' })],
      writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
      samplers: { bilinear: sampler() },
      program: wgsl`
        fn kernel(id: vec3u) -> Out {
          let uv = (vec2f(id.xy) + 0.5) / vec2f(u.target_size.xy);
          // Under a scale lever the image fills only a part of the texture. Half a texel of
          // distance keeps the filter away from what lies outside of it.
          let edge = 0.5 / vec2f(textureDimensions(source, 0));
          let at = clamp(uv * scale_source, edge, vec2f(scale_source) - edge);
          return Out(vec4f(textureSampleLevel(source, bilinear, at, 0.0).rgb, 1.0));
        }
      `,
    }),
})
