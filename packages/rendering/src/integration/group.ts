import type { CycleDecision } from '../compile/types'
import { EngineFault } from '../engine'
import type { FrameInput, RenderView } from '../host/types'
import type { StagedView, View, SubmissionReceipt } from '../host/view'
export type { SubmissionReceipt } from '../host/view'
import { stagedBy, acceptedByGroup } from '../far/session/binding'
import { same } from '../ir/data'
import { fault } from '../ir/fault'
import { selections, type DisplayCut } from '../representation/session'

/** One explicit display frame. The budget applies to the shared graph once. */
export type DisplayGroupRequest = FrameInput &
  Readonly<{
    seq: number
    /** Pins one already prepared set of view inputs. Requires a receipt observer. */
    lease?: number
    /** Immutable, already authorized per-view representation choices. */
    selection?: DisplayCut
    views: readonly RenderView[]
    /** Additional camera cuts by view ID, independent of the group's global cut. */
    cuts?: Readonly<Record<string, boolean>>
    cycleBudget?: number
  }>
/** Device submission in the group's renderer. A null view identifies the shared graph. */
export type DisplaySubmission = Readonly<{ view: string | null; submission: number }>
/** Accepted submissions only. Device completion must be observed separately. */
export type DisplayGroupReport = Readonly<{
  seq: number
  shared: number
  views: readonly string[]
  cycles: readonly CycleDecision[]
  submissions: readonly SubmissionReceipt[]
}>

const mismatch = () =>
  fault(
    'frameIdentity',
    ['seq'],
    'A display frame requires a unique, increasing sequence number and immutable participants.',
  )
export type GroupHooks = Readonly<{
  /** Called once per accepted submission, even when a later view is rejected. */
  onAccepted(lease: number, receipt: SubmissionReceipt): void
}>

