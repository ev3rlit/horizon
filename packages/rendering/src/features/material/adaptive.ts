import type { MaterialProjection } from './runtime-host'
import { materialPageDemand, mergeMaterialDemand } from './runtime-pages'
import { planMaterial, type MaterialExecution } from './planning'
import { whole, within, type Surface } from './node'
import { fail } from '../../ir/fault'

export type MaterialViewQuality = Readonly<{
  /** Finest and coarsest permitted square grid sizes, in texels. */
  maximum?: number
  minimum?: number
  /** Multiply screen pixel density before quantization. Defaults to one. */
  density?: number
}>

function limits({ maximum = 8192, minimum = 128, density = 1 }: MaterialViewQuality) {
  whole(maximum, 'maximum', 1, 8192)
  whole(minimum, 'minimum', 1, maximum)
  within(density, 'density', 0.125, 8)
  const coarsest = Math.log2(maximum / minimum)
  if (!Number.isInteger(coarsest) || coarsest > 7)
    fail('material.domain', ['minimum'], 'Use a dyadic grid with at most 128 pages per axis.')
  return { maximum, minimum, density, coarsest }
}
/** Reconcile all visible uses of one graph. The coarsest fallback is implicit, as in
 * createMaterialPages. A nearer view may need a different mip of the same area. */
export function materialViewDemand(
  projections: readonly MaterialProjection[],
  quality: MaterialViewQuality = {},
) {
  const { maximum, minimum, density, coarsest } = limits(quality)
  if (!projections.length) fail('material.domain', ['projections'], 'Supply at least one visible chart.')
  let visiblePixels = 0,
    resolution = minimum
  const regions = projections.flatMap(({ uv, pixels }) => {
    const [x, y] = pixels
    whole(x, 'pixels.x', 1, 1e6)
    whole(y, 'pixels.y', 1, 1e6)
    visiblePixels += x * y
    const result = materialPageDemand({
      uv,
      pixels: [Math.ceil(x * density), Math.ceil(y * density)],
      coarsest,
      interior: minimum,
      maxPages: 4 ** coarsest,
    })
    resolution = Math.max(resolution, maximum / 2 ** result[0].mip)
    return result
  })
  const pages = mergeMaterialDemand(regions, coarsest)
  return { coarsest, interior: minimum, resolution, visiblePixels, pages }
}
/** One aligned, overlapping window for close inspection. A window can move only by
 * half its side, leaving a stable inner quarter on either side of the probe. */
export function materialDetailWindow(
  view: Readonly<{
    center: readonly [number, number]
    pixelsPerTile: readonly [number, number]
    base: number
    side?: number
    maximum?: number
  }>,
) {
  const {
    center: [u, v],
    pixelsPerTile,
    base,
    side = 512,
    maximum = 8192,
  } = view
  within(u, 'u', 0, 1)
  within(v, 'v', 0, 1)
  whole(base, 'base', 1, maximum)
  if (side % 4 || side < 4) fail('material.domain', ['side'], 'Use a positive multiple of four.')
  const { resolution } = materialViewDemand([{ uv: [0, 0, 1, 1], pixels: pixelsPerTile }], {
    minimum: side,
    maximum,
  })
  if (resolution <= base || Math.max(...pixelsPerTile) <= base) return null
  const coordinate = (x: number) =>
    Math.max(
      0,
      Math.min(resolution - side, Math.round((x * resolution - side / 2) / (side / 2)) * (side / 2)),
    )
  return { resolution, region: { x: coordinate(u), y: coordinate(v), width: side, height: side } }
}
/** Choose the footprint, sample count, storage precision and legal execution path
 * together. Never substitute a cheaper path when the caller forced a mode. */
export function planMaterialView(
  id: string,
  root: Surface,
  request: Omit<MaterialExecution, 'width' | 'height' | 'visiblePixels'> &
    MaterialViewQuality &
    Readonly<{
      views: readonly MaterialProjection[]
      heightCheck?: Readonly<{ measuredHalfErrorM: number; maximumErrorM: number }>
    }>,
) {
  const { views, heightCheck, minimum, maximum, density, ...execution } = request
  const demand = materialViewDemand(views, { minimum, maximum, density })
  const size = demand.resolution
  const samples = execution.samples ?? (size >= 1024 ? 4 : 1)
  const tooCoarse =
    heightCheck &&
    within(heightCheck.measuredHalfErrorM, 'measuredHalfErrorM', 0, 1e6) >=
      within(heightCheck.maximumErrorM, 'maximumErrorM', 1e-12, 1e6)
  if (tooCoarse && execution.precision === 'half' && execution.mode !== 'direct') {
    fail(
      'material.precision',
      ['precision'],
      'The supplied height error exceeds the requested half precision limit.',
    )
  }
  const precision = execution.precision ?? (tooCoarse ? 'full' : 'half')
  const plan = planMaterial(id, root, {
    ...execution,
    precision,
    width: size,
    height: size,
    visiblePixels: demand.visiblePixels,
    samples,
  })
  return { ...plan, demand, precision, samples }
}
