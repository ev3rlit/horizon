import { checkTree, freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { asIssue, attempt, EngineFault, issue } from '../result.js'
import { receivers } from '../subscription.js'
import { linkQueries, type MetricValue, type MetricValues } from './query.js'
import {
  invalid,
  metricsSchema,
  metricTick,
  writeSchema,
  type MetricIR,
  type MetricWrite,
} from './schema.js'
import { channel, channels, transaction } from './storage.js'
import { load, parseSnapshot, save, type MetricSnapshot } from './snapshot.js'
export { metricSnapshotSchema, type MetricSnapshot } from './snapshot.js'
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
  type MetricView,
  type MetricWrite,
  type Labels,
  type Instrument,
} from './schema.js'
export type { Series, Sample } from './storage.js'
export type { MetricValue, MetricValues } from './query.js'

export type MetricUpdate = Readonly<{
  tick: number
  changed: readonly string[]
  values: MetricValues
  previous: MetricValues
}>

const batch = writeSchema.array().max(65536)
function create(
  ir: MetricIR,
  owner: string,
  evaluate: ReturnType<typeof linkQueries>,
  saved?: MetricSnapshot,
) {
  id.parse(owner)
  const data = channels(ir)
  if (saved) load(data, saved)
  let tick = saved?.tick ?? 0,
    disposed = false
  let state = evaluate(data, tick),
    notifying = false
  const listeners = receivers<[MetricUpdate]>()
  const closed = receivers<[]>()
  function active() {
    if (disposed) invalid('disposed', [], { owner })
  }
  function read(key: string) {
    active()
    if (!Object.hasOwn(state.values, key)) invalid('view', ['view'], { key })
    return state.values[key]
  }
  function listen(fn: (update: MetricUpdate) => void) {
    active()
    return listeners.subscribe(fn)
  }
  function commit(at: number, input: readonly MetricWrite[] = []) {
    active()
    if (notifying) invalid('reentrant', [])
    if (!metricTick.safeParse(at).success || at < tick) invalid('tick', ['tick'], { previous: tick })
    checkTree(input)
    const writes = batch.parse(input)
    const previous = state.values
    if (!writes.length && (state.nextTick === null || state.nextTick > at)) {
      transaction(data, at, writes, () => {})
      tick = at
      return
    }
    state = transaction(data, at, writes, () =>
      evaluate(data, at, state, new Set(writes.map((w) => w.metric))),
    )
    tick = at
    const { values } = state
    const changed = Object.keys(values).filter((key) => values[key] !== previous[key])
    if (!changed.length) return
    notifying = true
    try {
      listeners.deliver(freeze({ tick, values, previous, changed }))
    } catch (error) {
      throw new EngineFault(
        issue('metrics.notify', {
          phase: 'effect',
          context: { tick, committed: true },
          cause: asIssue(error, 'effect'),
        }),
      )
    } finally {
      notifying = false
    }
  }
  return Object.freeze({
    owner,
    ir,
    get tick() {
      return tick
    },
    get nextTick() {
      active()
      return state.nextTick
    },
    get values() {
      active()
      return state.values
    },
    read,
    snapshot() {
      active()
      return save(ir, data, owner, tick)
    },
    observe: listen,
    subscribe(key: string, fn: (value: MetricValue, previous: MetricValue) => void) {
      read(key)
      return listen(({ values, previous }) => {
        if (values[key] !== previous[key]) fn(values[key], previous[key])
      })
    },
    onClose(fn: () => void) {
      active()
      return closed.subscribe(fn)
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
      if (disposed) return
      if (notifying) invalid('reentrant', [])
      disposed = true
      data.clear()
      listeners.clear()
      try {
        closed.deliver()
      } finally {
        closed.clear()
      }
    },
  })
}
export function compileMetrics(source: unknown) {
  checkTree(source)
  const ir = freeze(metricsSchema.parse(source))
  const evaluate = linkQueries(ir, channels(ir))
  function restore(source: unknown) {
    const saved = parseSnapshot(ir, source)
    return create(ir, saved.owner, evaluate, saved)
  }
  return Object.freeze({
    ir,
    create: (owner: string) => create(ir, owner, evaluate),
    restore,
    tryRestore: (source: unknown) => attempt(() => restore(source), 'validation', 'metrics.snapshot'),
  })
}
export const compileMetricsResult = (source: unknown) =>
  attempt(() => compileMetrics(source), 'compile', 'metrics.invalid')
export type MetricPlan = ReturnType<typeof compileMetrics>
export type MetricSession = ReturnType<MetricPlan['create']>
