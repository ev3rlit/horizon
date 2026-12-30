/**
 * Match documents to the schemas that validate them, and extend or replace the standard set.
 * @module
 */
import type { z } from 'zod'
import { attempt, errorSchema, errorKind, type Result } from '../result.js'
import {
  executionBatchSchema,
  executionBatchRequestSchema,
  executionBatchSnapshotSchema,
} from '../execution/batch-schema.js'
import { worldSchema } from '../world.js'
import { connectionSchema } from '../composition/ports.js'
import { expansionHistorySchema } from '../composition/library.js'
import { compilationReportSchema } from '../composition/incremental.js'
import { publisherSchema, publicationSchema } from '../composition/publication.js'
import { planExplanationSchema } from '../composition/explanation.js'
import {
  telemetryOptionsSchema,
  telemetryReportSchema,
  causeReportSchema,
} from '../composition/telemetry.js'
import { gameSchema, replaySchema } from '../composition/schema.js'
import { recordingSchema } from '../composition/recording.js'
import { eventBatchSchema } from '../composition/batch.js'
import { deliveryReportSchema } from '../composition/buffer.js'
import { changeSchema } from '../composition/structure.js'
import { snapshotSchema } from '../composition/snapshot.js'
import { failureReportSchema } from '../composition/failure-paths.js'
import { clockSchema } from '../chrono/composition.js'
import { bundleSchema, querySchema } from '../game-data/schema.js'
import { scenarioSchema } from '../scenario.js'
import { taskSchema } from '../tasks.js'
import { domainSchema } from '../domains/schema.js'
import { meterSchema } from '../domains/audio.js'
import { motionSchema } from '../domains/motion.js'
import { intentSchema, editSchema } from '../intent/schema.js'
import { networkSchema, protocolSchema } from '../network/schema.js'
import { roomSchema } from '../network/room-state.js'
import { behaviorSchema } from '../ai/schema.js'
import { persistenceSchema, saveSchema } from '../persistence/schema.js'
import { pluginSchema, pluginLockSchema } from '../plugins/schema.js'
import { streamingSchema } from '../streaming/schema.js'
import { testSuiteSchema, testReportSchema } from '../testing/schema.js'
import { trialScheduleSchema } from '../trials/schedule.js'
import { trialsSchema, trialReportSchema } from '../trials/schema.js'
import { measureSchema, measureKindSchema } from '../units/index.js'
import { signalsSchema, signalEditSchema } from '../signals/schema.js'
import { musicSchema, soundtrackSchema } from '../audio/schema.js'
import { controllerSchema } from '../physics/schema.js'
import { sceneSchema } from '../scene/schema.js'
import { modelProjectSchema, modelModuleSchema, modelPackageSchema } from '../modeling/project-schema.js'
import { modelSourceSchema } from '../modeling/source.js'
import { modelSchema } from '../modeling/schema.js'
import { audioGraphSchema } from '../audio/routing.js'
import { vfxSchema, emissionSchema } from '../vfx/schema.js'
import { vfxSequenceSchema } from '../vfx/sequence.js'
import { inspectorSchema } from '../inspection/schema.js'
import { fieldSchema } from '../field/scalar.js'
import { surfaceSchema } from '../field/surface.js'
import { trackSchema } from '../animation/track.js'
import { clipSchema } from '../animation/clip.js'
import { blendTreeSchema } from '../animation/tree.js'
import { playheadSchema } from '../animation/playhead.js'
import { skeletonSchema } from '../animation/joint.js'
import { rigSchema } from '../animation/rig.js'
import { animationSourceSchema } from '../animation/source.js'
import { uiSchema } from '../ui/schema.js'
import { screenBindingsSchema } from '../ui/presentation.js'
import { contextProfileSchema, contextSchema } from '../context/schema.js'
import { metricsSchema, writeSchema as metricWriteSchema } from '../metrics/schema.js'
import { metricCollectorSchema } from '../metrics/processor.js'
import { metricBindingsSchema } from '../metrics/bindings.js'
import { metricSnapshotSchema } from '../metrics/snapshot.js'
import {
  contextDocumentSchema,
  contextReportSchema,
  toolRequestSchema,
} from '../context-tools/schema.js'
import { catalogSchema, translationSheetSchema } from '../localization/catalog.js'
import { contextReplicationSchema, contextScheduleSchema } from '../network/context.js'
import { projectSchema as worldProjectSchema } from '../worlds/definition.js'
import {
  declarationSchema as runtimeSchema,
  changeSchema as runtimeChangeSchema,
  operationSchema as runtimeOperationSchema,
  querySchema as runtimeQuerySchema,
  requestSchema as runtimeRequestSchema,
} from '../declaration/schema.js'
import { definitionSchema as runtimeAbilitySchema } from '../declaration/ability.js'
import { worldSnapshotSchema } from '../worlds/snapshot.js'
import { worldCommandSchema } from '../worlds/manager.js'
import { worldDriverSchema, worldDriveSchema, worldLimitsSchema } from '../worlds/resident.js'
import { broadcastStatsSchema } from '../composition/broadcast.js'
import { cpuUsageSchema } from '../cpu/index.js'
import { worldControlSchema } from '../hosting/world-control.js'
import { worldReplaySchema } from '../worlds/replay.js'
import { schemaSetSchema, schemaSet, useSchema } from './schema.js'
import { link, type SchemaBindings, type SchemaPlan } from './compile.js'
export * from './schema.js'
export type { DocumentType, SchemaBindings, SchemaPlan } from './compile.js'

