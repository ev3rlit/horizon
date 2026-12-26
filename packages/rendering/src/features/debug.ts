import { debugView } from '../ir/build'
import { defineFeature } from '../ir/feature'

/** Offers a look at the depth and the G-buffer. A view costs nothing until it is shown. */
export const frameDebug = defineFeature({
  id: 'debug.frame',
  category: 'debug',
  description: 'Debug views of depth, normal, albedo, roughness, metallic and motion.',
  parameters: {},
  build: () => [
    debugView('depth', {
      description: 'Distance along the view: white at the camera, half at 10 m, black at infinity.',
      resource: 'scene.depth',
      show: 'vec3f(value.x / (value.x + view.near * 0.1))',
    }),
    debugView('normal', {
      description: 'World normal, with -1 to 1 shown as 0 to 1. Black without a surface.',
      resource: 'gbuffer.normal',
      // Only a perfect mirror that faces +z has the same four zeros as an empty pixel.
      show: 'select(octahedral_decode(value.xy) * 0.5 + 0.5, vec3f(0.0), all(value == vec4f(0.0)))',
      uses: ['math.octahedral'],
    }),
    debugView('albedo', {
      description: 'Diffuse colour, encoded for the display.',
      resource: 'gbuffer.albedo',
      show: 'pow(value.rgb, vec3f(1.0 / 2.2))',
    }),
    debugView('roughness', {
      description: 'Perceptual roughness from 0 (black) to 1 (white).',
      resource: 'gbuffer.normal',
      show: 'vec3f(value.z)',
    }),
    debugView('metallic', {
      description: 'Metallic from 0 (black) to 1 (white).',
      resource: 'gbuffer.normal',
      show: 'vec3f(value.w)',
    }),
    debugView('motion', {
      description:
        'Movement on screen. Grey is still, and 16 pixels right or down is full red or green.',
      resource: 'gbuffer.motion',
      show: 'vec3f(value.xy * view.renderSize / 32.0 + 0.5, 0.5)',
    }),
  ],
})
