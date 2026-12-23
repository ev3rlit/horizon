import { checkTree, freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { asIssue, attempt, EngineFault, issue } from '../result.js'
import { receivers } from '../subscription.js'
import { linkQueries, type MetricValue, type MetricValues, type Baselines } from './query.js'
import { linkAlerts, type MetricEvent, type Fired } from './alerts.js'
export type { MetricEvent } from './alerts.js'
export { viewUnit } from './derived.js'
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
export type { MetricValue, MetricValues } from './query.js'

export type MetricUpdate = Readonly<{
  tick: number
  changed: readonly string[]
  values: MetricValues
  previous: MetricValues
  events: readonly MetricEvent[]
}>

const batch = writeSchema.array().max(65536)
function create(
  ir: MetricIR,
  owner: string,
  { evaluate, capture }: ReturnType<typeof linkQueries>,
  transition: ReturnType<typeof linkAlerts>,
  saved?: MetricSnapshot,
) {
  id.parse(owner)
  const data = channels(ir)
  let baselines: Baselines = new Map(),
    fired: Fired = new Map()
  if (saved) load(data, saved, baselines, fired)
  let tick = saved?.tick ?? 0,
    disposed = false
  let state = evaluate(data, tick, baselines),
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
    const nextBases = new Map(baselines)
    const dirty = new Set(writes.flatMap((w) => (w.kind === 'mark' ? [] : [w.metric])))
    const { next, history, events } = transaction(
      data,
      at,
      writes,
      () => {
        const next = evaluate(data, at, nextBases, state, dirty)
        return { next, ...transition(at, previous, next.values, baselines, nextBases, fired) }
      },
      (mark, path) => capture(data, at, nextBases, mark, path),
    )
    state = next
    baselines = nextBases
    fired = history
    tick = at
    const { values } = state
    const changed = Object.keys(values).filter((key) => values[key] !== previous[key])
    if (!changed.length && !events.length) return
    notifying = true
    try {
      listeners.deliver(freeze({ tick, values, previous, changed, events }))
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
    lastEvent(key: string) {
      active()
      if (!ir.alerts.some((r) => r.id === key)) invalid('alert', ['alerts'], { key })
      return fired.get(key) ?? null
    },
    baseline(key: string) {
      active()
      if (!ir.views.some((v) => v.id === key && v.since)) invalid('baseline', ['views'], { key })
      return baselines.get(key) ?? null
    },
    snapshot() {
      active()
      return save(ir, data, owner, tick, baselines, fired)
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
  const transition = linkAlerts(ir)
  function restore(source: unknown) {
    const saved = parseSnapshot(ir, source)
    return create(ir, saved.owner, evaluate, transition, saved)
  }
  return Object.freeze({
    ir,
    create: (owner: string) => create(ir, owner, evaluate, transition),
    restore,
    tryRestore: (source: unknown) => attempt(() => restore(source), 'validation', 'metrics.snapshot'),
  })
}
export const compileMetricsResult = (source: unknown) =>
  attempt(() => compileMetrics(source), 'compile', 'metrics.invalid')
export type MetricPlan = ReturnType<typeof compileMetrics>
export type MetricSession = ReturnType<MetricPlan['create']>
export type MetricReader = Omit<MetricSession, 'commit' | 'tryCommit' | 'snapshot' | 'dispose'>
export { bindMetricContext, metricBindingsSchema, type MetricBinding } from './bindings.js'
