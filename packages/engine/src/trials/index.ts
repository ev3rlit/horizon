/**
 * Run a game many times with different seeds or inputs and collect the results.
 * @module
 */
import type { Algebra } from '../composition/algebra.js'
import { scheduler } from './schedule.js'
export {
  trialScheduleSchema,
  type TrialSchedule,
  type ScheduleOptions,
  type ScheduledTrials,
  type TrialChanges,
} from './schedule.js'
import { keyOf } from '../composition/plan.js'
import { compileGameResult } from '../composition/game-compiler.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { readTrials, type TrialReport } from './schema.js'
import { capture, collect } from './capture.js'
import { dispatchTrials } from './dispatch.js'
export type { TrialPool, DispatchOptions } from './dispatch.js'
export { maxTrialWorkers } from './dispatch.js'
export * from './schema.js'

function unwrap<T>(result: Result<T>, base: SourcePath): T {
  if (result.ok) return result.value
  throw new EngineFault({ ...result.error, path: [...base, ...result.error.path] })
}
function invalid(code: string, path: SourcePath): never {
  throw new EngineFault(issue(code, { phase: 'compile', path }))
}

export function compileTrials(source: unknown, options: { algebra?: Algebra } = {}) {
  const ir = readTrials(source)
  const game = unwrap(compileGameResult(ir.game, { algebra: options.algebra }), ['game'])
  const names = new Set<string>()
  for (const [i, signal] of ir.signals.entries()) {
    if (!signal.entity || !game.has(signal)) invalid('trial.signal', ['signals', i])
    if (names.has(keyOf(signal))) invalid('trial.duplicateSignal', ['signals', i])
    names.add(keyOf(signal))
  }
  const ids = new Set<string>()
  const plans = ir.runs.map(({ id, recording }, i) => {
    if (ids.has(id)) invalid('trial.duplicate', ['runs', i, 'id'])
    ids.add(id)
    return unwrap(game.replay(recording), ['runs', i, 'recording'])
  })
  function* observe() {
    for (const [index, plan] of plans.entries()) {
      yield { id: ir.runs[index].id, result: capture(plan, ir.signals, index) }
    }
  }
  const run = (): Result<TrialReport> => attempt(() => collect(observe()), 'runtime', 'trial.failed')
  return Object.freeze({
    ir,
    game,
    run,
    ...scheduler(ir, game.graph, plans[0], run, (pool, options, partition) =>
      dispatchTrials(ir, plans, pool, options, partition),
    ),
  })
}
export const compileTrialsResult = (source: unknown, options?: { algebra?: Algebra }) =>
  attempt(() => compileTrials(source, options), 'compile', 'trial.invalid')
export type TrialPlan = ReturnType<typeof compileTrials>

export function executeTrials(source: unknown): Result<TrialReport> {
  const plan = compileTrialsResult(source)
  return plan.ok ? plan.value.run() : plan
}
