import { f32, lever, pass, read, wgsl, write } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'
import { exposureSlot } from '../common/display'

/** Noise of film or a sensor. Light arrives in single photons, so its deviation follows the root of
 * the exposed light: relative to the picture, shadows have more. The mean does not change. */
export const filmGrain = defineFeature({
  id: 'filmGrain',
  category: 'post',
  description: 'Adds the noise of film or a sensor to the exposed picture.',
  parameters: {
    amount: parameter.number(0.04, 'Deviation at middle grey, as a share of its light.', {
      minimum: 0,
      maximum: 1,
    }),
    size: parameter.number(1.5, 'Width of a grain.', { minimum: 1, maximum: 16, unit: 'px' }),
    color: parameter.number(0.3, 'Share of the noise that differs between red, green and blue.', {
      minimum: 0,
      maximum: 1,
    }),
  },
  build: ({ amount, size, color }) => [
    exposureSlot,
    pass.image('filmGrain', {
      reads: [read('scene.resolved', { as: 'source', stage: 'lens' })],
      writes: [write('scene.resolved', { as: 'color', stage: 'film' })],
      uniforms: { amount: f32(amount), size: f32(size, 'px'), chroma: f32(color) },
      program: {
        uses: ['exposure.factor'],
        code: wgsl`
          /** Four numbers of nearly a normal distribution: sums of two even ones. */
          fn grain_at(cell: vec2i, layer: u32) -> vec4f {
            // Jarzynski and Olano 2020, pcg4d.
            var v = vec4u(vec2u(cell + 32768), view.seed, layer) * 1664525u + 1013904223u;
            v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
            v ^= v >> vec4u(16u);
            v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
            let a = vec4f(v & vec4u(0xffffu)) / 65535.0;
            let b = vec4f(v >> vec4u(16u)) / 65535.0;
            // The sum of two even numbers from 0 to 1 has a deviation of sqrt(1 / 6).
            return (a + b - 1.0) * 2.4494897;
          }
          fn kernel(id: vec3u) -> Out {
            let light = max(textureLoad(source, vec2i(id.xy), 0).rgb, vec3f(0.0));
            let at = (vec2f(id.xy) + 0.5) / u.size - 0.5;
            let first = vec2i(floor(at));
            let f = at - floor(at);
            var noise = vec4f(0.0);
            var squares = 0.0;
            for (var i = 0; i < 4; i++) {
              let corner = vec2i(i & 1, i >> 1);
              let share = select(1.0 - f, f, corner == vec2i(1));
              let weight = share.x * share.y;
              noise += grain_at(first + corner, 0u) * weight;
              squares += weight * weight;
            }
            // Between the grains the mean of several would be calmer.
            noise /= sqrt(squares);
            let c = u.chroma;
            let mixed = (noise.w * (1.0 - c) + noise.rgb * c) / sqrt((1.0 - c) * (1.0 - c) + c * c);
            let exposure = max(exposure_factor(), 1e-12);
            let deviation = u.amount * sqrt(0.18 * light * exposure);
            return Out(vec4f(max(light + mixed * deviation / exposure, vec3f(0.0)), 1.0));
          }
        `,
      },
    }),
    lever('filmGrain.amount', {
      description: 'Deviation of the noise at middle grey.',
      controls: { kind: 'uniform', pass: 'filmGrain', name: 'amount' },
      levels: amount ? [0, amount] : [0],
    }),
  ],
})
