import {
  adaptiveScales,
  chooseScale,
  historyStep,
  temporalPolicySchema,
  type TemporalPolicy,
  type Transition,
  type HistoryStep,
  type ScaleState,
  type ScaleDecision,
} from '../features/temporal/policy'
import { createDisplayGroup, type DisplayGroupReport } from '../integration/group'
import { same } from '../ir/data'
import { fault } from '../ir/fault'
import type { RenderView } from './types'
import { acceptedBy } from './view'

export type TemporalRequest = Readonly<{
  seq: number
  time: number
  continuity: Transition['continuity']
  sameScope?: boolean
  sameProjectionModel?: boolean
}>
export type TemporalFrame = HistoryStep &
  Readonly<{
    continuity: Transition['continuity']
    view: string
    seq: number
    time: number
    scale: Transition['scale']
    level: number
  }>
export type TemporalTicket = TemporalFrame &
  Readonly<{
    deviceGeneration: number
    submission: number
    frame: number
  }>
type Accepted = Pick<DisplayGroupReport, 'seq' | 'views'> &
  Partial<Pick<DisplayGroupReport, 'submissions'>>
type Pending = {
  transition: Transition
  frame: TemporalFrame
  samples: WeakSet<TemporalTicket>
  ticket?: TemporalTicket
}

const mismatch = () =>
  fault(
    'frameIdentity',
    ['seq'],
    'Each presentation needs a new sequence or an exact retry with the same accepted views.',
  )

/** Collects prepared views at one presentation instant. Only views that cut lose their histories. */
export function temporalGroup(frames: readonly TemporalFrame[]) {
  if (!frames.length || new Set(frames.map((frame) => frame.view)).size !== frames.length)
    throw mismatch()
  const { seq, time } = frames[0]
  const ongoing = frames.find((frame) => !frame.cut)
  const delta = ongoing?.delta ?? 0
  if (
    frames.some(
      (frame) => frame.seq !== seq || frame.time !== time || (!frame.cut && frame.delta !== delta),
    )
  )
    throw mismatch()
  return {
    seq,
    time,
    delta,
    cut: !ongoing,
    cuts: Object.fromEntries(
      frames.filter((frame) => frame.cut).map((frame) => [frame.view, true] as const),
    ),
  }
}

/** Controls the scale and continuity of one render view for one device generation.
 * Recreate on device replacement. The view stays caller-owned and this adapter owns its scale. */
