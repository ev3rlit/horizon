import { z } from 'zod'
import { freeze } from '../ir/data'
import * as representation from '../representation'
import { compileBand, type BandObservation } from './band'
import { bandMetric, type FieldFrame, type RadiometricUnit } from './field-program'
import { angularCut, bandDraws } from './angular'

const methods = ['full', 'group', 'tree', 'cache', 'importance', 'reuse'] as const
export type BandMethod = (typeof methods)[number]
export type BandRoute = Omit<representation.Route, 'offer' | 'version'> & { method: BandMethod }
export type BandRequest = Readonly<{
  routes: readonly BandRoute[]
  budget: representation.Budget
  accuracy: { unit: RadiometricUnit; max: number } | { unit: RadiometricUnit; preview: true }
  previous?: BandMethod
  remaining?: number
  random?: readonly [number, number]
}>
type Answer = Readonly<{
  value: number
  bound: number | null
  terms: number
  history?: number
  method: BandMethod
}>

/** One immutable support per plan. The Field read remains revocable. Route costs
 * describe incremental execution, excluding shared scene and response preparation. */
export function bandExecution(frame: FieldFrame, input: BandObservation) {
  const { read, layout, emission } = frame.snapshot()
  const query = freeze(structuredClone(input))
  const geometry = compileBand(layout),
    source = geometry.emit(emission)
  const response = geometry.observe(query)
  const { weights, unit } = response
  const bins = layout.panels.map((p) => emission.values[p.id])
  const quantity = query.kind === 'wall' ? 'irradiance' : 'radiance'
  const conditions = { band: layout.band, basis: frame.basis, unit, measure: query.kind }
  const metric = bandMetric(unit)
  const keys = frame.dependencies
  if (keys.length > 128)
    throw RangeError('Batch more than 128 channels in a Field source before planning')
  const select = representation.provider(
    z.strictObject({ method: z.enum(methods) }),
    () => ({ provides: [quantity], conditions }),
    (o) => o.method,
  )
  const registry = representation.compile(
    {
      version: 1,
      subject: 'radiance.band',
      offers: methods.map((method) => ({
        id: 'route.' + method,
        from: [...keys],
        use: 'radiance.select@1',
        options: { method },
      })),
      demands: [{ id: 'value', requires: [quantity], conditions }],
    },
    Object.fromEntries(keys.map((k) => [k, { provides: ['field.input'] }])),
    { 'radiance.select@1': select },
  )
  let cached: Answer | undefined,
    cut: ReturnType<typeof angularCut> | undefined,
    draws: ReturnType<typeof bandDraws> | undefined
  let hits = 0,
    misses = 0
  function execute(method: BandMethod, max: number, random?: readonly [number, number]): Answer {
    switch (method) {
      case 'cache':
        if (!cached) throw RangeError('Cold radiance cache')
        hits++
        return { ...cached, terms: 0, method }
      case 'tree': {
        cut ??= angularCut(bins, weights)
        const { value, bound, visited } = cut(max)
        return { value, bound, terms: visited, method }
      }
      case 'importance':
      case 'reuse': {
        if (!random) throw RangeError('Sampling requires two random coordinates')
        draws ??= bandDraws(
          bins,
          weights,
          layout.panels.map((p) => p.width * p.height),
        )
        const result = draws(random[0], random[1], method === 'reuse')
        return {
          value: result.value,
          history: result.count,
          bound: null,
          terms: result.count > 1 ? 2 : 1,
          method,
        }
      }
      default: {
        const r = source.evaluate(response, method === 'group' ? max : undefined)
        return { value: r.value, bound: r.bound, terms: r.terms + r.boundTerms, method: r.method }
      }
    }
  }
  function run(request: BandRequest) {
    frame.guard()
    const { accuracy, budget, previous, remaining, random } = request
    const preview = 'preview' in accuracy && accuracy.preview === true && !('max' in accuracy)
    const max = 'max' in accuracy ? accuracy.max : 0
    if (accuracy.unit !== unit || (!preview && !('max' in accuracy)) || !Number.isFinite(max) || max < 0)
      throw RangeError('Invalid accuracy contract')
    const rejected: { method: BandMethod; reason: string }[] = []
    const routes: representation.Route[] = []
    for (const { method, ...route } of request.routes) {
      if (!methods.includes(method)) throw RangeError('Unsupported band method')
      if (method === 'group' && source.groupError(response) > max) {
        rejected.push({ method, reason: 'precision' })
        continue
      }
      const reason =
        method === 'cache'
          ? !cached
            ? 'cold'
            : cached.bound === null || cached.bound > max
              ? 'precision'
              : null
          : method === 'importance' || method === 'reuse'
            ? !preview
              ? 'estimate'
              : !random
                ? 'random'
                : null
            : null
      if (reason) {
        rejected.push({ method, reason })
        continue
      }
      // An unmeasured alternative cannot win an automatic race. A single fixed
      // route can still run without timings when no time ceiling was requested.
      if (
        budget.automatic &&
        request.routes.length > 1 &&
        (!route.measurement || route.measurement.profile !== budget.profile)
      ) {
        rejected.push({ method, reason: 'profile' })
        continue
      }
      // Charge the extra numeric payload of each prepared strategy, including
      // retained data from previous selections. Allocator overhead is not counted.
      const treeBytes = (2 * bins.length - 1) * 5 * 8
      const sampleBytes = (bins.length + 5) * 8
      const live =
        (cut || method === 'tree' ? treeBytes : 0) +
        (draws || method === 'importance' || method === 'reuse' ? sampleBytes : 0)
      routes.push({
        ...route,
        hostBytes: (route.hostBytes ?? 0) + live,
        offer: 'route.' + method,
        version: frame.version,
      })
    }
    const decision = representation.plan(
      registry,
      read,
      [
        {
          id: 'query',
          demand: 'value',
          routes,
          remaining,
          previous:
            previous && routes.some((r) => r.offer === 'route.' + previous)
              ? 'route.' + previous
              : undefined,
        },
      ],
      budget,
    )
    if (!decision.current) return { status: 'unresolved' as const, decision, rejected }
    const name = decision.current.choices[0].offer
    const [selected] = registry.evaluate(read, [name]) as [BandMethod]
    const answer = execute(selected, max, random)
    frame.guard()
    if (
      !Number.isFinite(answer.value) ||
      answer.value < 0 ||
      (!preview && answer.bound === null) ||
      (answer.bound !== null && (!Number.isFinite(answer.bound) || answer.bound > max))
    )
      throw RangeError('Invalid light result')
    if (selected !== 'cache') {
      misses++
      if (answer.bound !== null && (!cached || answer.bound < cached.bound!)) cached = answer
    }
    return freeze({
      status: 'ready' as const,
      answer: { ...answer, unit, metric, band: layout.band, version: frame.version },
      selected,
      decision,
      rejected,
    })
  }
  return Object.freeze({
    run,
    inspect: () => ({ hits, misses, entries: cached ? 1 : 0 }),
    clear() {
      cached = undefined
      cut = undefined
      draws = undefined
    },
  })
}