function prepare(request: DisplayGroupRequest, hooks?: GroupHooks) {
  const { lease, selection } = request
  if (lease !== undefined && (!Number.isSafeInteger(lease) || lease < 0 || !hooks?.onAccepted))
    throw mismatch()
  const { seq, time, delta, cut, cycleBudget } = request
  const views = [...request.views]
  const cuts = { ...request.cuts }
  if (
    Object.entries(cuts).some(
      ([id, value]) => typeof value !== 'boolean' || !views.some((v) => v.id === id),
    )
  )
    throw mismatch()
  if (
    !views.length ||
    views.some((v) => typeof (v as View).stage !== 'function') ||
    new Set(views.map((v) => v.id)).size !== views.length
  )
    throw mismatch()
  if (cycleBudget !== undefined && (!Number.isSafeInteger(cycleBudget) || cycleBudget < 0))
    throw fault('cycleBudget', ['cycleBudget'], 'The shared budget must be a nonnegative integer.')
  const ids = views.map((v) => v.id)
  selection?.check(seq, views)
  const staged = views.map((view) => {
    const display =
      lease === undefined && !selection
        ? undefined
        : Object.freeze({ sequence: seq, view: view.id, lease: lease ?? seq })
    if (display && lease !== undefined) stagedBy.set(display, { hooks: hooks!, views: ids })
    if (display && selection) selections.set(display, selection)
    return (view as View).stage(
      cuts[view.id] === true ? { time, delta: 0, cut: true } : { time, delta, cut },
      display,
    )
  })
  const participants = staged.filter((v) => v.shared.size)
  const producer = participants[0]
  const shared = new Set(producer?.shared.keys())
  const demanded = new Set<string>()
  const held = new Set<string>()
  const budget = cycleBudget ?? producer?.budget
  for (const view of staged) {
    if (view.core !== staged[0].core)
      throw fault('deviceMismatch', ['views', view.id], 'A group belongs to one renderer.')
    if (!view.shared.size) continue
    if (view.shared.size !== shared.size || (cycleBudget === undefined && view.budget !== budget))
      throw fault(
        'groupConflict',
        ['views', view.id],
        'Views must agree on the shared graph and group budget.',
      )
    for (const id of shared) {
      if (!same(view.shared.get(id), producer.shared.get(id)))
        throw fault(
          'groupConflict',
          ['views', view.id, 'cycles', id],
          'The shared graph has different inputs, programs or storage.',
          { id },
        )
      if (view.demand.has(id)) demanded.add(id)
    }
    for (const id of view.held) held.add(id)
  }

  let cycles: readonly CycleDecision[] = []
  const submissions: SubmissionReceipt[] = []
  const record = (receipt: SubmissionReceipt) => {
    submissions.push(receipt)
    try {
      selection?.accept(receipt)
    } finally {
      // The view isolates observer errors. Never lose evidence of a successful submission.
      if (lease !== undefined) {
        acceptedByGroup.set(receipt, hooks!)
        hooks!.onAccepted(lease, receipt)
      }
    }
  }
  let sharedDone = false
  let pinned: (() => boolean) | undefined
  let next = 0
  let report: DisplayGroupReport | undefined
  let terminal: unknown
  return {
    seq,
    matches(r: DisplayGroupRequest) {
      return (
        r.lease === lease &&
        r.selection === selection &&
        r.time === time &&
        r.delta === delta &&
        r.cut === cut &&
        same(r.cuts ?? {}, cuts) &&
        r.cycleBudget === cycleBudget &&
        r.views.length === views.length &&
        r.views.every((v, i) => v === views[i])
      )
    },
    run() {
      if (terminal) throw terminal
      selection?.check(seq, views)
      if (!staged.every((item, index) => item.current(index < next)) || (pinned && !pinned()))
        throw mismatch()
      if (report) return report
      // Reserve every remaining view before the shared graph or any view can write.
      const ticket = staged[0].core.retention?.reserve(staged.slice(next).map((v) => v.candidate))
      let running: StagedView | undefined
      try {
        for (const view of staged.slice(next)) {
          running = view
          view.prefill?.(seq)
        }
        if (producer && !sharedDone) {
          running = producer
          cycles = producer.submit(
            { sequence: seq, phase: 'shared', shared, demanded, held },
            budget,
            record,
          )
          sharedDone = true
          pinned = producer.pinShared()
        }
        for (; next < staged.length; next++) {
          running = staged[next]
          selection?.check(seq, views)
          if (pinned && !pinned()) throw mismatch()
          running.submit(
            { sequence: seq, phase: 'view', shared: new Set(running.shared.keys()), demanded, held },
            running.budget,
            record,
            ticket,
          )
        }
      } catch (error) {
        // The backend must explicitly signal that nothing was submitted. Unknown outcomes
        // cannot be replayed, even when the application asks for this same frame again.
        const retry = error instanceof EngineFault && error.data.code === 'render.frameDropped'
        const failure = fault(
          'displayFrame',
          ['views', running?.id ?? ''],
          String(error),
          {
            seq,
            retry,
            ...(error instanceof EngineFault &&
              error.data.context.nextBoundary === true && { nextBoundary: true }),
            shared: sharedDone,
            accepted: views.slice(0, next).map((v) => v.id),
            submissions: Object.freeze(
              submissions.map(({ view, submission }) => Object.freeze({ view, submission })),
            ),
            cause: error instanceof EngineFault ? error.data.code : 'render.host',
          },
          'effect',
        )
        if (!retry) terminal = failure
        throw failure
      } finally {
        ticket?.close()
      }
      report = Object.freeze({
        seq,
        shared: cycles.some((d) => d.parts > 0) ? 1 : 0,
        views: Object.freeze(views.map((v) => v.id)),
        cycles: Object.freeze(cycles),
        submissions: Object.freeze(submissions),
      })
      return report
    },
  }
}

/** Collects all demand before submitting one shared graph, followed by independent views.
 * Retry only a frame explicitly rejected before submission. The views remain caller-owned. */
export function createDisplayGroup(hooks?: GroupHooks) {
  let current: ReturnType<typeof prepare> | undefined
  let busy = false
  let disposed = false
  return {
    /** Renders a frame or resumes its unsubmitted views with the same sequence and inputs. */
    render(request: DisplayGroupRequest): DisplayGroupReport {
      if (disposed) throw fault('disposed', [], 'The display group was disposed.')
      if (
        busy ||
        !Number.isSafeInteger(request.seq) ||
        request.seq < 0 ||
        (current && request.seq < current.seq)
      )
        throw mismatch()
      busy = true
      try {
        if (current?.seq === request.seq) {
          if (!current.matches(request)) throw mismatch()
        } else current = prepare(request, hooks)
        return current.run()
      } finally {
        busy = false
      }
    },
    /** Releases the pinned request and its participants, leaving view lifetimes to the caller. */
    dispose() {
      if (busy) throw mismatch()
      disposed = true
      current = undefined
    },
  }
}
