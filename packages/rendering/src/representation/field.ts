/** Pinned optical fields shared by the realtime and offline renderers. */
import { z } from 'zod'
import { observation } from '../engine'
import { fail } from '../ir/fault'
import type { Ray } from '../far/space/brick'
import type { Vec3 } from '../scene/types'
import { compile, provider } from './contract'
import { version } from './planner'
import type { SampledFrame } from './device-host'
import * as voxel from './voxel'
import { projector, TileMedium, type MediumWindow } from './tile-medium'

const vec = z.tuple([z.number(), z.number(), z.number()])
// Validate and detach together. A provider may also receive an ordinary,
// mutable array from resolveField. Never scale the caller's storage in place.
const coefficients = z.custom<number[]>(Array.isArray).transform((values, ctx) => {
  const copy = new Array<number>(values.length)
  for (let i = 0; i < copy.length; i++) {
    const x = values[i]
    if (!Number.isFinite(x) || x < 0) {
      ctx.addIssue({ code: 'custom', path: [i], message: 'Expected a finite non-negative cell.' })
      return z.NEVER
    }
    copy[i] = x
  }
  return copy
})
const grid = {
  band: z.string().trim().min(1),
  origin: vec,
  size: vec,
  cellM: z.number().positive(),
  values: coefficients,
}
const mediumSchema = z.discriminatedUnion('unit', [
  z.strictObject({ ...grid, unit: z.literal('1/m') }),
  z.strictObject({ ...grid, unit: z.literal('kg/m^3'), coefficient: z.number().nonnegative() }),
])
/** Cell averages with uniform reconstruction, X fastest, lengths in metres.
 * A mass extinction coefficient in m²/kg applies to exactly this component and band. */
export type MediumGrid = z.input<typeof mediumSchema>

/** Register this conversion as field.extinction@1 to combine it with standard.voxel operations. */
export const extinction = provider(
  z.strictObject({ band: z.string().trim().min(1) }),
  ({ band }, inputs) => {
    if (
      inputs.length !== 1 ||
      !inputs[0].provides.includes('medium') ||
      inputs[0].conditions?.band !== band
    )
      fail('representationConditions', ['band'], 'Expected one medium in the requested band.')
    return {
      provides: ['density'],
      conditions: { band, unit: '1/m', support: 'cellMean' },
      lost: ['sampleId', 'sourceId', 'surfaceHit'],
    }
  },
  ({ band }, [input]) => {
    if (input instanceof TileMedium) return input.acquire(band)
    const parsed = mediumSchema.safeParse(input)
    if (!parsed.success || parsed.data.band !== band)
      fail(
        'representationConditions',
        ['medium'],
        'Supply extinction or mass density with its coefficient and band.',
      )
    const m = parsed.data
    const density = m.values
    if (m.unit === 'kg/m^3' && m.coefficient !== 1)
      for (let i = 0; i < density.length; i++) density[i] *= m.coefficient
    return voxel.block({ origin: m.origin, cellM: m.cellM, size: m.size, density })
  },
)

function check(read: observation.Observation, key: string) {
  if (!observation.valid(read) || !read.permittedFields.includes(key))
    fail('authority', [key], 'A live grant is required for this medium.', {}, 'runtime')
  if (read.quality !== 'exact')
    fail('notReady', [key], 'A held projection needs a temporal error bound.', {}, 'runtime')
}

/** Compile once for a medium channel, then bind each new immutable observation separately. */
export function prepareMedium(key: string, band: string) {
  const output = key === 'extinction' ? 'optical' : 'extinction'
  const program = compile(
    {
      version: 1,
      subject: 'medium',
      offers: [{ id: output, from: key, use: 'field.extinction@1', options: { band } }],
      demands: [{ id: 'optics', requires: ['density'], conditions: { band, unit: '1/m' } }],
    },
    { [key]: { provides: ['medium'], conditions: { band } } },
    { 'field.extinction@1': extinction },
  )
  const windows = projector(key, band.trim())
  const bind = (read: observation.Observation, window?: MediumWindow) => {
    check(read, key)
    const tiled = window === undefined ? undefined : windows.bind(read, window)
    let cache: voxel.Block | undefined
    let released = false
    const valid = () => !released && observation.valid(read)
    const block = () => {
      if (released) fail('authority', [key], 'Released optical field.', {}, 'runtime')
      check(read, key)
      return (cache ??= program.evaluate(
        read,
        [output],
        tiled ? () => tiled : undefined,
      )[0] as voxel.Block)
    }
    return Object.freeze({
      version: Object.freeze(version(read)),
      band,
      valid,
      release() {
        released = true
        tiled?.release()
        cache = undefined
      },
      /** Work on the private optical projection, excluding detached exports and image pixels. */
      work() {
        const b = block()
        return (
          tiled?.work() ??
          Object.freeze({
            full: true,
            evaluated: b.density.length,
            copiedBytes: 0,
            allocatedBytes: b.density.byteLength + b.states.byteLength,
          })
        )
      },
      trace(ray: Ray, maxM?: number) {
        return voxel.integrate(block(), ray, maxM)
      },
      /** Return a detached display projection. The renderer can reuse this for the life of the pin. */
      sampled(radiance: Vec3 = [0, 0, 0]): SampledFrame {
        const b = block()
        const copy = voxel.block(b)
        tiled?.detach(copy)
        return { valid, volume: { block: copy, radiance } }
      },
      /** Orthographic +X through the entire YZ footprint. Top row is high Y.
       * Distances from the entrance face stop the ray at its first opaque hit. */
      image(width: number, height: number, depthM?: ArrayLike<number>) {
        const b = block()
        if (
          !Number.isSafeInteger(width) ||
          !Number.isSafeInteger(height) ||
          width <= 0 ||
          height <= 0 ||
          width > 16384 ||
          height > 16384 ||
          width * height > 2 ** 25 ||
          (depthM && depthM.length !== width * height)
        )
          fail(
            'representationConditions',
            ['size'],
            'Supply positive integer image extents and one distance per pixel.',
          )
        const [nx, ny, nz] = b.size
        const transmission = new Float64Array(width * height)
        // All rays terminating beyond the volume share one complete column integral.
        const columns = tiled?.columns(ny * nz) ?? new Float64Array(ny * nz).fill(-1)
        const extent = nx * b.cellM
        for (let y = 0, i = 0; y < height; y++) {
          const j = Math.floor(((height - y - 0.5) * ny) / height)
          for (let x = 0; x < width; x++, i++) {
            const k = Math.floor(((x + 0.5) * nz) / width)
            const column = j + ny * k
            const distance = depthM ? depthM[i] : extent
            if (!(distance >= 0) || !Number.isFinite(distance))
              fail('representationConditions', ['depth', i], 'Distance must be finite and non-negative.')
            if (distance >= extent && columns[column] >= 0) {
              transmission[i] = columns[column]
              continue
            }
            let tau = 0
            for (let s = 0; s < nx && s * b.cellM < distance; s++)
              tau += b.density[nx * column + s] * Math.min(b.cellM, distance - s * b.cellM)
            transmission[i] = Math.exp(-tau)
            if (distance >= extent) columns[column] = transmission[i]
          }
        }
        if (!valid()) fail('authority', [key], 'Expired optical field.', {}, 'runtime')
        return transmission
      },
    })
  }
  return Object.assign(bind, { clear: windows.clear })
}

export type Medium = ReturnType<ReturnType<typeof prepareMedium>>

/** Bind an exact, single-band medium to the caller's immutable observation. */
export function medium(read: observation.Observation, key: string, band = 'visible'): Medium {
  return prepareMedium(key, band)(read)
}
