/**
 * Count, measure and summarize game events, such as quest progress or damage per second.
 * @module
 */
export type { MetricEvent } from './alerts.js'
export { metricProcessor, metricCollectorSchema, type MetricCollection } from './processor.js'
export { viewUnit } from './derived.js'
export { metricSnapshotSchema, type MetricSnapshot } from './snapshot.js'
export {
  counter,
  gauge,
  histogram,
  summary,
  increment,
  setGauge,
  observe,
  mark,
  metricsSchema,
  instrumentSchema,
  writeSchema,
  type MetricIR,
  type MetricProgram,
  type MetricView,
  type MetricWrite,
  type Labels,
  type Instrument,
} from './schema.js'
export type { Series, Sample } from './storage.js'
export type { MetricPoint } from './recording.js'
export type { Baseline, MetricValue, MetricValues } from './query.js'

export {
  compileMetrics,
  compileMetricsResult,
  type MetricPlan,
  type MetricReader,
  type MetricSession,
  type MetricUpdate,
} from './runtime.js'
export { bindMetricContext, metricBindingsSchema, type MetricBinding } from './bindings.js'
