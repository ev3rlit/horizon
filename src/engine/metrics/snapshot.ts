import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { id } from '../identifier.js'
import type { SourcePath } from '../result.js'
import { checkedValue } from '../units/range.js'
import {
  invalid,
  labelsSchema,
  metricKey,
  metricsSchema,
  metricTick,
  scalar,
  type MetricIR,
} from './schema.js'
import { addSample, labelKey, type Channels, type Series } from './storage.js'
import type { Baselines, MetricValues } from './query.js'
import { alertEventSchema, type Fired } from './alerts.js'
import { recordingSchema, type Recordings } from './recording.js'

const sample = z.strictObject({ tick: metricTick, labels: labelsSchema, value: scalar })
const series = z.union([
  sample.extend({ kind: z.enum(['counter', 'gauge']) }),
  sample.extend({
    kind: z.enum(['summary', 'histogram']),
    count: z.int().positive(),
    sum: scalar,
    min: scalar,
    max: scalar,
    buckets: z.array(z.int().nonnegative()).max(129),
  }),
])
const savedChannel = z.strictObject({
  id: metricKey,
  prefix: z.array(series).max(65536),
  history: z.array(sample).max(250000),
})
export const metricSnapshotSchema = z.strictObject({
  kind: z.literal('everlight.metrics'),
  version: z.literal(1),
  owner: id,
  tick: metricTick,
  program: metricsSchema,
  channels: z.array(savedChannel).max(256),
  baselines: z
    .array(
      z.strictObject({
        view: metricKey,
        tick: metricTick,
        generation: z.int().positive(),
        total: z.int().nonnegative(),
      }),
    )
    .max(256),
  fired: z.array(alertEventSchema).max(256),
  recordings: z.array(recordingSchema).max(512).default([]),
})
export type MetricSnapshot = z.output<typeof metricSnapshotSchema>

export function save(
  ir: MetricIR,
  data: Channels,
  owner: string,
  tick: number,
  baselines: Baselines,
  fired: Fired,
  recordings: Recordings,
): MetricSnapshot {
  if (ir.clock !== 'simulation') invalid('clock', ['clock'])
  const saved: MetricSnapshot = {
    kind: 'everlight.metrics',
    version: 1,
    program: ir,
    owner,
    tick,
    baselines: [...baselines.values()],
    fired: [...fired.values()],
    recordings: recordings.save(),
    channels: [...data.values()].map((c) => ({
      id: c.spec.id,
      prefix: [...(c.retention ? c.prefix : c.series).values()],
      history: c.samples.slice(c.head),
    })),
  }
  checkTree(saved, 4_000_000, 76)
  return freeze(saved)
}
function reject(path: SourcePath): never {
  return invalid('snapshot', path, {}, 'validation')
}
export function parseSnapshot(ir: MetricIR, source: unknown) {
  checkTree(source, 4_000_000, 76)
  const saved = freeze(metricSnapshotSchema.parse(source))
  if (ir.clock !== 'simulation' || !sameData(saved.program, ir)) reject(['program'])
  if (saved.channels.length !== ir.instruments.length) reject(['channels'])
  return saved
}

/** These readings begin at zero and cannot decrease within one generation.
 * Their current total proves whether an edge was crossed. A gauge or rolling
 * view may fall back below a threshold and cannot provide that proof. */
