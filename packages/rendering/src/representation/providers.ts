import { z } from 'zod'
import { fail } from '../ir/fault'
import { provider, direct, type Supply } from './contract'
import { statistics, points, voxel } from './domains'
import { augment } from './composition'
import { extinction } from './field'
import { selected } from './session'
import { sampledHost, type SampledFrame } from './device-host'
import { bakeBrick, intersectBrick, type Brick, type Ray } from '../far/space/brick'
import type { Mesh } from '../scene/types'

const none = z.strictObject({})
const vec = z.tuple([z.number(), z.number(), z.number()])
function expect(inputs: readonly Supply[], ...channels: string[]) {
  if (inputs.length !== channels.length) fail('representation', ['from'], 'Wrong number of inputs.')
  channels.forEach((key, i) => {
    if (!inputs[i].provides.includes(key))
      fail('representation', ['from', i], 'Incompatible result.', { key })
  })
}
const mode = z.enum(['points', 'surfels'])
function density(value: unknown) {
  const input = value as voxel.Block
  const block = voxel.block(input)
  if (input.hasDensity === false || !block.hasDensity)
    fail('representationConditions', ['density'], 'Occupancy is not extinction.')
  return block
}
const filter = z.enum(['coverage', 'slope', 'color'])
const domain = z.strictObject({
  id: z.string().min(1),
  basis: z.string().min(1),
  measure: z.string().min(1),
  band: z.string().min(1),
  direction: vec,
  epoch: z.string().min(1).optional(),
})

