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
  changeSchema,
  compareReplays,
  compileGame,
  game,
  gameSchema,
  replayFrames,
  replaySchema,
  restoreGame,
  snapshotSchema,
  standardAlgebra,
  verifyReplay,
  type Entity,
  type GamePlan,
  type Output,
  type Trace,
  type Decision,
  type EffectChange,
  type Simulation,
  type SimulationOptions,
} from '../../../src/engine/composition/index.js'
export {
  clockSchema,
  compileClock,
  duration,
  instant,
  seconds,
} from '../../../src/engine/chrono/index.js'
export { compileScenario, scenarioSchema } from '../../../src/engine/scenario.js'
export { bundleSchema, openCatalogs, querySchema } from '../../../src/engine/game-data/index.js'
export { featuresFor, gameFeatures } from '../../../works/library.js'
