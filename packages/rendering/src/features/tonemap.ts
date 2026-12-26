import { f32, pass, read, wgsl, write } from '../ir/build'
import { defineFeature, parameter } from '../ir/feature'
import { displayModule, exposureSlot } from './common/display'

/** Exposes `scene.resolved` with the camera and maps it to the range of the display. */
export const simpleToneMap = defineFeature({
  id: 'toneMapping.simple',
  category: 'output',
  description: 'Exposes the scene, compresses highlights and encodes sRGB.',
  parameters: {
    curve: parameter.choice(
      'reinhard',
      ['reinhard', 'linear'],
      'reinhard compresses luminance up to `white`; linear clips at 1.',
    ),
    white: parameter.number(4, 'Exposed luminance that reinhard maps to 1.', {
      minimum: 1,
      maximum: 1000,
    }),
  },
  build: ({ curve, white }) => [
    displayModule,
    exposureSlot,
    pass.image('toneMapping.simple', {
      reads: [read('scene.resolved', { as: 'source' })],
      writes: [write('display.color', { as: 'color', stage: 'toneMapping' })],
      ...(curve === 'reinhard' && { uniforms: { white: f32(white) } }),
      program: {
        uses: ['display.srgb', 'exposure.factor'],
        code: wgsl`
          fn kernel(id: vec3u) -> Out {
            var color = max(textureLoad(source, vec2i(id.xy), 0).rgb, vec3f(0.0)) * exposure_factor();
            ${
              curve === 'reinhard'
                ? wgsl`
                    // Reinhard et al. 2002, equation 4. On luminance it keeps the hue.
                    let l = dot(color, vec3f(0.2126, 0.7152, 0.0722));
                    color *= (1.0 + l / (u.white * u.white)) / (1.0 + l);`
                : ''
            }
            return Out(vec4f(display_encode(saturate(color)), 1.0));
          }
        `,
      },
    }),
  ],
})
