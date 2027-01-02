import { z } from 'zod'
import { EngineFault, observation, virtualField, type Result, type Vec3 } from '../engine'
import { statistics } from '../representation'
import { vector } from './field'

const nonnegative = z.number().nonnegative()
export const opticalMedium = z.strictObject({
  source: z.string().min(1),
  owner: z.string().min(1),
  distance: z.number().positive(),
  steps: z.int().min(1).max(4096).default(1),
  albedo: nonnegative.max(1).default(0),
  incident: nonnegative.default(0),
})
export type OpticalMedium = z.input<typeof opticalMedium>
function take<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

/** A pinned extinction field in inverse metres, sampled by Virtualized Field
 * at segment midpoints. The input is a scalar or the engine's volume field. */
export function fieldTransmission(
  read: observation.Observation,
  band: string,
  medium: Pick<OpticalMedium, 'source' | 'owner' | 'steps'>,
  start: Vec3,
  displacement: Vec3,
) {
  const { source, owner, steps } = medium
  const extinction = virtualField.define(source, {
    owner,
    domain: {
      axes: 'xyz',
      unit: 'm',
      space: read.frameOfReference,
      clock: read.producerClock,
      boundary: 'reject',
    },
    value: {
      shape: 'scalar',
      quantity: 'extinction',
      unit: '1/m',
      band,
      basis: 'linear',
      support: 'point',
    },
  })
  const path = virtualField.derive(
    source === 'through' ? 'segment' : 'through',
    'transmittance@1',
    [extinction],
    {
      band,
      path: 'radiance',
      unit: 'm',
      displacement: [...vector.parse(displacement)],
      steps: steps ?? 1,
    },
  )
  const [x, y, z] = vector.parse(start)
  const plan = take(
    virtualField.compile({
      fields: [extinction, path],
      outputs: { transmission: virtualField.at(path, { x, y, z }) },
    }),
  )
  const reader = take(plan.open({ observation: read, providers: { [source]: { owner, unit: '1/m' } } }))
  try {
    return take(reader.read()).values.transmission
  } finally {
    reader.release()
  }
}

/** Ordered transfer of radiometric, single-band segments. The source function
 * is constant over an interval. No interval may cover a path length twice. */
export function opticalPath(
  segments: readonly {
    from: number
    to: number
    transmission: number
    albedo: number
    incident: number
  }[],
) {
  let end = 0
  return statistics.over(
    segments.map(({ from, to, transmission, albedo, incident }, index) => {
      if (!(
        from >= end &&
        Number.isFinite(to) &&
        to > from &&
        albedo >= 0 &&
        albedo <= 1 &&
        incident >= 0 &&
        Number.isFinite(incident)
      ))
        throw RangeError('Invalid or overlapping path')
      end = to
      return { id: String(index), light: incident * albedo * (1 - transmission), transmission }
    }),
  )
}
