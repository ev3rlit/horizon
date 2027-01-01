import { z } from 'zod'
import { digest, snapshot } from '../../cinematic/data.js'
import { EngineFault } from '../../result.js'
import type { Grid } from '../math/grid.js'
import { haar } from '../math/scales.js'
import { execute, type Descriptor } from './execute.js'
import { compile, input, moments, profile, request } from './profile.js'
import { compare } from './records.js'
import { grid, reject, type Source, type XY } from './source.js'

const names = ['micro', 'meso', 'macro'] as const
type Band = (typeof names)[number]
export type ScaleOptions = { levels?: number; bands?: readonly Band[] }
const selection = z.strictObject({
  levels: z.int().min(2).max(30).default(3),
  bands: z
    .array(z.enum(names))
    .nonempty()
    .refine((ids) => new Set(ids).size === ids.length)
    .default(() => [...names]),
})

/** Reusable spatial IR over fine and intermediate residual fields and coarse block means. */
export function scaleProfile({ quantity, unit }: { quantity: string; unit: string }) {
  const term = (id: Band) => moments(input(id, { quantity, unit }))
  return profile({ micro: term('micro'), meso: term('meso'), macro: term('macro') })
}

function meanBlocks(field: Grid): Grid {
  const { width, height, low } = haar(field)
  // The orthonormal 2D Haar low coefficient is twice the cell mean.
  for (let i = 0; i < low.length; i++) low[i] *= 0.5
  return { width, height, values: low }
}

function detail(field: Grid, parent: Grid): Grid {
  const stride = field.width / parent.width
  const values = Float64Array.from(field.values, (value, i) => {
    const x = Math.floor((i % field.width) / stride)
    const y = Math.floor(i / (field.width * stride))
    return value - parent.values[y * parent.width + x]
  })
  return { ...field, values }
}

function spacing(source: Source, cells: number): XY {
  const [x, y] = source.context.step
  return [x * cells, y * cells]
}

function footprint(id: Band, levels: number) {
  return id === 'micro' ? 2 : 2 ** levels
}

type ScaleResult = { state: 'ok'; descriptor: Descriptor } | { state: 'need'; reason: string }

/** Observe block-aligned population deviations in channel units. The grid origin fixes the Haar phase.
 * For block means B2 and Bk with k = 2^levels, measure SD(x − B2), SD(B2 − Bk) and SD(Bk).
 * Complete, uniformly weighted blocks make their variances additive, including the coarse field. */
export async function scaleDescriptor(source: Source, options: ScaleOptions = {}): Promise<ScaleResult> {
  const { bands, levels } = selection.parse(snapshot(options))
  const { context, channel, stamp } = source
  const [width, height] = context.shape
  const depth = bands.every((id) => id === 'micro') ? 1 : levels
  const size = 2 ** depth
  source.guard()
  if (context.sample !== 'center' || width % size || height % size)
    return { state: 'need', reason: 'incompleteBlocks' }
  if (bands.includes('macro') && width * height === size * size)
    return { state: 'need', reason: 'singleBlock' }
  const plan = compile(request(scaleProfile(channel), bands))
  if (!plan.ok) throw new EngineFault(plan.error)
  const lease = source.pin()
  try {
    const { values, validity, weights } = lease.read([[0, 0], context.shape])
    if (validity.some((flag) => flag !== 1)) return { state: 'need', reason: 'incompleteCoverage' }
    if (weights?.some((w) => w !== weights[0])) return { state: 'need', reason: 'nonuniformWeights' }
    const field = { width, height, values }
    const fine = meanBlocks(field)
    let coarse = fine
    for (let i = 1; i < depth; i++) coarse = meanBlocks(coarse)
    const bindings: Record<string, Source> = {}
    for (const id of bands) {
      const layer = id === 'micro' ? detail(field, fine) : id === 'meso' ? detail(fine, coarse) : coarse
      bindings[id] = grid({
        ...context,
        ...channel,
        ...layer,
        precision: 'f64',
        evidence: 'derived',
        step: spacing(source, width / layer.width),
        stamp: { ...stamp, lineage: digest(['haar@1', stamp, id, footprint(id, levels)]) },
      })
    }
    const result = await execute(plan.value, bindings)
    lease.check()
    if (!result.ok) throw new EngineFault(result.error)
    // moments@1 exports the mean as its scalar. Give the SD projection its own profile identity.
    const features: Descriptor['features'] = {}
    for (const id of bands) {
      const feature = result.value.features[id]
      const value = (feature.details as { standardDeviation?: number })?.standardDeviation
      if (feature.state !== 'ok' || value === undefined || !Number.isFinite(value))
        return { state: 'need', reason: 'undefinedDeviation' }
      features[id] = {
        ...feature,
        value,
        scale: spacing(source, footprint(id, levels)),
        details: { moments: feature.details, sourceEvidence: channel.evidence },
      }
    }
    return {
      state: 'ok',
      descriptor: snapshot({
        ...result.value,
        profile: digest(['haar.standardDeviation@1', depth, result.value.profile]),
        features,
      }),
    }
  } finally {
    lease.release()
  }
}

function layout({ context, channel }: Source) {
  const { quantity, role, unit, datum, encoding } = channel
  return digest([context, quantity, role, unit, datum, encoding])
}

/** Compare block-aligned amplitudes. Signed deltas are candidate minus reference. */
export async function scaleResiduals(
  reference: Source | undefined,
  candidate: Source | undefined,
  options: ScaleOptions = {},
) {
  const config = selection.parse(snapshot(options))
  const { bands, levels } = config
  const source = reference ?? candidate
  const metadata = {
    unit: source?.channel.unit ?? 'unknown',
    axisUnit: source?.context.axisUnit ?? 'unknown',
    step: source?.context.step ?? null,
    referenceEvidence: reference?.channel.evidence ?? null,
    candidateEvidence: candidate?.channel.evidence ?? null,
  }
  function need(reason: string) {
    const rows = bands.map((id) => ({
      id,
      state: 'need' as const,
      reason,
      ...metadata,
      scale: source ? spacing(source, footprint(id, levels)) : null,
      reference: null,
      candidate: null,
      delta: null,
      distance: null,
    }))
    return snapshot({ state: 'need' as const, reason, rows, comparison: null })
  }
  if (!reference || !candidate) return need('missingSource')
  if (layout(reference) !== layout(candidate)) return need('incompatible')
  const a = await scaleDescriptor(reference, config)
  if (a.state === 'need') return need(a.reason)
  const b = await scaleDescriptor(candidate, config)
  reference.guard()
  candidate.guard()
  if (b.state === 'need') return need(b.reason)
  const comparison = compare(a.descriptor, b.descriptor)
  const rows = bands.map((id) => {
    const match = comparison.rows.find((r) => r.feature === id) ?? reject('missing', id)
    const { scale, reference, candidate, delta, distance } = match
    return { id, state: 'ok' as const, ...metadata, scale, reference, candidate, delta, distance }
  })
  return snapshot({ state: 'ok' as const, rows, comparison })
}
