/** Clear-space, single-band transport. Geometry and emission change independently. */
import { z } from 'zod'
import { cross, directionalLight, EngineFault, normalize } from '../engine'
import { freeze } from '../ir/data'
import { aperture, box, firstSurface, panelShape, panelWeights, receiver, vector } from './field'
import { mirrorDirection } from './optics'

const panel = panelShape
  .extend({ group: z.string().min(1) })
  .refine(
    (p) => Math.hypot(...cross(normalize(p.direction), normalize(p.right))) > 1e-10,
    'Parallel axes',
  )
const layout = z.strictObject({
  band: z.string().trim().min(1),
  panels: z.array(panel).min(1),
  blockers: z.array(box).default([]),
})
const observation = z.discriminatedUnion('kind', [
  aperture.extend({ kind: z.literal('pixel') }),
  receiver.extend({ kind: z.literal('wall') }),
  receiver.extend({ kind: z.literal('mirror'), eye: vector }),
])
const emission = z.strictObject({
  band: z.string().min(1),
  unit: z.literal('W/(m^2*sr)'),
  values: z.record(z.string(), z.number().nonnegative()),
})
export type BandLayout = z.input<typeof layout>
export type BandObservation = z.input<typeof observation>
export type BandEmission = z.input<typeof emission>

function weighted(bins: readonly number[], weights: readonly number[]) {
  const result = directionalLight({ bins }, weights)
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

/** One geometry snapshot. Prepare each response once, then share each emission
 * snapshot across all observers. An edit to geometry requires a new layout. */
export function compileBand(input: BandLayout) {
  const { band, panels, blockers } = layout.parse(input)
  const ids = new Map<string, number>(),
    groups = new Map<string, number[]>()
  panels.forEach(({ id, group }, i) => {
    if (ids.has(id)) throw RangeError('Duplicate panel')
    ids.set(id, i)
    const indices = groups.get(group) ?? []
    indices.push(i)
    groups.set(group, indices)
  })
  const rows = [...groups.values()]
  function prepare(input: BandObservation) {
    const query = observation.parse(input)
    const weights = panels.map(() => 0)
    function hit(direction: readonly [number, number, number], weight: number) {
      const { hit, front } = firstSurface(query.position, direction, panels, blockers)
      if (hit && front) weights[ids.get(hit.id)!] += weight
    }
    if (query.kind === 'wall') {
      const angle = panelWeights({ position: query.position, normal: query.normal }, panels, blockers)
      for (let i = 0; i < panels.length; i++) weights[i] = angle(i)
    } else if (query.kind === 'mirror') {
      hit(mirrorDirection(query.eye, query.position, query.normal), 1)
    } else {
      const total = query.samples.reduce((s, x) => s + x.weight, 0)
      if (!Number.isFinite(total)) throw RangeError('Invalid aperture weight')
      for (const s of query.samples) hit(s.direction, s.weight / total)
    }
    const sums = rows.map((row) => row.reduce((s, i) => s + weights[i], 0))
    // Since the deviations of the values sum to zero, subtracting the
    // mean weight leaves the residual unchanged. Bound it with the L1 norm.
    const spread = rows.map((row, k) =>
      // Equal coefficients imply exact grouping even if their rounded sum
      // divided by the count would differ from the original coefficient.
      row.every((i) => weights[i] === weights[row[0]])
        ? 0
        : row.reduce((s, i) => s + Math.abs(weights[i] - sums[k] / row.length), 0),
    )
    return freeze({
      weights,
      sums,
      spread,
      uniform: spread.every((x) => x === 0),
      unit: query.kind === 'wall' ? ('W/m^2' as const) : ('W/(m^2*sr)' as const),
    })
  }
  const prepared = new WeakSet<ReturnType<typeof prepare>>()
  function observe(query: BandObservation) {
    const response = prepare(query)
    prepared.add(response)
    return response
  }
  function emit(input: BandEmission) {
    const snapshot = emission.parse(input)
    if (snapshot.band !== band || Object.keys(snapshot.values).length !== ids.size)
      throw RangeError('Band or support mismatch')
    const bins = panels.map(({ id }) => {
      if (!Object.hasOwn(snapshot.values, id)) throw RangeError('Missing panel')
      return snapshot.values[id]
    })
    const means = rows.map((row) => row.reduce((s, i) => s + bins[i], 0) / row.length)
    if (!means.every(Number.isFinite)) throw RangeError('Invalid group mean')
    const deviations = rows.map((row, k) =>
      row.reduce((d, i) => Math.max(d, Math.abs(bins[i] - means[k])), 0),
    )
    function groupError(response: ReturnType<typeof observe>) {
      if (!prepared.has(response)) throw RangeError('Stale geometry or direction basis')
      if (rows.length === bins.length) return Infinity
      return response.uniform ? 0 : weighted(deviations, response.spread)
    }
    function evaluate(response: ReturnType<typeof observe>, tolerance?: number) {
      if (!prepared.has(response)) throw RangeError('Stale geometry or direction basis')
      if (tolerance !== undefined && (!Number.isFinite(tolerance) || tolerance < 0))
        throw RangeError('Invalid tolerance')
      const { weights, sums, unit } = response
      const attempt = tolerance !== undefined && rows.length < bins.length
      const boundTerms = attempt && !response.uniform ? rows.length : 0
      if (attempt) {
        const bound = groupError(response)
        if (bound <= tolerance)
          return {
            band,
            unit,
            value: weighted(means, sums),
            method: 'group' as const,
            bound,
            terms: means.length,
            boundTerms,
          }
      }
      return {
        band,
        unit,
        value: weighted(bins, weights),
        method: 'full' as const,
        bound: 0,
        terms: bins.length,
        boundTerms,
      }
    }
    return { evaluate, groupError }
  }
  return { observe, emit }
}