/** Native calls and external calls share the same registration and expansion path. */
export const standard = Object.freeze({
  'field.extinction@1': extinction,
  'source.direct@1': direct,
  'mesh.brick@1': provider(
    z.strictObject({ size: z.union([z.literal(8), z.literal(16)]) }),
    (_, inputs) => {
      expect(inputs, 'mesh')
      return { ...inputs[0], provides: [...inputs[0].provides, 'brick'] }
    },
    ({ size }, [value]) => bakeBrick(value as Mesh, size),
  ),
  'mesh.intersect@1': provider(
    none,
    (_, inputs) => {
      expect(inputs, 'brick', 'ray')
      return { provides: ['surfaceHit', 'face'], conditions: { geometry: 'triangle' } }
    },
    (_, [brick, ray]) => intersectBrick(brick as Brick, ray as Ray),
  ),
  'points.select@1': provider(
    z.strictObject({ mode }),
    (options, inputs) => {
      expect(inputs, 'points', 'ray')
      if (options.mode === 'surfels') expect(inputs, 'frame', 'ray')
      const surfel = options.mode === 'surfels'
      return {
        provides: ['sampleId', ...(surfel ? ['surfaceHit'] : [])],
        conditions: { geometry: surfel ? 'surfel' : 'sample' },
      }
    },
    ({ mode }, [raw, ray]) => {
      const b = points.block(raw as points.Block)
      return mode === 'surfels' ? points.surface(b, ray as Ray) : points.select(b, ray as Ray)
    },
  ),
  'voxel.integrate@1': provider(
    z.strictObject({ maxM: z.number().positive().optional() }),
    (_, inputs) => {
      expect(inputs, 'density', 'ray')
      return { provides: ['transmission', 'opticalDepth'], lost: ['sampleId', 'sourceId', 'surfaceHit'] }
    },
    ({ maxM }, [raw, ray]) => {
      const result = voxel.integrate(density(raw), ray as Ray, maxM)
      if (result.transmission === null)
        fail('notReady', ['density'], 'The requested segment crosses an unmeasured cell.')
      return result
    },
  ),
  'statistics.estimate@1': provider(
    domain,
    (options, inputs) => {
      expect(inputs, 'areaSamples')
      const { basis, measure, band, direction, epoch } = options
      if (Math.abs(Math.hypot(...direction) - 1) > 1e-6)
        fail('representationConditions', ['direction'], 'Expected unit direction.')
      const conditions: Record<string, string> = {
        basis,
        measure,
        band,
        direction: direction.join(','),
        ...(epoch !== undefined && { epoch }),
      }
      for (const [key, value] of Object.entries(conditions)) {
        if (inputs[0].conditions?.[key] !== value)
          fail('representationConditions', [key], 'Area samples require matching observation evidence.')
      }
      const bounds = Object.fromEntries(
        Object.entries(inputs[0].bounds ?? {}).filter(([key]) => key === 'coverageAbs'),
      )
      return {
        provides: [
          'tile',
          'coverage',
          ...['slope', 'color'].filter((k) => inputs[0].provides.includes(k)),
        ],
        conditions: { ...inputs[0].conditions, ...conditions },
        bounds,
        lost: [
          'sampleId',
          'sourceId',
          'surfaceHit',
          ...['face', 'topology'].filter((channel) => inputs[0].provides.includes(channel)),
        ],
      }
    },
    (options, [samples], { supply }) => {
      const tile = statistics.estimate(options, samples as statistics.Sample[])
      if (!tile.area.mass) fail('notReady', [options.id], 'The measurement has no support.')
      if (
        tile.area.covered > 0 &&
        ((supply.provides.includes('slope') && !tile.moments) ||
          (supply.provides.includes('color') && !tile.hasColor))
      )
        fail('representationConditions', [options.id], 'Missing measured values on the covered surface.')
      return tile
    },
  ),
  'points.display@1': provider(
    z.strictObject({ mode }),
    (options, inputs) => {
      expect(inputs, 'points')
      if (options.mode === 'surfels') expect(inputs, 'frame')
      return {
        ...inputs[0],
        provides: ['display', 'sampleId', ...(options.mode === 'surfels' ? ['surfaceHit'] : [])],
        bounds: Object.fromEntries(
          Object.entries(inputs[0].bounds ?? {}).filter(([key]) => key === 'edgeM' || key === 'edgePx'),
        ),
      }
    },
    ({ mode }, [value]): SampledFrame => {
      const block = points.block(value as points.Block)
      if (mode === 'surfels' && block.samples.some((s) => !s.normal))
        fail('representation', ['frame'], 'Missing surfel orientation.')
      return { points: [{ block, mode }] }
    },
  ),
  'voxel.display@1': provider(
    z.strictObject({ radiance: vec }),
    (_, inputs) => {
      expect(inputs, 'density')
      return { provides: ['display', 'transfer'], lost: ['sampleId', 'sourceId', 'surfaceHit'] }
    },
    ({ radiance }, [value]): SampledFrame => {
      const block = density(value)
      if (block.states.some((s) => s >= voxel.unknown))
        fail('notReady', ['density'], 'Missing extinction measurements.')
      return { volume: { block, radiance } }
    },
  ),
  'surface.filter@1': provider(
    z.strictObject({ write: z.array(filter).min(1) }),
    ({ write }, inputs) => {
      expect(inputs, 'display', 'tile')
      return augment(inputs[0], inputs[1], write)
    },
    ({ write }, [base, extra]): SampledFrame => {
      const frame = base as SampledFrame
      if (!frame.points?.length)
        fail('representation', ['points'], 'An attribute filter requires sampled geometry.')
      return {
        ...frame,
        points: frame.points.map((batch) => {
          // A completely removed surface has no slope to evaluate and contributes no samples.
          if (!batch.block.samples.length) return batch
          if (batch.statistics)
            fail('representationWriter', ['statistics'], 'Use one explicit filter per batch.')
          return { ...batch, statistics: extra as statistics.Tile, filter: write }
        }),
      }
    },
  ),
  'display.volume@1': provider(
    none,
    (_, inputs) => {
      expect(inputs, 'display', 'transfer')
      return augment(inputs[0], inputs[1], ['transfer'])
    },
    (_, [base, extra]): SampledFrame => {
      const frame = base as SampledFrame,
        volume = (extra as SampledFrame).volume
      if (!volume || frame.volume)
        fail('representationWriter', ['volume'], 'Expected a single optical volume.')
      return { ...frame, volume }
    },
  ),
})

/** No mutable global current-frame pointer. Input probes see a zero-sized selection. */
export function displayHost() {
  return sampledHost((c) => {
    const value = selected(c)
    if (!c.display && value === undefined) return {}
    const frame = value as SampledFrame
    if (!frame || (!frame.points && !frame.volume))
      fail('representation', ['display'], 'Expected a selected display value.')
    return frame
  })
}
