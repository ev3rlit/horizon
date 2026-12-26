/** A front of towers comes in from one side. Its weather is a field, so it could as well be painted
 * or computed. */
import {
  atmosphere,
  cloudDome,
  cloudLayer,
  cloudShadows,
  cloudView,
  declareField,
  fields,
  skySlots,
} from '@everlight/rendering/features'
import { skyScene } from './stage'

/** Everything below travels with the wind. */
const against = fields.multiply(fields.input('cloud.drift', 2), -1)
const uneven = fields.multiply(fields.fbm({ size: 9000, octaves: 3, seed: 4 }), 2600)
const behind = fields.add(fields.coordinate('x'), uneven)
const front = fields.shift(fields.smooth(behind, 1000, 9000), against)

export default skyScene({
  id: 'storm',
  sky: [
    skySlots(),
    atmosphere({ mie: [1.2e-5, 1.2e-5, 1.2e-5] }),
    declareField('cloud.coverage', fields.mix(0.22, 0.92, front), {
      ...{ description: 'Few clouds before the front, no gaps behind it.', space: 'world-xz' },
      range: [0, 1],
    }),
    declareField('cloud.kind', fields.mix(0.45, 1, front), {
      ...{ description: 'Heaps before the front, towers in it.', space: 'world-xz' },
      range: [0, 1],
    }),
    cloudLayer({ bottom: 900, top: 6500, extinction: 0.09, shapeSize: 11000, lean: 1500 }),
    cloudShadows({ range: 60000 }),
    cloudView(),
    cloudDome(),
  ],
  sun: { elevation: 28, azimuth: 150 },
  environment: { 'weather.wind': [-14, 0, 2] },
  eye: [-2600, 80, 200],
  look: { azimuth: 8, pitch: 13, fov: 70 },
})