export function verifyProgress(ir: MetricIR, values: MetricValues, fired: Fired) {
  for (const rule of ir.alerts) {
    const view = ir.views.find((v) => v.id === rule.view)
    if (
      !view ||
      view.window ||
      !(
        view.since ||
        (view.op === 'sum' && ir.instruments.find((s) => s.id === view.metric)?.kind === 'counter')
      )
    )
      continue
    const value = values[rule.view]
    const event = fired.get(rule.id)
    const matches = (n: number) => (rule.when === 'above' ? n > rule.threshold : n >= rule.threshold)
    const crossed = value !== null && !matches(0) && matches(value)
    if (
      crossed !== Boolean(event) ||
      (event && (event.sequence !== 1 || !Number.isSafeInteger(event.value) || event.value > value!))
    )
      reject(['fired', rule.id])
  }
}
export function load(data: Channels, saved: MetricSnapshot, baselines: Baselines, fired: Fired) {
  const markers = new Map<string, { generation: number; tick: number }>()
  for (const [i, base] of saved.baselines.entries()) {
    const name = saved.program.views.find((v) => v.id === base.view)?.since
    if (!name || base.tick > saved.tick || baselines.has(base.view)) reject(['baselines', i])
    const start = markers.get(name)
    if (start && (start.generation !== base.generation || start.tick !== base.tick))
      reject(['baselines', i])
    markers.set(name, base)
    baselines.set(base.view, base)
  }
  for (const { since, id } of saved.program.views)
    if (since && markers.has(since) && !baselines.has(id)) reject(['baselines'])
  for (const [i, event] of saved.fired.entries()) {
    const rule = saved.program.alerts.find((r) => r.id === event.id)
    if (
      !rule ||
      fired.has(event.id) ||
      event.tick > saved.tick ||
      (rule.once && event.sequence !== 1) ||
      (rule.when === 'above' ? event.value <= rule.threshold : event.value < rule.threshold)
    )
      reject(['fired', i])
    const base = baselines.get(rule.view)
    if (event.generation !== (base?.generation ?? 0) || event.tick < (base?.tick ?? 0))
      reject(['fired', i])
    fired.set(event.id, event)
  }
  for (const [i, entry] of saved.channels.entries()) {
    const path = ['channels', i]
    const spec = saved.program.instruments[i]
    const c = data.get(spec.id)!
    if (entry.id !== spec.id) reject([...path, 'id'])
    if (entry.prefix.length > spec.maxSeries) reject([...path, 'prefix'])
    if (entry.history.length > spec.maxSamples || (!c.retention && entry.history.length))
      reject([...path, 'history'])
    const cutoff = saved.tick - c.retention
    for (const [j, row] of entry.prefix.entries()) {
      const at = [...path, 'prefix', j]
      const key = labelKey(spec, row.labels, [...at, 'labels'])
      if (c.series.has(key) || row.tick > cutoff || spec.kind !== row.kind) reject(at)
      if (spec.unit) checkedValue(spec.unit, row.value, at)
      if (row.kind === 'counter' && (!Number.isSafeInteger(row.value) || row.value < 0)) reject(at)
      if ('count' in row) {
        const { count, sum, min, max, buckets, value } = row
        if (min > value || max < value || (count === 1 && (min !== max || sum !== value))) reject(at)
        if (spec.unit) {
          checkedValue(spec.unit, min, at)
          checkedValue(spec.unit, max, at)
        }
        if (spec.kind === 'histogram') {
          if (buckets.length !== spec.buckets.length + 1 || buckets.reduce((a, b) => a + b, 0) !== count)
            reject(at)
          for (const n of [min, max, value]) {
            const index = spec.buckets.findIndex((edge) => n <= edge)
            if (!buckets[index < 0 ? spec.buckets.length : index]) reject(at)
          }
        } else if (buckets.length) reject(at)
      }
      const value: Series = row
      c.series.set(key, value)
      if (c.retention) c.prefix.set(key, value)
    }
    let last = 0
    for (const [j, s] of entry.history.entries()) {
      const at = [...path, 'history', j]
      if (s.tick <= cutoff || s.tick < last || s.tick > saved.tick) reject(at)
      const key = labelKey(spec, s.labels, [...at, 'labels'])
      c.series.set(key, addSample(spec, c.series.get(key), s, at))
      if (c.series.size > spec.maxSeries) reject(at)
      c.samples.push(s)
      last = s.tick
    }
  }
}
