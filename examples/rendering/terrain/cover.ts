/** What covers the ground, from its slope, height, water and light: a map with one channel each. */
import {
  curvatureRaster,
  blurRaster,
  declareField,
  fields,
  mapRasters,
  packRasters,
  rasterFeature,
  rasterizeField,
  skyRaster,
  slopeRaster,
  wetnessRaster,
} from '@everlight/rendering/features'
import { cells, heights } from './heights'

const smooth = (value: number, from: number, to: number) => {
  const t = Math.min(Math.max((value - from) / (to - from), 0), 1)
  return t * t * (3 - 2 * t)
}
const slope = slopeRaster(blurRaster(heights, 12))
const hollow = curvatureRaster(blurRaster(heights, 40))
const water = wetnessRaster(blurRaster(heights, 16))
const patches = rasterizeField(fields.fbm({ size: 420, octaves: 6, gain: 0.55, seed: 41 }), heights)

/** Snow stays high up, longer in hollows and on the side away from the sun, never on walls. */
const snow = mapRasters([heights, slope, hollow, patches], ([h, s, c, n]) => {
  const line = 770 - 190 * n - 9000 * Math.min(Math.max(c, -0.015), 0.02)
  return smooth(h, line - 70, line + 130) * smooth(s, 1.15, 0.75)
})
const moisture = mapRasters([water], ([w]) => smooth(w, 4, 11))
/** Plants need soil, water and warmth. */
const plants = mapRasters(
  [heights, slope, moisture, patches],
  ([h, s, m, n]) =>
    smooth(s, 0.78 + 0.12 * n, 0.5 + 0.12 * n) *
    smooth(h, 820 + 200 * n, 560 + 200 * n) *
    (0.78 + 0.22 * m),
)
const sky = skyRaster(heights)

/** Snow, plants, moisture, and the light of the sky that the mountains leave. */
export const cover = packRasters([snow, plants, moisture, sky])

const channel = (name: string, at: number, description: string) =>
  declareField(`cover.${name}`, fields.raster('cover', { channel: at }), {
    ...{ slot: true, range: [0, 1], description },
  })
export const coverParts = [
  rasterFeature('cover', {
    ...{ size: [cells + 1, cells + 1], channels: 4, precision: 'byte' },
    description: 'Snow, plants, moisture and open sky.',
    meaning: 'share, 0 to 1',
  }),
  channel('snow', 0, 'Where snow stays.'),
  channel('plants', 1, 'Where plants grow.'),
  channel('sky', 3, 'Share of the sky that the ground sees.'),
  declareField('environment.moisture', fields.raster('cover', { channel: 2 }), {
    range: [0, 1],
    description: 'Moisture of the ground, from the water that gathers there.',
  }),
  /** Boulders and turf that stand out of the ground near the camera. */
  declareField(
    'terrain.detail',
    fields.multiply(
      fields.add(fields.multiply(fields.ridged({ size: 5, octaves: 4, seed: 51 }), 0.9), -0.45),
      fields.subtract(1, fields.multiply(fields.raster('cover', { channel: 1 }), 0.8)),
      fields.subtract(1, fields.multiply(fields.raster('cover', { channel: 0 }), 0.85)),
    ),
    { unit: 'm', range: [-0.6, 0.6], description: 'Bumps between the samples.' },
  ),
]
