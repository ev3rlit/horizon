/** Stable suffixes shared by the evaluator and the low-cardinality export. */
export const metricNames = [
  'events.received',
  'events.processed',
  'events.dropped',
  'events.buffered',
  'queue.depth',
  'evaluation.duration',
  'mapping.evaluations',
  'context.active',
  'context.invalidations',
  'context.query.duration',
  'actions.triggered',
  'actions.canceled',
  'conflicts.resolved',
  'plan.cache.hits',
  'latency.source_to_action',
] as const
