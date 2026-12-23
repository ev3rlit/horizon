import { z } from 'zod'
import { exactTicks, lastSimulationTick, maxDurationSeconds } from '../chrono/ticks.js'
import { id, qualifiedId } from '../identifier.js'
import { canonical } from '../interval.js'
import { EngineFault, issue, type ErrorContext, type SourcePath } from '../result.js'
import { unitSchema } from '../units/catalog.js'
import { contextSchema } from '../context/schema.js'

export const metricKey = qualifiedId(0)
export const metricTick = z.int().nonnegative().max(lastSimulationTick)
export const duration = z.number().min(0).max(maxDurationSeconds)
export const labelsSchema = z.record(id, z.string().min(1).max(256))
export type Labels = z.infer<typeof labelsSchema>
export const scalar = z.number().overwrite(canonical)

const instrument = z.strictObject({
  id: metricKey,
  labels: z.array(id).max(16).default([]),
  unit: unitSchema.optional(),
  // Authored durations use seconds. All live and saved timestamps are integer microseconds.
  retention: duration.default(0),
  maxSeries: z.int().min(1).max(65536).default(1024),
  maxSamples: z.int().min(1).max(250000).default(16384),
})
export const instrumentSchema = z.discriminatedUnion('kind', [
  instrument.extend({ kind: z.literal('counter') }),
  instrument.extend({ kind: z.literal('gauge') }),
  instrument.extend({ kind: z.literal('histogram'), buckets: z.array(scalar).min(1).max(128) }),
  instrument.extend({ kind: z.literal('summary') }),
])
export type Instrument = z.output<typeof instrumentSchema>
type Options = Omit<z.input<typeof instrument>, 'id'>
export const counter = (id: string, options: Options = {}) => ({
  ...options,
  kind: 'counter' as const,
  id,
})
export const gauge = (id: string, options: Options = {}) => ({ ...options, kind: 'gauge' as const, id })
export const histogram = (id: string, options: Options & { buckets: number[] }) => ({
  ...options,
  kind: 'histogram' as const,
  id,
})
export const summary = (id: string, options: Options = {}) => ({
  ...options,
  kind: 'summary' as const,
  id,
})

export const viewSchema = z.strictObject({
  id: metricKey,
  metric: metricKey,
  labels: labelsSchema.default({}),
  op: z.enum([
    'sum',
    'count',
    'avg',
    'min',
    'max',
    'increase',
    'rate',
    'delta',
    'quantile',
    'variance',
    'stddev',
  ]),
  window: duration.positive().optional(),
  since: metricKey.optional(),
  offset: duration.default(0),
  quantile: scalar.min(0).max(1).optional(),
})
export type MetricView = z.input<typeof viewSchema>
const derived = contextSchema.shape.derived.unwrap().element.pick({ id: true, value: true }).extend({
  unit: unitSchema.optional(),
  whenPositive: metricKey.optional(),
})
export const alertSchema = z.strictObject({
  id: metricKey,
  view: metricKey,
  when: z.enum(['above', 'atLeast']),
  threshold: scalar,
  once: z.boolean().default(false),
  cooldown: duration.default(0),
})
export const metricsSchema = z.strictObject({
  version: z.literal(1),
  clock: z.enum(['simulation', 'wall']),
  scope: z.enum([
    'engine',
    'project',
    'world',
    'level',
    'session',
    'player',
    'entity',
    'encounter',
    'quest',
  ]),
  instruments: z.array(instrumentSchema).min(1).max(256),
  views: z.array(viewSchema).max(256).default([]),
  derived: z.array(derived).max(256).default([]),
  recordings: z
    .array(
      z.strictObject({
        view: metricKey,
        retention: duration.positive(),
        maxSamples: z.int().min(1).max(250000).default(4096),
      }),
    )
    .max(512)
    .default([]),
  alerts: z.array(alertSchema).max(256).default([]),
})
export type MetricProgram = z.input<typeof metricsSchema>
export type MetricIR = z.output<typeof metricsSchema>

export const observationSchema = z.strictObject({
  kind: z.enum(['increment', 'set', 'observe']),
  metric: metricKey,
  labels: labelsSchema.default({}),
  value: scalar,
})
export const markSchema = z.strictObject({
  kind: z.literal('mark'),
  name: metricKey,
  generation: z.int().positive(),
})
export const writeSchema = z.discriminatedUnion('kind', [observationSchema, markSchema])
export type MetricWrite = z.input<typeof writeSchema>
export type Mark = z.output<typeof markSchema>
export const mark = (name: string, generation: number): Mark => ({ kind: 'mark', name, generation })
type Target = string | { id: string }
const name = (metric: Target) => (typeof metric === 'string' ? metric : metric.id)
export const increment = (metric: Target, labels: Labels = {}, value = 1): MetricWrite => ({
  kind: 'increment',
  metric: name(metric),
  labels,
  value,
})
export const setGauge = (metric: Target, value: number, labels: Labels = {}): MetricWrite => ({
  kind: 'set',
  metric: name(metric),
  labels,
  value,
})
export const observe = (metric: Target, value: number, labels: Labels = {}): MetricWrite => ({
  kind: 'observe',
  metric: name(metric),
  labels,
  value,
})

export function invalid(
  code: string,
  path: SourcePath,
  context: ErrorContext = {},
  phase: 'compile' | 'runtime' | 'validation' = 'runtime',
): never {
  throw new EngineFault(
    issue('metrics.' + code, {
      kind: 'rejection',
      phase,
      path,
      context: { ...context, committed: false },
    }),
  )
}
export function interval(seconds: number, path: SourcePath) {
  return exactTicks(seconds) ?? invalid('precision', path, {}, 'compile')
}
