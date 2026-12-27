/** Atomic motion ticks hosted by the engine's Execution scheduler. @module */
import { compileExecution, type ExecutionSnapshot, type Scope } from 'everlight-engine/execution'
import { frequency } from 'everlight-engine/composition'
import { EngineFault, issue, ok, attempt, type Result } from 'everlight-engine/result'

export type MotionEvent = { id: string; payload: unknown }
export type Candidate<S> = { state: S; events: readonly MotionEvent[] }
export type MotionSnapshot<S> = {
  revision: string
  execution: ExecutionSnapshot
  tick: number
  state: S
  pending: readonly MotionEvent[]
}
export type MotionSystem<S> = {
  revision: string
  hz: number
  initial: S
  step: (before: S, tick: number, dt: number) => Candidate<S>
  validate?: (state: S) => boolean
  /** Only explicit transient failures may be retried once by repeating the same advance request. */
  transient?: readonly string[]
}
function must<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
function requireValid(check: unknown, code: string): asserts check {
  if (!check) throw new EngineFault(issue('motion.' + code, { kind: 'rejection' }))
}
function detached<T>(v: T): T {
  const copy = structuredClone(v)
  const path = new WeakSet<object>()
  function validate(value: unknown) {
    if (typeof value === 'number') requireValid(Number.isFinite(value), 'nonFinite')
    else if (typeof value === 'object' && value !== null) {
      requireValid(Array.isArray(value) || Object.getPrototypeOf(value) === Object.prototype, 'data')
      requireValid(!path.has(value), 'cycle')
      path.add(value)
      for (const child of Object.values(value)) validate(child)
      path.delete(value)
    } else
      requireValid(value === null || typeof value === 'boolean' || typeof value === 'string', 'data')
  }
  validate(copy)
  return copy
}
/** Prepare on a private copy. Publish state and the outbox together, only at the scheduler's commit. */
export function openMotion<S>(system: MotionSystem<S>, scope: Scope, saved?: MotionSnapshot<S>) {
  const { initial, step, validate, hz, revision } = system
  scope = Object.freeze({ ...scope })
  const transient = new Set(system.transient)
  const plan = must(
    compileExecution(
      {
        version: 1,
        sources: {},
        maps: {},
        root: {
          kind: 'group',
          id: 'motion',
          pause: 'inherit',
          inputs: {},
          outputs: {},
          children: [
            { kind: 'unit', id: 'tick', work: 'step', clock: 'sim', when: frequency(hz), reads: {} },
          ],
        },
      },
      {
        contracts: {},
        work: { step: { executor: 'cpu', inputs: {}, outputs: {}, writes: ['state'], effects: [] } },
      },
    ),
  )
  requireValid(revision && (!saved || saved.revision === revision), 'revision')
  let tick = saved?.tick ?? 0,
    state = detached(saved ? saved.state : initial),
    pending = detached(saved?.pending ?? [])
  function checkEvents(events: readonly MotionEvent[]) {
    requireValid(
      Array.isArray(events) &&
        events.every((e) => typeof e?.id === 'string' && e.id && Object.hasOwn(e, 'payload')) &&
        new Set(events.map((e) => e.id)).size === events.length,
      'event',
    )
  }
  if (saved)
    requireValid(saved.execution && saved.tick === tick && Array.isArray(saved.pending), 'snapshot')
  checkEvents(pending)
  requireValid(
    Number.isSafeInteger(tick) && tick >= 0 && (!validate || validate(detached(state))),
    'state',
  )
  let staged: Candidate<S> | undefined,
    disposed = false
  const session = must(
    plan.open(
      {
        scope,
        sources: {},
        initial: {},
        authorize: () => ok({ state: 'state' }),
        prepare(job) {
          const candidate = attempt(() => {
            requireValid(!staged && job.ticket.scope.generation === scope.generation, 'ticket')
            const next = detached(step(detached(state), tick + 1, 1 / hz))
            requireValid(!validate || validate(detached(next.state)), 'state')
            const events = [...pending, ...next.events]
            checkEvents(events)
            return { state: next.state, events }
          })
          if (!candidate.ok)
            return {
              status: 'failed',
              error: candidate.error,
              retry:
                candidate.error.kind === 'failure' &&
                job.ticket.attempt === 1 &&
                transient.has(candidate.error.code),
            }
          staged = candidate.value
          return { status: 'ready', outputs: [] }
        },
        commit() {
          if (!staged) return { status: 'failed', error: issue('motion.missing'), retry: false }
          state = staged.state
          pending = staged.events
          tick++
          staged = undefined
          return { status: 'committed', warnings: [] }
        },
        discard() {
          staged = undefined
        },
      },
      saved?.execution,
    ),
  )
  function active() {
    requireValid(!disposed, 'disposed')
  }
  return Object.freeze({
    advance(through: number, seq: number, maxTurns = 1024) {
      active()
      const report = must(
        session.advance({ clock: 'sim', scope, through, seq, inputs: [], cuts: {}, maxTurns }),
      )
      for (const n of report.notices)
        if (n.receipt.status === 'failed') throw new EngineFault(n.receipt.error)
      return report
    },
    read() {
      active()
      return detached({ tick, state, pending })
    },
    acknowledge(ids: readonly string[]) {
      active()
      const sent = new Set(ids)
      pending = pending.filter((e) => !sent.has(e.id))
    },
    snapshot(): MotionSnapshot<S> {
      active()
      requireValid(!staged, 'pending')
      return { revision, execution: must(session.snapshot()), ...detached({ tick, state, pending }) }
    },
    dispose() {
      if (!disposed) {
        disposed = true
        staged = undefined
        session.dispose()
      }
    },
  })
}

