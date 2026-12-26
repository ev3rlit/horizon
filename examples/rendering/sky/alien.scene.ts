/** A small dry planet: thin air full of red dust that swallows blue, a smaller sun, and clouds of
 * another make. */
import { feature, module, wgsl } from '@everlight/rendering'
import {
  atmosphere,
  cloudDome,
  cloudLayer,
  cloudShadows,
  cloudView,
  skySlots,
} from '@everlight/rendering/features'
import { skyScene } from './stage'

/** Two sheets with a gap between them instead of heaps. */
const sheets = feature(
  'example.sheets',
  { category: 'sky', description: 'Clouds in two thin sheets, one above the other.' },
  module('example.sheets', {
    description: 'Fills the build-up of clouds over their height.',
    fills: 'cloud.profile',
    code: wgsl`
      fn cloud_profile(height: f32, kind: f32) -> f32 {
        let low = 1.0 - abs(height - 0.12) / 0.12;
        let high = 1.0 - abs(height - 0.8) / 0.2;
        return saturate(2.0 * max(low, high * kind));
      }
    `,
  }),
)

export default skyScene({
  id: 'alien',
  sky: [
    skySlots({ radius: 3.39e6 }),
    atmosphere({
      ...{ rayleigh: [1.4e-7, 3.3e-7, 8.2e-7], rayleighHeight: 11000 },
      ...{ mie: [2.6e-5, 1.9e-5, 1.1e-5], mieAbsorption: [6e-7, 2.4e-6, 6.2e-6], mieHeight: 11000 },
      ...{ mieForward: 0.72, absorption: [0, 0, 0], ground: [0.32, 0.17, 0.09] },
    }),
    sheets,
    cloudLayer({
      ...{ bottom: 4000, top: 9000, extinction: 0.004, kind: 0.8, variety: 0.7 },
      ...{ shapeSize: 16000, softness: 0.2, wisps: 1, erosion: 0.6, lean: 5000 },
    }),
    cloudShadows({ range: 80000 }),
    cloudView(),
    cloudDome(),
  ],
  sun: { elevation: 14, azimuth: 0, illuminance: 55000, radius: 0.0031 },
  environment: { 'weather.cloudCoverage': 0.42, 'weather.wind': [20, 0, 9] },
  eye: [-1500, 60, 0],
  look: { azimuth: 16, pitch: 12 },
})
