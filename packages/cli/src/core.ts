// The only repository imports. build.mjs resolves these to the installed public exports.
export {
  asIssue,
  EngineFault,
  issue,
  errorSchema,
  type EngineIssue,
  type SourcePath,
  type Result,
} from '../../../src/engine/result.js'
export { declarationReader } from '../../../src/engine/authoring.js'
export {
  compileGame,
  game,
  gameSchema,
  replaySchema,
  type Entity,
  type GamePlan,
  type Output,
  type Trace,
  type Decision,
  type EffectChange,
  type Simulation,
  type SimulationOptions,
} from '../../../src/engine/composition/index.js'
export { compileClock, duration, instant, seconds } from '../../../src/engine/chrono/index.js'
export { gameFeatures } from '../../../works/library.js'
