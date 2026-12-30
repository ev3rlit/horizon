import type { CpuLease } from '../cpu/internal.js'
import { freeze } from '../declarations.js'
import { aliasPolicySession } from '../worlds/resident-session.js'
import { Observation, type Histories } from './policy-history.js'
import type { Stage } from './policy-admission.js'
import type { Decision } from './policy-request.js'

type Base = Omit<Decision, 'scores' | 'winner' | 'learning' | 'activeSlots' | 'reused' | 'launched'>
type Closer = () => Promise<void>
export function sessionFor(
  stage: Stage,
  base: Base,
  lease: CpuLease | undefined,
  started: number,
  ready: number,
  learning: ReturnType<Histories['begin']>,
  sessions: Set<Closer>,
  refund: () => void,
) {
  const session = stage.session
  const observation = new Observation(base.goal === 'lowLatency', ready - started)
  const decision = (): Decision =>
    freeze({
      ...base,
      ...learning.view(),
      activeSlots: lease?.activeSlots ?? 0,
      reused: lease?.reused ?? 0,
      launched: lease?.launched ?? 0,
    })
  let closing: Promise<void> | undefined
  // A lender may revoke the lease without closing this wrapper. Its last
  // observation must never train the next placement.
  const unlisten = lease?.onClose(() => {
    observation.skip = 'failure'
    learning.finish(0, 'failure')
  })
  let returned = false
  function returnScope() {
    if (returned) return
    returned = true
    refund()
  }
  function close() {
    return (closing ??= finish())
  }
  async function finish() {
    unlisten?.()
    if (lease && !lease.active) observation.skip = 'failure'
    const end = observation.enter()
    try {
      await stage.close()
      returnScope()
    } catch (error) {
      observation.skip = 'cleanup'
      // A bad owner receipt may still be followed by a confirmed physical
      // retirement. Keep the original error visible, but return the scope
      // charge only if the idempotent release confirms every slot.
      if (lease) {
        try {
          await lease.release()
        } catch {
          throw error
        }
        returnScope()
      }
      throw error
    } finally {
      end(false)
      // A recovered commit can publish successfully after replacing a
      // worker. Its timing cannot train the original placement.
      if (lease?.tainted) observation.skip ??= 'failure'
      learning.finish(
        observation.cost(),
        observation.skip ?? (observation.rounds ? undefined : 'empty'),
        lease,
      )
      sessions.delete(close)
    }
  }
  async function watch<T>(
    round: boolean,
    call: (progressed: () => void) => Promise<T>,
    accepted?: (value: T) => boolean,
  ): Promise<T> {
    const end = observation.enter()
    let success = false
    try {
      const r = await call(() => {
        round = true
      })
      success = accepted ? accepted(r) : !(typeof r === 'object' && r && 'ok' in r && r.ok === false)
      return r
    } finally {
      if (!success) observation.skip = 'failure'
      end(round && success)
    }
  }
  sessions.add(close)
  if ('onRetired' in stage)
    stage.onRetired(() => {
      returnScope()
      observation.skip = 'failure'
      learning.finish(0, 'failure')
      sessions.delete(close)
    })
  if ('advance' in session) {
    const result: typeof session & { decision: typeof decision } = {
      execution: session.execution,
      decision,
      close,
      // A successful publication can contain a failed or retrying ticket.
      // Preserve that publication but never train on the failed session.
      advance: (rows, control) =>
        watch(
          true,
          () => session.advance(rows, control),
          (result) =>
            result.ok &&
            result.value.rows.every(({ report }) =>
              report.notices.every(({ receipt }) => receipt.status === 'committed'),
            ),
        ),
      checkpoint: () => watch(false, () => session.checkpoint()),
    }
    return Object.freeze(result)
  }
  const result: typeof session & { decision: typeof decision } = {
    execution: session.execution,
    decision,
    close,
    drive: (input, control) => watch(false, (progress) => live.drive(input, control, progress)),
    dispatch: (input, control) => watch(false, (progress) => live.dispatch(input, control, progress)),
    checkpoint: () => watch(false, () => session.checkpoint()),
  }
  const live = aliasPolicySession(session, result)
  return Object.freeze(result)
}