export function createTemporalView(view: RenderView, options: TemporalPolicy) {
  const parsed = temporalPolicySchema.safeParse(options)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw fault(
      'viewScale',
      issue.path.map((key) => (typeof key === 'number' ? key : String(key))),
      issue.message,
    )
  }
  const policy = parsed.data
  let state: ScaleState = Object.freeze({
    level: policy.initial ?? policy.minLevel,
    high: 0,
    low: 0,
    sinceSwitch: 0,
    lastSeq: -1,
  })
  let last: Transition | null = null
  let pending: Pending | undefined
  // Routing by identity prevents a delayed result for another view, a different
  // generation or a previous visit to the same level from changing this budget.
  let samples = new WeakSet<TemporalTicket>()
  let busy = false
  let disposed = false
  const solo = createDisplayGroup()

  function available() {
    if (disposed) throw fault('disposed', [], 'The temporal controller was disposed.')
    if (busy) throw fault('busy', [], 'Another presentation is being prepared.')
  }

  async function stage(request: TemporalRequest) {
    if (view.deviceGeneration !== policy.deviceGeneration) throw mismatch()
    const { seq, time, continuity, sameScope = true, sameProjectionModel = true } = request
    if (!Number.isSafeInteger(seq) || seq < 0 || (pending && seq < pending.frame.seq)) throw mismatch()
    const retry = pending?.frame.seq === seq ? pending : undefined
    const level = retry?.frame.level ?? state.level
    const scale = adaptiveScales[level]
    const transition = { time, continuity, sameScope, sameProjectionModel, scale }
    if (retry) {
      if (!same(retry.transition, transition)) throw mismatch()
      return retry.frame
    }
    const frame: TemporalFrame = Object.freeze({
      continuity,
      view: view.id,
      seq,
      time,
      scale,
      level,
      ...historyStep(last, transition),
    })
    const candidate = { frame, transition, samples }
    // Install only on a change. A no-op update can still invalidate a pinned group.
    if (pending?.frame.level !== level) await view.update({ scale })
    pending = candidate
    return frame
  }
  function commit(report: Accepted): TemporalTicket {
    if (!pending || pending.frame.seq !== report.seq || !report.views.includes(view.id)) throw mismatch()
    const receipt = report.submissions?.find((s) => s.owner === view.id)
    if (
      !receipt ||
      !acceptedBy(receipt, view) ||
      receipt.sequence !== report.seq ||
      receipt.frame === null ||
      receipt.deviceGeneration !== policy.deviceGeneration ||
      receipt.time !== pending.frame.time ||
      receipt.delta !== pending.frame.delta ||
      receipt.cut !== pending.frame.cut ||
      !same(receipt.scale, pending.frame.scale) ||
      (pending.ticket && receipt.submission !== pending.ticket.submission)
    )
      throw mismatch()
    if (!pending.ticket) {
      last = pending.transition
      pending.ticket = Object.freeze({
        ...pending.frame,
        deviceGeneration: policy.deviceGeneration,
        submission: receipt.submission,
        frame: receipt.frame,
      })
      pending.samples.add(pending.ticket)
    }
    return pending.ticket
  }
  function observe(ticket: TemporalTicket, milliseconds: number | null): ScaleDecision {
    if (disposed) throw fault('disposed', [], 'The temporal controller was disposed.')
    if (!samples.delete(ticket) || view.deviceGeneration !== policy.deviceGeneration)
      return { next: state, reason: 'stale' }
    const decision = chooseScale(
      state,
      { seq: ticket.seq, level: ticket.level, targetMs: policy.targetMs, milliseconds },
      policy,
    )
    if (decision.next.level !== state.level) samples = new WeakSet<TemporalTicket>()
    state = Object.freeze(decision.next)
    return decision
  }

  return {
    /** Installs the next scale before an external display group opens. An exact retry reuses its inputs. */
    async prepare(request: TemporalRequest): Promise<TemporalFrame> {
      available()
      busy = true
      try {
        return await stage(request)
      } finally {
        busy = false
      }
    },
    /** Advances history only after this view is accepted by an external group. Repeated receipts are harmless. */
    accept(report: Accepted): TemporalTicket {
      available()
      return commit(report)
    },
    /** Prepares, submits and accepts one standalone view. Never replay an uncertain submission. */
    async render(request: TemporalRequest): Promise<TemporalTicket> {
      available()
      busy = true
      try {
        const frame = await stage(request)
        if (pending?.ticket) return pending.ticket
        return commit(solo.render({ ...frame, views: [view] }))
      } finally {
        busy = false
      }
    },
    /** Consumes a completed, private GPU duration for the original ticket, or null for a missing measurement.
     * Timings delivered after a request opened can only influence later requests. */
    observe,
    /** Consume a matching view timer once. Undefined means it has not arrived yet.
     * A skipped measurement breaks the streak without substituting a CPU cost. */
    poll(ticket: TemporalTicket): ScaleDecision | undefined {
      available()
      if (!samples.has(ticket) || view.deviceGeneration !== policy.deviceGeneration)
        return { next: state, reason: 'stale' }
      const measured = view.inspect().timing
      if (!measured || measured.frame < ticket.frame) return undefined
      return observe(
        ticket,
        measured.frame === ticket.frame &&
          measured.submission === ticket.submission &&
          measured.deviceGeneration === ticket.deviceGeneration
          ? measured.gpu
          : null,
      )
    },
    /** Returns the current counters and the level selected for the next new request. */
    inspect(): ScaleState {
      return state
    },
    /** Releases the staged request and the standalone group. */
    dispose() {
      if (busy) throw fault('busy', [], 'Another presentation is being prepared.')
      disposed = true
      solo.dispose()
      pending = undefined
      last = null
    },
  }
}
