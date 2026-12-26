/** Broken heaps of cloud while the sun goes down behind them. */
import {
  atmosphere,
  cloudDome,
  cloudLayer,
  cloudShadows,
  cloudView,
  skySlots,
} from '@everlight/rendering/features'
import { skyScene } from './stage'

export default skyScene({
  id: 'sunset',
  sky: [
    skySlots(),
    atmosphere(),
    cloudLayer({ bottom: 1800, top: 4200, kind: 0.6, variety: 0.5, spread: 9000 }),
    cloudShadows(),
    cloudView(),
    cloudDome(),
  ],
  sun: { elevation: 3, azimuth: 0 },
  environment: { 'weather.cloudCoverage': 0.4, 'weather.wind': [8, 0, 3] },
  eye: [-1500, 60, 0],
  look: { azimuth: 14, pitch: 9 },
})
