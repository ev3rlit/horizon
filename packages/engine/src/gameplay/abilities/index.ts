export { DefinitionRegistry, parseDefinitionJSON } from './definitions.js'
export type {
  Definition,
  EffectDefinition,
  AbilityDefinition,
  AttributeDefinition,
  Magnitude,
  Modifier,
  Operation,
  CurveData,
} from './definitions.js'
export { AbilityRuntime } from './runtime.js'
export type {
  AbilitySystem,
  CombatContext,
  Vector3,
  HitData,
  CastOptions,
  GrantOptions,
  ExecutionReport,
  ApplyOptions,
  ApplyValue,
  AbilityContext,
  AbilityState,
  StateValue,
  AbilityImplementation,
  CommitReceipt,
  GameplayEvent,
  Notice,
  SessionOptions,
  SystemOptions,
  SourceCapture,
} from './runtime.js'
export { EventSource } from './events.js'
export { Scope, WaitEventTask } from './tasks.js'
export type { TaskState } from './tasks.js'
export type { Result, Failure, Handle, NotificationError } from './contracts.js'
export { tag, matches, query, evaluateQuery, extensionId, TagDictionary } from './tags.js'
export type { Tag, TagQuery } from './tags.js'
export {
  AbilityTask,
  WaitDelayTask,
  WaitTagTask,
  WaitAttributeTask,
  WaitInputTask,
  WaitEffectEndTask,
  WaitNoticeTask,
  AllTask,
  AnyTask,
} from './tasks.js'
export type { OwnedResource, TimeSource, WatchSource } from './tasks.js'
export type {
  CalculationExtensions,
  ExecutionReadContext,
  ExecutionRegistration,
  ExecutionOutput,
  RuleContext,
  RuleOutput,
  RuleRegistration,
} from './extensions.js'
export type { CueSignal, CueState, CuePayload } from './cues.js'
export type { SetDefinition, Stacking, ExtensionReference, Threshold } from './definitions.js'
export type { TriggerOrigin } from './runtime.js'
export type { AbilityTrigger, ActivationGroup } from './definitions.js'
export type { RequirementContext, RequirementRegistration } from './extensions.js'
export type { TagRelationshipInput } from './ability-policy.js'
export type {
  MagnitudeRegistration,
  MagnitudeContext,
  StackKeyRegistration,
  SourceDependencies,
} from './extensions.js'
export { CompletionQueue } from './completions.js'
export type { CompletionTicket } from './completions.js'
export type { CompensationReceipt, EffectQuery } from './runtime.js'
export type { CompensationRegistration, CompensationContext, CompensationPlan } from './extensions.js'
export type { Diagnostics, OperationDiagnostic } from './events.js'
export type { ResourceSpendContext, ResourceSpendRegistration } from './extensions.js'

export type {
  ResourceView,
  ResourcePlan,
  ResourceReceipt,
  ResourceContribution,
  ContributionDebit,
} from './resources.js'
export type { AbilityRegistration } from './runtime.js'
export type { FinalExecutionContext, EventRoute, RuleClaims } from './extensions.js'

export { routeCues, type CueRecipe, type CuePlayback } from './cue-router.js'
export {
  TargetSelectionTask,
  copyTargets,
  type TargetData,
  type TargetSelectionHost,
} from './targeting.js'
export { bindHost, bindAttribute, HostActionTask, type HostEvent } from './host.js'
export { bindInput, type InputBinding, type InputResponse, type InputOutcome } from './semantic.js'
export { validateBundle } from './content.js'
export { gameplay, type GameplayContent, type Implementations } from './link.js'
export { abilityProgram, sequenceAbility, type CastStep } from './program.js'
export type { AbilityContinuation, WaitCondition, WaitGate } from './suspension.js'
export * from './authoring.js'
export { selectTargets, confirmTarget, type TargetBody, type TargetQuery } from './targeting.js'
export { impact } from './impact.js'
export { bodySchema, areaSchema, type AreaQuery, type BodyBinding, type AreaSelection } from './area.js'
