import { freeze, walkData } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import type { Observers } from '../composition/simulation.js'
import type { TrialEvent } from '../trials/schema.js'
import type { TestCaseResult, TestFailure, TestFrame, TestReport } from './schema.js'

export type RunOptions = {
  id?: string
  signal?: AbortSignal
  maxReportNodes?: number
  /** Invoked outside the simulation, after a detached observation is recorded. */
  onFrame?: (id: string, frame: TestFrame) => void
}

export type Recorder = {
  row: TestCaseResult
  observers: Observers
  record(frame: TestFrame, publish?: boolean): void
  fail(failure: TestFailure): void
  check(): void
}

// Debit each appended subtree before retaining it. A bounded report is either
// complete or an error, never a successful prefix of a longer execution.
export function reporter(options: RunOptions) {
  const limit = options.maxReportNodes ?? 250000
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 4000000)
    throw new EngineFault(issue('test.budget', { phase: 'validation', path: ['maxReportNodes'] }))
  let remaining = limit - 6
  const cases: TestCaseResult[] = []
  function debit(value: unknown, path: SourcePath) {
    try {
      remaining = walkData(value, { nodes: remaining, depth: 80 })
    } catch {
      throw new EngineFault(issue('test.reportLimit', { path, context: { limit } }))
    }
  }
  function begin(id: string, path: SourcePath): Recorder {
    const row: TestCaseResult = {
      id,
      status: 'passed',
      checks: 0,
      frames: 0,
      trace: [],
      events: [],
      eventCount: 0,
      failures: [],
    }
    cases.push(row)
    const pending: TrialEvent[] = []
    let overflow: unknown
    function capture(event: TrialEvent) {
      // An observer throwing inside the engine changes command delivery. Report
      // overflow at the next boundary, outside the simulation instead.
      if (overflow) return
      try {
        debit(event, path)
        pending.push(event)
      } catch (error) {
        overflow = error
      }
    }
    function check() {
      if (overflow) throw overflow
      if (options.signal?.aborted)
        throw new EngineFault(issue('test.cancelled', { kind: 'cancelled', path }))
    }
    return {
      row,
      check,
      observers: {
        onEmit: (output) => capture({ frame: 0, kind: 'output', output }),
        onEffect: (effect) => capture({ frame: 0, kind: 'effect', effect }),
        onDecision: (decision) => capture({ frame: 0, kind: 'decision', decision }),
        onError: (error, handling) => capture({ frame: 0, kind: 'error', error, handling }),
      },
      record(frame, publish = true) {
        check()
        debit(frame, path)
        // Events belong to the publication batch, not a guessed input.
        if (publish) {
          for (const event of pending) {
            event.frame = row.frames
            row.events.push(event)
            row.eventCount++
          }
          pending.length = 0
        }
        row.trace.push(freeze(frame))
        row.frames++
        options.onFrame?.(id, frame)
        check()
      },
      fail(failure) {
        debit(failure, path)
        row.failures.push(failure)
      },
    }
  }
  function end(row: TestCaseResult, path: SourcePath) {
    if (row.status !== 'cancelled' && row.failures.length) row.status = 'failed'
    debit({ ...row, trace: [], events: [], failures: [] }, path)
  }
  function finish(): TestReport {
    const passed = cases.every((item) => item.status === 'passed')
    return freeze({ version: 1, kind: 'testReport', total: cases.length, passed, cases })
  }
  return { begin, end, finish }
}
