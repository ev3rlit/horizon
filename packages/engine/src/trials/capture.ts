import { keyOf } from '../composition/plan.js'
import { advanceReplay, type ReplayPlan } from '../composition/recording.js'
import type { Ref } from '../composition/schema.js'
import { freeze, walkData } from '../declarations.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import type { TrialEvent, TrialTrace, TrialReport } from './schema.js'

export const captureNodes = 250000
export const reportNodes = 4000000
export function reportLimit(): never {
  throw new EngineFault(
    issue('trial.reportLimit', { kind: 'rejection', context: { limit: reportNodes } }),
  )
}

/** Project only the requested numeric slots. The same clock walker also
 * drives replayFrames, including repeated ticks after interrupted commands. */
export function capture(plan: ReplayPlan, signals: readonly Ref[], index: number): Result<TrialTrace> {
  return attempt(
    () => {
      const report: TrialTrace = {
        complete: false,
        ticks: [],
        cursors: [],
        values: Object.fromEntries(signals.map((s) => [keyOf(s), []])),
        events: [],
      }
      let remaining = walkData(report, { nodes: captureNodes })
      let interrupted = false
      function record(event: TrialEvent) {
        if (remaining < 0) return
        try {
          remaining = walkData(event, { nodes: remaining, depth: 77 })
          report.events.push(event)
        } catch {
          // Throwing from an observer changes a game command into a failed
          // delivery. Reject the capture outside the simulation instead.
          remaining = -1
        }
      }
      const run = plan.prepare({
        onEmit: (output) => record({ frame: report.ticks.length, kind: 'output', output }),
        onDecision: (decision) => record({ frame: report.ticks.length, kind: 'decision', decision }),
        onEffect: (effect) => record({ frame: report.ticks.length, kind: 'effect', effect }),
        onError(error, handling) {
          if (handling === 'unhandled') interrupted = true
          record({ frame: report.ticks.length, kind: 'error', error, handling })
        },
      })
      try {
        const columns = signals.map((signal) => ({
          read: run.reader(signal),
          values: report.values[keyOf(signal)],
        }))
        for (const { tick, error } of advanceReplay(run, plan.schedule)) {
          if (error && !interrupted)
            record({ frame: report.ticks.length, kind: 'error', error, handling: 'unhandled' })
          interrupted = false
          remaining -= columns.length + 2
          if (remaining < 0)
            throw new EngineFault(
              issue('trial.captureLimit', {
                kind: 'rejection',
                path: ['runs', index],
                context: { limit: captureNodes },
              }),
            )
          report.ticks.push(tick)
          report.cursors.push(run.replayCursor)
          for (const column of columns) column.values.push(column.read())
          report.complete =
            tick === plan.schedule.endTick &&
            (run.nextTick ?? Infinity) > tick &&
            error?.kind !== 'invariant'
        }
        return freeze(report)
      } finally {
        run.dispose()
      }
    },
    'runtime',
    'trial.failed',
  )
}

/** Limit the complete publication, irrespective of the number of workers. */
export function collect(rows: Iterable<TrialReport[number]>): TrialReport {
  let remaining = reportNodes - 1
  const list: TrialReport = []
  for (const row of rows) {
    try {
      remaining = walkData(row, { nodes: remaining, depth: 82 })
    } catch {
      reportLimit()
    }
    list.push(row)
  }
  return freeze(list)
}