export type MotionCost = Readonly<{ microseconds: number; bytes: number; samples: number }>
export type Request = {
  scope: Scope
  key: string
  revision: string
  clock: string
  tick: number
  placement: string
  views: number
  required: boolean
  /** Include independent source inputs and previous state in the pose reuse key. */
  inputRevision?: string
  stateRevision?: string
  cost?: MotionCost
}
/** Validate generation and source identity before visibility or budget decisions. */
function validateRequest(r: Request) {
  requireValid(
    [r.scope.id, r.clock, r.revision, r.key, r.placement].every((k) => typeof k === 'string' && !!k) &&
      typeof r.required === 'boolean' &&
      [r.inputRevision, r.stateRevision].every(
        (k) => k === undefined || (typeof k === 'string' && !!k),
      ) &&
      [r.scope.generation, r.tick, r.views].every((n) => Number.isSafeInteger(n) && n >= 0),
    'request',
  )
}
/** Derive the shared source key before applying per-placement constraints. */
function cache(r: Request) {
  validateRequest(r)
  return JSON.stringify([
    r.scope.id,
    r.scope.generation,
    r.clock,
    r.tick,
    r.revision,
    r.key,
    r.inputRevision,
    r.stateRevision,
  ])
}
/** Skip invisible requests only if the output is optional. */
function cull(r: Request) {
  validateRequest(r)
  return r.views === 0 && !r.required
}
/** Share source sampling while isolating every placement solve. */
function batch<T, V>(
  requests: readonly Request[],
  sample: (
    r: Pick<
      Request,
      'key' | 'scope' | 'revision' | 'clock' | 'tick' | 'inputRevision' | 'stateRevision'
    >,
  ) => T,
  solve: (value: T, r: Request) => V,
) {
  const memo = new Map<string, T>()
  // Check every output slot before a caller can run a sample or solve.
  const active = requests.filter((r) => !cull(r)).map((r) => structuredClone(r))
  const slots = new Set<string>()
  for (const r of active) {
    const slot = JSON.stringify([r.scope.id, r.scope.generation, r.clock, r.tick, r.placement])
    requireValid(!slots.has(slot), 'duplicateWrite')
    slots.add(slot)
  }
  const outputs = active.map((r) => {
    const key = cache(r)
    if (!memo.has(key))
      memo.set(
        key,
        sample({
          key: r.key,
          scope: { ...r.scope },
          revision: r.revision,
          clock: r.clock,
          tick: r.tick,
          inputRevision: r.inputRevision,
          stateRevision: r.stateRevision,
        }),
      )
    return solve(structuredClone(memo.get(key)!), r)
  })
  return { outputs, samples: memo.size, solves: outputs.length }
}
/** Reserve required solves first under either a solve count or a time, memory and sample budget. */
function budget(requests: readonly Request[], limit: number | MotionCost) {
  const active = requests.filter((r) => !cull(r)).sort((a, b) => Number(b.required) - Number(a.required))
  if (typeof limit !== 'number') {
    const dimensions = ['microseconds', 'bytes', 'samples'] as const
    const valid = (cost: MotionCost) =>
      dimensions.every((k) => Number.isSafeInteger(cost[k]) && cost[k] >= 0)
    requireValid(valid(limit), 'budget')
    const left = { ...limit }
    return active.filter((r) => {
      const cost = r.cost
      requireValid(cost && valid(cost), 'cost')
      if (dimensions.some((k) => cost[k] > left[k])) {
        requireValid(!r.required, 'budget')
        return false
      }
      for (const k of dimensions) left[k] -= cost[k]
      return true
    })
  }
  requireValid(Number.isSafeInteger(limit) && limit >= 0 && !active[limit]?.required, 'budget')
  return active.slice(0, limit)
}
export const animation = {
  cache,

  batch,

  cull,

  budget,
  /** Sample one pose per equal input key and solve constraints per placement. */
  sharePose: batch,
  /** Test whether an integer clock is due on a positive tick interval. */
  cadence: (tick: number, every: number) => {
    requireValid(
      Number.isSafeInteger(tick) && tick >= 0 && Number.isSafeInteger(every) && every > 0,
      'cadence',
    )
    return tick % every === 0
  },
  /** Count crossed distance thresholds, stopping at the coarsest tier that still supplies required outputs. */
  lod: (distance: number, boundaries: readonly number[], maxTier = boundaries.length) => {
    requireValid(
      Number.isSafeInteger(maxTier) &&
        maxTier >= 0 &&
        Number.isFinite(distance) &&
        distance >= 0 &&
        boundaries.every((x, i) => Number.isFinite(x) && x >= 0 && (!i || x > boundaries[i - 1])),
      'lod',
    )
    return Math.min(maxTier, boundaries.filter((t) => distance >= t).length)
  },
  /** Mix compatible scalar frames with a unit weight. */
  interpolateFrames: (a: readonly number[], b: readonly number[], t: number) => {
    requireValid(a.length === b.length && t >= 0 && t <= 1, 'interpolation')
    return detached(a.map((x, i) => x + (b[i] - x) * t))
  },
}
type Frame = { generation: number; revision: string; seq: number; values: readonly number[] }
function encodeDelta(base: Frame, next: Frame) {
  requireValid(
    base.generation === next.generation &&
      base.revision === next.revision &&
      base.seq < next.seq &&
      base.values.length === next.values.length,
    'baseline',
  )
  return detached({ ...next, base: base.seq, values: next.values.map((v, i) => v - base.values[i]) })
}
function reconcile(base: Frame, delta: ReturnType<typeof encodeDelta>): Frame {
  requireValid(base.seq === delta.base, 'baseline')
  encodeDelta(base, delta)
  return detached({
    generation: base.generation,
    revision: base.revision,
    seq: delta.seq,
    values: delta.values.map((v, i) => v + base.values[i]),
  })
}
export const stream = {
  /** Encode a newer frame against an exact generation and revision. */
  encodeDelta,
  /** Reconstruct a frame only when the requested baseline is available. */
  reconcile,
}
