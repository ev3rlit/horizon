import { z } from 'zod'
import { attempt, type Result } from '../engine'
import { define } from '../ir/compose'
import { fault } from '../ir/fault'
import type { Document } from '../ir/types'
import { createRaster, declareField, fields, rasterFeature, type Raster } from './field'
import { curvatureRaster, slopeRaster, wetnessRaster } from './terrain/flow'

const interval = (value: z.ZodNumber) =>
  z
    .tuple([value, value])
    .readonly()
    .refine(([lo, hi]) => hi > lo && Number.isFinite(hi - lo), 'Expected a finite increasing interval.')
const nonnegative = interval(z.number().nonnegative())

/** Bounds in the units of each source. Wetness is the logarithmic topographic index.
 * Slope is rise/run, curvature is in 1/m, and sediment is depth in m. */
export const groundMaskRangesSchema = z.strictObject({
  slope: nonnegative,
  curvature: interval(z.number()),
  wetness: interval(z.number()),
  sediment: nonnegative.optional(),
})
export type GroundMaskRanges = Readonly<z.input<typeof groundMaskRangesSchema>>
export type GroundMaskInputs = Readonly<{
  /** The full drainage area, independent of the moving detail window. */
  bed: Raster
  /** Actual availability of water from 0 to 1. Omit it to get topographic potential alone. */
  moisture?: Raster
  /** Supply a matching sediment range when providing this raster. */
  sediment?: Raster
}>
export const groundMaskChannels = Object.freeze({
  slope: 0,
  curvature: 1,
  wetness: 2,
  sediment: 3,
} as const)
const maskId = 'ground.masks'

function checkSamples(name: keyof GroundMaskInputs, source: Raster, bed: Raster) {
  if (
    source.channels !== 1 ||
    source.columns !== bed.columns ||
    source.rows !== bed.rows ||
    source.data.length !== bed.columns * bed.rows ||
    source.spacing !== bed.spacing ||
    source.origin[0] !== bed.origin[0] ||
    source.origin[1] !== bed.origin[1]
  )
    throw fault('groundMask', [name], 'An input needs one number at every sample of the bed grid.')
  for (let k = 0; k < source.data.length; k++) {
    const value = source.data[k]
    if (!Number.isFinite(value) || (name !== 'bed' && value < 0) || (name === 'moisture' && value > 1))
      throw fault(
        'groundMask',
        [name, 'data', k],
        'Expected finite heights, nonnegative sediment and moisture in [0,1].',
      )
  }
}

/** Creates a linear RGBA raster shared by fieldHost and sampleRaster. Clamp each normalized
 * value before applying moisture. Absent sediment is represented by zero in the fourth channel. */
export function deriveGroundMasks(inputs: GroundMaskInputs, ranges: GroundMaskRanges): Result<Raster> {
  return attempt(
    () => {
      const parsed = groundMaskRangesSchema.safeParse(ranges)
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        throw fault('groundMask', ['ranges', ...issue.path.map(String)], issue.message)
      }
      const { bed, moisture, sediment } = inputs
      const bounds = parsed.data
      if ((sediment === undefined) !== (bounds.sediment === undefined))
        throw fault('groundMask', ['sediment'], 'Supply sediment depths and their range together.')
      checkSamples('bed', bed, bed)
      if (moisture !== undefined) checkSamples('moisture', moisture, bed)
      if (sediment !== undefined) checkSamples('sediment', sediment, bed)
      const data = new Float32Array(bed.data.length * 4)
      function write(
        name: keyof typeof groundMaskChannels,
        raw: Raster,
        [lo, hi]: readonly [number, number],
      ) {
        const channel = groundMaskChannels[name]
        const factor = name === 'wetness' ? moisture?.data : undefined
        for (let k = 0; k < raw.data.length; k++) {
          const value = raw.data[k]
          if (!Number.isFinite(value))
            throw fault(
              'groundMask',
              [name, 'data', k],
              'Ground derivative lies outside the finite raster range.',
            )
          const normalized = Math.max(0, Math.min(1, (value - lo) / (hi - lo)))
          data[4 * k + channel] = normalized * (factor?.[k] ?? 1)
        }
      }
      write('slope', slopeRaster(bed), bounds.slope)
      write('curvature', curvatureRaster(bed), bounds.curvature)
      write('wetness', wetnessRaster(bed), bounds.wetness)
      if (sediment && bounds.sediment) write('sediment', sediment, bounds.sediment)
      return createRaster(bed, data, 4)
    },
    'runtime',
    'render.groundMask',
  )
}

/** Supply `ground.masks` to fieldHost and include environmentSlots(). The slots `ground.slope`,
 * `ground.curvature`, `environment.wetness` and `ground.sediment` accept world positions so the
 * same mask works on terrain and on ordinary meshes at any height above it. */
export function groundMaskDocument(size: readonly [number, number]): Document {
  if (size.length !== 2 || !size.every((n) => Number.isSafeInteger(n) && n >= 2))
    throw fault('groundMask', ['size'], 'A mask grid needs at least 2 by 2 samples.')
  const declare = (name: keyof typeof groundMaskChannels) => {
    const id = name === 'wetness' ? 'environment.wetness' : 'ground.' + name
    const sample = fields.raster(maskId, { channel: groundMaskChannels[name] })
    return declareField(id, fields.drape(sample, 0), {
      slot: name !== 'wetness',
      space: 'world',
      unit: 'normalized',
      range: [0, 1],
    })
  }
  return define(
    maskId,
    rasterFeature(maskId, { size, channels: 4, precision: 'full' }),
    declare('slope'),
    declare('curvature'),
    declare('wetness'),
    declare('sediment'),
  )
}
