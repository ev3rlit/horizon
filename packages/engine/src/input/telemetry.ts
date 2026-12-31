import { attempt } from '../result.js'
import * as metrics from '../metrics/index.js'
import { metricNames } from './instruments.js'
import type { Session } from './types.js'

const gauge = new Set(['queue.depth', 'context.active'])
const duration = new Set(['evaluation.duration', 'context.query.duration', 'latency.source_to_action'])
// Session labels and user-provided keys never become dimensions or instrument names.
const instruments = [
  ...metricNames,
  'events.rejected',
  'events.duplicate',
  'context.query.reads',
  'latency.samples',
].map((suffix) => {
  const id = 'input.' + suffix
  const millis = duration.has(suffix)
  const count = !gauge.has(suffix) && !millis
  // The engine stores integral counters. Preserve sub-millisecond totals as a measured gauge.
  const definition = count ? metrics.counter(id) : metrics.gauge(id, millis ? { unit: 'ms' } : {})
  return { id, definition, millis, count }
})
// Reuse only the immutable measurement plan. Every export opens a fresh, short-lived owner.
let measurementPlan: ReturnType<typeof metrics.compileMetrics> | undefined

export interface TelemetryOptions {
  /** Unix milliseconds for the OTLP export. Never used as input evaluation time. */
  atUnixMs?: number
  /** Include an authorized local inspector trace. Exported metric streams never include trace fields. */
  includeTrace?: boolean
}

/** Project one session snapshot through the engine's instruments and serialize it locally.
 * Counts and duration totals are cumulative since the session began. Repeated exports do not add them twice.
 * No network transport is created. An absent timing sample is reported as missing, not as zero latency.
 */
export function telemetry(
  session: Pick<Session, 'throughUs' | 'metrics' | 'trace'>,
  options: TelemetryOptions = {},
) {
  return attempt(
    () => {
      const unixMs = options.atUnixMs ?? Date.now()
      if (!Number.isSafeInteger(unixMs) || unixMs < 0 || unixMs > 18446744073709)
        throw new RangeError('input.timestamp')
      const timeUnixNano = String(BigInt(unixMs) * 1000000n)
      const source = session.metrics()
      const throughUs = session.throughUs
      const missing: string[] = []
      const writes: metrics.MetricWrite[] = []
      for (const { id, count } of instruments) {
        if (
          !Object.hasOwn(source, id) ||
          (id === 'input.latency.source_to_action' && !(source['input.latency.samples'] > 0))
        ) {
          if (metricNames.some((suffix) => id === 'input.' + suffix)) missing.push(id)
          continue
        }
        const value = source[id]
        if (!Number.isFinite(value) || value < 0) throw new RangeError('input.metric')
        writes.push(count ? metrics.increment(id, {}, value) : metrics.setGauge(id, value))
      }
      const plan = (measurementPlan ??= metrics.compileMetrics({
        version: 1,
        scope: 'session',
        clock: 'simulation',
        instruments: instruments.map((i) => i.definition),
      }))
      const local: Record<string, number> = {}
      const report = plan.create('SemanticInput')
      try {
        report.commit(Math.max(0, throughUs), writes)
        for (const { id } of instruments) {
          const point = report.series(id)[0]
          if (point) local[id] = point.value
        }
      } finally {
        report.dispose()
      }
      const lines: string[] = []
      const exported = instruments
        .filter(({ id }) => Object.hasOwn(local, id))
        .map(({ id, count, millis }) => {
          const scalar = local[id]
          const total = count || millis
          const name = id.replaceAll('.', '_') + (millis ? '_seconds' : '') + (total ? '_total' : '')
          lines.push(
            '# TYPE ' + name + ' ' + (total ? 'counter' : 'gauge'),
            name + ' ' + (millis ? scalar / 1000 : scalar),
          )
          const dataPoints = [{ timeUnixNano, asDouble: scalar }]
          // OTLP/JSON uses numeric AggregationTemporality values. 2 means cumulative.
          return {
            name: id,
            unit: millis ? 'ms' : '1',
            ...(total
              ? { sum: { aggregationTemporality: 2, isMonotonic: true, dataPoints } }
              : { gauge: { dataPoints } }),
          }
        })
      const otlp = {
        resourceMetrics: [{ scopeMetrics: [{ scope: { name: 'everlight.input' }, metrics: exported }] }],
      }
      return {
        throughUs,
        local,
        missing,
        prometheus: lines.join('\n') + '\n',
        otlp,
        ...(options.includeTrace ? { trace: structuredClone(session.trace()) } : {}),
      }
    },
    'runtime',
    'input.telemetry',
  )
}
