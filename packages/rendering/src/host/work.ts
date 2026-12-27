import type { WorkPlan } from '../ir/types'
import type { FrameRecord } from './view'
/** Charge each scheduled pass once even when it implements several output operations. */
export function lowerWork(work: WorkPlan, record: FrameRecord) {
  const counts = { ran: 0, part: 0, fresh: 0, disabled: 0, outOfRange: 0 }
  const states = new Map(
    record.scheduled.passes.map(({ pass, state }) => {
      counts[state]++
      return [pass, state] as const
    }),
  )
  const detail = work.policy.trace === 'detail'
  return {
    plan: work.hash,
    frame: record.frame,
    submission: record.submission,
    deviceGeneration: record.deviceGeneration,
    counts,
    ...(detail && {
      operations: work.ops.map((op) => ({ key: op.key, state: states.get(op.pass), method: op.method })),
      decisions: record.scheduled.decisions,
    }),
  }
}
export type FrameWork = ReturnType<typeof lowerWork>
