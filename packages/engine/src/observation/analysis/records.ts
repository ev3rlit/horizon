import { z } from 'zod'
import { snapshot, digest } from '../../cinematic/data.js'
import { reject, type Region, type XY } from './source.js'
import type { Descriptor, Feature } from './execute.js'
import * as metrics from '../../metrics/index.js'
import { distributionDistance } from '../math/index.js'
import * as operation from '../../operation/index.js'
import { EngineFault, type Result } from '../../result.js'

function read<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
export type Distance = 'absolute' | 'relative' | 'tv' | 'wasserstein' | 'jensenShannon'
export type Difference = {
  feature: string
  unit: string
  channel: string
  state: Feature['state']
  region: Region
  scale: XY
  reference: number | null
  candidate: number | null
  delta: number | null
  relative: number | null
  distance: number | null
  excess: number | null
  change: number | null
  previousDistance: number | null
  reason?: string
  evidence: string[]
  residual?: number[]
}
export type Comparison = {
  schema: 'spatial-comparison'
  version: 1
  key: string
  reference: string
  profile: string
  rule: string
  rows: Difference[]
}
export type Rule = { metric?: Distance; tolerance?: number; support?: number[] }
function aligned(a: Descriptor, b: Descriptor) {
  const layout = (d: Descriptor) =>
    Object.entries(d.context)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, { context, channel }]) => [
        k,
        context,
        channel.quantity,
        channel.role,
        channel.unit,
        channel.datum,
        channel.encoding,
      ])
  if (a.profile !== b.profile || digest(layout(a)) !== digest(layout(b)))
    reject('incompatible', 'context')
}
/** Compare only like quantities. Improvement is a negative distance change. */
export function compare(
  a: Descriptor,
  b: Descriptor,
  rules: Record<string, Rule> = {},
  previous?: Comparison,
): Comparison {
  aligned(a, b)
  const reference = digest(a),
    candidate = digest(b),
    rule = digest(rules)
  if (
    previous &&
    (previous.reference !== reference || previous.profile !== a.profile || previous.rule !== rule)
  )
    reject('incompatible', 'previous')
  for (const k of Object.keys(rules)) if (!Object.hasOwn(a.features, k)) reject('missing', k)
  const differences = Object.entries(a.features).map(([feature, x]): Difference => {
    const y = b.features[feature]
    if (!y || x.unit !== y.unit || x.role !== y.role || digest(x.region) !== digest(y.region))
      reject('incompatible', feature)
    const { metric = x.distribution ? 'tv' : 'absolute', tolerance = 0, support } = rules[feature] ?? {}
    if (
      !['absolute', 'relative', 'tv', 'wasserstein', 'jensenShannon'].includes(metric) ||
      !Number.isFinite(tolerance) ||
      tolerance < 0
    )
      reject('invalidRule', feature)
    const missing = [x, y].find((f) => f.state !== 'ok')
    const delta = x.value !== undefined && y.value !== undefined ? y.value - x.value : null
    const relative = delta !== null && x.value ? Math.abs(delta / x.value) : null
    let distance: number | null = null,
      residual: number[] | undefined
    if (!missing) {
      if (metric === 'relative') distance = relative
      else if (metric === 'absolute') distance = delta === null ? null : Math.abs(delta)
      else {
        if (
          !x.distribution ||
          !y.distribution ||
          digest(x.details ?? null) !== digest(y.details ?? null)
        )
          reject('incompatible', feature)
        const d = distributionDistance(x.distribution, y.distribution, support)
        distance = d?.[metric] ?? null
        residual = d?.delta
      }
    }
    const prev = previous?.rows.find((r) => r.feature === feature)?.distance ?? null
    return {
      feature,
      unit: x.unit,
      channel: x.role,
      region: x.region,
      scale: x.scale ?? reject('incompatible', feature, 'scale'),
      state: missing?.state ?? (distance === null ? 'undefined' : 'ok'),
      reference: x.value ?? null,
      candidate: y.value ?? null,
      delta,
      relative,
      distance,
      previousDistance: prev,
      change: prev !== null && distance !== null ? distance - prev : null,
      excess: distance === null ? null : Math.max(0, distance - tolerance),
      ...(distance === null
        ? { reason: missing?.reason ?? (metric === 'relative' ? 'zeroReference' : 'empty') }
        : {}),
      ...(residual ? { residual } : {}),
      evidence: [reference, candidate],
    }
  })
  return snapshot({
    schema: 'spatial-comparison',
    version: 1,
    reference,
    profile: a.profile,
    rule,
    key: digest([reference, candidate, rule, previous?.key ?? null]),
    rows: differences,
  })
}
export const evaluationSchema = z.strictObject({
  schema: z.literal('spatial-evaluation'),
  version: z.literal(1),
  checks: z
    .array(
      z.strictObject({
        id: z.string().min(1),
        from: z.string(),
        reference: z.string().optional(),
        distance: z.enum(['absolute@1', 'relative@1']).optional(),
        min: z.number().optional(),
        max: z.number().optional(),
        unit: z.string(),
        required: z.boolean(),
      }),
    )
    .min(1),
  objective: z
    .array(
      z.strictObject({
        check: z.string(),
        value: z.enum(['distance', 'observed']),
        weight: z.number().nonnegative(),
        scale: z.number().positive(),
      }),
    )
    .default([]),
})
export type Observation = {
  unit: string
  value?: number
  interval?: readonly [number, number]
  state?: string
  role?: string
}
/** Evaluate constraints independently of a reference. Bounds that straddle a limit are undecided. */
export function evaluate(document: unknown, inputs: Record<string, Observation>) {
  const d = evaluationSchema.parse(document),
    ids = new Set<string>()
  const checks = d.checks.map((c) => {
    const lo = c.min ?? -Infinity,
      hi = c.max ?? Infinity
    if (
      ids.has(c.id) ||
      lo > hi ||
      (!Number.isFinite(lo) && !Number.isFinite(hi)) ||
      !!c.reference !== !!c.distance
    )
      reject('constraint', c.id)
    ids.add(c.id)
    const x = inputs[c.from],
      r = c.reference ? inputs[c.reference] : undefined
    if ((x && x.unit !== c.unit) || (r && (c.unit !== r.unit || (x && x.role !== r.role))))
      reject('incompatible', c.id)
    const available = (o: Observation | undefined) =>
      o && (!o.state || o.state === 'ok') ? o : undefined
    const v = available(x)?.value,
      ref = available(r)?.value
    const distance =
      ref === undefined || v === undefined
        ? null
        : c.distance === 'relative@1'
          ? ref
            ? Math.abs((v - ref) / ref)
            : null
          : Math.abs(v - ref)
    const observed = v ?? null
    const actual = c.reference ? distance : observed
    function bounds(o: Observation | undefined) {
      const sample = available(o)
      if (!sample) return
      const interval =
        sample.interval ??
        (sample.value === undefined ? undefined : ([sample.value, sample.value] as const))
      if (!interval) return
      const [a, b] = interval
      if (
        !Number.isFinite(a) ||
        !Number.isFinite(b) ||
        a > b ||
        (sample.value !== undefined &&
          (!Number.isFinite(sample.value) || sample.value < a || sample.value > b))
      )
        reject('constraint', c.id)
      return interval
    }
    const a = bounds(x),
      b = bounds(r)
    // A reference interval containing zero does not bound relative error.
    let l: number | null = null,
      h: number | null = null
    if (!c.reference && a) [l, h] = a
    else if (a && b && !(c.distance === 'relative@1' && b[0] <= 0 && b[1] >= 0)) {
      const extremes = a.flatMap((i) =>
        b.map((j) => Math.abs(i - j) / (c.distance === 'relative@1' ? Math.abs(j) : 1)),
      )
      l = a[1] >= b[0] && b[1] >= a[0] ? 0 : Math.min(...extremes)
      h = Math.max(...extremes)
    }
    if (l !== null && h !== null && (!Number.isFinite(l) || !Number.isFinite(h) || h < l))
      reject('constraint', c.id)
    const status =
      l === null || h === null
        ? 'need'
        : h < lo || l > hi
          ? 'fail'
          : l >= lo && h <= hi
            ? 'pass'
            : 'need'
    return {
      id: c.id,
      required: c.required,
      observed,
      distance,
      status,
      interval: l === null ? null : [l, h],
      delta: actual === null ? null : actual - Math.min(hi, Math.max(lo, actual)),
    }
  })
  let score: number | null = 0
  for (const term of d.objective) {
    const c = checks.find((c) => c.id === term.check) ?? reject('constraint', term.check)
    const value = c[term.value]
    score = value === null || score === null ? null : score + (value * term.weight) / term.scale
  }
  const required = checks.filter((c) => c.required)
  return snapshot({
    key: digest([d, inputs]),
    checks,
    score,
    status: required.some((c) => c.status === 'fail')
      ? 'fail'
      : required.some((c) => c.status === 'need')
        ? 'need'
        : 'pass',
  })
}
export type Query = {
  feature?: string
  region?: Region
  scale?: XY
  channel?: string
  state?: string
  sort?: 'excess' | 'distance' | 'change'
  desc?: boolean
  limit?: number
}
const schema = { rows: z.array(z.object({ feature: z.string(), rank: z.number(), index: z.int() })) }
const columns = operation.inputs(schema)
const order = read(
  operation.compile(operation.collection.sortBy(columns.rows, operation.collection.asc('rank')), {
    inputs: schema,
  }),
)
export function rows(c: Comparison, q: Query = {}) {
  if (q.limit !== undefined && (!Number.isSafeInteger(q.limit) || q.limit < 0))
    reject('invalidQuery', 'limit')
  const counts: Record<string, number> = {}
  const selected = c.rows
    .filter((r) => {
      counts[r.state] = (counts[r.state] ?? 0) + 1
      return (
        (!q.feature || r.feature === q.feature) &&
        (!q.region || digest(q.region) === digest(r.region)) &&
        (!q.scale || q.scale.every((x, i) => x === r.scale[i])) &&
        (!q.channel || r.channel === q.channel) &&
        (!q.state || r.state === q.state)
      )
    })
    .sort((a, b) => (a.feature < b.feature ? -1 : a.feature > b.feature ? 1 : 0))
  const keys = selected.map((r, index) => {
    const x = r.state === 'ok' ? r[q.sort ?? 'excess'] : null
    return { index, feature: r.feature, rank: x === null ? Number.MAX_VALUE : q.desc === false ? x : -x }
  })
  const indices = read(operation.execute(order, { inputs: { rows: keys } }))
  return { counts, rows: indices.slice(0, q.limit ?? indices.length).map((i) => selected[i.index]) }
}
export function fingerprint(d: Descriptor, scales: Record<string, number>) {
  const vector = Object.keys(scales)
    .sort()
    .map((k) => {
      const f = d.features[k],
        s = scales[k]
      if (!(s > 0 && Number.isFinite(s))) reject('invalidScale', k)
      return f?.state === 'ok' && f.value !== undefined ? f.value / s : null
    })
  return snapshot({ source: digest(d), version: 1, scales, vector })
}
/** Use bounded gauge identities. The detailed rows stay in the observation record. */
export function telemetry() {
  const ids = ['ok', 'need', 'partial', 'undefined', 'bytes', 'elapsed']
  const plan = metrics.compileMetrics({
    version: 1,
    scope: 'session',
    clock: 'simulation',
    instruments: ids.map((id) => metrics.gauge(id)),
    views: ids.map((id) => ({ id, metric: id, op: 'sum' })),
  })
  const session = plan.create('analysis')
  return {
    reader: session as metrics.MetricReader,
    publish(tick: number, c: Comparison, bytes: number, elapsed: number, guard: () => void) {
      const data: Record<string, number> = { ...rows(c).counts, bytes, elapsed }
      guard()
      session.commit(
        tick,
        ids.map((k) => metrics.setGauge(k, data[k] ?? 0)),
      )
    },
    dispose: () => session.dispose(),
  }
}
