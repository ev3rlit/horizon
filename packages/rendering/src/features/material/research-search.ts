import { z } from 'zod'
import { EngineFault, operation } from '../../engine'
import { canonical, compact, freeze } from '../../ir/data'
import { fault } from '../../ir/fault'
import { hashText } from '../../shader/hash'
import { gradeMaterial, type MaterialGrade, type MaterialComparison } from './research-quality'

type Costs = { gpuMs: number; memoryBytes: number; bytes: number; operations: number }
type Parameter = Readonly<{ min: number; max: number; value: number; locked?: boolean; unit?: string }>

/** Bounded declaration edits. The host resolves structure names against its pinned library. */
export type MaterialSearch = Readonly<{
  sourceDigest: string
  structures: readonly string[]
  parameters: Readonly<Record<string, Parameter>>
  slotsPerOrder: number
  excluded?: Readonly<Record<string, string>>
  seed?: number
  calibrationRevision?: string
  limits?: Partial<Costs>
}>

/** Stable candidate identity excludes the order, allowing two independent runs to be paired. */
export type MaterialTrial = Readonly<{
  id: string
  structure: string
  values: Readonly<Record<string, number>>
  order: 'structure' | 'parameter'
  sourceDigest: string
  seed: number
  remaining: number
}>

/** Missing resource measurements are kept as such and prevent a production selection. */
export type MaterialMeasurement = Readonly<{
  report: MaterialGrade & Partial<Pick<MaterialComparison, 'diagnostics'>>
  worstSeed?: number
  gpuMs?: number | null
  memoryBytes?: number
  bytes?: number
  operations?: number
}>

/** Every proposal consumes a slot, including a rejected, failed or duplicate declaration. */
export type MaterialAttempt = MaterialTrial &
  Readonly<{
    measurement?: MaterialMeasurement
    reason?: string
    errors: Readonly<Record<string, number>>
  }>

const costs = ['gpuMs', 'memoryBytes', 'bytes', 'operations'] as const
const valid = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0
function check(s: MaterialSearch) {
  if (
    !s.sourceDigest ||
    !s.structures.length ||
    s.structures.some((x) => !x) ||
    !Number.isSafeInteger(s.slotsPerOrder) ||
    s.slotsPerOrder < 1 ||
    !Number.isSafeInteger(s.seed ?? 7) ||
    Object.values(s.limits ?? {}).some((x) => !valid(x)) ||
    Object.values(s.excluded ?? {}).some((x) => !x.trim())
  )
    throw fault(
      'materialSearch',
      [],
      'Expected a pinned source, allowed structures, seed, budgets and exclusion reasons.',
    )
  for (const [key, p] of Object.entries(s.parameters)) {
    if (!key || !Number.isFinite(p.max - p.min) || !(p.min <= p.value && p.value <= p.max))
      throw fault(
        'materialSearch',
        ['parameters', key],
        'The starting value must be within its finite bounds.',
      )
  }
}

// The two signed probes always share a centre. Opening this plan per pair isolates candidate runs.
function probes() {
  const inputs = { value: z.number(), step: z.number(), index: z.int(), seed: z.int() }
  const { value, step, index, seed } = operation.inputs(inputs)
  const { collection: c, math: m } = operation
  const candidates = c.map(c.range(0, 2), (side) =>
    operation.fields({
      rank: m.keyedRandom(index, side, seed),
      value: m.add(value, m.multiply(step, m.subtract(m.multiply(2, side), 1))),
    }),
  )
  const plan = operation.compile(c.sortBy(candidates, c.asc('rank')), { inputs })
  if (!plan.ok) throw new EngineFault(plan.error)
  const compiled = plan.value
  return (value: number, step: number, index: number, seed: number) => {
    const pair = operation.execute(compiled, { inputs: { value, step, index, seed } })
    if (!pair.ok) throw new EngineFault(pair.error)
    return pair.value
  }
}

function errors(m: MaterialMeasurement) {
  const { report: r } = m
  const values: Record<string, number> = {}
  if (r.status === 'invalid' || gradeMaterial(r.scores).status === 'invalid') return values
  for (const [k, x] of r.scores.entries()) if (x !== null) values['score' + k] = 100 - x
  if (r.status === 'incomplete') {
    for (const key of [
      'colorQ',
      'colorTV',
      'roughnessQ',
      'metallicQ',
      'normalQ',
      'angleQ',
      'heightQ',
      'heightCorrelation',
      'lumaEnergyTV',
      'normalEnergyTV',
      'patchQ',
      'contrastQ',
      'gradientQ',
      'lightQ',
      'bright',
    ] as const) {
      const value = r.diagnostics?.[key]
      if (valid(value)) values[key] = value
    }
  }
  return values
}

function improves(a: MaterialAttempt, b: MaterialAttempt) {
  const fields = Object.keys(a.errors)
  if (fields.length !== Object.keys(b.errors).length || fields.some((k) => !(k in b.errors)))
    return false
  return fields.every((k) => a.errors[k] <= b.errors[k]) && fields.some((k) => a.errors[k] < b.errors[k])
}

