import { attempt } from '../result.js'
import { standardAlgebra, type CompileOptions } from './algebra.js'
import {
  compileUsing,
  compilerUsing,
  restoreUsing,
  type GamePlan,
  type Simulation,
  type Observers,
} from './simulation.js'
export type {
  EffectChange,
  Snapshot,
  ErrorHandling,
  TriggerSource,
  ScheduledTimer,
  Output,
  Decision,
  Trace,
  SimulationOptions,
  Observers,
  InputSample,
  SimulationFactory,
  GamePlan,
  GameCompilation,
  Simulation,
} from './simulation.js'
export { snapshotSchema } from './simulation.js'

/** Resume a simulation from a snapshot. Pass the same custom algebra that compiled it. */
export function restoreGame(
  snapshot: unknown,
  observers: Observers = {},
  options: CompileOptions = {},
): Simulation {
  return restoreUsing(standardAlgebra, snapshot, observers, options)
}
/** Check a game declaration and build its execution plan. Start a run with plan.create. */
export function compileGame(source: unknown, options: CompileOptions = {}): GamePlan {
  return compileUsing(standardAlgebra, source, options)
}
/** Cache the latest valid compilation while creating independent simulation sessions. */
export function createGameCompiler() {
  return compilerUsing(standardAlgebra)
}
/** Like restoreGame, but returns errors as data. */
export const restoreGameResult = (snapshot: unknown, observers?: Observers, options?: CompileOptions) =>
  attempt(() => restoreGame(snapshot, observers, options), 'validation', 'snapshot.invalid')
/** Like compileGame, but returns errors as data. */
export const compileGameResult = (source: unknown, options?: CompileOptions) =>
  attempt(() => compileGame(source, options), 'compile', 'composition.invalid')
