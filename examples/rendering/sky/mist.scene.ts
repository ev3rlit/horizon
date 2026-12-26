/** Mist that filled a valley over night, torn into banks by a light wind, in the first sun. */
import {
  atmosphere,
  declareField,
  fields,
  groundFog,
  mediumMarch,
  skySlots,
} from '@everlight/rendering/features'
import { skyScene } from './stage'

const carried = fields.multiply(fields.input('cloud.drift', 2), -1)
const banks = fields.fbm({ size: 420, octaves: 4, seed: 9, space: 'volume' })

export default skyScene({
  id: 'mist',
  sky: [
    skySlots(),
    atmosphere({ mie: [8e-6, 8e-6, 8e-6] }),
    // It lies nearly level, so hills stand out of it like islands.
    groundFog({ extinction: 0.012, base: 0, depth: 12, falloff: 14, follow: 0.35 }),
    declareField('fog.amount', fields.shift(fields.smooth(banks, -0.7, 0.8), carried), {
      ...{ description: 'Banks of mist that the wind carries.', range: [0, 1] },
    }),
    mediumMarch({ range: 8000, steps: 48 }),
  ],
  sun: { elevation: 9, azimuth: 0 },
  environment: { 'weather.wind': [1.5, 0, 0.5] },
  eye: [-2400, 130, 100],
  look: { azimuth: 24, pitch: -4, fov: 50 },
})