function exclusion(m: MaterialMeasurement, limits: MaterialSearch['limits']) {
  if (m.report.status !== 'pass') return m.report.status
  const grade = gradeMaterial(m.report.scores)
  if (grade.status !== 'pass' || grade.emss !== m.report.emss) return 'invalid.grade'
  if (!valid(m.worstSeed) || m.worstSeed > 100) return 'worstSeed.missing'
  for (const k of costs) {
    const x = m[k]
    if (!valid(x)) return k + '.missing'
    if (x > (limits?.[k] ?? Infinity)) return k + '.limit'
  }
}

function dominates(a: MaterialAttempt, b: MaterialAttempt) {
  const x = a.measurement!,
    y = b.measurement!
  const deltas = [
    x.report.emss! - y.report.emss!,
    x.worstSeed! - y.worstSeed!,
    ...costs.map((k) => y[k]! - x[k]!),
  ]
  return deltas.every((x) => x >= 0) && deltas.some((x) => x > 0)
}

function priority(a: MaterialAttempt, b: MaterialAttempt) {
  const x = a.measurement!,
    y = b.measurement!
  return (
    x.gpuMs! - y.gpuMs! ||
    x.memoryBytes! - y.memoryBytes! ||
    x.bytes! - y.bytes! ||
    (a.id === b.id ? 0 : a.id < b.id ? -1 : 1)
  )
}

/** Run equal structure-first and parameter-first budgets and select the fastest eligible Pareto point.
 * Proxy comparisons require the same observations and never promote an incomplete result. */
export async function searchMaterials(
  search: MaterialSearch,
  evaluate: (trial: MaterialTrial) => MaterialMeasurement | Promise<MaterialMeasurement>,
) {
  check(search)
  const config = freeze(structuredClone(search))
  const {
    parameters,
    sourceDigest,
    seed = 7,
    calibrationRevision,
    slotsPerOrder,
    excluded = {},
  } = config
  const structures = config.structures.filter((x) => !Object.hasOwn(excluded, x))
  if (!structures.length) throw fault('materialSearch', ['structures'], 'No allowed structures remain.')
  const names = Object.keys(parameters).sort()
  const start = Object.fromEntries(names.map((k) => [k, parameters[k].value]))
  const axes = names.filter((k) => !parameters[k].locked && parameters[k].min < parameters[k].max)
  const pair = probes()
  const trials: MaterialAttempt[] = []
  const bestByEvidence = new Map<string, MaterialAttempt>()
  for (const order of ['structure', 'parameter'] as const) {
    const seen = new Set<string>()
    const steps = axes.map((k) => (parameters[k].max - parameters[k].min) / 4)
    let left = slotsPerOrder
    let best: MaterialAttempt | undefined
    async function submit(structure: string, values: MaterialTrial['values']) {
      const id = hashText(canonical({ sourceDigest, structure, values, seed, calibrationRevision }))
      const trial = freeze({ id, order, structure, values, sourceDigest, seed, remaining: --left })
      let measurement: MaterialMeasurement | undefined, reason: string | undefined
      if (seen.has(id)) reason = 'duplicate'
      else if (names.some((k) => !(values[k] >= parameters[k].min && values[k] <= parameters[k].max)))
        reason = 'outOfRange'
      else {
        try {
          measurement = compact(structuredClone(await evaluate(trial)))
          reason = exclusion(measurement, config.limits)
        } catch (error) {
          measurement = undefined
          reason = error instanceof Error ? error.message : 'evaluation.failed'
        }
      }
      seen.add(id)
      const attempt = freeze({
        ...trial,
        ...(measurement !== undefined && { measurement }),
        ...(reason !== undefined && { reason }),
        errors: measurement ? errors(measurement) : {},
      })
      trials.push(attempt)
      const evidence = Object.keys(attempt.errors).sort()
      if (!evidence.length) return
      if (!best || improves(attempt, best)) best = attempt
      const key = canonical(evidence)
      const old = bestByEvidence.get(key)
      if (!old || improves(attempt, old)) bestByEvidence.set(key, attempt)
    }
    await submit(structures[0], start)
    let next = 0
    async function tune(n: number) {
      while (n > 0 && left > 0 && axes.length) {
        const axis = next++ % axes.length,
          k = axes[axis]
        const origin = best,
          centre = origin?.values ?? start
        for (const p of pair(centre[k], steps[axis], next, seed)) {
          if (n === 0 || left === 0) break
          await submit(origin?.structure ?? structures[0], { ...centre, [k]: p.value })
          n--
        }
        if (best === origin) steps[axis] /= 2
      }
    }
    if (order === 'parameter') await tune(Math.max(1, left - (structures.length - 1)))
    const frozen = best?.values ?? start
    for (const structure of structures.slice(1)) {
      if (!left) break
      await submit(structure, frozen)
    }
    await tune(left)
  }
  const eligible = trials.filter((t) => t.measurement && !t.reason)
  const frontier = eligible.filter((x) => !eligible.some((y) => dominates(y, x))).sort(priority)
  const proxies = [...bestByEvidence.values()]
  return {
    sourceDigest,
    seed,
    ...(calibrationRevision !== undefined && { calibrationRevision }),
    excluded,
    trials,
    frontier,
    selected: frontier[0] ?? null,
    bestProxy: proxies[0] ?? null,
    proxies,
    remaining: 2 * slotsPerOrder - trials.length,
    evaluations: trials.filter((x) => x.reason !== 'duplicate' && x.reason !== 'outOfRange').length,
  }
}
