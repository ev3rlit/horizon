import { f32, i32, lever, pass, read, sampler, slot, wgsl, write } from '../../ir/build'
import { defineFeature, parameter } from '../../ir/feature'

/** What a lens does to the light on its way to the sensor besides focusing it. */
export const lensEffects = defineFeature({
  id: 'lensEffects',
  category: 'post',
  description: 'Splits colours towards the edges of the picture and darkens its corners.',
  parameters: {
    aberration: parameter.number(
      0.001,
      'Distance between the red and the blue image of a point in the corners, as a share of the height of the picture. Good lenses stay below 0.001.',
      { minimum: 0, maximum: 0.1 },
    ),
    vignette: parameter.number(
      1,
      'Share of the natural loss of light towards the edges, which follows from the angle of view: the fourth power of the cosine. 0 is none.',
      { minimum: 0, maximum: 1 },
    ),
    samples: parameter.integer(8, 'Colours that the light is split into.', { minimum: 3, maximum: 32 }),
  },
  build: ({ aberration, vignette, samples }) => [
    slot('lens.transmission', {
      description:
        'Share of the light that reaches a place of the sensor. angle is the cosine between the ray and the axis of the lens, uv the place in the picture.',
      signature: 'fn lens_transmission(uv: vec2f, angle: f32) -> vec3f',
      fallback: 'return vec3f(angle * angle * angle * angle);',
    }),
    pass.image('lensEffects', {
      reads: [read('scene.resolved', { as: 'source', stage: 'bloom' })],
      writes: [write('scene.resolved', { as: 'color', stage: 'lens' })],
      samplers: { smooth_: sampler() },
      uniforms: { aberration: f32(aberration), vignette: f32(vignette), samples: i32(samples) },
      program: {
        uses: ['lens.transmission'],
        code: wgsl`
          /** Red, green and blue in light at t between 0 (red) and 1 (blue). */
          fn spectrum(t: f32) -> vec3f {
            return saturate(1.5 - 4.0 * abs(vec3f(t) - vec3f(0.125, 0.5, 0.875)));
          }
          fn kernel(id: vec3u) -> Out {
            let size = vec2f(u.target_size.xy);
            let uv = (vec2f(id.xy) + 0.5) / size;
            let aspect = size.x / size.y;
            // From the middle, in heights of the picture.
            let place = (uv - 0.5) * vec2f(aspect, 1.0);
            var light = textureLoad(source, vec2i(id.xy), 0).rgb;
            // Each colour has an image of its own size (lateral aberration), so the shift grows evenly.
            let shift = place * u.aberration / (0.5 * length(vec2f(aspect, 1.0)));
            let width = length(shift) * size.y;
            if (width > 0.05) {
              var sum = vec3f(0.0);
              var total = vec3f(0.0);
              for (var i = 0; i < u.samples; i++) {
                let t = (f32(i) + 0.5) / f32(u.samples);
                let share = spectrum(t);
                let at = uv + shift * (t - 0.5) / vec2f(aspect, 1.0);
                sum += textureSampleLevel(source, smooth_, at, 0.0).rgb * share;
                total += share;
              }
              light = mix(light, sum / total, saturate(width / 0.05 - 1.0));
            }
            let slope = 2.0 * place / view.projection[1][1];
            let angle = 1.0 / sqrt(1.0 + dot(slope, slope));
            light *= mix(vec3f(1.0), lens_transmission(uv, angle), u.vignette);
            return Out(vec4f(light, 1.0));
          }
        `,
      },
    }),
    lever('lensEffects.aberration', {
      description: 'How far the colours are split.',
      controls: { kind: 'uniform', pass: 'lensEffects', name: 'aberration' },
      levels: aberration ? [0, aberration] : [0],
    }),
    lever('lensEffects.vignette', {
      description: 'Share of the natural loss of light towards the edges.',
      controls: { kind: 'uniform', pass: 'lensEffects', name: 'vignette' },
      levels: vignette ? [0, vignette] : [0],
    }),
  ],
})
