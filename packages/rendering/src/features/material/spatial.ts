import { spatialGrid } from '../../engine'
import { fault } from '../../ir/fault'
import { materialSamples, type MaterialTile } from './bake'
import { importMaterialChannel, materialPixelCount } from './image-channel'
import type { MaterialSampleSet } from './research-samples'

type Grid = Parameters<typeof spatialGrid>[0]
type Access = Parameters<typeof spatialGrid>[1]
export type MaterialObservationChannel =
  'height' | 'roughness' | 'luminance' | 'normalX' | 'normalY' | 'normalZ' | 'metallic'
/** Registered top-left cell centres. Heights must already be in metres relative to the declared datum. */
export type MaterialObservation = Readonly<{
  samples: Pick<MaterialSampleSet, 'width' | 'height'> &
    Partial<
      Pick<MaterialSampleSet, 'extentM' | 'color' | 'heightM' | 'normal' | 'roughness' | 'metallic'>
    >
  commit: string
  datum?: string
  normalY?: 'up' | 'down'
  colorEncoding?: 'linear' | 'srgb8'
  boundary: NonNullable<Grid['boundary']>
  origin?: Grid['origin']
  coverage?: ArrayLike<number>
  validity?: Partial<Record<MaterialObservationChannel, ArrayLike<number>>>
  evidence?: Partial<Record<MaterialObservationChannel, NonNullable<Grid['evidence']>>>
}>

/** Decode a whole bake relative to the mid-plane of each layer stack, preserving partial coverage. */
export function materialSpatialTile(
  tile: MaterialTile,
  extentM: MaterialSampleSet['extentM'],
  commit: string,
  boundary: MaterialObservation['boundary'],
): MaterialObservation {
  if (
    tile.x ||
    tile.y ||
    tile.planes.length !== 4 ||
    tile.planes.some((p) => p.length !== tile.width * tile.height * 4)
  )
    throw fault('materialGrid', ['tile'], 'Expected a complete registered tile.')
  const decoded = materialSamples(tile, extentM)
  const heightM = Float32Array.from(decoded.heightM!, (h, i) => h - 0.5 * tile.planes[3][4 * i + 3])
  const coverage = Float32Array.from(decoded.roughness, (_, i) => tile.planes[0][4 * i + 3])
  return {
    samples: { ...decoded, heightM },
    commit,
    datum: 'neutral',
    normalY: 'up',
    colorEncoding: 'linear',
    boundary,
    coverage: coverage.every((c) => c === 1) ? undefined : coverage,
  }
}

const need = (
  reason: 'missingChannel' | 'heightDatum' | 'normalAxis' | 'colorTransfer' | 'coordinates',
) => ({ state: 'need', reason }) as const
function invalid(key: string): never {
  throw fault(
    'materialChannel',
    [key],
    'Expected registered finite values in the declared material convention.',
  )
}

/** Bind one measured PBR channel to a detached spatial source. Missing calibration never invents a map. */
export function materialSpatialSource(
  input: MaterialObservation,
  role: MaterialObservationChannel,
  access?: Access,
) {
  const { samples, commit, boundary, origin, coverage } = input
  const { width, height, extentM } = samples
  if (!extentM) return need('coordinates')
  const n = materialPixelCount(width, height)
  const validity = input.validity?.[role]
  const step = [extentM[0] / width, extentM[1] / height] as const
  if ((validity && validity.length !== n) || (coverage && coverage.length !== n) || !commit || !boundary)
    invalid(role)
  const weights =
    coverage &&
    Float64Array.from(coverage, (c) => {
      if (!(c >= 0 && c <= 1)) invalid('coverage')
      return c * step[0] * step[1]
    })
  const active = (i: number) => (validity?.[i] ?? 1) === 1 && (coverage?.[i] ?? 1) > 0
  let values: ArrayLike<number>
  let encoding = 'linear'
  let evidence: Grid['evidence'] = 'measured'
  if (role === 'height') {
    if (!samples.heightM) return need('missingChannel')
    if (!input.datum) return need('heightDatum')
    values = samples.heightM
  } else if (role === 'luminance') {
    if (!samples.color) return need('missingChannel')
    if (input.colorEncoding !== 'linear' && input.colorEncoding !== 'srgb8') return need('colorTransfer')
    if (samples.color.length !== 3 * n) invalid(role)
    const rgba = new Float64Array(4 * n)
    for (let i = 0; i < n; i++)
      if (active(i)) for (let c = 0; c < 3; c++) rgba[4 * i + c] = samples.color[3 * i + c]
    values = importMaterialChannel(
      width,
      height,
      rgba,
      'luma',
      input.colorEncoding === 'linear' ? 'float' : 'srgb8',
    )
    encoding = input.colorEncoding + '-to-linear-Y'
    evidence = 'derived'
  } else if (role === 'metallic' || role === 'roughness') {
    const map = samples[role]
    if (!map) return need('missingChannel')
    for (let i = 0; i < n; i++) if (active(i) && !(map[i] >= 0 && map[i] <= 1)) invalid(role)
    values = map
  } else {
    if (!samples.normal) return need('missingChannel')
    if (input.normalY !== 'up' && input.normalY !== 'down') return need('normalAxis')
    const axis = { normalX: 0, normalY: 1, normalZ: 2 }[role]
    if (axis === undefined || samples.normal.length !== 3 * n) invalid(role)
    const out = new Float64Array(n)
    for (let i = 0; i < n; i++)
      if (active(i)) {
        const k = 3 * i,
          z = samples.normal[k + 2]
        const length = Math.hypot(samples.normal[k], samples.normal[k + 1], z)
        if (!(Math.abs(length - 1) <= 0.02 && z >= 0)) invalid(role)
        out[i] = (samples.normal[k + axis] * (axis === 1 && input.normalY === 'down' ? -1 : 1)) / length
      }
    values = out
    encoding = 'tangent-' + input.normalY + '-to-GL'
  }
  const grid = spatialGrid(
    {
      width,
      height,
      values,
      step,
      commit,
      boundary,
      origin,
      role,
      validity,
      weights,
      evidence: input.evidence?.[role] ?? evidence,
      encoding,
      ...(role === 'height'
        ? { unit: 'm', quantity: 'height', datum: input.datum }
        : { unit: 'normalized', quantity: 'ratio' }),
    },
    access,
  )
  return { state: 'ok', source: grid } as const
}