// Keep each built-in binding and the exact root tags that select it in one
// place. Arrays and untagged roots remain selectable by their file suffix.
const type = (schema: z.ZodType, ...tags: string[]) => ({ schema, tags })
// Each nested game can be referenced from many placements and commands.
// Share repeated definitions within the exported document, including aliases.
const shared = (...args: Parameters<typeof type>) => ({ ...type(...args), references: true })
const declarations = {
  world: type(worldSchema),
  executionBatch: shared(executionBatchSchema),
  executionBatchRequest: shared(executionBatchRequestSchema),
  executionBatchSnapshot: shared(executionBatchSnapshotSchema),
  game: type(gameSchema),
  connection: type(connectionSchema),
  expansion: type(expansionHistorySchema, 'game.expansion'),
  compilation: type(compilationReportSchema, 'game.compilation'),
  publisher: type(publisherSchema),
  publication: type(publicationSchema),
  explanation: type(planExplanationSchema, 'game.explanation'),
  telemetryOptions: type(telemetryOptionsSchema),
  telemetry: type(telemetryReportSchema, 'game.telemetry'),
  cause: type(causeReportSchema, 'game.cause'),
  replay: type(replaySchema),
  recording: type(recordingSchema),
  batch: type(eventBatchSchema, 'batch'),
  delivery: type(deliveryReportSchema),
  clock: type(clockSchema),
  bundle: type(bundleSchema),
  query: type(querySchema),
  scenario: type(scenarioSchema, 'scenario'),
  error: type(errorSchema, ...errorKind.options),
  failures: type(failureReportSchema, 'game.failures'),
  changes: type(changeSchema),
  snapshot: type(snapshotSchema, 'everlight.snapshot'),
  task: type(taskSchema, 'task'),
  domain: type(domainSchema, 'domain'),
  meter: type(meterSchema, 'meter'),
  motion: type(motionSchema, 'verticalBody'),
  intent: type(intentSchema, 'intent'),
  edit: type(editSchema, 'scenario.edit'),
  network: type(networkSchema, 'network'),
  protocol: type(protocolSchema),
  room: type(roomSchema, 'everlight.room'),
  behavior: type(behaviorSchema, 'behavior'),
  persistence: type(persistenceSchema, 'persistence'),
  save: type(saveSchema, 'everlight.save'),
  plugins: type(pluginSchema, 'plugins'),
  pluginLock: type(pluginLockSchema, 'plugin.lock'),
  streaming: type(streamingSchema, 'streaming'),
  tests: shared(testSuiteSchema, 'tests'),
  testReport: type(testReportSchema, 'testReport'),
  trials: type(trialsSchema, 'trials'),
  trialReport: type(trialReportSchema),
  trialSchedule: type(trialScheduleSchema, 'trials.schedule'),
  measure: type(measureSchema, ...measureKindSchema.options),
  signals: type(signalsSchema, 'signals'),
  signalEdit: type(signalEditSchema),
  controller: type(controllerSchema, 'controller'),
  model: type(modelSchema, 'model3d'),
  modelSource: shared(modelSourceSchema, 'modeling.source'),
  modelProject: shared(modelProjectSchema, 'modeling.project'),
  modelModule: shared(modelModuleSchema, 'modeling.module'),
  modelPackage: shared(modelPackageSchema, 'modeling.package'),
  scene: type(sceneSchema, 'scene3d'),
  audioGraph: type(audioGraphSchema, 'audioGraph'),
  music: type(musicSchema, 'music'),
  soundtrack: type(soundtrackSchema, 'soundtrack'),
  vfx: type(vfxSchema, 'vfx'),
  vfxSequence: type(vfxSequenceSchema, 'vfxSequence'),
  emission: type(emissionSchema),
  inspector: type(inspectorSchema, 'inspector'),
  field: type(fieldSchema, 'scalarField'),
  surface: type(surfaceSchema, 'surface'),
  track: type(trackSchema, 'track'),
  clip: type(clipSchema, 'clip'),
  blendTree: type(blendTreeSchema, 'blendTree'),
  playhead: type(playheadSchema, 'playhead'),
  skeleton: type(skeletonSchema, 'skeleton'),
  rig: type(rigSchema, 'rig'),
  animationSource: type(animationSourceSchema, 'animation.source'),
  ui: type(uiSchema),
  screenBindings: type(screenBindingsSchema),
  contextProgram: type(contextSchema),
  context: type(contextDocumentSchema),
  contextProfile: type(contextProfileSchema, 'everlight.contextProfile'),
  contextRequest: type(toolRequestSchema),
  contextReport: type(contextReportSchema),
  translationCatalog: type(catalogSchema),
  translations: type(translationSheetSchema),
  contextReplication: type(contextReplicationSchema),
  contextSchedule: type(contextScheduleSchema),
  metrics: shared(metricsSchema),
  metricCollector: shared(metricCollectorSchema, 'everlight.metrics.collector'),
  metricWrite: shared(metricWriteSchema),
  metricBindings: shared(metricBindingsSchema),
  metricSnapshot: shared(metricSnapshotSchema, 'everlight.metrics'),
  worldProject: shared(worldProjectSchema),
  runtime: shared(runtimeSchema, 'runtime'),
  runtimeAbility: shared(runtimeAbilitySchema, 'ability'),
  runtimeRequest: shared(runtimeRequestSchema),
  runtimeChange: shared(runtimeChangeSchema, 'world.configure'),
  runtimeOperation: shared(runtimeOperationSchema, 'operation'),
  runtimeQuery: shared(runtimeQuerySchema, 'query'),
  worldSnapshot: shared(worldSnapshotSchema, 'everlight.world'),
  worldCommand: shared(worldCommandSchema),
  worldReplay: type(worldReplaySchema),
  worldDriver: type(worldDriverSchema),
  worldDrive: shared(worldDriveSchema),
  worldLimits: type(worldLimitsSchema),
  worldControl: shared(worldControlSchema),
  cpuUsage: type(cpuUsageSchema),
  broadcastStats: type(broadcastStatsSchema),
  schemaSet: type(schemaSetSchema, 'schemaSet'),
}
const installed = Object.entries(declarations)
const referencedSchemas = new Set(
  installed.filter(([, item]) => 'references' in item).map(([, item]) => item.schema),
)
export const standardBindings: SchemaBindings = Object.freeze(
  Object.fromEntries(installed.map(([id, item]) => [id, item.schema])),
)
export const compileSchemas = (source: unknown, bindings: SchemaBindings = standardBindings) =>
  link(source, bindings, referencedSchemas)
export const compileSchemasResult = (
  source: unknown,
  bindings: SchemaBindings = standardBindings,
): Result<SchemaPlan> => attempt(() => compileSchemas(source, bindings), 'compile', 'schemas.invalid')
export const standardSchemas = compileSchemas(
  schemaSet(
    'Everlight',
    installed.map(([id, item]) => useSchema(id, ...item.tags)),
  ),
)
export const inspectSchemas = ({ ir, entries, steps }: SchemaPlan) =>
  Object.freeze({ id: ir.id, entries, steps })
