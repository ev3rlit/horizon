/** Open water in a light breeze with an old swell below it, an hour before sunset. */
import {
  foamPattern,
  spectralWaves,
  swell,
  waterMesh,
  waterShading,
  windSea,
} from '@everlight/rendering/features'
import { waterScene } from './stage'

export default waterScene({
  id: 'calm',
  water: [
    spectralWaves({
      systems: [
        windSea({ wind: [4.2, 1.5], fetch: 30000 }),
        swell({ height: 0.5, period: 9, toward: [0.4, 1] }),
      ],
    }),
    waterMesh(),
    foamPattern(),
    waterShading(),
  ],
  sun: { elevation: 14, azimuth: 8 },
  eye: [0, 3, 0],
  look: { azimuth: 0, pitch: -6, fov: 60 },
})
