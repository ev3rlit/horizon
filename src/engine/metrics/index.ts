import { checkTree, freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { attempt } from '../result.js'
import {
  invalid,
  metricsSchema,
  metricTick,
  writeSchema,
  type MetricIR,
  type MetricWrite,
} from './schema.js'
import { channel, channels, transaction } from './storage.js'
export {
  counter,
  gauge,
  histogram,
  summary,
  increment,
  setGauge,
  observe,
  metricsSchema,
  instrumentSchema,
  writeSchema,
  type MetricIR,
  type MetricProgram,
  type MetricWrite,
  type Labels,
  type Instrument,
} from './schema.js'
export type { Series, Sample } from './storage.js'

const batch = writeSchema.array().max(65536)
function create(ir: MetricIR, owner: string) {
  id.parse(owner)
  const data = channels(ir)
  let tick = 0,
    disposed = false
  function active() {
    if (disposed) invalid('disposed', [], { owner })
  }
  function commit(at: number, input: readonly MetricWrite[] = []) {
    active()
    if (!metricTick.safeParse(at).success || at < tick) invalid('tick', ['tick'], { previous: tick })
    checkTree(input)
    const writes = batch.parse(input)
    transaction(data, at, writes, () => {
      tick = at
    })
  }
  return Object.freeze({
    owner,
    ir,
    get tick() {
      return tick
    },
    commit,
    tryCommit: (at: number, input?: readonly MetricWrite[]) => attempt(() => commit(at, input)),
    series(metric: string) {
      active()
      return Object.freeze([...channel(data, metric).series.values()])
    },
    history(metric: string) {
      active()
      const c = channel(data, metric)
      if (!c.retention) invalid('history', ['metric'], { metric })
      return Object.freeze(c.samples.slice(c.head))
    },
    dispose() {
      disposed = true
      data.clear()
    },
  })
}
export function compileMetrics(source: unknown) {
  checkTree(source)
  const ir = freeze(metricsSchema.parse(source))
  channels(ir)
  return Object.freeze({ ir, create: (owner: string) => create(ir, owner) })
}
export const compileMetricsResult = (source: unknown) =>
  attempt(() => compileMetrics(source), 'compile', 'metrics.invalid')
export type MetricPlan = ReturnType<typeof compileMetrics>
export type MetricSession = ReturnType<MetricPlan['create']>
