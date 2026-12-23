import { checkTree, freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { asIssue, attempt, EngineFault, issue, type Result } from '../result.js'
import { receivers } from '../subscription.js'
import { linkRecordings, type MetricPoint } from './recording.js'
import {
  linkQueries,
  type MetricValue,
  type MetricValues,
  type Baseline,
  type Baselines,
} from './query.js'
import { linkAlerts, type MetricEvent, type Fired } from './alerts.js'
import {
  invalid,
  metricsSchema,
  metricTick,
  writeSchema,
  type MetricIR,
  type MetricWrite,
} from './schema.js'
import { channel, channels, prepareTransaction, type Sample, type Series } from './storage.js'
import { load, parseSnapshot, save, verifyProgress, type MetricSnapshot } from './snapshot.js'

export interface MetricReader {
  readonly owner: string
  readonly ir: MetricIR
  readonly tick: number
  readonly nextTick: number | null
  readonly values: MetricValues
  read(view: string): MetricValue
  series(metric: string): readonly Series[]
  history(metric: string): readonly Sample[]
  recording(view: string): readonly MetricPoint[]
  baseline(view: string): Baseline | null
  lastEvent(alert: string): MetricEvent | null
  observe(fn: (update: MetricUpdate) => void): () => void
  subscribe(view: string, fn: (value: MetricValue, previous: MetricValue) => void): () => void
  onClose(fn: () => void): () => void
}
export interface MetricSession extends MetricReader {
  /** Evaluate one settled batch at an absolute microsecond timestamp. */
  commit(tick: number, input?: readonly MetricWrite[]): void
  tryCommit(tick: number, input?: readonly MetricWrite[]): Result<void>
  /** Visit intervening deadlines, merging writes with expirations at the destination. */
  advanceToTick(tick: number, input?: readonly MetricWrite[]): void
  snapshot(): MetricSnapshot
  dispose(): void
}
export interface MetricPlan {
  readonly ir: MetricIR
  create(owner: string): MetricSession
  restore(snapshot: unknown): MetricSession
  tryRestore(snapshot: unknown): Result<MetricSession>
}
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
  openRecordings: ReturnType<typeof linkRecordings>,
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
  if (saved) verifyProgress(ir, state.values, fired)
  const recordings = openRecordings(tick, state.values, saved?.recordings)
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

  function project(at: number, input: readonly MetricWrite[] = []) {
    active()
    if (notifying) invalid('reentrant', [])
    if (!metricTick.safeParse(at).success || at < tick) invalid('tick', ['tick'], { previous: tick })
    checkTree(input)
    const writes = batch.parse(input)
    const previous = state.values
    const idle = !writes.length && (state.nextTick === null || state.nextTick > at)
    const nextBases = writes.some((w) => w.kind === 'mark') ? new Map(baselines) : baselines
    const prepared = prepareTransaction(
      data,
      at,
      writes,
      () => {
        if (idle) return { next: state, history: fired, events: [] }
        const dirty = new Set(writes.flatMap((w) => (w.kind === 'mark' ? [] : [w.metric])))
        const next = evaluate(data, at, nextBases, state, dirty)
        return { next, ...transition(at, previous, next.values, baselines, nextBases, fired) }
      },
      (mark, path) => capture(data, at, nextBases, mark, path),
    )
    const { next, history, events } = prepared.result
    const { values } = next
    const changed = idle ? [] : Object.keys(values).filter((key) => values[key] !== previous[key])
    return {
      commit() {
        prepared.commit()
        recordings.update(at, previous, values)
        state = next
        baselines = nextBases
        fired = history
        tick = at
      },
      publish() {
        if ((!changed.length && !events.length) || !listeners.size) return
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
      },
    }
  }
  function commit(at: number, input: readonly MetricWrite[] = []) {
    const candidate = project(at, input)
    candidate.commit()
    candidate.publish()
  }
  const session: MetricSession = Object.freeze({
    owner,
    ir,
    get tick() {
      active()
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
      return save(ir, data, owner, tick, baselines, fired, recordings)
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
    /** Drive each scheduled transition strictly before the destination, then
     * include writes at that destination in one settled batch. */
    advanceToTick(at: number, input: readonly MetricWrite[] = []) {
      active()
      if (!metricTick.safeParse(at).success || at < tick) invalid('tick', ['tick'], { previous: tick })
      while (state.nextTick !== null && state.nextTick < at) commit(state.nextTick)
      commit(at, input)
    },
    recording(view: string) {
      active()
      return recordings.read(view)
    },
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
      recordings.dispose()
      listeners.clear()
      try {
        closed.deliver()
      } finally {
        closed.clear()
      }
    },
  })
  return { session, project }
}

export function linkMetrics(source: unknown) {
  checkTree(source)
  const ir = freeze(metricsSchema.parse(source))
  const evaluate = linkQueries(ir, channels(ir))
  const transition = linkAlerts(ir)
  const openRecordings = linkRecordings(ir)
  return {
    ir,
    open: (owner: string) => create(ir, owner, evaluate, transition, openRecordings),
    resume(source: unknown) {
      const saved = parseSnapshot(ir, source)
      return create(ir, saved.owner, evaluate, transition, openRecordings, saved)
    },
  }
}

export function compileMetrics(source: unknown): MetricPlan {
  const linked = linkMetrics(source)
  const restore = (source: unknown) => linked.resume(source).session
  return Object.freeze({
    ir: linked.ir,
    create: (owner: string) => linked.open(owner).session,
    restore,
    tryRestore: (source: unknown) => attempt(() => restore(source), 'validation', 'metrics.snapshot'),
  })
}
export const compileMetricsResult = (source: unknown) =>
  attempt(() => compileMetrics(source), 'compile', 'metrics.invalid')
