import { requestedTick } from './input.js'
import { diagnosticLimit } from '../diagnostic-page.js'
import { EngineFault, type EngineIssue } from '../result.js'
import type { ErrorHandling, Simulation } from './simulation.js'

export type PlaybackDiagnostic = Readonly<{
  tick: number
  handling: ErrorHandling
  error: EngineIssue
}>

/** The history belongs to one forward traversal. A seek back starts with
 * a fresh history, rebuilt from the same authored and live commands. */
export function playbackHistory() {
  const recent: PlaybackDiagnostic[] = []
  let total = 0
  return {
    record(tick: number, error: EngineIssue, handling: ErrorHandling) {
      recent[total++ % diagnosticLimit] = Object.freeze({ tick, error, handling })
    },
    inspect() {
      const omitted = total - recent.length
      const start = omitted % diagnosticLimit
      const entries = recent.slice(start).concat(recent.slice(0, start))
      return Object.freeze({ entries: Object.freeze(entries), total, omitted })
    },
    clear() {
      recent.length = total = 0
    },
  }
}

/** A refusal or a failed stage is observable data. Only move past it when
 * the scheduler or replay cursor actually consumed that unit of work.
 * Never retry a clock sample, delivery failure, cancellation or invariant. */
export function advancePlayback(run: Simulation, through: number) {
  advancePlaybackToTick(run, requestedTick(through, run.tick))
}
export function advancePlaybackToTick(run: Simulation, through: number) {
  for (;;) {
    const cursor = run.replayCursor
    try {
      run.advanceToTick(through)
      return
    } catch (failure) {
      if (!(failure instanceof EngineFault)) throw failure
      const { phase, kind, context } = failure.data
      if (phase !== 'runtime' || (kind !== 'failure' && kind !== 'rejection')) throw failure
      if (context.source === 'input' && run.replayCursor > cursor) continue
      if ((context.source === 'timer' || context.source === 'continuation') && context.consumed === true)
        continue
      throw failure
    }
  }
}
