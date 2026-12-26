import { module, slot, wgsl } from '../../ir/build'

/** Turns linear colour into what an sRGB display expects. */
export const displayModule = module('display.srgb', {
  description: 'Encodes linear colour for an sRGB display.',
  code: wgsl`
    fn display_encode(c: vec3f) -> vec3f {
      let low = c * 12.92;
      let high = 1.055 * pow(max(c, vec3f(0.0031308)), vec3f(1.0 / 2.4)) - 0.055;
      return select(high, low, c <= vec3f(0.0031308));
    }
  `,
})

/** Lets a feature that measures the picture take over from the settings of the camera. */
export const exposureSlot = slot('exposure.factor', {
  description:
    'What luminance is multiplied by before tone mapping. Without a meter it follows from aperture, shutter and ISO of the camera.',
  signature: 'fn exposure_factor() -> f32',
  fallback: 'return view.exposure;',
  unit: 'm^2/cd',
})
/** The exposure for passes that come before the meter of a frame, such as the temporal resolve,
 * whose result is what the meter looks at. */
export const previousExposureSlot = slot('exposure.previous', {
  description:
    'Like exposure.factor, but for passes that run before the picture is metered. A meter answers with what it found in the previous frame. Only use it to weigh colours, not to scale the result.',
  signature: 'fn exposure_previous() -> f32',
  fallback: 'return view.exposure;',
  unit: 'm^2/cd',
})
