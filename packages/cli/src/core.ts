// Host-neutral repository imports. build.mjs links these and core-node.ts to public exports.
export {
  asIssue,
  EngineFault,
  issue,
  errorSchema,
  errorPhase,
  errorKind,
  errorCode,
  readIssue,
  type EngineIssue,
  type SourcePath,
  type Result,
  ok,
  err,
} from '../../../src/engine/result.js'
export {
  compileBehavior,
  compileNavigation,
  navigateSchema,
  behavior,
  selector,
  perform,
  behaviorSchema,
  type Decision as BehaviorDecision,
} from '../../../src/engine/ai/index.js'
export { Screen, readUI, uiSchema } from '../../../src/engine/ui/index.js'
export { taskSchema, task, timeout, runTask, using } from '../../../src/engine/tasks.js'
export {
  compileDomain,
  compileDomainResult,
  acceptsArgument,
  commandInputSchema,
  domainSchema,
  sweepSphere,
  sweepSchema,
  type DomainPlan,
  type Body,
  type Receipt,
} from '../../../src/engine/domains/index.js'
export {
  compileNetworkResult,
  network,
  networkSchema,
  roomSchema,
  inspectRoom,
  projectRoom,
  type NetworkPlan,
  type NetworkEndpoint,
  writeSchema as networkWriteSchema,
  receiptSchema as networkReceiptSchema,
  type Room,
  type RoomSummary,
  type RoomState,
  replicatedFields,
  replicationContractSchema,
  protocolSchema,
  snapshotPacket,
  commandSchema as networkCommandSchema,
  actionSchema as networkActionSchema,
  replica,
  remote,
} from '../../../src/engine/network/index.js'
export {
  compilePersistence,
  persistence,
  memoryStore,
  readSave,
  persistenceSchema,
  saveSchema,
  type Migrations,
  type Save,
  type SaveStore,
} from '../../../src/engine/persistence/index.js'
export {
  compileStreaming,
  streamingSchema,
  type StreamSummary,
  type StreamOptions,
  type StreamSession,
  type StreamEvent,
} from '../../../src/engine/streaming/index.js'
export {
  compileTrials,
  until,
  maxTrialWorkers,
  readTrials,
  trials,
  trial,
  seeds,
  trialsSchema,
  trialReportSchema,
  type TrialPool,
  type TrialReport,
  type Trials,
} from '../../../src/engine/trials/index.js'
export { languageTools, type Suggestion } from '../../../src/engine/language/index.js'
export { reviewer, type ReviewFailure } from '../../../src/engine/review.js'
export {
  declarationReader,
  declarationSource,
  declarationWriter,
  diagnosticPage,
  type Diagnostic,
} from '../../../src/engine/authoring.js'
export {
  above,
  below,
  equals,
  not,
  and,
  atLeast,
  expressionSchema,
  conditionSchema,
  type Condition,
  type Expression,
  type Observation,
  changeSchema,
  type StructuralChange,
  compareReplays,
  compileGame,
  cue,
  batch,
  message,
  cues,
  eventBatchSchema,
  deliveryReportSchema,
  type EventBatch,
  game,
  expandGame,
  entity as composeEntity,
  world as composeWorld,
  simulationSchema,
  type GamePart,
  type WorldPart,
  gameSchema,
  fieldSchema,
  eventValueSchema,
  type EventField,
  ref,
  parallelReport,
  recordingSchema,
  type ReplayFrame,
  type ReplayPlan,
  replayFrames,
  replaySchema,
  restoreGame,
  snapshotSchema,
  standardAlgebra,
  timeline,
  verifyReplay,
  type Entity,
  type GamePlan,
  failureReportSchema,
  type FailureReport,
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
  milliseconds,
  microseconds,
  seconds,
} from '../../../src/engine/chrono/index.js'
export {
  intentSchema,
  editSchema,
  editScenario,
  solveIntent,
  evaluateIntent,
} from '../../../src/engine/intent/index.js'
export { compileScenario, scenarioSchema, sourceSchema } from '../../../src/engine/scenario.js'
export { bundleSchema, openCatalogs, querySchema } from '../../../src/engine/game-data/index.js'
export { featuresFor, gameFeatures } from '../../../works/library.js'
export { gamePlugins } from '../../../works/plugins.js'
export { pluginSchema, pluginLockSchema, needs, plugins } from '../../../src/engine/plugins/index.js'
export type PluginRegistry = ReturnType<typeof import('../../../src/engine/plugins/index.js').registry>
export {
  defineWorld,
  serializeWorld,
  worldSchema,
  type World,
  type Feature,
} from '../../../src/engine/world.js'
export {
  geometryGraph,
  geometryOrder,
  geometryKeys,
  changedParts,
  generateParts,
  compile,
  type Geometry,
} from '../../../src/engine/compile.js'
export { evaluate, type Frame } from '../../../src/engine/time.js'
export { Runtime } from '../../../src/engine/runtime.js'
export { decodeElevation } from '../../../src/engine/elevation.js'
