import { z } from 'zod'
import { observationMath as math, type spatialGrid } from '../../engine'
import { materialSpatialSource, type MaterialObservation } from './spatial'

const pattern = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('tiling') }),
  z.strictObject({
    kind: z.literal('grains'),
    threshold: z.number(),
    connectivity: z.union([z.literal(4), z.literal(8)]),
  }),
  z.strictObject({ kind: z.literal('cracks'), threshold: z.number() }),
  z.strictObject({ kind: z.literal('variation'), offsetM: z.tuple([z.number(), z.number()]) }),
  z.strictObject({ kind: z.literal('slope'), edges: z.array(z.number()).min(2) }),
])
export type MaterialPattern = z.input<typeof pattern>

/** Extract one physical pattern from a pinned material channel. Topology requires complete coverage. */
export function materialPattern(source: ReturnType<typeof spatialGrid>, request: MaterialPattern) {
  const spec = pattern.parse(request)
  const { shape, step, axisUnit, boundary, sample } = source.context
  const [width, height] = shape
  if (axisUnit !== 'm' || sample !== 'center') return { state: 'need', reason: 'coordinates' } as const
  if (spec.kind === 'slope' && (source.channel.quantity !== 'height' || source.channel.unit !== 'm'))
    return { state: 'need', reason: 'physicalHeight' } as const
  const lease = source.pin()
  try {
    const { values, validity, weights } = lease.read([
      [0, 0],
      [width, height],
    ])
    if (validity.some((v) => v > 1)) return { state: 'need', reason: 'missing' } as const
    const area = step[0] * step[1]
    const g: math.Grid = { width, height, spacing: step, values, mask: validity, weight: weights }
    const base = { state: 'ok', channel: source.channel, stamp: source.stamp } as const
    lease.check()
    switch (spec.kind) {
      case 'tiling':
        if (boundary !== 'repeat') return { state: 'need', reason: 'repeat' } as const
        return { ...base, kind: spec.kind, seam: math.seam(g), pitchM: math.periodicity(g) }
      case 'variation': {
        const { variogram, count } = math.pairs(g, g, spec.offsetM, boundary)
        return { ...base, kind: spec.kind, offsetM: spec.offsetM, variogram, count }
      }
      case 'slope': {
        const gradient = math.gradient(g, boundary).magnitude
        const histogram = math.histogram(
          { ...gradient, weight: weights ?? new Float64Array(values.length).fill(area) },
          spec.edges,
        )
        return { ...base, kind: spec.kind, areaM2: histogram }
      }
      case 'grains':
      case 'cracks': {
        if (validity.includes(0) || weights?.some((w) => w !== area))
          return { state: 'need', reason: 'coverage' } as const
        if (spec.kind === 'grains') {
          const shapes = math.shapes(g, spec.threshold, {
            connectivity: spec.connectivity,
            repeat: boundary === 'repeat',
          })
          return {
            ...base,
            kind: spec.kind,
            areaM2: shapes.map((s) => s.area),
            diameterM: shapes.map((s) => s.diameter),
          }
        }
        if (boundary === 'repeat') return { state: 'need', reason: 'periodicSkeleton' } as const
        const { length, branches, cycles, paths } = math.network(g, spec.threshold)
        return { ...base, kind: spec.kind, lengthM: length, branches, cycles, pathsM: paths }
      }
    }
  } finally {
    lease.release()
  }
}

/** Accumulate upper-hemisphere mass by azimuth and cosine elevation, excluding unmeasured directions. */
export function materialNormalDistribution(
  input: MaterialObservation,
  azimuthBins: number,
  cosineBins: number,
) {
  if (![azimuthBins, cosineBins].every((n) => Number.isInteger(n) && n >= 1 && n <= 256))
    throw RangeError('normal.bins')
  const mass = new Float64Array(azimuthBins * cosineBins)
  const { width, height } = input.samples
  const planes = []
  for (const role of ['normalX', 'normalY', 'normalZ'] as const) {
    const col = materialSpatialSource(input, role)
    if (col.state === 'need') return col
    const lease = col.source.pin()
    try {
      const { values, validity } = lease.read([
        [0, 0],
        [width, height],
      ])
      if (validity.some((x) => x > 1)) return { state: 'need', reason: 'missing' } as const
      planes.push({ values, validity })
    } finally {
      lease.release()
    }
  }
  let poleM2 = 0
  const [x, y, z] = planes
  const cell = (input.samples.extentM![0] * input.samples.extentM![1]) / (width * height)
  for (let i = 0; i < x.values.length; i++)
    if (x.validity[i] && y.validity[i] && z.validity[i]) {
      const area = cell * (input.coverage?.[i] ?? 1)
      if (!x.values[i] && !y.values[i]) {
        poleM2 += area
        continue
      }
      const turn = Math.atan2(y.values[i], x.values[i]) / (2 * Math.PI)
      const a = Math.floor((turn < 0 ? turn + 1 : turn) * azimuthBins) % azimuthBins
      const b = Math.min(cosineBins - 1, Math.floor(z.values[i] * cosineBins))
      mass[b * azimuthBins + a] += area
    }
  return { state: 'ok', azimuthBins, cosineBins, massM2: mass, poleM2 } as const
}
