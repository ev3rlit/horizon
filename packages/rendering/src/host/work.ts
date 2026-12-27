import type { Plan, WorkPlan } from '../ir/types'
import { traceDemands } from '../compile/demand'
import type { FrameRecord } from './view'
/** Charge each scheduled pass once even when it implements several output operations. */
export function lowerWork(plan: Plan, work: WorkPlan, record: FrameRecord) {
  const counts = { ran: 0, part: 0, fresh: 0, disabled: 0, outOfRange: 0 }
  const states = new Map(
    record.scheduled.passes.map(({ pass, state }) => {
      counts[state]++
      return [pass, state] as const
    }),
  )
  const detail = work.policy.trace === 'detail'
  const dispatches = detail ? traceDemands(plan, record.scheduled) : undefined
  const byPass = new Map<string, number[]>()
  for (const task of dispatches ?? []) {
    if (task.kind !== 'pass') continue
    const calls = byPass.get(task.pass) ?? []
    calls.push(task.index)
    byPass.set(task.pass, calls)
  }
  return {
    plan: work.hash,
    frame: record.frame,
    submission: record.submission,
    deviceGeneration: record.deviceGeneration,
    counts,
    ...(detail && {
      dispatches,
      operations: work.ops.map((op) => ({
        key: op.key,
        path: op.path,
        output: op.output,
        state: states.get(op.pass),
        method: op.method,
        dispatches: byPass.get(op.pass) ?? [],
      })),
      decisions: record.scheduled.decisions,
    }),
  }
}
export type FrameWork = ReturnType<typeof lowerWork>
