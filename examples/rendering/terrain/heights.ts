/** A mountain range that rose and was cut by streams, 8 km wide, made when the module is loaded. */
import {
  blurRaster,
  fields,
  gridOf,
  mapRasters,
  rasterizeField,
  resampleRaster,
  slideErosion,
  slopeRaster,
  streamErosion,
  waterErosion,
  type Raster,
} from '@everlight/rendering/features'

const width = 8192
const gridAt = (cells: number) => gridOf({ size: [width, width], spacing: width / cells })
/** Samples along each side, less one. */
export const cells = 1024

/** The main valley, along which the ground does not rise. */
const valley = fields.path([
  [-4600, 1500],
  [-2400, 900],
  [-900, 1100],
  [700, 500],
  [2300, 900],
  [4600, 300],
])
const fromValley = fields.add(
  fields.absolute(valley.side),
  fields.multiply(fields.fbm({ size: 1500, octaves: 3, seed: 3 }), 260),
)
/** What the ground is made of and how it rises changes slowly, so coarse rasters hold it. */
const coarse = (field: Parameters<typeof rasterizeField>[0]) => rasterizeField(field, gridAt(256))
/** 0 on the floor of the valley and 1 in the mountains. */
const mountains = coarse(fields.smooth(fromValley, 100, 2100))
/** Metres per year. */
const uplift = coarse(
  fields.multiply(
    fields.smooth(fromValley, 100, 2100),
    fields.remap(fields.fbm({ size: 2600, octaves: 3, seed: 7 }), [-0.7, 0.7], [0.0014, 0.0034]),
  ),
)
/** Bands of hard and soft rock that lie across the range. */
const erodibility = coarse(
  fields.multiply(
    fields.maximum(
      fields.add(1, fields.multiply(fields.fbm({ size: 1100, octaves: 5, gain: 0.6, seed: 9 }), 0.6)),
      0.35,
    ),
    2.4e-4,
  ),
)

/** Coarse steps make the large valleys, and each finer one adds smaller streams. */
function rise(): Raster {
  let heights = rasterizeField(
    fields.add(300, fields.multiply(fields.fbm({ size: 2200, octaves: 6, seed: 1 }), 30)),
    gridAt(128),
  )
  for (const [count, steps, years, rough] of [
    [128, 160, 2e4, 0],
    [256, 40, 6e3, 30],
    [512, 10, 4e3, 22],
    [cells, 4, 2e3, 9],
  ] as const) {
    const grid = gridAt(count)
    const bumps = rasterizeField(
      fields.multiply(fields.fbm({ size: (8 * width) / count, octaves: 3, seed: count }), rough),
      grid,
    )
    heights = streamErosion(
      mapRasters(
        [resampleRaster(heights, grid), bumps, resampleRaster(mountains, grid)],
        ([h, bump, share]) => h + bump * (0.12 + share),
      ),
      {
        uplift: resampleRaster(uplift, grid),
        erodibility: resampleRaster(erodibility, grid),
        // Ice widened the valleys: slopes change less along a stream than where only water works.
        ...{ concavity: 0.3, angle: 1.15, diffusion: 0.01, steps, years },
      },
    )
  }
  return heights
}
/** Crags break through where it is steep. */
function crags(smooth: Raster): Raster {
  const slopes = slopeRaster(blurRaster(smooth, 40))
  const crag = rasterizeField(fields.ridged({ size: 260, octaves: 6, gain: 0.5, seed: 33 }), smooth)
  return mapRasters(
    [smooth, slopes, crag],
    ([h, slope, k]) => h + 70 * (k - 0.62) * Math.min(1, Math.max(0, (slope - 0.35) / 0.4)),
  )
}
/** Loose rock slides until it rests, and rain washes it into gullies, fans and flat floors. */
const washed = waterErosion(slideErosion(crags(rise()), { angle: 1, steps: 12 }), {
  ...{ rain: 2e-3, evaporation: 0.03, capacity: 0.6, dissolving: 0.5, settling: 0.8 },
  ...{ seconds: 0.08, steps: 60 },
})

export const heights = washed.heights
