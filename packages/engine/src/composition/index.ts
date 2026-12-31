/**
 * Write game rules as data: entities, components, triggers, conditions, effects, queries and
 * record tables, then compile, run and replay the game. Start here for game logic.
 * @module
 */
export type { Edge } from './relations.js'
export { componentsOf, type FieldSource, type FieldDescription } from './model.js'
export * from './dsl.js'
export * from './derived.js'
export {
  curry,
  functions,
  invoke,
  lambda,
  partial,
  readFunction,
  type Body,
  type Curried,
  type Lambda,
} from './functional.js'
export type { DeclarationSite } from './function-link.js'
export { composeResult, type ResultPart } from './parts.js'
export {
  batch,
  batchResult,
  cues,
  message,
  eventBatchSchema,
  type EventMessage,
  type EventBatch,
} from './batch.js'
export {
  deliveryReportSchema,
  type EventBuffer,
  type DrainOptions,
  type Delivery,
  type DeliveryReport,
} from './buffer.js'
export { integerInput, numberInput, type CommandInput } from './argument.js'
export * from './library.js'
export { declares, refersTo, symbols, symbolSchema, type OptionSymbol } from './symbols.js'
export * from './world.js'
export * from './game-compiler.js'
export {
  CommandBoundary,
  CommandError,
  type Result as CommandResult,
  type Diagnostics as CommandDiagnostics,
} from './command-boundary.js'
export type {
  Processor,
  CommitReceipt,
  ProcessorHost,
  ProcessorPlan,
  ProcessorInstance,
  ProcessorProjection,
  ProcessorNotice,
  ProcessorDependencies,
} from './processor.js'
export {
  telemetryOptionsSchema,
  telemetryReportSchema,
  causeReportSchema,
  type TelemetryOptions,
  type TelemetryReport,
  type CauseReport,
  type TraceEntry,
} from './telemetry.js'
export { broadcastStatsSchema, type BroadcastStats } from './broadcast.js'
export { optimizationSchema, type Optimizations } from './optimization.js'
export { compilationReportSchema, type CompilationReport } from './incremental.js'
export {
  explanationOptionsSchema,
  planExplanationSchema,
  type ExplanationOptions,
  type PlanExplanation,
} from './explanation.js'
export {
  publisher,
  publisherSchema,
  publicationSchema,
  type Publisher,
  type PublisherSpec,
  type Publication,
} from './publication.js'
export { checkConnection, connectionSchema } from './ports.js'
export { normalizeGame, compareGames } from './semantics.js'
export type { PlaybackDiagnostic } from './playback.js'
export type { Observation, ObservationPort } from './observation.js'
export * from './verifier.js'
export { failureReportSchema, type FailureReport, type FailureRoute } from './failure-paths.js'
export {
  referenceReport,
  referenceReportSchema,
  referenceSiteSchema,
  type ReferenceReport,
  type ReferenceSite,
} from './reference-report.js'
export { parallelReport, type ParallelReport } from './parallel.js'
export {
  changes,
  atRevision,
  replaceFunction,
  requireLink,
  changeSchema,
  spawn,
  store,
  despawn,
  attach,
  detach,
  connect,
  disconnect,
  updateLink,
  dynamic,
  type StructuralChange,
  type EntityHandle,
  type EditReport,
} from './structure.js'
export * from '../result.js'
export {
  algebra,
  primitive,
  standardAlgebra,
  isSafeInteger,
  durationTicks,
  magnitude,
  squareRoot,
  interpolate,
  blend,
  mapRange,
  keyedRandom,
  coordinates,
  sampleAt,
  type Algebra,
  type Primitive,
  type CompileOptions,
  type OperationSite,
} from './algebra.js'
export { executionOrder } from './graph.js'
export { CompositionError, type GameGraph } from './plan.js'
export {
  bind,
  channelValue,
  simulationSchema,
  timeline,
  type Binding,
  type Channel,
  type Score,
  type Timeline,
} from './frame.js'
export {
  gameSchema,
  functionSchema,
  type FunctionDefinition,
  type Invoke,
  portSchema,
  type PortContract,
  initialChangeSchema,
  referenceSchema,
  signalKeySchema,
  type InitialChange,
  conditionSchema,
  expressionSchema,
  errorDetailSchema,
  reasonSchema,
  type ErrorDetail,
  type Reason,
  replaySchema,
  fieldSchema,
  eventValueSchema,
  type EventField,
  type EventValue,
  type GameInput,
  type Game,
  type Entity,
  type Component,
  type ValueType,
  type DataValue,
  type StoredType,
  type RelationType,
  relationTypeSchema,
  type Values,
  valueTypeSchema,
  valuesSchema,
  type System,
  type Query,
  querySchema,
  type Rule,
  type Expression,
  type Count,
  type Local,
  type Random,
  type Call,
  type Effect,
  type EffectPolicy,
  type Boost,
  type Handler,
  type Condition,
  type Trigger,
  type ChangeTrigger,
  type FrequencyTrigger,
  type Probability,
  type Seconds,
  type Ref,
  type Relation,
  type Location,
  type Bounds,
} from './schema.js'
export { numeric, property, constraint, struct } from './properties.js'
export { records } from './records.js'
export { track, type ChangeSource, type ChangeSet, type RowEdit, type RowChange } from './change-set.js'
export * as rows from './record-rules.js'
