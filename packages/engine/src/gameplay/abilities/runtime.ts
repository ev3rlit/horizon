// Ability actors and indexed execution are ported from @everfense/gas 0.5.0.
// The owning Simulation provides time, the command queue, observation,
// generation boundaries and checkpoints. No global registry or ambient clock.
import {
  reached,
  nextTimed,
  timedStep,
  modifierContributions,
  retainContributions,
  evaluate,
} from './effect-plan.js'
import {
  jsonValues,
  packValues,
  readValues,
  readModel,
  unpackAbilities,
  type SavedActor,
} from './checkpoint.js'
import { compileGame, type Simulation } from '../../composition/game-compiler.js'
import {
  bindGate,
  checkedGate,
  type SavedWait,
  type AbilityContinuation,
  type TimerToken,
} from './suspension.js'
import type { ProcessorDependencies, Processor, ProcessorHost } from '../../composition/processor.js'
import { EngineFault, asIssue, issue, type EngineIssue } from '../../result.js'
import { lastSimulationTick } from '../../chrono/ticks.js'
import { gameplay, linkContent, type Implementations } from './link.js'
import type { DataValue } from '../../composition/schema.js'
import { startStream, sampleStream } from '../../random.js'
import {
  boundary,
  checkedIncrement,
  checkHandle,
  fail,
  failure,
  finite,
  freeze,
  CommandError,
  integer,
  makeHandle,
  reject,
  type Failure,
  type Handle,
  type HandleKind,
  type Result,
  record,
  keys,
  synchronous,
} from './contracts.js'
import {
  aggregate,
  AttributeModel,
  clamp,
  type AttributeSnapshot,
  type ResolvedModifier,
  type ModifierGroups,
} from './attributes.js'
import {
  validateParameters,
  parseModifier,
  DefinitionRegistry,
  extension,
  type AbilityDefinition,
  type EffectDefinition,
  type Magnitude,
  type Modifier,
} from './definitions.js'
import {
  query as parseQuery,
  type TagQuery,
  counts,
  evaluateQuery,
  matches,
  tag,
  type TagDictionary,
} from './tags.js'
import { Dispatcher, EventSource } from './events.js'
import {
  AbilityTask,
  Scope,
  WaitEventTask,
  WaitDelayTask,
  WaitTagTask,
  WaitAttributeTask,
  WaitInputTask,
  WaitEffectEndTask,
} from './tasks.js'

import { Calculations, type CalculationExtensions, type ExecutionReadContext } from './extensions.js'
import { CueChannel, type CueState, type CuePayload } from './cues.js'

import {
  abilityMatches,
  mappedRelationships,
  relationships,
  type TagRelationship,
  type TagRelationshipInput,
} from './ability-policy.js'

import { CompletionQueue } from './completions.js'

import {
  resourcePlan,
  debitKey,
  type ResourceView,
  type ResourcePlan,
  type ResourceReceipt,
  type ContributionDebit,
} from './resources.js'

import { copyTargets, type TargetData } from './targeting.js'
import { queryArea, type AreaQuery, type AreaSelection, type BodyBinding } from './area.js'
import { Deadlines } from './deadlines.js'

export interface SystemOptions {
  readonly tagRelationships?: readonly TagRelationshipInput[]
  readonly deferredStart?: boolean
  readonly random?: () => number
  readonly timeScale?: number
}

const schedulerAccess = Symbol('schedulerAccess')

export type Vector3 = readonly [number, number, number]
export interface HitData {
  readonly point: Vector3
  readonly normal?: Vector3
  readonly targetId: number
}
export interface CombatContext {
  readonly targetData?: TargetData
  readonly instigatorId?: number
  readonly causerId?: number
  readonly sourceObject?: string
  readonly abilityId?: number
  readonly abilityDefinition?: string
  readonly activationId?: number
  readonly sourceId?: number
  readonly targetId?: number
  readonly origin?: Vector3
  readonly direction?: Vector3
  readonly hit?: HitData
}
function combatContext(input: CombatContext): CombatContext {
  const copy = {
    ...structuredClone(input),
    targetData: input.targetData && copyTargets(input.targetData),
  }
  if (copy.hit && !copy.hit.point) fail('InvalidHit')
  for (const id of [
    copy.sourceId,
    copy.targetId,
    copy.abilityId,
    copy.activationId,
    copy.instigatorId,
    copy.causerId,
    copy.hit?.targetId,
  ])
    if (id !== undefined) integer(id, 1)
  for (const v of [copy.origin, copy.direction, copy.hit?.point, copy.hit?.normal])
    if (v !== undefined && (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite)))
      fail('InvalidVector')
  return freeze(copy)
}
export interface CastOptions {
  readonly setByCaller?: Readonly<Record<string, number>>
  readonly combat?: CombatContext
}
export interface GrantOptions {
  readonly inputTag?: string
  readonly cooldownScale?: number
  readonly sourceObject?: string
}
function checkedRelationships(
  input: readonly TagRelationshipInput[] | undefined,
  tags: TagDictionary,
): readonly TagRelationship[] {
  const result = relationships(input)
  result.forEach((r, i) => {
    for (const field of [
      'abilityQuery',
      'requirements',
      'cancelQuery',
      'blockQuery',
      'cancelWhenOwnerGainsTags',
    ] as const)
      tags.checkQuery(r[field], `tagRelationships[${i}].${field}`)
  })
  return result
}
function callerValues(values: Readonly<Record<string, number>> = {}, tags: TagDictionary) {
  return freeze(
    Object.fromEntries(Object.entries(record(values)).map(([k, v]) => [tags.check(k), finite(v)])),
  )
}
export interface GameplayEvent {
  readonly combat?: CombatContext
  readonly magnitude?: number
  readonly sourceTags?: readonly string[]
  readonly targetTags?: readonly string[]
  readonly executionId?: string
  readonly parentExecutionId?: string
  readonly receiverId?: number
  readonly sourceId?: number
  readonly targetId?: number
  readonly actionId?: string
  readonly tag: string
  readonly payload?: unknown
}
export interface Notice {
  readonly tag: string
  readonly systemId: number
  readonly commitVersion: number
  readonly payload: unknown
}
export interface View {
  readonly stacks: Readonly<Record<string, number>>
  readonly attributes: AttributeSnapshot
  readonly tags: Readonly<Record<string, number>>
}
export interface EffectQuery {
  readonly assetQuery?: TagQuery
  readonly grantedQuery?: TagQuery
  readonly predicate?: (effect: ReturnType<AbilitySystem['snapshot']>['effects'][number]) => boolean
  readonly id?: Handle<'Effect'>
  readonly definition?: string
  readonly tag?: string
  readonly grantedTag?: string
  readonly assetTag?: string
  readonly effectTag?: string
  readonly attribute?: string
  readonly sourceObject?: string
  readonly sourceId?: number | null
  readonly includeInhibited?: boolean
}
export interface ApplyOptions {
  readonly combat?: CombatContext
  readonly durationScale?: number
  readonly grantedTags?: readonly string[]
  readonly modifiers?: readonly {
    attribute: string
    operation: Modifier['operation']
    magnitude: unknown
    source?: unknown
    target?: unknown
    capture?: 'Live'
  }[]
  readonly actionId?: string
  readonly parentExecutionId?: string
  readonly assetTags?: readonly string[]
  readonly source?: AbilitySystem
  readonly level?: number
  readonly setByCaller?: Readonly<Record<string, number>>
  readonly multiplier?: number
  readonly sourceCapture?: SourceCapture
}

export interface SourceCapture {
  readonly sourceId: number
}
interface CapturedModifier extends ResolvedModifier {
  readonly formula: Magnitude
  readonly sourceAttribute?: string
  readonly live?: Magnitude
  readonly multiplier: number
  readonly sourceAllowed: boolean
  readonly target: Modifier['target']
}
export interface Effect {
  readonly random: RandomStream
  readonly grantedTags: readonly string[]
  readonly combat?: CombatContext
  readonly spent: ReadonlyMap<string, number>
  readonly targetView: View
  readonly assetTags: readonly string[]
  readonly actionId: string
  readonly parentExecutionId?: string
  readonly stackKey?: string
  readonly handle: Handle<'Effect'>
  readonly contribution: Handle<'Contribution'>
  readonly contributions: readonly Handle<'Contribution'>[]
  readonly inhibited: boolean
  readonly forceInhibited?: boolean
  readonly revision: number
  readonly expiresAt: number | null
  readonly sourceView?: View
  readonly caller: Readonly<Record<string, number>>
  readonly originSourceId: number | null
  readonly definition: EffectDefinition
  readonly modifiers: readonly CapturedModifier[]
  readonly sourceId: number | null
  readonly level: number
  readonly start: number
  readonly duration: number | null
  readonly period: number | null
  readonly nextPeriod: number
}
export type StateValue =
  string | number | boolean | null | readonly StateValue[] | { readonly [key: string]: StateValue }
export type AbilityState = Readonly<Record<string, StateValue>>
export interface Grant extends GrantOptions {
  readonly state?: AbilityState
  readonly effectOwner?: number
  readonly grantIndex?: number
  readonly removal?: 'CancelImmediately' | 'RemoveOnEnd'
  readonly handle: Handle<'Ability'>
  readonly definition: AbilityDefinition
  readonly level: number
  readonly pendingRemoval: boolean
  readonly scope: Scope
}
export interface TriggerOrigin {
  readonly kind:
    | 'GameplayEvent'
    | 'OnGranted'
    | 'OwnedTagAdded'
    | 'OwnedTagPresent'
    | 'InputTriggered'
    | 'WhileInputActive'
  readonly index: number
  readonly tag?: string
  readonly epoch: number
  readonly inputTag?: string
}
export interface Activation extends CastOptions {
  readonly cooldownScale?: number
  readonly state?: AbilityState
  readonly trigger?: TriggerOrigin
  readonly triggerEvent?: GameplayEvent
  readonly handle: Handle<'Activation'>
  readonly grant: Handle<'Ability'>
  readonly definition: AbilityDefinition
  readonly level: number
  readonly target?: AbilitySystem
  readonly scope: Scope
  readonly active: boolean
}
export interface CommitReceipt {
  readonly contributionCosts: readonly ContributionDebit[]
  readonly activation: Handle<'Activation'>
  readonly key: string
  readonly parts: readonly ('Cost' | 'Cooldown')[]
  readonly costs: readonly {
    attribute: string
    baseSpent: number
    currentDecrease: number
  }[]
  readonly cooldown?: Handle<'Effect'>
  readonly cooldownContribution?: Handle<'Contribution'>
}
export interface CompensationReceipt {
  readonly restoredContributions: readonly ContributionDebit[]
  readonly unavailableContributions: readonly ContributionDebit[]
  readonly activation: Handle<'Activation'>
  readonly commitKey: string
  readonly key: string
  readonly policyFingerprint: string
  readonly requestedBase: Readonly<Record<string, number>>
  readonly appliedBase: Readonly<Record<string, number>>
  readonly removedCooldown: boolean
}
export interface AbilityContext {
  readonly actionId: string
  readonly caller: Readonly<Record<string, number>>
  suspend(cursor: number): Result<void>
  /** A gate that is already true returns its winner inline. Otherwise it
   * returns null and the continuation resumes later. */
  waitAt(cursor: number): Result<number | null>
  pendingWaits(): Result<readonly number[]>
  cancelWait(cursor: number): Result<void>
  cancel(): Result<{ changed: boolean }>
  emitCue(cueTag: string, payload?: CuePayload): Result<void>
  readonly combat: CombatContext
  readonly ability: Handle<'Ability'>
  getState(owner: 'Grant' | 'Cast'): Result<AbilityState>
  setState(owner: 'Grant' | 'Cast', state: AbilityState): Result<void>
  own(cleanup: () => void): Result<import('./tasks.js').OwnedResource>
  waitEffectEnd(source: AbilitySystem, handle: Handle<'Effect'>): Result<AbilityTask<string>>
  readonly ownerId: number
  readonly hasCommitments: boolean
  isTargetValid(id: number): Result<boolean>
  selectArea(center: 'owner' | 'target', query: AreaQuery): Result<AreaSelection>
  readAttribute(id: string): Result<import('./attributes.js').AttributeValue>
  applyTo(targetId: number, effectId: string, options?: Omit<ApplyOptions, 'source'>): Result<ApplyValue>
  compensate(commitKey: string, key: string, policy?: unknown): Result<CompensationReceipt>
  readonly trigger?: TriggerOrigin
  readonly triggerEvent?: GameplayEvent
  startTask<T>(task: AbilityTask<T>): Result<AbilityTask<T>>
  waitDelay(seconds: number, completed?: () => void): Result<WaitDelayTask>
  waitTag(tag: string, present?: boolean): Result<WaitTagTask>
  waitAttribute(
    attribute: string,
    comparison: 'AtOrBelow' | 'AtOrAbove',
    threshold: number,
  ): Result<WaitAttributeTask>
  waitInput(tag: string, transition: 'Started' | 'Released' | 'Cancelled'): Result<WaitInputTask>
  readonly activation: Handle<'Activation'>
  readonly level: number
  readonly parameters: Readonly<Record<string, unknown>>
  commit(key: string, parts?: readonly ('Cost' | 'Cooldown')[]): Result<CommitReceipt>
  apply(effectId: string, options?: Omit<ApplyOptions, 'source'>): Result<ApplyValue>
  end(): Result<{ changed: boolean }>
  waitEvent(
    source: EventSource<GameplayEvent>,
    eventTag: string,
    received: (event: GameplayEvent) => void,
    repeat?: boolean,
  ): Result<WaitEventTask<GameplayEvent>>
}
export type AbilityImplementation = (context: AbilityContext) => void
export interface AbilityRegistration {
  readonly continuation?: AbilityContinuation
  dependencies?(parameters: AbilityContext['parameters']): ProcessorDependencies
  execute: AbilityImplementation
  validate(
    parameters: Readonly<Record<string, unknown>>,
    definitions: Pick<DefinitionRegistry, 'effect'> & {
      readonly requiresTarget: boolean
      readonly costs: AbilityDefinition['data']['costs']
      checkTag(value: string): string
      hasAttribute(id: string): boolean
      requireBody(center: 'owner' | 'target'): void
    },
  ): void
}
export interface ExecutionReport {
  readonly effectHandle?: Handle<'Effect'>
  readonly parentExecutionId?: string
  readonly assetTags: readonly string[]
  readonly stackCount: number
  readonly sourceId: number | null
  readonly targetId: number
  readonly level: number
  readonly scheduledAt: number
  readonly observedAt: number
  readonly sequence: number
  readonly definition: string
  readonly executionId: string
  readonly actionId: string
  readonly meta: Readonly<Record<string, number>>
  readonly resultTags: readonly string[]
  readonly combat?: CombatContext
  readonly reports: ExecutionDraft['reports']
  readonly changes: readonly {
    attribute: string
    before?: import('./attributes.js').AttributeValue
    after?: import('./attributes.js').AttributeValue
  }[]
}
export type ApplyValue =
  | {
      readonly kind: 'Executed'
      readonly executionId: number
      readonly report: ExecutionReport
    }
  | {
      readonly kind: 'Stacked'
      readonly effectHandle: Handle<'Effect'>
      readonly contributionHandle: Handle<'Contribution'>
    }
  | { readonly kind: 'Overflowed'; readonly effectHandle: Handle<'Effect'> }
  | { readonly kind: 'Refreshed'; readonly effectHandle: Handle<'Effect'> }
  | {
      readonly kind: 'Added'
      readonly effectHandle: Handle<'Effect'>
      readonly contributionHandle: Handle<'Contribution'>
    }
type Allocate = <K extends HandleKind>(kind: K) => Handle<K>
interface ExecutionDraft {
  state: State
  meta: Readonly<Record<string, number>>
  resultTags: readonly string[]
  events: readonly GameplayEvent[]
  reports: readonly { rule: string; data: Readonly<Record<string, unknown>> }[]
}
interface SetInstance {
  readonly definition: string
  readonly handle: Handle<'Set'>
  readonly phase: 'Applied' | 'Removing'
  readonly attributes: readonly string[]
  readonly tags: readonly Handle<'Tag'>[]
  readonly abilities: readonly Handle<'Ability'>[]
  readonly contributions: readonly Handle<'Contribution'>[]
}
// A period changes one cursor. Keep each draft immutable without copying every
// unrelated buff. Consecutive ticks of the same effect share the backing map.
class PeriodicEffectMap implements ReadonlyMap<number, Effect> {
  #base: ReadonlyMap<number, Effect>
  #materialized = false
  constructor(
    base: ReadonlyMap<number, Effect>,
    readonly effect: Effect,
  ) {
    if (base instanceof PeriodicEffectMap)
      this.#base = base.effect.handle === effect.handle ? base.#base : base.full()
    else this.#base = base
  }
  private full(): ReadonlyMap<number, Effect> {
    if (!this.#materialized) {
      this.#base = new Map(this.#base).set(this.effect.handle.id, this.effect)
      this.#materialized = true
    }
    return this.#base
  }
  get size() {
    return this.#base.size
  }
  has(id: number) {
    return this.#base.has(id)
  }
  get(id: number) {
    return id === this.effect.handle.id ? this.effect : this.#base.get(id)
  }
  keys() {
    return this.#base.keys()
  }
  values() {
    return this.full().values()
  }
  entries() {
    return this.full().entries()
  }
  [Symbol.iterator]() {
    return this.entries()
  }
  forEach(
    callback: (effect: Effect, id: number, map: ReadonlyMap<number, Effect>) => void,
    thisArg?: unknown,
  ) {
    this.full().forEach((effect, id) => callback.call(thisArg, effect, id, this))
  }
}
export interface State {
  readonly sequence?: number
  readonly refundedContributions: ReadonlyMap<string, Readonly<Record<string, number>>>
  readonly compensations: ReadonlyMap<string, CompensationReceipt>
  readonly refundedBase: ReadonlyMap<string, Readonly<Record<string, number>>>
  readonly refundedCooldown: ReadonlySet<string>
  readonly stacks: ReadonlyMap<string, number>
  readonly randomDraft?: ReadonlyMap<RandomStream, number>
  readonly model: AttributeModel
  readonly thresholds: ReadonlyMap<string, string>
  readonly sets: ReadonlyMap<number, SetInstance>
  readonly attributes: AttributeSnapshot
  readonly effects: ReadonlyMap<number, Effect>
  readonly tags: ReadonlyMap<number, { readonly handle: Handle<'Tag'>; readonly tag: string }>
  readonly grants: ReadonlyMap<number, Grant>
  readonly activations: ReadonlyMap<number, Activation>
  readonly receipts: ReadonlyMap<string, CommitReceipt>
}
// Attribute writes and a periodic cursor step preserve these inputs. All other
// changes to effect membership, stack contributions or inhibition use a fresh map.
interface EffectInputs {
  tags: State['tags']
  thresholds: State['thresholds']
  activations: State['activations']
  counts: Map<string, number>
  modifiers?: {
    model: AttributeModel
    values: ModifierGroups
    tagIndependent: boolean
  }
}
export interface SessionOptions {
  readonly tagRelationships?: readonly TagRelationshipInput[]
  readonly diagnostics?: import('./events.js').Diagnostics
  readonly random?: () => number
  readonly extensions?: CalculationExtensions
  readonly settleLimit?: number
  readonly maxPeriodicExecutionsPerAdvance?: number
  readonly maxTimedTransitionsPerAdvance?: number
  readonly maxNotificationsPerDrain?: number
}
export class RandomStream {
  #cursor = 0
  #buffer = new Map<number, number>()
  constructor(
    private readonly source?: () => number,
    private readonly seed?: number,
  ) {
    if (source !== undefined && typeof source !== 'function') fail('InvalidRandomSource')
  }
  save() {
    if (this.source && (this.#cursor || this.#buffer.size)) fail('ExternalRandomStream')
    return this.#cursor
  }
  restore(index: number) {
    if (index && this.seed === undefined) fail('MissingRandomSource')
    this.#cursor = integer(index)
  }
  get cursor() {
    return this.#cursor
  }
  read(index: number) {
    const cached = this.#buffer.get(index)
    if (cached !== undefined) return cached
    if (this.seed !== undefined) return sampleStream((this.seed + Math.imul(index + 1, 0x6d2b79f5)) | 0)
    if (!this.source) fail('MissingRandomSource')
    const value = finite(this.source())
    if (value < 0 || value >= 1) fail('InvalidRandomValue')
    this.#buffer.set(index, value)
    return value
  }
  commit(next: number) {
    for (let i = this.#cursor; i < next; i++) this.#buffer.delete(i)
    this.#cursor = next
  }
}
function must<T>(result: Result<T>): T {
  if (result.status !== 'Succeeded')
    throw new CommandError(
      result.failures[0].code,
      result.failures[0].path,
      result.status === 'Rejected',
      result.failures,
      result.notEvaluated,
    )
  return result.value
}
function checkDelivery(count: number, cause?: EngineIssue) {
  if (count)
    throw new EngineFault(
      issue('delivery.failed', {
        phase: 'effect',
        context: { committed: true, count },
        ...(cause && { cause }),
      }),
    )
}
/** The ability side of one running game. Get it with `run.processor(processor)`, then use
 * `actor` or `createSystem`. */
export class AbilityRuntime {
  readonly calculations: Calculations
  readonly tagRelationships: readonly TagRelationship[]
  #cleaning = false
  readonly settleLimit: number
  #calculating = false
  #validatedModels = new WeakSet<AttributeModel>()
  #calculationViolation = false
  #random: RandomStream
  readonly dispatcher: Dispatcher
  readonly completions: CompletionQueue
  #systems = new Map<number, AbilitySystem>()
  #advancing = false
  #systemSequence = 0
  #fraction = 0
  #host: ProcessorHost
  #captures = new WeakMap<SourceCapture, { view: View; stream: RandomStream }>()
  rememberCapture(access: symbol, capture: SourceCapture, view: View, stream: RandomStream) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    this.#captures.set(capture, { view, stream })
  }
  readCapture(access: symbol, capture: SourceCapture) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    return this.#captures.get(capture)
  }
  #named = new Map<string, number>()
  #bodies = new Map<number, BodyBinding>()
  /** Read-only preview. Re-evaluated by the cast at the instant of impact. */
  selectArea(caster: AbilitySystem, center: AbilitySystem, query: AreaQuery) {
    return queryArea(this, this.#bodies, caster, center, query)
  }
  checkBodies(ability: string, owner: number, target?: number) {
    const center = this.spatial.get(ability)
    return (
      !center ||
      (this.#bodies.has(owner) &&
        (center !== 'target' || (target !== undefined && this.#bodies.has(target))))
    )
  }
  get run(): Simulation {
    return this.#host.simulation()
  }
  /** The actor that the gameplay declaration lists under this id. Throws when there is
   * none. */
  actor(id: string) {
    const key = this.#named.get(id)
    return (key !== undefined && this.#systems.get(key)) || fail('MissingActor', id)
  }
  publish(notice: Notice) {
    this.dispatcher.observe(() => this.#host.publish(notice.tag, notice))
  }
  #advanceCount = 0
  #clockLimits = new Deadlines<AbilitySystem>()
  /** Rounded world time minus the requested advance, in seconds. */
  get correction() {
    return this.#fraction === 0 ? 0 : -this.#fraction / 1e6
  }
  get advanceCount() {
    return this.#advanceCount
  }
  #deadlines = new Deadlines<AbilitySystem>()
  #dependencies = new Map<number, readonly (readonly [string, string])[]>()
  #dependencySources = new Map<string, readonly string[]>()
  setDependencies(access: symbol, owner: number, edges: readonly (readonly [string, string])[]) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    const prior = this.#dependencies.get(owner)
    if (!edges.length) {
      if (prior) {
        for (const [, target] of prior) this.#dependencySources.delete(target)
        this.#dependencies.delete(owner)
      }
      return
    }
    if (
      prior?.length === edges.length &&
      edges.every(([from, to], i) => prior[i]![0] === from && prior[i]![1] === to)
    )
      return

    // Only this owner's target attributes change. Walk upstream from those
    // targets with the proposed edges, then commit only after cycle validation.
    const replacement = new Map<string, string[]>()
    if (prior) for (const [, target] of prior) replacement.set(target, [])
    for (const [source, target] of edges) {
      let sources = replacement.get(target)
      if (!sources) {
        sources = []
        replacement.set(target, sources)
      }
      sources.push(source)
    }
    const visiting = new Set<string>(),
      done = new Set<string>()
    const visit = (node: string) => {
      if (done.has(node)) return
      if (visiting.has(node)) reject('LiveCaptureCycle')
      visiting.add(node)
      const sources = replacement.get(node) ?? this.#dependencySources.get(node)
      if (sources) for (const source of sources) visit(source)
      visiting.delete(node)
      done.add(node)
    }
    for (const target of replacement.keys()) visit(target)
    for (const [target, sources] of replacement) {
      if (sources.length) this.#dependencySources.set(target, sources)
      else this.#dependencySources.delete(target)
    }
    this.#dependencies.set(owner, edges)
  }
  get time() {
    return this.run.time
  }
  private nextTick(now: number) {
    const due = this.#deadlines.first
    if (!Number.isFinite(due)) return null
    // A scaled local deadline may fall between two host ticks. Wake at the
    // first tick that reaches it, using the very same comparison as prepare.
    const floor = Math.floor(due * 1e6)
    const tick = Math.max(now + 1, reached(floor / 1e6, due) ? floor : floor + 1)
    return tick <= lastSimulationTick ? tick : null
  }
  scheduleClockLimit(access: symbol, owner: AbilitySystem, limit: number) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    this.#clockLimits.set(owner, limit)
  }
  scheduleOwner(access: symbol, owner: AbilitySystem, due: number) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    this.#deadlines.set(owner, due)
  }
  #status: 'Alive' | 'Faulted' | 'Disposed' = 'Alive'
  #fault?: Failure
  readonly #periodLimit: number
  readonly #transitionLimit: number
  private constructor(
    readonly definitions: DefinitionRegistry,
    private readonly implementations: ReadonlyMap<string, AbilityImplementation>,
    private readonly continuations: ReadonlyMap<string, AbilityContinuation>,
    private readonly spatial: ReadonlyMap<string, 'owner' | 'target'>,
    options: SessionOptions,
    host: ProcessorHost,
    seeded: boolean,
  ) {
    this.#host = host
    if (options.random !== undefined && typeof options.random !== 'function') fail('InvalidRandomSource')
    this.#random = new RandomStream(
      options.random,
      seeded ? startStream(this.run.initialSeed, 'Gameplay') : undefined,
    )
    this.calculations = new Calculations(options.extensions)
    this.tagRelationships = checkedRelationships(options.tagRelationships, definitions.tags)
    this.settleLimit = integer(options.settleLimit ?? 128, 1)
    this.#periodLimit = integer(options.maxPeriodicExecutionsPerAdvance ?? 10000, 1)
    this.#transitionLimit = integer(options.maxTimedTransitionsPerAdvance ?? 10000, 1)
    this.dispatcher = host.commands({
      onOverflow: () => this.fault({ code: 'NotificationLimitExceeded' }),
      guard: () => {
        if (this.#calculating) {
          this.#calculationViolation = true
          fail('MutationDuringCalculation')
        }
      },
    })
    this.completions = new CompletionQueue(this.dispatcher)
  }
  /** Start a runtime directly from a definition registry, without a game of your own. */
  static create(
    definitions: DefinitionRegistry,
    implementations: Implementations = {},
    options: SessionOptions = {},
  ): Result<AbilityRuntime> {
    return boundary(() => {
      const processor = AbilityRuntime.registration(implementations, options, definitions)
      const plan = compileGame(gameplay({ definitions: definitions.source }), {
        processors: [processor],
      })
      return plan.create().processor(processor)
    })
  }
  /** The processor to pass to compileGame with a gameplay declaration. Give the same value
   * to `run.processor` to reach this runtime. */
  static processor(
    implementations: Implementations = {},
    options: SessionOptions = {},
  ): Processor<AbilityRuntime> {
    return AbilityRuntime.registration(implementations, options)
  }
  private static registration(
    implementations: Implementations,
    options: SessionOptions,
    prepared?: DefinitionRegistry,
  ): Processor<AbilityRuntime> {
    return {
      id: 'Gameplay',
      version: 1,
      link(parameters, path) {
        const linked = linkContent(parameters, path, implementations, options, prepared)
        return {
          dependencies: linked.dependencies,
          commands: {
            limit: integer(linked.options.maxNotificationsPerDrain ?? 10000, 1),
            diagnostics: linked.options.diagnostics,
          },
          validateStructure: linked.validateStructure,
          requires: linked.requires,
          samples: linked.data.samples.map(({ signal, actor, attribute, missing }) => ({
            signal,
            read(api: AbilityRuntime) {
              if (!api.#named.has(actor) && missing !== undefined) return missing
              return api.actor(actor).read(attribute)
            },
          })),
          open(host, saved) {
            const runtime = new AbilityRuntime(
              linked.definitions,
              linked.executors,
              linked.continuations,
              linked.spatial,
              linked.options,
              host,
              linked.data.random === 'simulation',
            )
            try {
              if (saved !== undefined) runtime.restoreState(saved, linked.data.actors)
              else
                for (const entry of linked.data.actors) {
                  const actor = must(runtime.createSystem(entry.attributes, entry.timeOrder))
                  runtime.#named.set(entry.id, actor.id)
                  if (entry.body) runtime.#bodies.set(actor.id, entry.body)
                  for (const set of entry.sets) must(actor.applySet(set))
                  for (const grant of entry.grants) must(actor.grant(grant))
                }
              return {
                api: runtime,
                ...(linked.data.scheduling === 'deadlines' && {
                  nextTick: (now: number) => runtime.nextTick(now),
                }),
                prepare: (tick) => runtime.prepare(tick),
                output(entity, name, value) {
                  let errors = 0
                  let cause: EngineIssue | undefined
                  for (const route of linked.data.inputs) {
                    if (route.entity !== entity || route.output !== name) continue
                    try {
                      const delivered = runtime
                        .actor(route.actor)
                        .send({ tag: route.event, payload: value })
                      errors += delivered.notificationErrors.length
                      must(delivered)
                    } catch (error) {
                      errors++
                      cause ??=
                        error instanceof CommandError
                          ? issue('gameplay.' + error.code, {
                              phase: 'effect',
                              context: { actor: route.actor, event: route.event },
                            })
                          : asIssue(error, 'effect')
                    }
                  }
                  checkDelivery(errors, cause)
                },
                save: () => runtime.saveState(),
                dispose: () => {
                  const closed = runtime.closeSystems()
                  must(closed)
                  checkDelivery(closed.notificationErrors.length)
                },
              }
            } catch (error) {
              runtime.closeSystems()
              throw error
            }
          },
        }
      },
    }
  }
  private saveState(): DataValue {
    this.requireAlive()
    return jsonValues({
      version: 1,
      sequence: this.#systemSequence,
      advances: this.#advanceCount,
      fraction: this.#fraction,
      random: this.#random.save(),
      named: [...this.#named],
      actors: [...this.#systems.values()].map((actor) => actor.checkpoint(schedulerAccess)),
      completions: this.completions.save(),
    })
  }
  private restoreState(state: DataValue, declared: ReturnType<typeof linkContent>['data']['actors']) {
    const data = unpackAbilities(state, declared)
    this.#systemSequence = data.sequence
    this.#advanceCount = data.advances
    this.#fraction = data.fraction
    this.#random.restore(data.random)
    this.completions.restore(data.completions)
    // Allocate identities first. Effects can have a source in a later row.
    for (const row of data.actors) {
      const { model, attributes } = readModel(row, this.definitions)
      const actor = new AbilitySystem(
        schedulerAccess,
        this,
        row.id,
        row.timeOrder,
        row.attributeSets,
        model,
        attributes,
        {
          timeScale: row.timeScale,
          deferredStart: !row.executing,
          tagRelationships: row.tagRelationships as unknown as TagRelationshipInput[],
        },
        true,
      )
      this.#systems.set(row.id, actor)
    }
    for (const [key, id] of data.named) {
      if (!this.#systems.has(id) || this.#named.has(key)) fail('InvalidActor')
      this.#named.set(key, id)
      const body = declared[id - 1]?.body
      if (body) this.#bodies.set(id, body)
    }
    for (const row of data.actors) this.#systems.get(row.id)!.hydrate(schedulerAccess, row)
    for (const actor of this.#systems.values()) actor.reconnect(schedulerAccess)
  }
  resources() {
    const owners = [...this.#systems.values()]
    return owners.reduce(
      (sum, actor) => {
        const row = actor.resourcesInUse()
        for (const k of Object.keys(row) as (keyof typeof row)[]) sum[k] += row[k]
        return sum
      },
      {
        owners: owners.length,
        scheduled: 0,
        subscriptions: 0,
        cues: 0,
        active: 0,
        completions: this.completions.pendingCount,
      },
    )
  }
  get randomCursor() {
    return this.#random.cursor
  }
  defaultRandom(access: symbol) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    return this.#random
  }
  get status() {
    return this.#status
  }
  get faultInfo() {
    return this.#fault
  }
  /** Create an actor while the game runs, with the named attribute sets. It has no id, so
   * keep the returned value and grant its abilities yourself. */
  createSystem(
    attributeSets: readonly string[] = [],
    timeOrder = 0,
    options: SystemOptions = {},
  ): Result<AbilitySystem> {
    return this.dispatcher.run(() => {
      this.requireAlive()
      integer(timeOrder, -Number.MAX_SAFE_INTEGER)
      const attributes = attributeSets.flatMap((id) => {
        const d = this.definitions.get('AttributeSet', id)
        if (d.kind !== 'AttributeSet') fail('InvalidDefinition')
        return d.data.attributes
      })
      const model = new AttributeModel(attributes),
        initial = model.stage(undefined)
      const id = checkedIncrement(this.#systemSequence)
      const system = new AbilitySystem(
        schedulerAccess,
        this,
        id,
        timeOrder,
        attributeSets,
        model,
        initial,
        options,
      )
      this.#systemSequence = id
      this.#systems.set(id, system)
      system.refreshClockLimit(schedulerAccess)
      this.dispatcher.committed()
      return system
    })
  }
  continuation(id: string) {
    return this.continuations.get(id) ?? fail('MissingContinuation', id)
  }
  requiresWait(id: string) {
    return this.continuations.get(id)?.requiresWait === true
  }
  implementation(id: string) {
    const fn = this.implementations.get(id)
    if (!fn) fail('UnknownExtension', id)
    return fn
  }
  validateModel(model: AttributeModel) {
    if (this.#validatedModels.has(model)) return
    this.calculate(() => {
      const refs = model.definitions.flatMap((a) => a.rules)
      for (const ref of refs)
        this.calculations.rules[ref.id]!.validateAttributes?.(ref.parameters, model.definitions)
      this.calculations.ordered(refs)
    })
    this.#validatedModels.add(model)
  }
  calculate<T>(callback: () => T): T {
    if (this.#calculating) fail('ReentrantCalculation')
    this.#calculating = true
    this.#calculationViolation = false
    try {
      const result = callback()
      if (this.#calculationViolation) fail('MutationDuringCalculation')
      return result
    } finally {
      this.#calculating = false
      this.#calculationViolation = false
    }
  }
  cleanup<T>(action: () => T): T {
    const previous = this.#cleaning
    this.#cleaning = true
    try {
      return action()
    } finally {
      this.#cleaning = previous
    }
  }
  resolveSystem(id: number): AbilitySystem | undefined {
    return this.#systems.get(id)
  }
  unregister(access: symbol, id: number) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    const owner = this.#systems.get(id)
    if (owner) {
      this.#deadlines.set(owner, Infinity)
      this.#clockLimits.set(owner, Infinity)
    }
    this.#systems.delete(id)
    this.#bodies.delete(id)
    for (const [key, actor] of this.#named) if (actor === id) this.#named.delete(key)
    this.setDependencies(schedulerAccess, id, [])
  }
  requireAlive() {
    if (this.#cleaning) fail('MutationDuringCleanup')
    if (this.#calculating) fail('MutationDuringCalculation')
    if (this.#status !== 'Alive') reject('SessionClosed')
  }
  advance(seconds: number): Result<void> {
    return this.dispatcher.run(() => {
      this.requireAlive()
      if (this.#advancing) fail('ReentrantAdvance')
      if (finite(seconds) < 0) fail('NegativeTime')
      if (seconds === 0) return
      const exact = seconds * 1e6 + this.#fraction
      const delta = Math.round(exact)
      const target = this.run.tick + delta
      if (!Number.isSafeInteger(target) || target > lastSimulationTick) reject('TimeResolutionExceeded')
      let accepted = false
      try {
        this.run.advanceToTick(target)
        accepted = true
      } catch (error) {
        if (error instanceof EngineFault)
          throw new CommandError(error.data.code, undefined, error.data.kind === 'rejection')
        throw error
      } finally {
        // A later processor or receiver can fail after the tick was committed.
        // Sub-tick changes also affect the next sample and are saved state.
        if ((accepted || (delta > 0 && this.run.tick === target)) && this.#fraction !== exact - delta) {
          this.#fraction = exact - delta
          this.dispatcher.committed()
        }
      }
    })
  }
  private prepare(tick: number) {
    this.requireAlive()
    try {
      const worldTime = tick / 1e6
      for (const owner of this.#clockLimits.due((due) => reached(worldTime, due)))
        owner.localTimeAt(schedulerAccess, tick)
      const plan = this.#deadlines
        .due((due) => reached(worldTime, due))
        .sort((a, b) => a.timeOrder - b.timeOrder || a.id - b.id)
        .map((system) => {
          const target = system.localTimeAt(schedulerAccess, tick)
          return {
            system,
            paused: system.paused,
            target,
            effects: system.timedSnapshot(schedulerAccess, target),
            tasks: system.timerSnapshot(schedulerAccess, target),
          }
        })
      let periods = 0,
        transitions = 0
      for (const p of plan)
        if (!p.paused)
          for (const original of p.effects) {
            let e: Effect | undefined = original
            while (e) {
              const transition = nextTimed(e, p.target)
              if (!transition) break
              if (
                ++transitions > this.#transitionLimit ||
                (transition.kind === 'Period' && ++periods > this.#periodLimit)
              )
                reject('TimeBudgetExceeded')
              e = timedStep(e, transition)
            }
          }
      for (const p of plan)
        if (!p.paused) {
          transitions += p.system.dueTimerCount(schedulerAccess, p.tasks, p.target)
          if (transitions > this.#transitionLimit) reject('TimeBudgetExceeded')
        }
      return () => {
        const commit = () => {
          this.#advancing = true
          try {
            this.#advanceCount = checkedIncrement(this.#advanceCount)

            this.dispatcher.committed()
            for (const p of plan) {
              if (this.#status !== 'Alive') break
              if (!p.paused && p.system.status === 'Alive') {
                p.system.advanceEffects(schedulerAccess, p.effects, p.target)
                if (this.#status === 'Alive') p.system.advanceTasks(schedulerAccess, p.tasks)
                p.system.refreshDeadline(schedulerAccess)
              }
            }
          } catch (e) {
            this.fault(failure(e))
            if (e instanceof CommandError)
              throw new EngineFault(issue(e.code, { context: { committed: true } }))
            throw e
          } finally {
            this.#advancing = false
          }
        }
        if (this.dispatcher.busy) return commit()
        const outcome = this.dispatcher.run(commit)
        if (outcome.status !== 'Succeeded')
          throw new EngineFault(issue(outcome.failures[0].code, { context: { committed: true } }))
        checkDelivery(outcome.notificationErrors.length)
      }
    } catch (error) {
      if (error instanceof CommandError)
        throw new EngineFault(
          issue(error.code, {
            kind: error.rejected ? 'rejection' : 'failure',
            context: { committed: false },
          }),
        )
      throw error
    }
  }
  fault(reason: Failure) {
    if (this.#calculating) {
      this.#calculationViolation = true
      fail('MutationDuringCalculation')
    }
    if (this.#status !== 'Alive') return
    this.#status = 'Faulted'
    this.#fault = freeze(reason)
    this.dispatcher.discard()
    this.completions.close()
    for (const s of this.#systems.values()) s.close('Faulted')
    this.dispatcher.committed()
  }
  dispose(): Result<void> {
    return this.dispatcher.run(() => {
      if (this.#status === 'Alive') this.run.dispose()
    })
  }
  private closeSystems(): Result<void> {
    return this.dispatcher.run(() => {
      if (this.#status !== 'Alive') return
      this.#status = 'Disposed'
      this.completions.close()
      for (const s of this.#systems.values()) s.close('Disposed')
      this.dispatcher.committed()
    })
  }
}
/** One actor: its attributes, tags, active effects and granted abilities. Get one from
 * `AbilityRuntime.actor` or `createSystem`. */
export class AbilitySystem {
  #state: State
  /** Gameplay tag input; checked against the session's tag dictionary when one is defined. */
  #tag(value: unknown): string {
    return this.session.definitions.tags.check(value)
  }
  #liveSubscriptions = new Map<number, () => void>()
  #effectInputs = new WeakMap<State['effects'], EffectInputs>()
  #resourceIndex = new WeakMap<State, ResourceView>()

  #committedAbilities = new WeakMap<Handle<'Activation'>, AbilityDefinition>()
  #nextId = 0
  #version = 0
  #localAnchor = 0
  #worldAnchor: number

  #stepAnchor: number
  #timeScale: number
  readonly tagRelationships: readonly TagRelationship[]
  #executing: boolean
  #random: RandomStream
  get randomCursor() {
    return this.#random.cursor
  }
  #paused = false
  #status: 'Alive' | 'Disposed' | 'Faulted' = 'Alive'
  #owner = Symbol()
  #handles = {
    Effect: new WeakSet<Handle<'Effect'>>(),
    Contribution: new WeakSet<Handle<'Contribution'>>(),
    Tag: new WeakSet<Handle<'Tag'>>(),
    Ability: new WeakSet<Handle<'Ability'>>(),
    Activation: new WeakSet<Handle<'Activation'>>(),
    Set: new WeakSet<Handle<'Set'>>(),
    Cue: new WeakSet<Handle<'Cue'>>(),
  }
  #observers: { active: boolean; callback: (notice: Notice) => void }[] = []
  #events: EventSource<GameplayEvent>
  #inputs: EventSource<{ readonly tag: string }>
  #cues: CueChannel
  get events() {
    return this.#events
  }
  get inputs() {
    return this.#inputs
  }
  get cues() {
    return this.#cues
  }
  private renewChannels() {
    this.#events.dispose()
    this.#inputs.dispose()
    this.#cues.close('Deactivated')
    for (const o of this.#observers) {
      o.active = false
      this.session.dispatcher.observe(() =>
        o.callback({
          tag: 'SystemDeactivated',
          payload: null,
          systemId: this.id,
          commitVersion: this.commitVersion,
        }),
      )
    }
    this.#observers = []
    this.#events = new EventSource(this.session.dispatcher)
    this.#inputs = new EventSource(this.session.dispatcher)
    this.#cues = new CueChannel(this.session.dispatcher, () => this.cueStates())
  }
  #manualCues = new Map<Handle<'Cue'>, CueState>()
  #cueEffectIds: number[] = []
  #heldInputs = new Set<string>()
  #inputEpochs = new Map<string, number>()
  #triggerEpochs = new Map<string, number>()
  #eventDepth = 0
  #timers = new Map<number, { due: number; callback: () => void; onSourceDisposed?: () => void }>()
  #timerDeadlines = new Deadlines<number>()
  #effectDeadlines = new Deadlines<number>()
  #timerId = 0
  // Insertion order spans all casts. Only keys cross the save boundary.
  #waits = new Map<SavedWait, { cancel(): void } | undefined>()
  readonly #attributeSets: readonly string[]
  constructor(
    access: symbol,
    private readonly session: AbilityRuntime,
    readonly id: number,
    readonly timeOrder: number,
    attributeSets: readonly string[],
    model: AttributeModel,
    initial: AttributeSnapshot,
    options: SystemOptions,
    restoring = false,
  ) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    this.#attributeSets = Object.freeze([...attributeSets])
    this.#worldAnchor = session.run.tick
    this.#stepAnchor = session.advanceCount
    this.tagRelationships = options.tagRelationships
      ? checkedRelationships(options.tagRelationships, session.definitions.tags)
      : session.tagRelationships
    this.#executing = !options.deferredStart
    this.#random = options.random ? new RandomStream(options.random) : session.defaultRandom(access)
    this.#timeScale = finite(options.timeScale ?? 1)
    if (this.#timeScale <= 0) fail('InvalidTimeScale')
    this.#state = {
      model,
      thresholds: new Map(),
      sets: new Map(),
      attributes: initial,
      stacks: new Map(),
      compensations: new Map(),
      refundedBase: new Map(),
      refundedContributions: new Map(),
      refundedCooldown: new Set(),
      effects: new Map(),
      tags: new Map(),
      grants: new Map(),
      activations: new Map(),
      receipts: new Map(),
    }
    this.#events = new EventSource(session.dispatcher)
    this.#inputs = new EventSource(session.dispatcher)
    this.#cues = new CueChannel(session.dispatcher, () => this.cueStates())
    if (restoring) return
    this.#state = this.stage(this.#state)
    if (model.definitions.some((d) => d.maximumAttribute)) this.syncLiveCaptures(this.#state)
  }
  get status() {
    return this.#status
  }
  get time() {
    return this.localTimeAt(schedulerAccess, this.session.run.tick)
  }
  get paused() {
    return this.#paused
  }
  get commitVersion() {
    return (
      this.#version +
      (this.#executing && !this.#paused && this.status === 'Alive'
        ? this.session.advanceCount - this.#stepAnchor
        : 0)
    )
  }
  private alive() {
    this.session.requireAlive()
    if (this.#status !== 'Alive') reject('InvalidTarget')
  }
  private command<T>(fn: () => T): Result<T> {
    return this.session.dispatcher.run(() => {
      this.alive()
      return fn()
    })
  }
  private next<K extends 'Effect' | 'Contribution' | 'Tag' | 'Ability' | 'Activation' | 'Set' | 'Cue'>(
    kind: K,
    offset = 1,
  ): Handle<K> {
    return makeHandle(this.#owner, this.id, integer(this.#nextId + offset, 1), kind)
  }
  private remember(handle: Handle) {
    ;(this.#handles[handle.kind] as WeakSet<Handle>).add(handle)
    this.#nextId = Math.max(this.#nextId, handle.id)
  }
  private tagCounts(state = this.#state) {
    const cached = this.#effectInputs.get(state.effects)
    if (
      cached &&
      cached.tags === state.tags &&
      cached.thresholds === state.thresholds &&
      cached.activations === state.activations
    )
      return cached.counts
    const result = counts([
      ...[...state.tags.values()].map((t) => [t.tag]),
      ...[...state.thresholds.values()].map((t) => [t]),
      ...[...state.effects.values()].filter((e) => !e.inhibited).map((e) => e.grantedTags),
      ...[...state.activations.values()].filter((a) => a.active).map((a) => a.definition.data.ownedTags),
    ])
    this.#effectInputs.set(state.effects, {
      tags: state.tags,
      thresholds: state.thresholds,
      activations: state.activations,
      counts: result,
      modifiers: cached?.modifiers?.tagIndependent ? cached.modifiers : undefined,
    })
    return result
  }
  private view(state = this.#state): View {
    return {
      attributes: state.attributes,
      tags: freeze(Object.fromEntries(this.tagCounts(state))),
      stacks: freeze(Object.fromEntries(state.stacks)),
    }
  }
  private resourceView(state = this.#state): ResourceView {
    const cached = this.#resourceIndex.get(state)
    if (cached) return cached
    const tags = this.tagCounts(state)
    const result = freeze({
      attributes: state.attributes,
      contributions: [...state.effects.values()]
        .filter((e) => e.period === null)
        .flatMap((e) =>
          modifierContributions(e).flatMap((contribution) =>
            e.modifiers.map((m, modifierIndex) => ({
              effect: e.handle,
              contribution,
              modifierIndex,
              attribute: m.attribute,
              operation: m.operation,
              original: m.magnitude,
              remaining: finite(m.magnitude - (e.spent.get(`${contribution.id}:${modifierIndex}`) ?? 0)),
              active:
                !e.inhibited &&
                m.sourceAllowed &&
                evaluateQuery(m.target, (t) => (tags.get(t) ?? 0) > 0),
            })),
          ),
        ),
    })
    this.#resourceIndex.set(state, result)
    return result
  }
  resources(): Result<ResourceView> {
    return this.command(() => this.resourceView())
  }
  private activeModifiers(state: State): ModifierGroups {
    const tags = this.tagCounts(state)
    const inputs = this.#effectInputs.get(state.effects)!
    if (inputs.modifiers?.model === state.model) return inputs.modifiers.values
    const known = new Set(state.model.definitions.filter((d) => d.kind === 'Normal').map((d) => d.id)),
      modifiers = new Map<string, ResolvedModifier[]>()
    let tagIndependent = true
    for (const effect of state.effects.values())
      if (effect.period === null && !effect.inhibited)
        for (const token of modifierContributions(effect))
          for (const [index, modifier] of effect.modifiers.entries()) {
            if (modifier.target.tags.length || modifier.target.queries.length) tagIndependent = false
            if (
              known.has(modifier.attribute) &&
              modifier.sourceAllowed &&
              evaluateQuery(modifier.target, (t) => (tags.get(t) ?? 0) > 0)
            ) {
              const spent = effect.spent.size ? (effect.spent.get(`${token.id}:${index}`) ?? 0) : 0
              let group = modifiers.get(modifier.attribute)
              if (!group) {
                group = []
                modifiers.set(modifier.attribute, group)
              }
              group.push(
                spent
                  ? {
                      ...modifier,
                      magnitude: finite(modifier.magnitude - spent),
                    }
                  : modifier,
              )
            }
          }
    inputs.modifiers = {
      model: state.model,
      values: modifiers,
      tagIndependent,
    }
    return modifiers
  }
  private preview(state: State, bases: ReadonlyMap<string, number> = new Map()): State {
    return {
      ...state,
      attributes: state.model.stage(state.attributes, this.activeModifiers(state), bases),
    }
  }
  private debitResources(
    state: State,
    plan: ResourcePlan,
    settle = true,
  ): { state: State; receipt: ResourceReceipt } {
    const effects = new Map(state.effects),
      bases = new Map<string, number>(),
      base: Record<string, number> = Object.create(null),
      debits: ContributionDebit[] = [],
      touched = new Set<string>()
    const resources = plan.contributions.length ? this.resourceView(state) : undefined,
      grouped = new Map<string, ContributionDebit>()
    for (const item of plan.contributions) {
      const key = debitKey(item),
        prior = grouped.get(key)
      grouped.set(key, {
        ...item,
        amount: finite((prior?.amount ?? 0) + item.amount),
      })
    }
    for (const debit of grouped.values()) {
      const entry = resources!.contributions.find(
        (c) => c.contribution === debit.contribution && c.modifierIndex === debit.modifierIndex,
      )
      if (!entry || !entry.active || entry.operation !== 'Add' || entry.original <= 0)
        reject('UnsupportedSpend')
      if (debit.amount > entry.remaining) reject('InsufficientResource', entry.attribute)
      const e = effects.get(entry.effect.id)!
      const spent = new Map(e.spent)
      spent.set(debitKey(debit), finite((spent.get(debitKey(debit)) ?? 0) + debit.amount))
      effects.set(e.handle.id, { ...e, spent })
      debits.push(debit)
      touched.add(entry.attribute)
    }
    for (const [id, amount] of Object.entries(plan.base)) {
      const value = state.attributes[id]
      if (!value) reject('MissingAttribute', id)
      if (value.base - amount < Math.max(0, value.min ?? 0) || value.current < amount)
        reject('InsufficientResource', id)
      bases.set(id, finite(value.base - amount))
      base[id] = amount
      touched.add(id)
    }
    const next = settle
      ? this.stage({ ...state, effects }, bases)
      : this.preview({ ...state, effects }, bases)
    for (const [id, expected] of Object.entries(plan.expectedCurrent ?? {})) {
      const actual = next.attributes[id]?.current,
        before = state.attributes[id]?.current
      if (actual === undefined || before === undefined) reject('MissingAttribute', id)
      const tolerance = 8 * Number.EPSILON * Math.max(1, Math.abs(before), Math.abs(expected))
      if (Math.abs(actual - expected) > tolerance) reject('InsufficientResource', id)
      if (expected < before && actual >= before) fail('ResourceResolutionExceeded', id)
    }
    return {
      state: next,
      receipt: freeze({
        base,
        contributions: debits,
        changes: Object.fromEntries(
          [...touched].map((id) => [
            id,
            {
              before: state.attributes[id]!.current,
              after: next.attributes[id]!.current,
            },
          ]),
        ),
      }),
    }
  }
  spendResources(plan: ResourcePlan): Result<ResourceReceipt> {
    return this.command(() => {
      const result = this.debitResources(this.#state, resourcePlan(plan))
      if (
        result.receipt.contributions.some((c) => c.amount > 0) ||
        Object.values(result.receipt.base).some((v) => v > 0)
      )
        this.install(result.state)
      return result.receipt
    })
  }
  private stateSequence(state: State): number {
    return Math.max(
      this.#nextId,
      state.sequence ?? 0,
      ...state.effects.keys(),
      ...[...state.effects.values()].flatMap((e) => e.contributions.map((h) => h.id)),
      ...state.tags.keys(),
      ...state.grants.keys(),
      ...state.activations.keys(),
      ...state.sets.keys(),
    )
  }
  private stage(state: State, bases: ReadonlyMap<string, number> = new Map()): State {
    this.session.validateModel(state.model)
    const baseline = state.attributes
    let current = state
    let sequence: number | undefined
    let seen: Set<string> | undefined
    const signature = (s: State) =>
      JSON.stringify([
        s.attributes,
        [...s.thresholds],
        [...s.effects.values()].map((e) => [e.handle.id, e.inhibited]),
        [...s.grants.values()].map((g) => [g.handle.id, g.pendingRemoval]),
        [...s.activations.values()].map((a) => [a.handle.id, a.active]),
      ])
    for (let iteration = 0; iteration < this.session.settleLimit; iteration++) {
      const old = seen && signature(current)
      if (old && seen!.has(old)) fail('SettleCycle')
      const attributes = current.model.stage(baseline, this.activeModifiers(current), bases)
      const thresholds = current.model.thresholdTags(attributes, current.thresholds)
      const previousTags = this.tagCounts(current)
      let revisedEffects: Map<number, Effect> | undefined
      let revisedGrants: Map<number, Grant> | undefined
      let revisedActivations: Map<number, Activation> | undefined
      for (const e of current.effects.values()) {
        const inhibited =
          !!e.forceInhibited ||
          !evaluateQuery(e.definition.data.ongoing, (t) => (previousTags.get(t) ?? 0) > 0)
        if (inhibited !== e.inhibited)
          (revisedEffects ??= new Map(current.effects)).set(e.handle.id, {
            ...(inhibited || !e.modifiers.some((m) => m.sourceAttribute) ? e : this.refreshLive(e)),
            inhibited,
            revision: e.revision + 1,
            start: !inhibited && e.definition.data.resumePeriod !== 'KeepPhase' ? this.time : e.start,
            nextPeriod:
              !inhibited && e.definition.data.resumePeriod !== 'KeepPhase'
                ? 1
                : this.periodAfter(e, this.time),
          })
      }
      const effects = revisedEffects ?? current.effects
      for (const g of current.grants.values())
        if (g.effectOwner !== undefined) {
          const owner = effects.get(g.effectOwner)
          if (owner && !owner.inhibited) {
            if (g.pendingRemoval)
              (revisedGrants ??= new Map(current.grants)).set(g.handle.id, {
                ...g,
                pendingRemoval: false,
              })
          } else {
            const active = [...(revisedActivations ?? current.activations).values()].filter(
              (a) => a.active && a.grant === g.handle,
            )
            if (g.removal === 'RemoveOnEnd' && active.length) {
              if (!g.pendingRemoval)
                (revisedGrants ??= new Map(current.grants)).set(g.handle.id, {
                  ...g,
                  pendingRemoval: true,
                })
            } else {
              ;(revisedGrants ??= new Map(current.grants)).delete(g.handle.id)
              for (const a of active)
                (revisedActivations ??= new Map(current.activations)).delete(a.handle.id)
            }
          }
        }
      for (const e of effects.values())
        if (!e.inhibited)
          for (const [index, grant] of e.definition.data.grantedAbilities.entries()) {
            if (
              [...(revisedGrants ?? current.grants).values()].some(
                (g) => g.effectOwner === e.handle.id && g.grantIndex === index,
              )
            )
              continue
            const definition = this.session.definitions.ability(grant.definition)
            for (const c of definition.data.costs)
              if (!attributes[c.attribute]) fail('MissingAttribute', c.attribute)
            const handle = makeHandle(
              this.#owner,
              this.id,
              (sequence = checkedIncrement(sequence ?? this.stateSequence(state))),
              'Ability',
            )
            ;(revisedGrants ??= new Map(current.grants)).set(handle.id, {
              handle,
              definition,
              level: grant.level,
              pendingRemoval: false,
              scope: new Scope(),
              effectOwner: e.handle.id,
              grantIndex: index,
              removal: grant.removal,
              inputTag: grant.inputTag,
            })
          }
      const next = {
        ...current,
        attributes,
        thresholds,
        effects,
        grants: revisedGrants ?? current.grants,
        activations: revisedActivations ?? current.activations,
      }
      if (
        thresholds === current.thresholds &&
        !revisedEffects &&
        !revisedGrants &&
        !revisedActivations
      ) {
        // With identical feedback inputs the next pass repeats this projection
        // from baseline. An attribute-only change still consumes that pass.
        if (
          iteration + 1 === this.session.settleLimit &&
          JSON.stringify(attributes) !== JSON.stringify(current.attributes)
        )
          fail('SettleCycle')
        return next
      }
      ;(seen ??= new Set()).add(old ?? signature(current))
      current = next
    }
    return fail('SettleCycle')
  }
  private periodAfter(e: Effect, time: number): number {
    if (e.period === null) return e.nextPeriod
    let index = Math.max(e.nextPeriod, Math.floor((time - e.start) / e.period) + 1)
    integer(index, 1)
    while (reached(time, finite(e.start + index * e.period))) index = checkedIncrement(index)
    return index
  }
  private install(
    next: State,
    extra: readonly { tag: string; payload: unknown }[] = [],
    continuation?: () => void,
    closingCues = false,
  ) {
    next = this.finalizeSets(next)
    const prior = this.#state,
      oldTags = this.tagCounts(prior),
      newTags = this.tagCounts(next)
    // Preserve map iteration order for lifecycle notices. A cursor update changes
    // one effect record, even when an owner has many unrelated active buffs.
    const removedEffects: Effect[] = [],
      changedEffects: Effect[] = []
    if (prior.effects !== next.effects && next.effects instanceof PeriodicEffectMap) {
      changedEffects.push(next.effects.effect)
    } else if (prior.effects !== next.effects) {
      for (const old of prior.effects.values())
        if (!next.effects.has(old.handle.id)) removedEffects.push(old)
      for (const e of next.effects.values())
        if (prior.effects.get(e.handle.id) !== e) changedEffects.push(e)
    }
    if (
      prior.model !== next.model ||
      removedEffects.some((e) => this.#liveSubscriptions.has(e.handle.id)) ||
      changedEffects.some((e) => {
        const old = prior.effects.get(e.handle.id)
        return (
          (old?.modifiers !== e.modifiers || old.sourceId !== e.sourceId) &&
          (this.#liveSubscriptions.has(e.handle.id) || e.modifiers.some((m) => m.sourceAttribute))
        )
      })
    )
      this.syncLiveCaptures(next)
    if (next.randomDraft) for (const [stream, cursor] of next.randomDraft) stream.commit(cursor)
    next = { ...next, randomDraft: undefined }
    this.#state = next
    if (
      removedEffects.some((e) => e.definition.data.cue) ||
      changedEffects.some(
        (e) =>
          Boolean(e.definition.data.cue) !==
          Boolean(prior.effects.get(e.handle.id)?.definition.data.cue),
      )
    ) {
      this.#cueEffectIds = []
      for (const e of next.effects.values())
        if (e.definition.data.cue) this.#cueEffectIds.push(e.handle.id)
    }
    this.#nextId = Math.max(this.#nextId, next.sequence ?? 0)
    if (removedEffects.length || changedEffects.length) {
      for (const e of removedEffects) this.#effectDeadlines.set(e.handle.id, Infinity)
      for (const e of changedEffects) {
        const period = e.period !== null && !e.inhibited ? e.start + e.period * e.nextPeriod : Infinity
        this.#effectDeadlines.set(e.handle.id, Math.min(e.expiresAt ?? Infinity, period))
      }
      this.refreshDeadline(schedulerAccess)
    }
    this.#version = checkedIncrement(this.#version)
    this.session.dispatcher.committed()
    for (const e of changedEffects) {
      const old = prior.effects.get(e.handle.id)
      if (!old) this.remember(e.handle)
      if (old?.contributions !== e.contributions) e.contributions.forEach((h) => this.remember(h))
    }
    for (const v of [
      ...next.tags.values(),
      ...next.grants.values(),
      ...next.activations.values(),
      ...next.sets.values(),
    ])
      this.remember(v.handle)
    const notices: Notice[] = []
    const push = (tag: string, payload: unknown) => {
      if (tag === 'EffectAdded' || tag === 'EffectRemoved') {
        const change = payload as { effectHandle: Handle; reason?: string }
        const effect = (tag === 'EffectAdded' ? next : prior).effects.get(change.effectHandle.id)
        if (effect)
          payload = {
            ...change,
            combat: effect.combat,
            actionId: effect.actionId,
            parentExecutionId: effect.parentExecutionId,
            executionId: `${this.id}:${effect.handle.id}:${tag === 'EffectAdded' ? 'Applied' : change.reason}`,
          }
      }
      notices.push(
        freeze({
          tag,
          payload,
          systemId: this.id,
          commitVersion: this.commitVersion,
        }),
      )
    }
    for (const id of new Set([...Object.keys(prior.attributes), ...Object.keys(next.attributes)])) {
      const before = prior.attributes[id],
        after = next.attributes[id]
      if (
        before !== after &&
        (!before ||
          !after ||
          before.base !== after.base ||
          before.current !== after.current ||
          before.min !== after.min ||
          before.max !== after.max)
      )
        push('AttributeChanged', { attribute: id, before, after })
    }
    for (const tag of new Set([...oldTags.keys(), ...newTags.keys()]))
      if ((oldTags.get(tag) ?? 0) !== (newTags.get(tag) ?? 0))
        push('TagCountChanged', {
          tag,
          before: oldTags.get(tag) ?? 0,
          after: newTags.get(tag) ?? 0,
        })
    const explicitRemoved = new Set(
      extra
        .filter((n) => n.tag === 'EffectRemoved')
        .map((n) => (n.payload as { effectHandle: Handle }).effectHandle.id),
    )
    const explicitAdded = new Set(
      extra
        .filter((n) => n.tag === 'EffectAdded')
        .map((n) => (n.payload as { effectHandle: Handle }).effectHandle.id),
    )
    for (const old of removedEffects)
      if (!explicitRemoved.has(old.handle.id))
        push('EffectRemoved', { effectHandle: old.handle, reason: 'Explicit' })
    for (const e of changedEffects) {
      const old = prior.effects.get(e.handle.id)
      if (!old && !explicitAdded.has(e.handle.id))
        push('EffectAdded', {
          effectHandle: e.handle,
          definition: e.definition.id,
        })
      if (old && old.contributions.length !== e.contributions.length)
        push('StackChanged', {
          effectHandle: e.handle,
          before: old.contributions.length,
          after: e.contributions.length,
        })
      if (old && old.inhibited !== e.inhibited)
        push('EffectInhibitionChanged', {
          effectHandle: e.handle,
          inhibited: e.inhibited,
        })
    }
    const ended = new Set(
      extra
        .filter((n) => n.tag === 'Ended')
        .map((n) => (n.payload as { activation: Handle }).activation.id),
    )
    for (const a of prior.activations.values())
      if (a.active && !next.activations.get(a.handle.id)?.active) {
        if (!ended.has(a.handle.id)) push('Ended', { activation: a.handle, reason: 'Cancelled' })
        this.clean(a.scope)
      }
    for (const g of prior.grants.values()) if (!next.grants.has(g.handle.id)) this.clean(g.scope)
    for (const e of extra)
      if (e.tag !== 'QueuedEvent' && e.tag !== 'CueExecution' && e.tag !== 'FollowUp')
        push(e.tag, e.payload)
    const cueReasons = new Map<number, string>()
    for (const e of changedEffects)
      if (e.inhibited && !prior.effects.get(e.handle.id)?.inhibited)
        cueReasons.set(e.handle.id, 'Inhibited')
    for (const n of extra)
      if (n.tag === 'EffectRemoved') {
        const p = n.payload as { effectHandle: Handle; reason: string }
        cueReasons.set(p.effectHandle.id, p.reason)
      }
    const channel = this.cues
    const cueSignals = closingCues
      ? []
      : channel.sync(
          this.cueStates(next),
          cueReasons,
          extra.filter((n) => n.tag === 'CueExecution').map((n) => n.payload as CueState),
        )
    const deliveries = notices.map((n) => () => {
      this.session.publish(n)
      for (const o of [...this.#observers])
        if (o.active) this.session.dispatcher.observe(() => o.callback(n))
    })
    for (const event of extra.filter((n) => n.tag === 'QueuedEvent'))
      deliveries.push(() => {
        const message = event.payload as GameplayEvent
        const receiver =
          message.receiverId === undefined ? this : this.session.resolveSystem(message.receiverId)
        if (receiver?.status === 'Alive') {
          const result = receiver.send(message)
          if (result.status !== 'Succeeded')
            this.session.dispatcher.report(new CommandError(result.failures[0]!.code))
        }
      })
    for (const cue of cueSignals) deliveries.push(() => channel.deliver(cue))
    const followUps = extra
      .filter((n) => n.tag === 'FollowUp')
      .map((n) => n.payload as { parent: Effect; id: string; when: string })
    for (const notice of notices) {
      if (notice.tag !== 'EffectRemoved') continue
      const { effectHandle, reason } = notice.payload as {
        effectHandle: Handle
        reason: string
      }
      const parent = prior.effects.get(effectHandle.id)
      if (!parent) continue
      for (const f of parent.definition.data.followUps)
        if (f.when === 'Ended' || f.when === (reason === 'Expired' ? 'Expired' : 'Removed'))
          followUps.push({ parent, id: f.effect, when: reason })
    }
    const automatic = this.automaticTransitions(prior, next, oldTags, newTags)
    this.session.dispatcher.enqueue(deliveries, () => {
      automatic.cancellations.forEach((action) => this.session.dispatcher.observe(action))
      for (const { parent, id, when } of followUps) {
        if (!this.#executing || this.status !== 'Alive') break
        const sourceCapture =
          parent.sourceView && parent.originSourceId !== null
            ? { sourceId: parent.originSourceId }
            : undefined
        if (sourceCapture) {
          this.session.rememberCapture(schedulerAccess, sourceCapture, parent.sourceView!, parent.random)
        }
        const result = this.apply(id, {
          sourceCapture,
          combat: parent.combat,
          actionId: parent.actionId,
          level: parent.level,
          setByCaller: parent.caller,
          parentExecutionId: `${this.id}:${parent.handle.id}:${when}`,
        })
        if (result.status !== 'Succeeded')
          this.emitNotice('FollowUpRejected', {
            id,
            failures: result.failures,
          })
      }
      for (const current of changedEffects) {
        const old = prior.effects.get(current.handle.id)
        if (
          old?.inhibited &&
          !current.inhibited &&
          current.definition.data.resumePeriod === 'ExecuteAndRestart' &&
          this.#state.effects.get(current.handle.id) === current
        )
          this.executeResumed(current)
      }
      continuation?.()
      automatic.activations.forEach((action) => this.session.dispatcher.observe(action))
    })
  }
  private syncLiveCaptures(next: State) {
    const edges: [string, string][] = []
    const live = new Map<number, Effect>()
    for (const e of next.effects.values()) {
      for (const m of e.modifiers)
        if (m.sourceAttribute) {
          edges.push([`${e.sourceId}:${m.sourceAttribute}`, `${this.id}:${m.attribute}`])
          live.set(e.handle.id, e)
        }
    }
    for (const d of next.model.definitions)
      if (d.maximumAttribute) edges.push([`${this.id}:${d.maximumAttribute}`, `${this.id}:${d.id}`])
    this.session.setDependencies(schedulerAccess, this.id, edges)
    for (const [id, detach] of this.#liveSubscriptions)
      if (!live.has(id)) {
        detach()
        this.#liveSubscriptions.delete(id)
      }
    for (const [id, e] of live) {
      if (this.#liveSubscriptions.has(id)) continue
      const source = this.session.resolveSystem(e.sourceId!) ?? reject('InvalidSource')
      const sub = source.observe((n) => {
        const active = this.#state.effects.get(id)
        if (!active) return
        if (n.tag === 'SystemDisposed' || n.tag === 'SystemDeactivated') {
          if (this.status === 'Alive' && this.session.status === 'Alive') {
            const removal = this.removeEffect(active.handle)
            if (removal.status !== 'Succeeded') this.session.fault(removal.failures[0]!)
          }
          return
        }
        if (active.inhibited || n.tag !== 'AttributeChanged') return
        const attr = (n.payload as { attribute: string }).attribute
        if (active.modifiers.some((m) => m.sourceAttribute === attr)) {
          const result = this.command(() => {
            const refreshed = this.refreshLive(active)
            if (refreshed === active) return
            const effects = new Map(this.#state.effects).set(id, refreshed)
            this.install(this.stage({ ...this.#state, effects }))
          })
          if (result.status !== 'Succeeded') this.session.fault(result.failures[0]!)
        }
      })
      if (sub.status !== 'Succeeded') fail(sub.failures[0]!.code)
      this.#liveSubscriptions.set(id, sub.value)
    }
  }
  private refreshLive(e: Effect) {
    const source = e.sourceId === null ? undefined : this.session.resolveSystem(e.sourceId)?.view()
    let changed = false
    const modifiers = e.modifiers.map((m) => {
      if (!m.sourceAttribute) return m
      const magnitude = finite(
        evaluate(
          m.formula,
          e.level,
          e.caller,
          source,
          e.targetView,
          () => fail('InvalidLiveCapture'),
          this.session.definitions,
        ) * m.multiplier,
      )
      if (magnitude === m.magnitude) return m
      changed = true
      return { ...m, magnitude }
    })
    return changed ? { ...e, modifiers } : e
  }
  updateEffect(
    handle: Handle<'Effect'>,
    options: Pick<ApplyOptions, 'level' | 'setByCaller'>,
  ): Result<void> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Effect', this.#handles.Effect, this.#owner)
      const e = this.#state.effects.get(handle.id) ?? reject('RemovedEffect')
      const level = integer(options.level ?? e.level, 1)
      const caller = freeze({
        ...e.caller,
        ...callerValues(options.setByCaller, this.session.definitions.tags),
      })
      const modifiers = e.modifiers.map((m) => {
        if (m.formula.kind !== 'Scalar' && m.formula.kind !== 'SetByCaller') return m
        const magnitude = finite(
          evaluate(
            m.formula,
            level,
            caller,
            e.sourceView,
            e.targetView,
            () => fail('InvalidMagnitude'),
            this.session.definitions,
          ) * m.multiplier,
        )
        return { ...m, magnitude }
      })
      const effects = new Map(this.#state.effects).set(
        handle.id,
        this.refreshLive({ ...e, level, caller, modifiers }),
      )
      this.install(this.stage({ ...this.#state, effects }))
    })
  }
  private executeResumed(effect: Effect) {
    const before = this.#state.attributes
    const r = this.command(() => {
      const execution = this.executeDraft(this.#state, effect, 0)
      const notices: { tag: string; payload: unknown }[] = [
        {
          tag: 'Executed',
          payload: this.report(effect, before, execution.state.attributes, this.time, 0, execution),
        },
        ...execution.events.map((payload) => ({ tag: 'QueuedEvent', payload })),
      ]
      if (effect.definition.data.cue)
        notices.push({ tag: 'CueExecution', payload: this.cueState(effect) })
      this.install(execution.state, notices)
    })
    if (r.status !== 'Succeeded')
      this.emitNotice('ExecutionRejected', {
        effectHandle: effect.handle,
        failures: r.failures,
      })
  }
  setEffectInhibited(handle: Handle<'Effect'>, inhibited: boolean): Result<void> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Effect', this.#handles.Effect, this.#owner)
      const e = this.#state.effects.get(handle.id) ?? reject('RemovedEffect')
      if (typeof inhibited !== 'boolean') fail('InvalidBoolean')
      const effects = new Map(this.#state.effects).set(handle.id, {
        ...e,
        forceInhibited: inhibited,
      })
      this.install(this.stage({ ...this.#state, effects }))
    })
  }
  private emitNotice(tag: string, payload: unknown) {
    const notice = freeze({
      tag,
      payload,
      systemId: this.id,
      commitVersion: this.commitVersion,
    })
    this.session.dispatcher.enqueue([
      () => {
        this.session.publish(notice)
        for (const observer of [...this.#observers])
          if (observer.active) this.session.dispatcher.observe(() => observer.callback(notice))
      },
    ])
  }
  private cancelAutomatically(handle: Handle<'Activation'>, reason: string) {
    if (this.#status !== 'Alive' || !this.#state.activations.get(handle.id)?.active) return
    const result = this.command(() => {
      const a = this.requireActivation(handle)
      if (!this.cancelAllowed(a, reason)) reject('NotCancelable')
      this.endNow(handle, 'Cancelled')
    })
    if (result.status !== 'Succeeded')
      this.emitNotice('AbilityCancellationRejected', {
        activation: handle,
        reason,
        failures: result.failures,
      })
  }
  private triggerActivation(grant: Grant, origin: TriggerOrigin, event?: GameplayEvent) {
    if (this.#status !== 'Alive' || this.session.status !== 'Alive') return
    const current = this.#state.grants.get(grant.handle.id)
    if (!current || current.pendingRemoval) return
    if (
      origin.kind === 'OwnedTagAdded' ||
      origin.kind === 'OwnedTagPresent' ||
      origin.kind === 'OnGranted'
    ) {
      if (this.#triggerEpochs.get(`${grant.handle.id}:${origin.index}`) !== origin.epoch) return
      if (origin.kind === 'OwnedTagPresent' && !(this.tagCounts().get(origin.tag!) ?? 0)) return
    }
    if (origin.kind === 'InputTriggered' || origin.kind === 'WhileInputActive') {
      if (
        !this.#heldInputs.has(origin.inputTag!) ||
        this.#inputEpochs.get(origin.inputTag!) !== origin.epoch
      )
        return
    }
    const target = event?.targetId === undefined ? undefined : this.session.resolveSystem(event.targetId)
    const result = this.command(() => {
      if (event?.targetId !== undefined && !target && current.definition.data.requiresTarget)
        reject('InvalidTarget')
      return this.activateNow(grant.handle, target, origin, event)
    })
    if (result.status !== 'Succeeded')
      this.emitNotice('AbilityTriggerRejected', {
        ability: grant.handle,
        trigger: origin,
        failures: result.failures,
      })
  }
  private automaticTransitions(
    prior: State,
    next: State,
    oldTags: ReadonlyMap<string, number>,
    newTags: ReadonlyMap<string, number>,
  ): { cancellations: (() => void)[]; activations: (() => void)[] } {
    const cancellations: (() => void)[] = [],
      activations: (() => void)[] = []
    if (!this.#executing) return { cancellations, activations }
    for (const grant of next.grants.values()) {
      const isNew = !prior.grants.has(grant.handle.id)
      for (const [index, trigger] of grant.definition.data.triggers.entries()) {
        if (
          trigger.kind !== 'OnGranted' &&
          trigger.kind !== 'OwnedTagAdded' &&
          trigger.kind !== 'OwnedTagPresent'
        )
          continue
        const key = `${grant.handle.id}:${index}`
        const before = trigger.kind !== 'OnGranted' && (oldTags.get(trigger.tag) ?? 0) > 0
        const after = trigger.kind !== 'OnGranted' && (newTags.get(trigger.tag) ?? 0) > 0
        if (isNew || before !== after)
          this.#triggerEpochs.set(key, checkedIncrement(this.#triggerEpochs.get(key) ?? 0))
        if (trigger.kind === 'OwnedTagPresent' && before && !after)
          for (const a of next.activations.values()) {
            if (
              a.active &&
              a.grant === grant.handle &&
              a.trigger?.kind === 'OwnedTagPresent' &&
              a.trigger.index === index
            )
              cancellations.push(() => this.cancelAutomatically(a.handle, 'OwnedTagLost'))
          }
        const shouldStart =
          trigger.kind === 'OnGranted'
            ? isNew
            : after && (!before || (isNew && trigger.kind === 'OwnedTagPresent'))
        if (!grant.pendingRemoval && shouldStart) {
          const origin: TriggerOrigin = {
            kind: trigger.kind,
            index,
            epoch: this.#triggerEpochs.get(key)!,
            tag: 'tag' in trigger ? trigger.tag : undefined,
          }
          activations.push(() => this.triggerActivation(grant, origin))
        }
      }
    }
    for (const a of next.activations.values())
      if (a.active) {
        const gained = mappedRelationships(a.definition, this.tagRelationships).some(
          (r) =>
            !evaluateQuery(r.cancelWhenOwnerGainsTags, (t) => (oldTags.get(t) ?? 0) > 0) &&
            evaluateQuery(r.cancelWhenOwnerGainsTags, (t) => (newTags.get(t) ?? 0) > 0),
        )
        if (gained) cancellations.push(() => this.cancelAutomatically(a.handle, 'OwnerTagsChanged'))
      }
    for (const g of prior.grants.values())
      if (!next.grants.has(g.handle.id))
        for (const [index] of g.definition.data.triggers.entries())
          this.#triggerEpochs.delete(`${g.handle.id}:${index}`)
    return { cancellations, activations }
  }
  private cueStates(state = this.#state): CueState[] {
    const states = [...this.#manualCues.values()]
    for (const id of this.#cueEffectIds) {
      const effect = state.effects.get(id)!
      if (!effect.inhibited) states.push(this.cueState(effect))
    }
    return states
  }
  private manualCue(handle: Handle<'Cue'>, cueTag: string, payload: CuePayload): CueState {
    if (payload.magnitude !== undefined) finite(payload.magnitude)
    if (payload.stacks !== undefined) integer(payload.stacks)
    return freeze({
      ...(payload.magnitude !== undefined && { magnitude: payload.magnitude }),
      ...(payload.stacks !== undefined && { stacks: payload.stacks }),
      ...(payload.parameters !== undefined && { parameters: structuredClone(payload.parameters) }),
      combat: payload.combat && combatContext(payload.combat),
      key: `manual:${handle.id}`,
      cueTag: this.#tag(cueTag),
      effectId: 0,
      targetId: this.id,
      sourceId: payload.combat?.sourceId ?? this.id,
      duration: null,
      remaining: null,
    })
  }
  emitCue(cueTag: string, payload: CuePayload = {}): Result<void> {
    return this.command(() => {
      const state = this.manualCue(this.next('Cue'), cueTag, payload)
      this.install(this.#state, [{ tag: 'CueExecution', payload: state }])
    })
  }
  addCue(cueTag: string, payload: CuePayload = {}): Result<Handle<'Cue'>> {
    return this.command(() => {
      const handle = this.next('Cue')
      this.#manualCues.set(handle, this.manualCue(handle, cueTag, payload))
      this.remember(handle)
      this.install(this.#state)
      return handle
    })
  }
  updateCue(handle: Handle<'Cue'>, payload: CuePayload): Result<void> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Cue', this.#handles.Cue, this.#owner)
      const previous = this.#manualCues.get(handle) ?? reject('RemovedCue')
      this.#manualCues.set(handle, this.manualCue(handle, previous.cueTag, { ...previous, ...payload }))
      this.install(this.#state)
    })
  }
  removeCue(handle: Handle<'Cue'>): Result<boolean> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Cue', this.#handles.Cue, this.#owner)
      if (!this.#manualCues.delete(handle)) return false
      this.install(this.#state)
      return true
    })
  }
  private cueState(e: Effect): CueState {
    return {
      key: String(e.handle.id),
      cueTag: e.definition.data.cue!,
      combat: e.combat,
      stacks: e.contributions.length,
      effectId: e.handle.id,
      sourceId: e.originSourceId,
      targetId: this.id,
      duration: e.duration,
      remaining: e.expiresAt === null ? null : Math.max(0, e.expiresAt - this.time),
    }
  }
  /** Resolve only tokens still owned by this branch. Old handles remain invalid. */
  receiptHandle(id: number, key: string) {
    return this.command(
      () =>
        this.#state.receipts.get(integer(id, 1) + ':' + tag(key))?.activation ??
        reject('MissingReceipt'),
    )
  }
  /** Persistent value before active effects are aggregated. */
  readBase(id: string) {
    this.alive()
    return this.#state.attributes[id]?.base ?? fail('MissingAttribute', id)
  }
  /** Current value of an attribute, with every active effect applied. Throws when this
   * actor has no such attribute. */
  read(id: string) {
    this.alive()
    return this.#state.attributes[id]?.current ?? fail('MissingAttribute', id)
  }
  /** Only addCue instances belong to the caller. Effect cues follow their effect. */
  readManualCues(value?: string) {
    this.alive()
    if (value !== undefined) this.#tag(value)
    return [...this.#manualCues]
      .filter(([, state]) => value === undefined || matches(state.cueTag, value))
      .map(([handle, state]) => ({ handle, state }))
  }
  /** Read-only projections never allocate an operation ID or dispatch notifications. */
  readTagCount(value: string) {
    this.alive()
    return this.tagCounts().get(this.#tag(value)) ?? 0
  }
  /** Handles of the abilities this actor holds now, in the order they were granted. Use it
   * to find a handle for tryActivate or revoke when you did not keep it. */
  readGrants(query: { definition?: string; tag?: string } = {}) {
    this.alive()
    if (query.tag !== undefined) this.#tag(query.tag)
    const grants: Handle<'Ability'>[] = []
    for (const g of this.#state.grants.values()) {
      if (query.definition && g.definition.id !== query.definition) continue
      if (
        query.tag &&
        !matches(g.definition.id, query.tag) &&
        !g.definition.data.assetTags.some((t) => matches(t, query.tag!))
      )
        continue
      grants.push(g.handle)
    }
    return grants
  }
  resourcesInUse() {
    return {
      scheduled:
        this.#timers.size +
        [...this.#state.effects.values()].filter((e) => e.expiresAt !== null || e.period !== null)
          .length,
      subscriptions:
        this.events.subscriptionCount +
        this.inputs.subscriptionCount +
        this.#liveSubscriptions.size +
        this.#observers.length +
        this.cues.listenerCount,
      cues: this.#manualCues.size + this.#cueEffectIds.length,
      active: this.#state.activations.size,
    }
  }
  private validateWaits(restoring: boolean) {
    const pending = new Map<number, Set<number>>()
    for (const { activation, cursor } of this.#waits.keys()) {
      const group = pending.get(activation) ?? new Set<number>()
      if (group.has(cursor) || !this.#state.activations.has(activation)) fail('InvalidContinuation')
      group.add(cursor)
      pending.set(activation, group)
    }
    for (const a of this.#state.activations.values()) {
      const id = a.definition.data.implementation
      const cursors = pending.get(a.handle.id)
      if (!cursors) {
        if (this.session.requiresWait(id)) fail('InvalidContinuation')
      } else {
        const validate = this.session.continuation(id).validatePending
        if (validate)
          this.session.calculate(() =>
            validate(a.definition.data.parameters, Object.freeze([...cursors])),
          )
        else if (cursors.size !== 1) fail('InvalidContinuation')
      }
      if (!restoring && a.scope.size !== (cursors?.size ?? 0)) fail('ExternalCastResource')
    }
  }
  checkpoint(access: symbol) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    if (this.#random !== this.session.defaultRandom(access)) fail('ExternalRandomStream')
    const waits = [...this.#waits.keys()]
    if (this.#timers.size !== waits.reduce((n, w) => n + w.timers.length, 0)) fail('ExternalTimer')
    this.validateWaits(false)
    return {
      id: this.id,
      timeOrder: this.timeOrder,
      version: this.#version,
      nextId: this.#nextId,
      timeScale: this.timeScale,
      localAnchor: this.#localAnchor,
      worldAnchor: this.#worldAnchor,
      stepAnchor: this.#stepAnchor,
      executing: this.#executing,
      paused: this.#paused,
      tagRelationships: this.tagRelationships,
      attributeSets: this.#attributeSets,
      ...packValues(this.#state, this.#random, this.#committedAbilities),
      held: [...this.#heldInputs],
      inputEpochs: [...this.#inputEpochs],
      triggerEpochs: [...this.#triggerEpochs],
      timerId: this.#timerId,
      waits,
      manual: [...this.#manualCues].map(([handle, state]) => [handle.id, state]),
      cues: this.cues.save(),
    }
  }
  hydrate(access: symbol, row: SavedActor) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    if (row.worldAnchor > this.session.run.tick) fail('InvalidAnchor')
    this.#localAnchor = row.localAnchor
    this.#worldAnchor = row.worldAnchor
    this.#stepAnchor = row.stepAnchor
    this.#version = row.version
    this.#paused = row.paused
    this.#nextId = row.nextId
    this.#timerId = row.timerId
    for (const w of row.waits) this.#waits.set(w, undefined)
    this.#inputEpochs = new Map(row.inputEpochs)
    this.#triggerEpochs = new Map(row.triggerEpochs)
    this.#heldInputs = new Set(row.held)
    const { state, handles, committed, manual } = readValues(
      row,
      this.#owner,
      this.session.definitions,
      this.#random,
      (id) => this.session.resolveSystem(id),
      this.#state,
    )
    for (const h of handles.values()) this.remember(h)
    for (const { handle, cue } of manual) {
      const restored = this.manualCue(handle, cue.cueTag, cue)
      if (
        this.#manualCues.has(handle) ||
        cue.key !== restored.key ||
        cue.sourceId !== restored.sourceId ||
        cue.targetId !== this.id
      )
        fail('InvalidCue')
      this.#manualCues.set(handle, restored)
    }
    this.#committedAbilities = committed
    this.#state = state
    // Rebuild derived attributes from their authored ranges, debits and
    // modifiers. Dynamic maxima can exceed an unmodified initial maximum.
    this.#state = this.stage(state, new Map(Object.entries(row.bases)))
    const rebuilt = this.#state
    if (
      this.#nextId !== row.nextId ||
      rebuilt.grants.size !== row.grants.length ||
      Object.entries(row.bases).some(([id, n]) => rebuilt.attributes[id]?.base !== n)
    )
      fail('InvalidCheckpoint')
    for (const e of rebuilt.effects.values()) {
      if (e.definition.data.cue) this.#cueEffectIds.push(e.handle.id)
      const due = e.period !== null && !e.inhibited ? e.start + e.nextPeriod * e.period : Infinity
      this.#effectDeadlines.set(e.handle.id, Math.min(due, e.expiresAt ?? Infinity))
    }
    this.cues.restore(row.cues)
    this.refreshClockLimit(access)
    this.refreshDeadline(access)
  }
  reconnect(access: symbol) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    this.validateWaits(true)
    this.syncLiveCaptures(this.#state)
    // Map order is the original subscription order, not cast order.
    for (const wait of this.#waits.keys()) this.bindWait(wait, true)
  }
  snapshot() {
    return freeze({
      id: this.id,
      status: this.#status,
      executing: this.#executing,
      paused: this.paused,
      timeScale: this.timeScale,
      time: this.time,
      commitVersion: this.commitVersion,
      attributes: this.#state.attributes,
      sets: [...this.#state.sets.values()].map((s) => ({
        handle: s.handle,
        phase: s.phase,
      })),
      tags: Object.fromEntries(this.tagCounts()),
      tagStacks: Object.fromEntries(this.#state.stacks),
      effects: [...this.#state.effects.values()].map((e) => ({
        handle: e.handle,
        definition: e.definition.id,
        sourceId: e.originSourceId,
        level: e.level,
        assetTags: e.assetTags,
        grantedTags: e.grantedTags,
        progress:
          e.duration === null
            ? null
            : clamp(1 - Math.max(0, e.expiresAt! - this.time) / e.duration, 0, 1),
        stackCount: e.contributions.length,
        inhibited: e.inhibited,
        contributions: e.contributions,
        remaining: e.duration === null ? null : Math.max(0, e.expiresAt! - this.time),
        duration: e.duration,
        period: e.period,
      })),
      abilities: [...this.#state.grants.values()].map((g) => ({
        handle: g.handle,
        definition: g.definition.id,
        inputTag: g.inputTag,
        sourceObject: g.sourceObject,
        pendingRemoval: g.pendingRemoval,
        level: g.level,
        group: g.definition.data.group,
      })),
      activations: [...this.#state.activations.values()].map((a) => ({
        handle: a.handle,
        active: a.active,
        tasks: a.scope.size,
        level: a.level,
        group: a.definition.data.group,
        trigger: a.trigger,
      })),
    })
  }
  private matchingEffects(query: EffectQuery): readonly Effect[] {
    keys(record(query), [
      'id',
      'definition',
      'tag',
      'grantedTag',
      'assetTag',
      'effectTag',
      'attribute',
      'sourceObject',
      'assetQuery',
      'grantedQuery',
      'predicate',
      'sourceId',
      'includeInhibited',
    ])
    if (query.id) checkHandle(query.id, this.id, 'Effect', this.#handles.Effect, this.#owner)
    if (query.definition !== undefined) tag(query.definition)
    if (query.effectTag !== undefined) this.#tag(query.effectTag)
    if (query.assetTag !== undefined) this.#tag(query.assetTag)
    if (query.attribute !== undefined) tag(query.attribute)
    if (query.tag !== undefined) this.#tag(query.tag)
    if (query.grantedTag !== undefined) this.#tag(query.grantedTag)
    if (query.sourceId !== undefined && query.sourceId !== null) integer(query.sourceId, 1)
    if (query.includeInhibited !== undefined && typeof query.includeInhibited !== 'boolean')
      fail('InvalidBoolean')
    const assets = query.assetQuery && parseQuery(query.assetQuery),
      granted = query.grantedQuery && parseQuery(query.grantedQuery)
    const views = query.predicate
      ? new Map(this.snapshot().effects.map((e) => [e.handle, e]))
      : undefined
    return [...this.#state.effects.values()].filter(
      (e) =>
        (!assets || evaluateQuery(assets, (t) => e.assetTags.some((a) => matches(a, t)))) &&
        (!granted || evaluateQuery(granted, (t) => e.grantedTags.some((a) => matches(a, t)))) &&
        (!query.predicate ||
          this.session.calculate(() => synchronous(query.predicate!)(views!.get(e.handle)!))) &&
        (!query.id || e.handle === query.id) &&
        (!query.definition || e.definition.id === query.definition) &&
        (!query.tag || [e.definition.id, ...e.assetTags].some((t) => matches(t, query.tag!))) &&
        (!query.effectTag || matches(e.definition.id, query.effectTag)) &&
        (!query.assetTag || e.assetTags.some((t) => matches(t, query.assetTag!))) &&
        (!query.attribute || e.modifiers.some((m) => m.attribute === query.attribute)) &&
        (query.sourceObject === undefined || query.sourceObject === e.combat?.sourceObject) &&
        (!query.grantedTag || e.grantedTags.some((t) => matches(t, query.grantedTag!))) &&
        (query.sourceId === undefined || e.originSourceId === query.sourceId) &&
        (query.includeInhibited !== false || !e.inhibited),
    )
  }
  findEffects(query: EffectQuery = {}): Result<ReturnType<AbilitySystem['snapshot']>['effects']> {
    return this.command(() => {
      const ids = new Set(this.matchingEffects(query).map((e) => e.handle.id))
      return this.snapshot().effects.filter((e) => ids.has(e.handle.id))
    })
  }
  removeEffects(query: EffectQuery = {}): Result<{ removed: readonly Handle<'Effect'>[] }> {
    return this.command(() => {
      const selected = this.matchingEffects(query)
      if (!selected.length) return { removed: [] }
      const effects = new Map(this.#state.effects)
      selected.forEach((e) => effects.delete(e.handle.id))
      const next = this.stage({ ...this.#state, effects })
      this.install(
        next,
        selected.map((e) => ({
          tag: 'EffectRemoved',
          payload: { effectHandle: e.handle, reason: 'Explicit' },
        })),
      )
      return { removed: selected.map((e) => e.handle) }
    })
  }
  readCooldown(handle: Handle<'Ability'>): ReturnType<AbilitySystem['snapshot']>['effects'] {
    this.alive()
    checkHandle(handle, this.id, 'Ability', this.#handles.Ability, this.#owner)
    const grant = this.#state.grants.get(handle.id)
    if (!grant) reject('RemovedAbility')
    if (!grant.definition.data.cooldown) return []
    const queries = this.session.definitions.effect(grant.definition.data.cooldown).data.grantedTags
    return this.snapshot().effects.filter(
      (e) => !e.inhibited && e.grantedTags.some((t) => queries.some((q) => matches(t, q))),
    )
  }
  getCooldown(handle: Handle<'Ability'>): Result<ReturnType<AbilitySystem['snapshot']>['effects']> {
    return this.command(() => this.readCooldown(handle))
  }
  captureSource(
    effectId: string,
    target: AbilitySystem = this,
    options: Pick<ApplyOptions, 'modifiers'> = {},
  ): Result<SourceCapture> {
    return this.command(() => {
      if (target.session !== this.session || target.status !== 'Alive') reject('InvalidTarget')
      const d = this.session.definitions.effect(effectId).data,
        modifiers = options.modifiers?.map(parseModifier) ?? d.modifiers,
        attributes: Record<string, AttributeSnapshot[string]> = Object.create(null),
        tags: Record<string, number> = Object.create(null),
        view = this.view()
      for (const magnitude of [...modifiers.map((m) => m.magnitude), d.duration, d.period])
        if (magnitude?.kind === 'Attribute' && magnitude.from === 'Source') {
          const value = view.attributes[magnitude.attribute]
          if (!value) fail('MissingAttribute', magnitude.attribute)
          attributes[magnitude.attribute] = value
        }
      const captureTags = (q: Modifier['source']) => {
        for (const t of q.tags) tags[t] = view.tags[t] ?? 0
        q.queries.forEach(captureTags)
      }
      modifiers.forEach((m) => captureTags(m.source))
      const dependencies = this.session.calculate(() => {
        const outputs = new Set(modifiers.map((m) => m.attribute))
        let unknown = false
        for (const ref of d.executions) {
          const registration = this.session.calculations.executions[ref.id]!
          if (!registration.outputs) unknown = true
          else registration.outputs(ref.parameters).forEach((id) => outputs.add(tag(id)))
        }
        const rules = target.#state.model.definitions
          .flatMap((a) => a.rules)
          .filter((ref) => {
            const claims = this.session.calculations.rules[ref.id]!.claims?.(ref.parameters)
            return (
              unknown ||
              !claims ||
              [...(claims.consumesMeta ?? []), ...(claims.transformsMeta ?? [])].some((id) =>
                outputs.has(id),
              )
            )
          })
        return [
          ...d.executions
            .filter((ref) => this.session.calculations.executions[ref.id]!.readSource !== 'AtExecution')
            .map((ref) =>
              this.session.calculations.dependenciesOf(
                this.session.calculations.executions[ref.id]!,
                ref.parameters,
              ),
            ),
          ...rules
            .filter((ref) => this.session.calculations.rules[ref.id]!.readSource !== 'AtExecution')
            .map((ref) =>
              this.session.calculations.dependenciesOf(
                this.session.calculations.rules[ref.id]!,
                ref.parameters,
              ),
            ),
          ...[...modifiers.map((m) => m.magnitude), d.duration, d.period].flatMap((m) =>
            m?.kind === 'Custom' && this.session.calculations.captureMode(m.extension) === 'Snapshot'
              ? [
                  this.session.calculations.dependenciesOf(
                    this.session.calculations.magnitudes[m.extension.id]!,
                    m.extension.parameters,
                  ),
                ]
              : [],
          ),
          ...(d.stacking.key
            ? [
                this.session.calculations.dependenciesOf(
                  this.session.calculations.stackKeys[d.stacking.key.id]!,
                  d.stacking.key.parameters,
                ),
              ]
            : []),
        ]
      })
      for (const id of dependencies.flatMap((r) => r.sourceAttributes ?? [])) {
        const value = view.attributes[id]
        if (!value) fail('MissingAttribute', id)
        attributes[id] = value
      }
      for (const value of dependencies.flatMap((r) => r.sourceTags ?? []))
        tags[value] = view.tags[value] ?? 0
      const stacks = Object.fromEntries(
        dependencies
          .flatMap((r) => r.sourceStacks ?? [])
          .map((value) => [value, view.stacks[value] ?? 0]),
      )
      const capture = Object.freeze({ sourceId: this.id })
      this.session.rememberCapture(
        schedulerAccess,
        capture,
        freeze({ attributes, tags, stacks }),
        this.#random,
      )
      return capture
    })
  }
  /** Watch every committed change of this actor. Call the returned function to stop. */
  observe(callback: (notice: Notice) => void): Result<() => void> {
    return this.command(() => {
      if (typeof callback !== 'function') fail('InvalidCallback')
      const o = { active: true, callback }
      this.#observers.push(o)
      return () => {
        o.active = false
        this.#observers = this.#observers.filter((x) => x !== o)
      }
    })
  }
  observeTag(
    value: string,
    mode: 'Count' | 'Presence',
    changed: (after: number, before: number) => void,
  ): Result<() => void> {
    return this.command(() => {
      this.#tag(value)
      if (mode !== 'Count' && mode !== 'Presence') fail('InvalidTagSubscription')
      const notify = synchronous(changed)
      const sub = this.observe((n) => {
        if (n.tag !== 'TagCountChanged') return
        const p = n.payload as { tag: string; before: number; after: number }
        if (p.tag === value && (mode === 'Count' || p.after > 0 !== p.before > 0))
          notify(p.after, p.before)
      })
      if (sub.status !== 'Succeeded') fail(sub.failures[0]!.code)
      return sub.value
    })
  }
  /** Set the persistent value of an attribute. Active effects are still applied on top of
   * it. */
  setBase(attribute: string, value: number): Result<void> {
    return this.command(() => {
      const next = this.stage(this.#state, new Map([[tag(attribute), finite(value)]]))
      if (JSON.stringify(next.attributes) !== JSON.stringify(this.#state.attributes)) this.install(next)
    })
  }
  setAttributeRange(attributeId: string, min?: number, max?: number): Result<void> {
    return this.command(() => {
      tag(attributeId)
      if (!this.#state.attributes[attributeId]) fail('MissingAttribute')
      if (min !== undefined) finite(min)
      if (max !== undefined) finite(max)
      if (min !== undefined && max !== undefined && min > max) fail('InvalidRange')
      const model = new AttributeModel(
        this.#state.model.definitions.map((d) => (d.id === attributeId ? { ...d, min, max } : d)),
      )
      const attributes = model.stage(
        this.#state.attributes,
        this.activeModifiers(this.#state),
        new Map(),
        new Map([[attributeId, { min, max }]]),
      )

      if (JSON.stringify(attributes) !== JSON.stringify(this.#state.attributes))
        this.install(this.stage({ ...this.#state, model, attributes }))
    })
  }
  /** Add a tag that lasts until removeTag receives the returned handle. */
  addTag(value: string): Result<Handle<'Tag'>> {
    return this.command(() => {
      const handle = this.next('Tag'),
        tags = new Map(this.#state.tags)
      tags.set(handle.id, { handle, tag: this.#tag(value) })
      const next = this.stage({ ...this.#state, tags })
      this.remember(handle)
      this.install(next)
      return handle
    })
  }
  /** Remove one tag that addTag created. Tags granted by effects end with their effect. */
  removeTag(handle: Handle<'Tag'>): Result<{ changed: boolean }> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Tag', this.#handles.Tag, this.#owner)
      if (!this.#state.tags.has(handle.id)) return { changed: false }
      const tags = new Map(this.#state.tags)
      tags.delete(handle.id)
      this.install(this.stage({ ...this.#state, tags }))
      return { changed: true }
    })
  }
  /** Only directly owned grants have a removable token. Tags from
   * equipment, activations or effects retain their own lifetimes. */
  getTagHandles(value: string): Result<readonly Handle<'Tag'>[]> {
    return this.command(() => {
      this.#tag(value)
      return [...this.#state.tags.values()]
        .filter((entry) => entry.tag === value)
        .map((entry) => entry.handle)
    })
  }
  getTagCount(value: string): Result<number> {
    return this.command(() => this.readTagCount(value))
  }
  hasTag(value: string): Result<boolean> {
    return this.command(() => this.readTagCount(value) > 0)
  }
  getTagStack(value: string): Result<number> {
    return this.command(() => this.#state.stacks.get(this.#tag(value)) ?? 0)
  }
  setTagStack(value: string, count: number): Result<void> {
    return this.command(() => this.writeTagStack(value, integer(count)))
  }
  addTagStack(value: string, count = 1): Result<void> {
    return this.command(() =>
      this.writeTagStack(
        value,
        integer((this.#state.stacks.get(this.#tag(value)) ?? 0) + integer(count)),
      ),
    )
  }
  removeTagStack(value: string, count = 1): Result<void> {
    return this.command(() =>
      this.writeTagStack(
        value,
        integer((this.#state.stacks.get(this.#tag(value)) ?? 0) - integer(count)),
      ),
    )
  }
  private writeTagStack(value: string, count: number) {
    this.#tag(value)
    const before = this.#state.stacks.get(value) ?? 0
    if (before === count) return
    const stacks = new Map(this.#state.stacks)
    if (count) stacks.set(value, count)
    else stacks.delete(value)
    this.install({ ...this.#state, stacks }, [
      { tag: 'TagStackChanged', payload: { tag: value, before, after: count } },
    ])
  }
  private prepareEffect(
    id: string,
    options: ApplyOptions,
    state = this.#state,
    allocate = this.allocator(state),
  ): Effect {
    const definition = this.session.definitions.effect(id)
    const level = integer(options.level ?? 1, 1),
      multiplier = finite(options.multiplier ?? 1)
    const caller: Record<string, number> = Object.create(null)
    for (const [k, v] of Object.entries(options.setByCaller ?? {})) caller[this.#tag(k)] = finite(v)
    let source: View | undefined
    if (options.sourceCapture) {
      source = this.session.readCapture(schedulerAccess, options.sourceCapture)?.view
      if (!source) fail('InvalidCapture')
    } else if (options.source) {
      if (options.source.status !== 'Alive' || options.source.session !== this.session)
        reject('InvalidSource')
      source = options.source === this ? this.view(state) : options.source.view()
    }
    const target = this.view(state)
    const combat = options.combat && combatContext(options.combat)
    if (
      (combat?.targetId !== undefined && combat.targetId !== this.id) ||
      (combat?.hit && combat.hit.targetId !== this.id)
    )
      reject('InvalidTarget')
    if (
      options.actionId !== undefined &&
      (typeof options.actionId !== 'string' || !options.actionId.length)
    )
      fail('InvalidActionId')
    if (
      options.parentExecutionId !== undefined &&
      (typeof options.parentExecutionId !== 'string' || !options.parentExecutionId.length)
    )
      fail('InvalidExecutionId')
    const assetTags = freeze([
      ...new Set([...definition.data.assetTags, ...(options.assetTags ?? []).map(tag)]),
    ])
    this.session.calculate(() => {
      for (const ref of definition.data.executions)
        this.session.calculations.executions[ref.id]!.validateApplication?.(
          ref.parameters,
          definition,
          state.model.definitions,
        )
    })
    const calculate = (ref: import('./definitions.js').ExtensionReference) =>
      this.session.calculate(() =>
        this.session.calculations.magnitudes[ref.id]!.calculate(
          freeze({
            attributes: target.attributes,
            source: source?.attributes,
            tags: target.tags,
            sourceTags: source?.tags ?? {},
            stacks: target.stacks,
            sourceStacks: source?.stacks ?? {},
            level,
            setByCaller: caller,
            parameters: ref.parameters,
          }),
        ),
      )
    const keyRef = definition.data.stacking.key
    const stackKey = keyRef
      ? this.session.calculate(() =>
          this.session.calculations.stackKeys[keyRef.id]!.calculate(
            freeze({
              attributes: target.attributes,
              source: source?.attributes,
              tags: target.tags,
              sourceTags: source?.tags ?? {},
              stacks: target.stacks,
              sourceStacks: source?.stacks ?? {},
              level,
              setByCaller: caller,
              parameters: keyRef.parameters,
            }),
          ),
        )
      : undefined
    if (keyRef && (typeof stackKey !== 'string' || stackKey.length === 0)) fail('InvalidStackKey')

    if (!evaluateQuery(definition.data.requirements, (t) => (target.tags[t] ?? 0) > 0))
      reject('EffectRequirements')
    const specs = options.modifiers?.map(parseModifier) ?? definition.data.modifiers
    const modifiers = specs.map((m) => {
      if (
        m.capture &&
        (options.sourceCapture ||
          !options.source ||
          definition.data.period ||
          definition.data.durationType === 'Instant')
      )
        fail('InvalidLiveCapture')
      const live =
        m.magnitude.kind === 'Custom' &&
        this.session.calculations.captureMode(m.magnitude.extension) === 'AtExecution'
      if (live && definition.data.durationType !== 'Instant' && !definition.data.period)
        fail('InvalidCaptureMode')
      const magnitude = live
        ? 0
        : finite(
            evaluate(m.magnitude, level, caller, source, target, calculate, this.session.definitions) *
              multiplier,
          )
      if (m.operation === 'Multiply' && magnitude < 0) fail('InvalidMultiplier')
      const attribute = state.model.definitions.find((a) => a.id === m.attribute)
      if (!attribute) fail('MissingAttribute', m.attribute)
      if (
        attribute.kind === 'Meta' &&
        definition.data.durationType !== 'Instant' &&
        !definition.data.period
      )
        fail('InvalidMetaModifier')
      return {
        attribute: m.attribute,
        operation: m.operation,
        magnitude,
        formula: m.magnitude,
        sourceAttribute:
          m.capture && m.magnitude.kind === 'Attribute' ? m.magnitude.attribute : undefined,
        live: live ? m.magnitude : undefined,
        multiplier,
        sourceAllowed: evaluateQuery(m.source, (t) => (source?.tags[t] ?? 0) > 0),
        target: m.target,
      }
    })
    const scale = finite(options.durationScale ?? 1)
    if (scale <= 0) fail('InvalidTiming')
    const duration = definition.data.duration
      ? evaluate(
          definition.data.duration,
          level,
          caller,
          source,
          target,
          calculate,
          this.session.definitions,
        ) * scale
      : null
    const period = definition.data.period
      ? evaluate(
          definition.data.period,
          level,
          caller,
          source,
          target,
          calculate,
          this.session.definitions,
        )
      : null
    if ((duration !== null && duration <= 0) || (period !== null && period <= 0)) fail('InvalidTiming')
    if (duration !== null) {
      const due = finite(this.time + duration)
      if (due <= this.time) fail('TimeResolutionExceeded')
    }
    if (period !== null) {
      const due = finite(this.time + period)
      if (due <= this.time) fail('TimeResolutionExceeded')
    }
    const randomOwner =
      options.source ??
      (options.sourceCapture && this.session.resolveSystem(options.sourceCapture.sourceId))
    const contribution = allocate('Contribution'),
      handle = allocate('Effect')
    return {
      handle,
      spent: new Map(),
      random:
        (options.sourceCapture &&
          this.session.readCapture(schedulerAccess, options.sourceCapture)?.stream) ??
        (randomOwner ? randomOwner.#random : this.#random),
      targetView: target,
      combat,
      grantedTags: freeze([
        ...new Set([...definition.data.grantedTags, ...(options.grantedTags ?? []).map(tag)]),
      ]),
      assetTags,
      actionId: options.actionId ?? `${this.id}:${handle.id}`,
      parentExecutionId: options.parentExecutionId,
      stackKey,
      contribution,
      contributions: [contribution],
      inhibited: false,
      revision: 0,
      expiresAt: duration === null ? null : this.time + duration,
      sourceView: source,
      caller: freeze(caller),
      originSourceId: options.sourceCapture?.sourceId ?? options.source?.id ?? null,
      definition,
      modifiers,
      sourceId: options.sourceCapture?.sourceId ?? options.source?.id ?? null,
      level,
      start: this.time,
      duration,
      period,
      nextPeriod: 1,
    }
  }
  private allocator(state = this.#state): Allocate {
    let id = this.stateSequence(state)
    return (kind) => makeHandle(this.#owner, this.id, (id = checkedIncrement(id)), kind)
  }
  private executionSource(
    context: ExecutionReadContext,
    sourceId: number | null,
    mode: 'Snapshot' | 'AtExecution' | undefined,
  ): ExecutionReadContext {
    if (mode !== 'AtExecution') return context
    const actor = sourceId === null ? undefined : this.session.resolveSystem(sourceId)
    if (!actor) reject('InvalidSource')
    const view = actor.view()
    return freeze({
      ...context,
      source: view.attributes,
      sourceTags: view.tags,
      sourceStacks: view.stacks,
    })
  }
  private executeDraft(state: State, effect: Effect, sequence = 1): ExecutionDraft {
    const tags = this.tagCounts(state),
      bases = new Map<string, number>(),
      meta: Record<string, number> = Object.create(null),
      resultTags: string[] = [],
      events: GameplayEvent[] = [],
      reports: { rule: string; data: Readonly<Record<string, unknown>> }[] = []
    let draft = state,
      finalizing = false,
      randomCursor = state.randomDraft?.get(effect.random) ?? effect.random.cursor
    const after: ((context: import('./extensions.js').FinalExecutionContext) => void)[] = []
    const executionId = `${this.id}:${effect.handle.id}:${sequence}`
    let context: ExecutionReadContext | undefined
    const readContext = (): ExecutionReadContext =>
      (context ??= freeze({
        effectId: effect.definition.id,
        assetTags: effect.assetTags,
        executionId,
        combat: effect.combat,
        actionId: effect.actionId,
        parentExecutionId: effect.parentExecutionId,
        originSourceId: effect.originSourceId,
        snapshotAttributes: effect.targetView.attributes,
        random: () => {
          const value = effect.random.read(randomCursor)
          randomCursor = checkedIncrement(randomCursor)
          return value
        },
        tags: Object.fromEntries(tags),
        stacks: Object.fromEntries(state.stacks),
        sourceStacks: effect.sourceView?.stacks ?? {},
        sourceTags: effect.sourceView?.tags ?? {},
        attributes: state.attributes,
        source: effect.sourceView?.attributes,
        sourceId: effect.sourceId,
        targetId: this.id,
        level: effect.level,
        stackCount: effect.contributions.length,
        period: effect.period,
        setByCaller: effect.caller,
      }))
    const event = (
      value: string,
      payload?: unknown,
      route: import('./extensions.js').EventRoute = {},
    ) => {
      events.push(
        freeze({
          tag: this.#tag(value),
          payload: structuredClone(payload),
          sourceId: effect.originSourceId ?? undefined,
          targetId: this.id,
          combat: effect.combat,
          actionId: effect.actionId,
          executionId,
          parentExecutionId: effect.parentExecutionId,
          sourceTags: Object.keys(readContext().sourceTags),
          targetTags: Object.keys(readContext().tags),
          ...route,
        }),
      )
    }
    const writable = () => {
      if (finalizing) fail('InvalidFinalizeMutation')
    }
    const resultTag = (value: string) => {
      writable()
      this.#tag(value)
      if (!resultTags.includes(value)) resultTags.push(value)
    }
    const flush = () => {
      if (bases.size) {
        draft = this.preview(draft, bases)
        bases.clear()
      }
    }
    this.session.calculate(() => {
      const needsLiveView = effect.modifiers.some((m) => m.live)
      const sourceActor =
        !needsLiveView || effect.sourceId === null
          ? undefined
          : this.session.resolveSystem(effect.sourceId)
      const target = needsLiveView ? this.view(state) : undefined
      const liveSource = sourceActor === this ? target : sourceActor?.view()
      const mods: ResolvedModifier[] = modifierContributions(effect).flatMap(() =>
        effect.modifiers
          .filter((m) => m.sourceAllowed && evaluateQuery(m.target, (t) => (tags.get(t) ?? 0) > 0))
          .map((m) =>
            m.live
              ? {
                  ...m,
                  magnitude: finite(
                    evaluate(
                      m.live,
                      effect.level,
                      effect.caller,
                      liveSource,
                      target!,
                      (ref) =>
                        this.session.calculations.magnitudes[ref.id]!.calculate(
                          freeze({
                            attributes: target!.attributes,
                            source: liveSource?.attributes,
                            tags: target!.tags,
                            sourceTags: liveSource?.tags ?? {},
                            stacks: target!.stacks,
                            sourceStacks: liveSource?.stacks ?? {},
                            level: effect.level,
                            setByCaller: effect.caller,
                            parameters: ref.parameters,
                          }),
                        ),
                      this.session.definitions,
                    ) * m.multiplier,
                  ),
                }
              : m,
          ),
      )
      for (const ref of effect.definition.data.executions)
        this.session.calculations.executions[ref.id]!.execute(
          freeze({
            ...this.executionSource(
              readContext(),
              effect.sourceId,
              this.session.calculations.executions[ref.id]!.readSource,
            ),
            parameters: ref.parameters,
          }),
          {
            modify: (attribute, amount, operation = 'Add') => {
              if (
                ![
                  'Add',
                  'Multiply',
                  'MultiplyAdditive',
                  'DivideAdditive',
                  'AddFinal',
                  'Override',
                ].includes(operation)
              )
                fail('InvalidOperation')
              mods.push({
                attribute: tag(attribute),
                magnitude: finite(amount),
                operation,
              })
            },
            resultTag,
            queueEvent: event,
            reject: (code) => reject(code),
          },
        )
      for (const id of new Set(mods.map((m) => m.attribute))) {
        const definition = state.model.definitions.find((d) => d.id === id)
        if (!definition) reject('MissingAttribute', id)
        if (definition.kind === 'Meta')
          meta[id] = aggregate(
            0,
            mods.filter((m) => m.attribute === id),
          )
        else {
          const value = state.attributes[id]!
          bases.set(
            id,
            clamp(
              aggregate(
                value.base,
                mods.filter((m) => m.attribute === id),
              ),
              value.min,
              value.max,
            ),
          )
        }
      }
      const initialMeta = freeze({ ...meta })
      for (const ref of this.session.calculations.ordered(
        state.model.definitions.flatMap((d) => d.rules),
      ))
        this.session.calculations.rules[ref.id]!.execute(
          freeze({
            ...this.executionSource(
              readContext(),
              effect.sourceId,
              this.session.calculations.rules[ref.id]!.readSource,
            ),
            initialMeta,
            meta: { ...meta },
            resultTags: [...resultTags],
            parameters: ref.parameters,
          }),
          {
            modifyBase: (attribute, delta) => {
              writable()
              const a = draft.attributes[attribute]
              if (!a) fail('MissingAttribute', attribute)
              bases.set(attribute, finite((bases.get(attribute) ?? a.base) + finite(delta)))
            },
            setMeta: (attribute, value) => {
              writable()
              if (!state.model.definitions.some((d) => d.id === attribute && d.kind === 'Meta'))
                fail('MissingMeta', attribute)
              meta[attribute] = finite(value)
            },
            resources: () => {
              flush()
              return this.resourceView(draft)
            },
            spend: (plan) => {
              writable()
              flush()
              const result = this.debitResources(draft, resourcePlan(plan), false)
              draft = result.state
              return result.receipt
            },
            afterExecution: (callback) => {
              writable()
              after.push(synchronous(callback))
            },
            report: (value) => reports.push(freeze({ rule: ref.id, data: structuredClone(value) })),
            resultTag,
            queueEvent: event,
            reject: (code) => reject(code),
          },
        )
      flush()
      // Execution starts from a settled state. Its writes affect attributes and
      // spent contributions; only an attribute threshold can feed those changes
      // back into tags, inhibition or grants after preview has aggregated them.
      if (draft.model.thresholds.length) draft = this.stage(draft)
      finalizing = true
      if (after.length) {
        const final = freeze({
          attributes: draft.attributes,
          meta: { ...meta },
          resultTags: [...resultTags],
        })
        for (const callback of after) callback(final)
      }
    })
    return {
      state: {
        ...draft,
        randomDraft: new Map(draft.randomDraft).set(effect.random, randomCursor),
      },
      meta: freeze({ ...meta }),
      resultTags: freeze(resultTags),
      events: freeze(events),
      reports: freeze(reports),
    }
  }
  private report(
    effect: Effect,
    before: AttributeSnapshot,
    after: AttributeSnapshot,
    scheduledAt: number,
    sequence: number,
    execution?: ExecutionDraft,
  ) {
    return {
      effectHandle: effect.definition.data.durationType === 'Instant' ? undefined : effect.handle,
      definition: effect.definition.id,
      executionId: `${this.id}:${effect.handle.id}:${sequence}`,
      combat: effect.combat,
      actionId: effect.actionId,
      parentExecutionId: effect.parentExecutionId,
      assetTags: effect.assetTags,
      reports: execution?.reports ?? [],
      stackCount: effect.contributions.length,
      meta: execution?.meta ?? {},
      resultTags: execution?.resultTags ?? [],
      sourceId: effect.originSourceId,
      targetId: this.id,
      level: effect.level,
      scheduledAt,
      observedAt: this.time,
      sequence,
      changes: Object.keys(after)
        .filter(
          (id) => before[id]?.base !== after[id]!.base || before[id]?.current !== after[id]!.current,
        )
        .map((id) => ({ attribute: id, before: before[id], after: after[id] })),
    }
  }
  canApply(
    id: string,
    options: ApplyOptions = {},
  ): Result<{ evaluation: 'RequirementsOnly'; allowed: boolean }> {
    return this.command(() => {
      if (options.sourceCapture && !this.session.readCapture(schedulerAccess, options.sourceCapture))
        fail('InvalidCapture')
      if (
        !options.sourceCapture &&
        options.source &&
        (options.source.status !== 'Alive' || options.source.session !== this.session)
      )
        reject('InvalidSource')
      integer(options.level ?? 1, 1)
      for (const [key, value] of Object.entries(options.setByCaller ?? {})) {
        this.#tag(key)
        finite(value)
      }
      const d = this.session.definitions.effect(id),
        tags = this.tagCounts(),
        assets = [id, ...d.data.assetTags, ...(options.assetTags ?? []).map(tag)]
      let allowed = evaluateQuery(d.data.requirements, (t) => (tags.get(t) ?? 0) > 0)
      if (
        [...this.#state.effects.values()].some(
          (e) =>
            !e.inhibited &&
            evaluateQuery(e.definition.data.immunity, (t) =>
              assets.some((a) => a === t || a.startsWith(t + '.')),
            ),
        )
      )
        allowed = false
      if (
        d.data.stacking.grouping !== 'None' &&
        !d.data.stacking.clearOnOverflow &&
        !d.data.stacking.overflowEffect &&
        d.data.stacking.overflow === 'Deny'
      ) {
        const sourceId = options.sourceCapture?.sourceId ?? options.source?.id ?? null
        const keyRef = d.data.stacking.key
        const source = options.sourceCapture
          ? this.session.readCapture(schedulerAccess, options.sourceCapture)?.view
          : options.source?.view()
        const target = this.view()
        const stackKey = keyRef
          ? this.session.calculate(() =>
              this.session.calculations.stackKeys[keyRef.id]!.calculate(
                freeze({
                  attributes: target.attributes,
                  source: source?.attributes,
                  tags: target.tags,
                  sourceTags: source?.tags ?? {},
                  stacks: target.stacks,
                  sourceStacks: source?.stacks ?? {},
                  level: options.level ?? 1,
                  setByCaller: options.setByCaller ?? {},
                  parameters: keyRef.parameters,
                }),
              ),
            )
          : undefined
        if (keyRef && (typeof stackKey !== 'string' || stackKey.length === 0)) fail('InvalidStackKey')
        const existing = [...this.#state.effects.values()].find(
          (e) =>
            e.definition.id === id &&
            (d.data.stacking.grouping === 'ByTarget' || e.sourceId === sourceId) &&
            e.stackKey === stackKey,
        )
        if (existing && existing.contributions.length >= d.data.stacking.maxStacks) allowed = false
      }
      return { evaluation: 'RequirementsOnly', allowed }
    })
  }
  private applyDraft(
    state: State,
    id: string,
    options: ApplyOptions,
    allocate: Allocate,
  ): {
    state: State
    value: ApplyValue
    notices: { tag: string; payload: unknown }[]
  } {
    const incoming = this.prepareEffect(id, options, state, allocate),
      d = incoming.definition.data,
      assetTags = [id, ...incoming.assetTags]
    state = { ...state, sequence: incoming.handle.id }
    for (const e of state.effects.values())
      if (
        !e.inhibited &&
        evaluateQuery(e.definition.data.immunity, (t) =>
          assetTags.some((a) => a === t || a.startsWith(t + '.')),
        )
      )
        reject('Immune')
    const notices: { tag: string; payload: unknown }[] = []
    if (d.applicationChance < 1) {
      const index = state.randomDraft?.get(incoming.random) ?? incoming.random.cursor
      if (
        d.applicationChance === 0 ||
        this.session.calculate(() => incoming.random.read(index)) >= d.applicationChance
      )
        reject('ApplicationChance')
      state = {
        ...state,
        randomDraft: new Map(state.randomDraft).set(incoming.random, checkedIncrement(index)),
      }
    }
    let next = state
    const existing =
      d.stacking.grouping === 'None'
        ? undefined
        : [...state.effects.values()].find(
            (e) =>
              e.definition.id === id &&
              (d.stacking.grouping === 'ByTarget' || e.sourceId === incoming.sourceId) &&
              e.stackKey === incoming.stackKey,
          )
    const effects = new Map(state.effects)
    for (const e of effects.values())
      if (
        e !== existing &&
        evaluateQuery(d.removeEffectsQuery, (t) =>
          [e.definition.id, ...e.assetTags].some((a) => a === t || a.startsWith(t + '.')),
        )
      ) {
        effects.delete(e.handle.id)
        notices.push({
          tag: 'EffectRemoved',
          payload: { effectHandle: e.handle, reason: 'Dispelled' },
        })
      }
    if (existing) {
      const full = existing.contributions.length >= d.stacking.maxStacks
      if (full && (d.stacking.clearOnOverflow || d.stacking.overflowEffect)) {
        notices.push({
          tag: 'StackOverflow',
          payload: {
            effectHandle: existing.handle,
            actionId: incoming.actionId,
            executionId: `${this.id}:${incoming.handle.id}:Overflow`,
          },
        })
        if (d.stacking.clearOnOverflow) effects.delete(existing.handle.id)
        if (d.stacking.overflowEffect)
          notices.push({
            tag: 'FollowUp',
            payload: {
              parent: incoming,
              id: d.stacking.overflowEffect,
              when: 'Overflow',
            },
          })
        return {
          state: this.stage({ ...state, effects }),
          value: { kind: 'Overflowed', effectHandle: existing.handle },
          notices,
        }
      }
      if (full && d.stacking.overflow === 'Deny') reject('StackLimit')
      const token = full ? undefined : incoming.contribution
      const refresh = existing.duration !== null && d.stacking.durationRefresh === 'OnApplication',
        reset = existing.period !== null && d.stacking.periodReset === 'OnApplication'
      effects.set(existing.handle.id, {
        ...existing,
        contributions: token ? [...existing.contributions, token] : existing.contributions,
        expiresAt: refresh ? finite(this.time + existing.duration!) : existing.expiresAt,
        start: reset ? this.time : existing.start,
        nextPeriod: reset ? 1 : existing.nextPeriod,
        revision: existing.revision + (refresh || reset ? 1 : 0),
        combat: d.stacking.context === 'UseLatest' ? incoming.combat : existing.combat,
        originSourceId:
          d.stacking.context === 'UseLatest' ? incoming.originSourceId : existing.originSourceId,
      })
      next = this.stage({ ...state, effects })
      return {
        state: next,
        value: token
          ? {
              kind: 'Stacked',
              effectHandle: existing.handle,
              contributionHandle: token,
            }
          : { kind: 'Refreshed', effectHandle: existing.handle },
        notices,
      }
    }
    for (const follow of d.followUps)
      if (follow.when === 'Applied')
        notices.push({
          tag: 'FollowUp',
          payload: {
            parent: incoming,
            id: follow.effect,
            when: d.durationType === 'Instant' ? '1' : follow.when,
          },
        })
    const isInstant = d.durationType === 'Instant'
    if (!isInstant) effects.set(incoming.handle.id, incoming)
    next = this.stage({ ...state, effects })
    const actual = isInstant ? incoming : next.effects.get(incoming.handle.id)!
    let report: ExecutionReport | undefined
    if (isInstant || (d.executeOnApplication && !actual.inhibited)) {
      const execution = this.executeDraft(next, actual, isInstant ? 1 : 0)
      next = execution.state
      report = this.report(
        actual,
        state.attributes,
        next.attributes,
        this.time,
        isInstant ? 1 : 0,
        execution,
      )
      notices.push({
        tag: 'Executed',
        payload: { ...report, applicationId: incoming.handle.id },
      })
      notices.push(...execution.events.map((payload) => ({ tag: 'QueuedEvent', payload })))
      if (d.cue) notices.push({ tag: 'CueExecution', payload: this.cueState(actual) })
    }
    return {
      state: next,
      value: isInstant
        ? { kind: 'Executed', executionId: incoming.handle.id, report: report! }
        : {
            kind: 'Added',
            effectHandle: incoming.handle,
            contributionHandle: incoming.contribution,
          },
      notices,
    }
  }
  /** Apply an effect to this actor by its definition id. Pass `source` when another actor
   * caused it. */
  apply(id: string, options: ApplyOptions = {}): Result<ApplyValue> {
    return this.command(() => {
      const result = this.applyDraft(this.#state, id, options, this.allocator())
      this.install(result.state, result.notices)
      return result.value
    })
  }
  removeStacks(handle: Handle<'Effect'>, count: number): Result<readonly Handle<'Contribution'>[]> {
    return this.command(() => {
      integer(count, 1)
      checkHandle(handle, this.id, 'Effect', this.#handles.Effect, this.#owner)
      const e = this.#state.effects.get(handle.id)
      if (!e) return []
      const removed = e.contributions.slice(0, count),
        remaining = e.contributions.slice(count)
      const effects = new Map(this.#state.effects)
      if (remaining.length) effects.set(handle.id, retainContributions(e, remaining))
      else effects.delete(handle.id)
      this.install(this.stage({ ...this.#state, effects }))
      return removed
    })
  }
  removeContribution(handle: Handle<'Contribution'>): Result<{ changed: boolean }> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Contribution', this.#handles.Contribution, this.#owner)
      const effects = new Map(this.#state.effects)
      const e = [...effects.values()].find((e) => e.contributions.includes(handle))
      if (!e) return { changed: false }
      const contributions = e.contributions.filter((h) => h !== handle)
      if (!contributions.length) effects.delete(e.handle.id)
      else effects.set(e.handle.id, retainContributions(e, contributions))
      this.install(this.stage({ ...this.#state, effects }))
      return { changed: true }
    })
  }
  removeEffect(handle: Handle<'Effect'>): Result<{ changed: boolean }> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Effect', this.#handles.Effect, this.#owner)
      return { changed: this.removeEffectNow(handle, 'Explicit') }
    })
  }
  setEffectRemaining(handle: Handle<'Effect'>, seconds: number): Result<void> {
    return this.command(() => this.changeEffectTime(handle, seconds, false))
  }
  scaleEffectDuration(handle: Handle<'Effect'>, factor: number): Result<void> {
    return this.command(() => this.changeEffectTime(handle, factor, true))
  }
  private changeEffectTime(handle: Handle<'Effect'>, amount: number, scale: boolean) {
    checkHandle(handle, this.id, 'Effect', this.#handles.Effect, this.#owner)
    const e = this.#state.effects.get(handle.id)
    if (!e) reject('RemovedEffect')
    if (e.expiresAt === null || e.duration === null || finite(amount) < 0 || (scale && amount === 0))
      fail('InvalidTiming')
    const remaining = scale ? finite(Math.max(0, e.expiresAt - this.time) * amount) : amount
    const duration = scale ? finite(e.duration * amount) : e.duration
    const expiresAt = finite(this.time + remaining)
    if (duration <= 0 || (remaining > 0 && expiresAt === this.time)) fail('TimeResolutionExceeded')
    const updated = {
      ...e,
      duration,
      expiresAt,
      revision: checkedIncrement(e.revision),
    }
    const next = remaining === 0 ? timedStep(updated, { kind: 'Expire', due: expiresAt }) : updated
    const effects = new Map(this.#state.effects)
    if (next) effects.set(handle.id, next)
    else effects.delete(handle.id)
    const state = { ...this.#state, effects }
    if (remaining > 0) this.reuseClockInputs(effects)
    this.install(remaining > 0 ? state : this.stageEffectEnd(state, e), [
      next
        ? {
            tag: 'EffectTimeChanged',
            payload: {
              effectHandle: handle,
              duration,
              expiresAt: next.expiresAt,
            },
          }
        : {
            tag: 'EffectRemoved',
            payload: { effectHandle: handle, reason: 'Expired' },
          },
    ])
  }
  private reuseClockInputs(effects: State['effects']) {
    const inputs = this.#effectInputs.get(this.#state.effects)
    if (inputs) this.#effectInputs.set(effects, inputs)
  }
  private stageEffectEnd(state: State, old: Effect) {
    const modifiers = this.#effectInputs.get(this.#state.effects)?.modifiers
    if (old.period !== null && !old.grantedTags.length) {
      // Removing a tagless periodic effect changes neither tags nor persistent modifiers.
      this.reuseClockInputs(state.effects)
    } else if (old.period !== null && modifiers?.tagIndependent) {
      // Periodic effects contribute no persistent modifiers. Inhibition changes
      // in stage() create a new effect map and invalidate the projection.
      this.tagCounts(state)
      this.#effectInputs.get(state.effects)!.modifiers = modifiers
    }
    return this.stage(state)
  }
  private removeEffectNow(handle: Handle<'Effect'>, reason: string): boolean {
    const old = this.#state.effects.get(handle.id)
    if (!old) return false
    const effects = new Map(this.#state.effects)
    effects.delete(handle.id)
    const next = this.stageEffectEnd({ ...this.#state, effects }, old)
    this.install(next, [{ tag: 'EffectRemoved', payload: { effectHandle: handle, reason } }])
    return true
  }
  get timeScale() {
    return this.#timeScale
  }
  get executing() {
    return this.#executing
  }
  beginExecution(): Result<void> {
    return this.command(() => {
      if (this.#executing) return
      this.anchorClock()
      this.#executing = true
      this.#version = checkedIncrement(this.#version)
      this.refreshClockLimit(schedulerAccess)
      this.refreshDeadline(schedulerAccess)
      const triggers = this.automaticTransitions(
        { ...this.#state, grants: new Map() },
        this.#state,
        new Map(),
        this.tagCounts(),
      ).activations
      this.session.dispatcher.committed()
      this.session.dispatcher.enqueue([], () => {
        for (const start of triggers) this.session.dispatcher.observe(start)
      })
    })
  }
  deactivate(): Result<void> {
    return this.command(() => {
      if (!this.#executing) return
      const grants = new Map(this.#state.grants)
      for (const [id, grant] of grants) if (grant.pendingRemoval) grants.delete(id)
      const next = this.stage({
        ...this.#state,
        grants,
        effects: new Map(),
        activations: new Map(),
      })
      this.anchorClock()
      this.#executing = false
      this.refreshClockLimit(schedulerAccess)
      this.#manualCues.clear()
      this.#heldInputs.clear()
      this.#inputEpochs.clear()
      this.#triggerEpochs.clear()
      this.install(next, [], undefined, true)
      const timers = [...this.#timers.values()]
      this.#timers.clear()
      this.#timerDeadlines = new Deadlines<number>()
      for (const timer of timers)
        if (timer.onSourceDisposed) this.session.dispatcher.observe(timer.onSourceDisposed)
      this.renewChannels()
      this.refreshDeadline(schedulerAccess)
    })
  }
  resetForPool(
    attributeSets: readonly string[] = [],
    options: SystemOptions = {},
  ): Result<AbilitySystem> {
    return this.command(() => {
      const fresh = this.session.createSystem(attributeSets, this.timeOrder, {
        ...options,
        deferredStart: true,
      })
      if (fresh.status !== 'Succeeded') fail(fresh.failures[0]!.code)
      this.close('Disposed')
      return fresh.value
    })
  }
  setPaused(paused: boolean): Result<void> {
    return this.command(() => {
      if (typeof paused !== 'boolean') fail('InvalidBoolean')
      if (paused !== this.#paused) {
        this.anchorClock()
        this.#paused = paused
        this.refreshClockLimit(schedulerAccess)
        this.refreshDeadline(schedulerAccess)
        this.install(this.#state)
      }
    })
  }
  /** Scheduler-only internal entry points; not exported as standalone API. */
  timedSnapshot(access: symbol, target: number): readonly Effect[] {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    return this.#effectDeadlines
      .due((t) => reached(target, t))
      .sort((a, b) => a - b)
      .map((id) => this.#state.effects.get(id)!)
  }
  localTimeAt(access: symbol, world: number) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    if (this.#paused || !this.#executing || this.#status !== 'Alive') return this.#localAnchor
    const elapsed = (world - this.#worldAnchor) / 1e6
    return finite(this.#localAnchor + elapsed * this.#timeScale)
  }
  refreshDeadline(access: symbol) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    const due =
      this.#executing && !this.paused && this.#status === 'Alive'
        ? Math.min(this.#effectDeadlines.first, this.#timerDeadlines.first)
        : Infinity
    this.session.scheduleOwner(
      access,
      this,
      due === Infinity ? due : this.#worldAnchor / 1e6 + (due - this.#localAnchor) / this.#timeScale,
    )
  }
  refreshClockLimit(access: symbol) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    const limit =
      this.paused || !this.executing
        ? Infinity
        : this.#worldAnchor / 1e6 + (Number.MAX_VALUE - this.#localAnchor) / this.#timeScale
    this.session.scheduleClockLimit(access, this, limit)
  }
  private anchorClock() {
    this.#version = this.commitVersion
    this.#stepAnchor = this.session.advanceCount
    this.#localAnchor = this.time
    this.#worldAnchor = this.session.run.tick
  }
  setTimeScale(scale: number): Result<void> {
    return this.command(() => {
      if (finite(scale) <= 0) fail('InvalidTimeScale')
      this.anchorClock()
      this.#timeScale = scale
      this.#version = checkedIncrement(this.#version)
      this.refreshClockLimit(schedulerAccess)
      this.refreshDeadline(schedulerAccess)
      this.session.dispatcher.committed()
    })
  }
  advanceEffects(access: symbol, candidates: readonly Effect[], target: number) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    for (const original of candidates) {
      if (this.#status !== 'Alive' || this.session.status !== 'Alive') return
      let e = this.#state.effects.get(original.handle.id)
      while (
        e &&
        e.revision === original.revision &&
        this.#status === 'Alive' &&
        this.session.status === 'Alive'
      ) {
        const transition = nextTimed(e, target)
        if (!transition) break
        const updated = timedStep(e, transition)
        if (transition.kind === 'Expire') {
          const effects = new Map(this.#state.effects)
          if (updated) effects.set(e.handle.id, updated)
          else effects.delete(e.handle.id)
          this.install(
            this.stageEffectEnd({ ...this.#state, effects }, e),
            updated
              ? []
              : [
                  {
                    tag: 'EffectRemoved',
                    payload: { effectHandle: e.handle, reason: 'Expired' },
                  },
                ],
          )
        } else {
          const effects = new PeriodicEffectMap(this.#state.effects, updated!)
          const before = this.#state.attributes
          // timedStep changed only nextPeriod. The same persistent modifiers
          // and tag counts apply until a callback commits a gameplay mutation.
          this.reuseClockInputs(effects)
          try {
            const execution = this.executeDraft({ ...this.#state, effects }, e, e.nextPeriod)
            const notices: { tag: string; payload: unknown }[] = [
              {
                tag: 'Executed',
                payload: this.report(
                  e,
                  before,
                  execution.state.attributes,
                  transition.due,
                  e.nextPeriod,
                  execution,
                ),
              },
              ...execution.events.map((payload) => ({
                tag: 'QueuedEvent',
                payload,
              })),
            ]
            if (e.definition.data.cue) notices.push({ tag: 'CueExecution', payload: this.cueState(e) })
            this.install(execution.state, notices)
          } catch (error) {
            if (!(error instanceof CommandError) || !error.rejected) throw error
            this.install({ ...this.#state, effects }, [
              {
                tag: 'ExecutionRejected',
                payload: {
                  effectHandle: e.handle,
                  sequence: e.nextPeriod,
                  reason: error.code,
                },
              },
            ])
          }
        }
        this.session.dispatcher.flush()
        e = this.#state.effects.get(original.handle.id)
      }
      if (e?.inhibited && e.period !== null) {
        const effects = new Map(this.#state.effects)
        effects.set(e.handle.id, {
          ...e,
          nextPeriod: this.periodAfter(e, target),
        })
        this.#state = { ...this.#state, effects }
      }
    }
  }
  getSetContents(handle: Handle<'Set'>) {
    return this.command(() => {
      checkHandle(handle, this.id, 'Set', this.#handles.Set, this.#owner)
      const set = this.#state.sets.get(handle.id) ?? reject('RemovedSet')
      const effects = [...this.#state.effects.values()]
        .filter((e) => e.contributions.some((c) => set.contributions.includes(c)))
        .map((e) => e.handle)
      return {
        ...set,
        attributeSets: this.session.definitions.set(set.definition).data.attributes,
        effects,
      }
    })
  }
  applySet(id: string, options: CastOptions & GrantOptions = {}): Result<Handle<'Set'>> {
    return this.command(() => {
      const definition = this.session.definitions.set(id)
      let state = this.#state,
        allocation = this.stateSequence(state)
      const allocate: Allocate = (kind) =>
        makeHandle(
          this.#owner,
          this.id,
          (allocation = checkedIncrement(Math.max(allocation, this.stateSequence(state)))),
          kind,
        )
      const handle = allocate('Set')
      const attributes = definition.data.attributes.flatMap((id) => {
        const d = this.session.definitions.get('AttributeSet', id)
        if (d.kind !== 'AttributeSet') fail('InvalidDefinition')
        return d.data.attributes
      })
      const model = new AttributeModel([...this.#state.model.definitions, ...attributes])
      state = this.stage({ ...this.#state, model })
      const tags = new Map(state.tags),
        grants = new Map(state.grants)
      const ownedTags: Handle<'Tag'>[] = [],
        abilities: Handle<'Ability'>[] = [],
        contributions: Handle<'Contribution'>[] = []
      for (const value of definition.data.tags) {
        const token = allocate('Tag')
        ownedTags.push(token)
        tags.set(token.id, { handle: token, tag: value })
      }
      for (const entry of definition.data.abilities) {
        const ability = this.session.definitions.ability(entry.definition)
        for (const c of ability.data.costs)
          if (!state.attributes[c.attribute]) fail('MissingAttribute', c.attribute)
        const token = allocate('Ability')
        abilities.push(token)
        grants.set(token.id, {
          handle: token,
          definition: ability,
          level: entry.level,
          ...this.grantOptions({
            ...options,
            inputTag: options.inputTag ?? entry.inputTag,
          }),
          pendingRemoval: false,
          scope: new Scope(),
          removal: entry.removal,
        })
      }
      state = this.stage({ ...state, tags, grants })
      const notices: { tag: string; payload: unknown }[] = []
      for (const entry of definition.data.effects) {
        const result = this.applyDraft(
          state,
          entry.definition,
          {
            source: this,
            level: entry.level,
            combat: {
              ...options.combat,
              sourceObject: options.sourceObject ?? options.combat?.sourceObject,
            },
            setByCaller: {
              ...entry.setByCaller,
              ...callerValues(options.setByCaller, this.session.definitions.tags),
            },
          },
          allocate,
        )
        state = result.state
        notices.push(...result.notices)
        if (result.value.kind === 'Added' || result.value.kind === 'Stacked')
          contributions.push(result.value.contributionHandle)
      }
      const sets = new Map(state.sets)
      sets.set(handle.id, {
        definition: id,
        handle,
        phase: 'Applied',
        attributes: attributes.map((a) => a.id),
        tags: ownedTags,
        abilities,
        contributions,
      })
      this.install({ ...state, sets }, notices)
      return handle
    })
  }
  removeSet(handle: Handle<'Set'>): Result<{ phase: 'Removed' | 'Pending'; changed: boolean }> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Set', this.#handles.Set, this.#owner)
      const set = this.#state.sets.get(handle.id)
      if (!set) return { phase: 'Removed', changed: false }
      if (set.phase === 'Removing') return { phase: 'Pending', changed: false }
      const remaining = this.#state.model.definitions.filter((a) => !set.attributes.includes(a.id))
      if (remaining.some((a) => a.maximumAttribute && set.attributes.includes(a.maximumAttribute)))
        reject('AttributeSetInUse')
      const effects = new Map(this.#state.effects),
        tags = new Map(this.#state.tags),
        grants = new Map(this.#state.grants),
        activations = new Map(this.#state.activations),
        affectedEffects = new Set<number>()
      for (const token of [...set.contributions].reverse()) {
        const effect = [...effects.values()].find((e) => e.contributions.includes(token))
        if (!effect) continue
        affectedEffects.add(effect.handle.id)
        const contributions = effect.contributions.filter((h) => h !== token)
        if (contributions.length)
          effects.set(effect.handle.id, retainContributions(effect, contributions))
        else effects.delete(effect.handle.id)
      }
      for (const token of [...set.tags].reverse()) tags.delete(token.id)
      for (const token of [...set.abilities].reverse()) {
        const g = grants.get(token.id)
        if (!g) continue
        const active = [...activations.values()].filter((a) => a.active && a.grant === token)
        if (g.removal === 'RemoveOnEnd' && active.length)
          grants.set(token.id, { ...g, pendingRemoval: true })
        else {
          grants.delete(token.id)
          for (const a of active) activations.delete(a.handle.id)
        }
      }
      let state = this.stage({
        ...this.#state,
        effects,
        tags,
        grants,
        activations,
      })
      const pending = [...state.grants.values()].filter(
        (g) =>
          g.pendingRemoval &&
          (set.abilities.includes(g.handle) ||
            (g.effectOwner !== undefined && affectedEffects.has(g.effectOwner))),
      )
      const sets = new Map(state.sets)
      if (pending.length)
        sets.set(handle.id, {
          ...set,
          phase: 'Removing',
          abilities: pending.map((g) => g.handle),
          tags: [],
          contributions: [],
        })
      else {
        sets.delete(handle.id)
        state = this.stage({ ...state, model: new AttributeModel(remaining) })
      }
      this.install(
        { ...state, sets },
        [...this.#state.effects.values()]
          .filter((e) => !state.effects.has(e.handle.id))
          .map((e) => ({
            tag: 'EffectRemoved',
            payload: { effectHandle: e.handle, reason: 'SetRemoved' },
          })),
      )
      return { phase: pending.length ? 'Pending' : 'Removed', changed: true }
    })
  }
  private finalizeSets(state: State): State {
    let next = state
    for (const set of state.sets.values())
      if (
        set.phase === 'Removing' &&
        ![...next.activations.values()].some((a) => a.active && set.abilities.includes(a.grant))
      ) {
        const sets = new Map(next.sets),
          grants = new Map(next.grants)
        sets.delete(set.handle.id)
        for (const h of set.abilities) if (grants.get(h.id)?.pendingRemoval) grants.delete(h.id)
        try {
          next = this.stage({
            ...next,
            sets,
            grants,
            model: new AttributeModel(
              next.model.definitions.filter((a) => !set.attributes.includes(a.id)),
            ),
          })
        } catch (error) {
          this.session.fault(failure(error))
          throw error
        }
      }
    return next
  }
  private grantOptions(options: GrantOptions) {
    const cooldownScale = finite(options.cooldownScale ?? 1)
    if (cooldownScale <= 0) fail('InvalidTiming')
    return {
      cooldownScale,
      sourceObject: options.sourceObject,
      inputTag: options.inputTag === undefined ? undefined : this.#tag(options.inputTag),
    }
  }
  findAbilities(query: { definition?: string; tag?: string } = {}) {
    return this.command(() => this.readGrants(query))
  }
  cancelAbilities(query: { definition?: string; tag?: string }) {
    return this.command(() => {
      const grants = this.findAbilities(query)
      if (grants.status !== 'Succeeded') fail(grants.failures[0]!.code)
      const selected = [...this.#state.activations.values()].filter((a) =>
        grants.value.includes(a.grant),
      )
      if (selected.some((a) => !this.cancelAllowed(a, 'Explicit'))) reject('NotCancelable')
      let count = 0
      for (const a of selected) if (this.endNow(a.handle, 'Cancelled')) count++
      return count
    })
  }
  /** Give this actor an ability by its definition id and get the handle that activates or
   * revokes it. Granting twice makes two independent grants, so check readGrants first. */
  grant(id: string, level = 1, options: GrantOptions = {}): Result<Handle<'Ability'>> {
    return this.command(() => {
      const definition = this.session.definitions.ability(id)
      integer(level, 1)
      for (const c of definition.data.costs)
        if (!this.#state.attributes[c.attribute]) fail('MissingAttribute', c.attribute)
      const handle = this.next('Ability')
      const grants = new Map(this.#state.grants)
      grants.set(handle.id, {
        handle,
        definition,
        level,
        ...this.grantOptions(options),
        pendingRemoval: false,
        scope: new Scope(),
      })
      this.remember(handle)
      this.install({ ...this.#state, grants })
      return handle
    })
  }
  private requirement(
    ref: import('./definitions.js').ExtensionReference,
    definition: AbilityDefinition,
    level: number,
    target: AbilitySystem | undefined,
    reason: string,
  ): boolean {
    const registration = this.session.calculations.requirements[ref.id]
    if (!registration) fail('UnknownExtension', ref.id)
    if (
      registration.requiresTarget &&
      (!target || target.status !== 'Alive' || target.session !== this.session)
    )
      return false
    return this.session.calculate(() => {
      const result = registration.evaluate(
        freeze({
          ownerId: this.id,
          targetId: target?.id,
          attributes: this.#state.attributes,
          targetAttributes: target?.status === 'Alive' ? target.#state.attributes : undefined,
          tags: Object.fromEntries(this.tagCounts()),
          targetTags: target?.status === 'Alive' ? Object.fromEntries(target.tagCounts()) : undefined,
          abilityId: definition.id,
          level,
          reason,
          stacks: Object.fromEntries(this.#state.stacks),
          targetStacks:
            target?.status === 'Alive' ? Object.fromEntries(target.#state.stacks) : undefined,
          parameters: ref.parameters,
        }),
      )
      if (typeof result !== 'boolean') fail('InvalidRequirementResult', ref.id)
      return result
    })
  }
  private cancelAllowed(activation: Activation, reason: string): boolean {
    const policy = activation.definition.data.canCancel
    return typeof policy === 'boolean'
      ? policy
      : this.requirement(policy, activation.definition, activation.level, activation.target, reason)
  }
  private activationPlan(
    grant: Grant,
    target?: AbilitySystem,
    options: CastOptions = {},
  ): {
    failures: Failure[]
    replacements: readonly Activation[]
    payment?: ResourcePlan
    notEvaluated: readonly string[]
  } {
    const d = grant.definition.data,
      failures: Failure[] = [],
      tags = this.tagCounts(),
      active = [...this.#state.activations.values()].filter((a) => a.active)
    const mappings = mappedRelationships(grant.definition, this.tagRelationships)
    if (
      [...this.#state.effects.values()].some(
        (e) => !e.inhibited && abilityMatches(grant.definition, e.definition.data.blockAbilities),
      )
    )
      failures.push({ code: 'BlockedByEffect' })
    if (!this.#executing) failures.push({ code: 'ExecutionInactive' })
    if (grant.pendingRemoval) failures.push({ code: 'PendingRemoval' })
    if (
      !evaluateQuery(d.requirements, (t) => (tags.get(t) ?? 0) > 0) ||
      mappings.some((r) => !evaluateQuery(r.requirements, (t) => (tags.get(t) ?? 0) > 0))
    )
      failures.push({ code: 'OwnerRequirements' })
    const replacements: Activation[] = [],
      notEvaluated: string[] = []
    for (const current of active) {
      const selfRestart = current.grant === grant.handle && d.concurrency === 'Restart'
      if (current.grant === grant.handle && d.concurrency === 'RejectWhileActive')
        failures.push({
          code: 'AlreadyActive',
          path: String(current.handle.id),
        })
      if (
        !selfRestart &&
        d.group !== 'Independent' &&
        current.definition.data.group === 'ExclusiveBlocking'
      )
        failures.push({
          code: 'BlockedByGroup',
          path: String(current.handle.id),
        })
      const blocks = [
        current.definition.data.blockQuery,
        ...mappedRelationships(current.definition, this.tagRelationships).map((r) => r.blockQuery),
      ]
      if (!selfRestart && blocks.some((q) => abilityMatches(grant.definition, q)))
        failures.push({
          code: 'BlockedByAbility',
          path: String(current.handle.id),
        })
      const replace =
        d.group !== 'Independent' && current.definition.data.group === 'ExclusiveReplaceable'
      const cancel = [d.cancelQuery, ...mappings.map((r) => r.cancelQuery)].some((q) =>
        abilityMatches(current.definition, q),
      )
      if (selfRestart || replace || cancel) {
        if (!this.cancelAllowed(current, selfRestart ? 'Restart' : replace ? 'Replaced' : 'CancelQuery'))
          failures.push({
            code: 'NotCancelable',
            path: String(current.handle.id),
          })
        else replacements.push(current)
      }
    }
    if (target && (target.status !== 'Alive' || target.session !== this.session))
      failures.push({ code: 'InvalidTarget' })
    else if (!target && d.requiresTarget) failures.push({ code: 'MissingTarget' })
    else if (!this.session.checkBodies(grant.definition.id, this.id, target?.id))
      failures.push({ code: 'MissingBody' })
    else if (target && !evaluateQuery(d.targetRequirements, (t) => (target.tagCounts().get(t) ?? 0) > 0))
      failures.push({ code: 'TargetRequirements' })
    let payment: ResourcePlan | undefined
    try {
      const plan = this.spendPlan(grant.definition, grant.level, grant.handle, target, options)
      payment = plan
      for (const [attribute, amount] of Object.entries(plan.base)) {
        const value = this.#state.attributes[attribute]
        if (!value) {
          failures.push({ code: 'MissingAttribute', path: attribute })
          continue
        }
        if (value.base - amount < Math.max(0, value.min ?? 0) || value.current < amount)
          failures.push({ code: 'InsufficientResource', path: attribute })
      }
      if (plan.contributions.length || plan.expectedCurrent)
        this.debitResources(this.#state, plan, false)
    } catch (error) {
      if (error instanceof CommandError && error.rejected) failures.push(failure(error))
      else throw error
    }
    if (
      d.cooldown &&
      this.session.definitions.effect(d.cooldown).data.grantedTags.some((t) => (tags.get(t) ?? 0) > 0)
    )
      failures.push({ code: 'Cooldown' })
    const targetValid = !!target && target.status === 'Alive' && target.session === this.session
    if ((target && !targetValid) || (!target && d.requiresTarget))
      notEvaluated.push('TargetRequirements')
    for (const ref of d.customRequirements) {
      if (this.session.calculations.requirements[ref.id]!.requiresTarget && !targetValid) {
        notEvaluated.push(ref.id)
        if (!d.requiresTarget && !target) failures.push({ code: 'MissingTarget', path: ref.id })
        continue
      }
      if (!this.requirement(ref, grant.definition, grant.level, target, 'Activate'))
        failures.push({ code: 'RequirementRejected', path: ref.id })
    }
    return { failures, replacements, notEvaluated, payment }
  }
  private spendPlan(
    definition: AbilityDefinition,
    level: number,
    ability: Handle<'Ability'>,
    target: AbilitySystem | undefined,
    options: CastOptions,
    payment?: string,
  ): ResourcePlan {
    const requested = this.costs(definition.data.costs, payment),
      ref = definition.data.spendPolicy
    if (!ref) return resourcePlan(Object.fromEntries(requested))
    if (target && (target.status !== 'Alive' || target.session !== this.session)) reject('InvalidTarget')
    const grant = this.#state.grants.get(ability.id)
    const combat = combatContext({
      ...options.combat,
      activationId: undefined,
      abilityId: ability.id,
      abilityDefinition: definition.id,
      sourceId: this.id,
      targetId: target?.id,
      sourceObject: grant?.sourceObject ?? options.combat?.sourceObject,
    })
    const raw = this.session.calculate(() =>
      this.session.calculations.spending[ref.id]!.plan(
        freeze({
          attributes: this.#state.attributes,
          resources: this.resourceView(),
          ability,
          ownerId: this.id,
          targetId: target?.id,
          targetAttributes: target ? target.#state.attributes : undefined,
          setByCaller: callerValues(options.setByCaller, this.session.definitions.tags),
          combat,
          requested: Object.fromEntries(requested),
          level,
          parameters: ref.parameters,
        }),
      ),
    )
    return resourcePlan(raw)
  }
  private costs(values: AbilityDefinition['data']['costs'], payment?: string): Map<string, number> {
    const selected = payment && values.some((v) => v.payment === payment) ? payment : undefined
    const costs = new Map<string, number>()
    for (const c of values)
      if (c.payment === selected)
        costs.set(c.attribute, finite((costs.get(c.attribute) ?? 0) + c.amount))
    return costs
  }
  /** Read the same checks and spend policy as activation without consuming an
   * operation number. A quote is never a reservation. */
  readActivation(handle: Handle<'Ability'>, target?: AbilitySystem, options: CastOptions = {}) {
    this.alive()
    checkHandle(handle, this.id, 'Ability', this.#handles.Ability, this.#owner)
    const grant = this.#state.grants.get(handle.id)
    if (!grant) reject('RemovedAbility')
    const { failures, notEvaluated, payment } = this.activationPlan(grant, target, options)
    return freeze({ allowed: failures.length === 0, failures, notEvaluated, payment })
  }
  /** Check whether tryActivate would succeed, without starting the ability or spending
   * anything. */
  canActivate(
    handle: Handle<'Ability'>,
    target?: AbilitySystem,
    options: CastOptions = {},
  ): Result<{
    allowed: boolean
    failures: readonly Failure[]
    notEvaluated: readonly string[]
  }> {
    const result = this.command(() => {
      checkHandle(handle, this.id, 'Ability', this.#handles.Ability, this.#owner)
      const grant = this.#state.grants.get(handle.id)
      if (!grant) reject('RemovedAbility')
      const { failures, notEvaluated } = this.activationPlan(grant, target, options)
      return { allowed: failures.length === 0, failures, notEvaluated }
    })
    return result.status === 'Succeeded'
      ? freeze({ ...result, notEvaluated: result.value.notEvaluated })
      : result
  }
  /** Start a granted ability now. The result is `Rejected`, not an error, when a cost,
   * cooldown, tag or target requirement is not met. */
  tryActivate(
    handle: Handle<'Ability'>,
    target?: AbilitySystem,
    options: CastOptions = {},
  ): Result<Handle<'Activation'>> {
    return this.command(() => this.activateNow(handle, target, undefined, undefined, options))
  }
  private activateNow(
    handle: Handle<'Ability'>,
    target?: AbilitySystem,
    trigger?: TriggerOrigin,
    triggerEvent?: GameplayEvent,
    options: CastOptions = { combat: triggerEvent?.combat },
  ): Handle<'Activation'> {
    checkHandle(handle, this.id, 'Ability', this.#handles.Ability, this.#owner)
    const grant = this.#state.grants.get(handle.id)
    if (!grant) reject('RemovedAbility')
    const { failures, replacements, notEvaluated } = this.activationPlan(grant, target, options)
    if (failures.length) throw new ActivationRejection(failures, notEvaluated)
    const activation = this.next('Activation'),
      state: Activation = {
        handle: activation,
        grant: handle,
        cooldownScale: grant.cooldownScale,
        setByCaller: callerValues(options.setByCaller, this.session.definitions.tags),
        combat: combatContext({
          ...options.combat,
          sourceObject: grant.sourceObject ?? options.combat?.sourceObject,
          sourceId: this.id,
          targetId: target?.id,
          abilityId: handle.id,
          abilityDefinition: grant.definition.id,
          activationId: activation.id,
        }),
        definition: grant.definition,
        level: grant.level,
        target,
        scope: new Scope(),
        active: true,
        trigger,
        triggerEvent,
      }
    const activations = new Map(this.#state.activations),
      grants = new Map(this.#state.grants)
    for (const old of replacements) activations.delete(old.handle.id)
    for (const g of grants.values())
      if (g.pendingRemoval && ![...activations.values()].some((a) => a.active && a.grant === g.handle))
        grants.delete(g.handle.id)
    activations.set(activation.id, state)
    const next = this.stage({ ...this.#state, grants, activations })
    if (!next.grants.has(handle.id)) reject('RemovedAbility')
    this.install(
      next,
      [
        ...replacements.map((old) => ({
          tag: 'Ended',
          payload: {
            activation: old.handle,
            reason: 'Cancelled',
            cause: old.grant === handle ? 'Restart' : 'Replaced',
          },
        })),
        { tag: 'Activated', payload: { activation, trigger } },
      ],
      () => this.enterActivation(activation),
    )
    return activation
  }
  private enterActivation(handle: Handle<'Activation'>) {
    const state = this.#state.activations.get(handle.id)
    if (!state?.active || this.#status !== 'Alive') return
    const origin = state.trigger
    if (
      origin?.kind === 'OwnedTagPresent' &&
      (!(this.tagCounts().get(origin.tag!) ?? 0) ||
        this.#triggerEpochs.get(`${state.grant.id}:${origin.index}`) !== origin.epoch)
    ) {
      this.cancelAutomatically(handle, 'OwnedTagLost')
      return
    }
    if (
      origin?.kind === 'WhileInputActive' &&
      (!this.#heldInputs.has(origin.inputTag!) ||
        this.#inputEpochs.get(origin.inputTag!) !== origin.epoch)
    ) {
      this.cancelAutomatically(handle, 'InputReleased')
      return
    }
    try {
      this.session.implementation(state.definition.data.implementation)(this.context(state))
    } catch (error) {
      this.endNow(handle, 'Failed', true)
      throw error
    }
  }
  setAbilityLevel(handle: Handle<'Ability'>, level: number): Result<void> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Ability', this.#handles.Ability, this.#owner)
      integer(level, 1)
      const g = this.#state.grants.get(handle.id)
      if (!g) reject('RemovedAbility')
      if (g.level === level) return
      const grants = new Map(this.#state.grants)
      grants.set(handle.id, { ...g, level })
      this.install({ ...this.#state, grants })
    })
  }
  getAbilityState(handle: Handle<'Activation'> | Handle<'Ability'>): Result<AbilityState> {
    return this.command(() => {
      const owner = this.stateOwner(handle)
      return owner.state ?? Object.freeze({})
    })
  }
  setAbilityState(handle: Handle<'Activation'> | Handle<'Ability'>, value: AbilityState): Result<void> {
    return this.command(() => {
      const owner = this.stateOwner(handle)
      validateParameters(record(value))
      const state = freeze(structuredClone(value))
      if ('grant' in owner) {
        const activations = new Map(this.#state.activations).set(handle.id, {
          ...owner,
          state,
        })
        this.install({ ...this.#state, activations })
      } else {
        const grants = new Map(this.#state.grants).set(handle.id, {
          ...owner,
          state,
        })
        this.install({ ...this.#state, grants })
      }
    })
  }
  private stateOwner(handle: Handle<'Activation'> | Handle<'Ability'>) {
    if (handle.kind === 'Activation') return this.requireActivation(handle)
    checkHandle(handle, this.id, 'Ability', this.#handles.Ability, this.#owner)
    return this.#state.grants.get(handle.id) ?? reject('RemovedAbility')
  }
  private context(a: Activation): AbilityContext {
    const handle = a.handle,
      level = a.level,
      parameters = a.definition.data.parameters,
      trigger = a.trigger,
      triggerEvent = a.triggerEvent,
      actionId = triggerEvent?.actionId ?? `${this.id}:activation:${handle.id}`
    return freeze({
      actionId,
      caller: a.setByCaller ?? {},
      cancel: () => this.cancel(handle),
      suspend: (cursor: number) =>
        this.command(() => {
          this.requireActivation(handle)
          for (const w of this.#waits.keys()) if (w.activation === handle.id) fail('AlreadyWaiting')
          this.bindWait(
            { activation: handle.id, cursor: integer(cursor), completed: [], timers: [] },
            false,
          )
        }),
      waitAt: (cursor: number) =>
        this.command(() => {
          const a = this.requireActivation(handle)
          for (const w of this.#waits.keys())
            if (
              w.activation === handle.id &&
              (w.cursor === cursor ||
                !this.session.continuation(a.definition.data.implementation).validatePending)
            )
              fail('AlreadyWaiting')
          return this.bindWait(
            { activation: handle.id, cursor: integer(cursor), completed: [], timers: [] },
            false,
            true,
          )
        }),
      pendingWaits: () =>
        this.command(() => {
          this.requireActivation(handle)
          const cursors: number[] = []
          for (const w of this.#waits.keys()) if (w.activation === handle.id) cursors.push(w.cursor)
          return Object.freeze(cursors)
        }),
      cancelWait: (cursor: number) =>
        this.command(() => {
          this.requireActivation(handle)
          for (const [w, task] of this.#waits)
            if (w.activation === handle.id && w.cursor === cursor && task) return task.cancel()
          fail('InvalidContinuation')
        }),
      combat: a.combat!,
      emitCue: (cueTag: string, payload: CuePayload = {}) =>
        this.command(() => {
          this.requireActivation(handle)
          const r = this.emitCue(cueTag, {
            ...payload,
            combat: { ...a.combat, ...payload.combat },
          })
          if (r.status !== 'Succeeded') fail(r.failures[0]!.code)
        }),
      ability: a.grant,
      getState: (owner: 'Grant' | 'Cast') =>
        this.command(() => {
          this.requireActivation(handle)
          return this.stateOwner(owner === 'Grant' ? a.grant : handle).state ?? {}
        }),
      setState: (owner: 'Grant' | 'Cast', state: AbilityState) =>
        this.command(() => {
          this.requireActivation(handle)
          const r = this.setAbilityState(owner === 'Grant' ? a.grant : handle, state)
          if (r.status !== 'Succeeded') fail(r.failures[0]!.code)
        }),
      own: (cleanup: () => void) =>
        this.command(() => {
          const r = this.requireActivation(handle).scope.own(cleanup)
          if (r.status !== 'Succeeded') fail(r.failures[0]!.code)
          return r.value
        }),
      waitEffectEnd: (source: AbilitySystem, effect: Handle<'Effect'>) =>
        this.startTask(handle, new WaitEffectEndTask(source, effect)),
      startTask: <T>(task: AbilityTask<T>) => this.startTask(handle, task),
      waitDelay: (seconds: number, completed?: () => void) =>
        this.command(() => {
          const task = new WaitDelayTask(this, seconds)
          if (completed)
            task.onTerminal((t) => {
              if (t.state === 'Completed' && this.#state.activations.get(handle.id)?.active) completed()
            })
          const r = this.startTask(handle, task)
          if (r.status !== 'Succeeded') fail(r.failures[0]!.code)
          return task
        }),
      waitTag: (value: string, present = true) =>
        this.command(() => {
          this.#tag(value)
          const task = new WaitTagTask(this, value, present)
          const r = this.startTask(handle, task)
          if (r.status !== 'Succeeded') fail(r.failures[0]!.code)
          return task
        }),
      waitAttribute: (attribute: string, comparison: 'AtOrBelow' | 'AtOrAbove', threshold: number) =>
        this.command(() => {
          const task = new WaitAttributeTask(this, attribute, comparison, threshold)
          const r = this.startTask(handle, task)
          if (r.status !== 'Succeeded') fail(r.failures[0]!.code)
          return task
        }),
      waitInput: (value: string, transition: 'Started' | 'Released' | 'Cancelled') =>
        this.command(() => {
          this.#tag(value)
          const task = new WaitInputTask(this.inputs, value, transition)
          const r = this.startTask(handle, task)
          if (r.status !== 'Succeeded') fail(r.failures[0]!.code)
          return task
        }),
      compensate: (commitKey: string, key: string, policy?: unknown) =>
        this.compensate(handle, commitKey, key, policy),
      ownerId: this.id,
      hasCommitments:
        a.definition.data.costs.length > 0 ||
        a.definition.data.cooldown !== undefined ||
        a.definition.data.spendPolicy !== undefined,
      selectArea: (center: 'owner' | 'target', query: AreaQuery) =>
        this.command(() => {
          const active = this.requireActivation(handle)
          return this.session.selectArea(
            this,
            center === 'owner' ? this : (active.target ?? reject('MissingTarget')),
            query,
          )
        }),
      isTargetValid: (id: number) =>
        this.command(() => {
          this.requireActivation(handle)
          integer(id, 1)
          const target = this.session.resolveSystem(id)
          return (
            !!target &&
            (a.target !== target ||
              evaluateQuery(
                a.definition.data.targetRequirements,
                (t) => (target.tagCounts().get(t) ?? 0) > 0,
              ))
          )
        }),
      readAttribute: (id: string) =>
        this.command(() => {
          this.requireActivation(handle)
          tag(id)
          const value = this.#state.attributes[id]
          if (!value) fail('MissingAttribute', id)
          return value
        }),
      applyTo: (targetId: number, id: string, options: Omit<ApplyOptions, 'source'> = {}) =>
        this.command(() => {
          this.requireActivation(handle)
          integer(targetId, 1)
          const target = this.session.resolveSystem(targetId)
          if (!target) reject('InvalidTarget')
          const result = target.apply(id, {
            ...options,
            source: this,
            combat: {
              ...a.combat,
              targetId,
              hit: a.combat?.hit?.targetId === targetId ? a.combat.hit : undefined,
              ...options.combat,
            },
            level: options.level ?? level,
            actionId: options.actionId ?? actionId,
            parentExecutionId: options.parentExecutionId ?? triggerEvent?.executionId,
          })
          if (result.status !== 'Succeeded')
            throw new CommandError(
              result.failures[0]!.code,
              result.failures[0]!.path,
              result.status === 'Rejected',
            )
          return result.value
        }),
      trigger: trigger,
      triggerEvent: triggerEvent,
      activation: handle,
      level: level,
      parameters: parameters,
      commit: (key: string, parts?: readonly ('Cost' | 'Cooldown')[]) => this.commit(handle, key, parts),
      apply: (id: string, options: Omit<ApplyOptions, 'source'> = {}) =>
        this.command(() => {
          this.requireActivation(handle)
          const result = (this.requireActivation(handle).target ?? this).apply(id, {
            ...options,
            source: this,
            combat: { ...a.combat, ...options.combat },
            actionId: options.actionId ?? actionId,
            parentExecutionId: options.parentExecutionId ?? triggerEvent?.executionId,
            level: options.level ?? level,
          })
          if (result.status !== 'Succeeded')
            throw new CommandError(
              result.failures[0]!.code,
              result.failures[0]!.path,
              result.status === 'Rejected',
            )
          return result.value
        }),
      end: () => this.end(handle),
      waitEvent: (
        source: EventSource<GameplayEvent>,
        eventTag: string,
        received: (event: GameplayEvent) => void,
        repeat = false,
      ) =>
        this.command(() => {
          this.requireActivation(handle)
          this.#tag(eventTag)
          const task = new WaitEventTask(
            source,
            eventTag,
            (event) => {
              if (this.#state.activations.get(handle.id)?.active) received(event)
            },
            repeat,
          )
          const r = this.startTask(handle, task)
          if (r.status !== 'Succeeded') fail(r.failures[0]!.code)
          return task
        }),
    })
  }
  startTask<T>(handle: Handle<'Activation'>, task: AbilityTask<T>): Result<AbilityTask<T>> {
    return this.command(() => {
      const a = this.requireActivation(handle)
      task.onTerminal((t) => {
        if (t.state === 'Failed' && this.#state.activations.get(handle.id)?.active)
          this.endNow(handle, 'Failed', true)
      })
      const started = task.start(a.scope, (error) =>
        this.session.dispatcher.report(new CommandError(error.code, error.path)),
      )
      if (started.status !== 'Succeeded') fail(started.failures[0]!.code)
      return task
    })
  }
  private bindWait(wait: SavedWait, restoring: boolean, inline = false): number | null {
    const a = this.#state.activations.get(wait.activation) ?? fail('InvalidContinuation')
    const registration = this.session.continuation(a.definition.data.implementation)
    const gate = this.session.calculate(() =>
      checkedGate(registration.gate(a.definition.data.parameters, wait.cursor)),
    )
    // The cursor alone is not sufficient: consecutive paid waits can have
    // identical timers and conditions but refer to different receipts.
    if (restoring && wait.payment !== gate.payment) fail('InvalidContinuation')
    if (gate.payment) {
      const paid = this.#state.receipts.get(wait.activation + ':' + gate.payment)
      if (!paid?.parts.includes('Cost')) fail('MissingReceipt')
      wait.payment = gate.payment
    }
    for (const condition of gate.conditions) if ('tag' in condition) this.#tag(condition.tag)
    let installing = restoring || inline
    let immediate: number | null = null
    const task = bindGate(
      this,
      gate,
      wait,
      restoring,
      (token, callback, cancel) => this.command(() => this.setTimer(token, callback, cancel)),
      (winner) => {
        if (installing) {
          immediate = winner
          return
        }
        const active = this.#state.activations.get(wait.activation)
        if (!active) return
        try {
          registration.resume(this.context(active), wait.cursor, winner)
        } catch (error) {
          this.endNow(active.handle, 'Failed', true)
          throw error
        }
      },
      () => this.#waits.delete(wait),
    )
    // A lifetime edge survives cold restore. Losing the other actor ends
    // the channel now, even if the gate is waiting for an unrelated input.
    if (a.target && a.target !== this) {
      const detach = must(
        a.target.observe((n) => {
          if (
            (n.tag === 'SystemDisposed' || n.tag === 'SystemDeactivated') &&
            this.#state.activations.has(wait.activation)
          )
            this.endNow(a.handle, 'Cancelled', true)
        }),
      )
      task.onTerminal(detach)
    }
    this.#waits.set(wait, task)
    const result = this.startTask(a.handle, task)
    installing = false
    if (result.status !== 'Succeeded') {
      this.#waits.delete(wait)
      fail(result.failures[0].code)
    }
    if (restoring && task.state !== 'Running') fail('InvalidContinuation')
    return immediate
  }
  private setTimer(token: TimerToken, callback: () => void, onSourceDisposed?: () => void) {
    const due = finite(token.due)
    if (due <= this.time) fail('TimeResolutionExceeded')
    const id = token.id || (this.#timerId = checkedIncrement(this.#timerId))
    if (id > this.#timerId || this.#timers.has(id)) fail('InvalidTimer')
    token.id = id
    this.#timers.set(id, { due, callback, onSourceDisposed })
    this.#timerDeadlines.set(id, due)
    this.refreshDeadline(schedulerAccess)
    return () => {
      this.#timers.delete(id)
      this.#timerDeadlines.set(id, Infinity)
      this.refreshDeadline(schedulerAccess)
    }
  }
  scheduleTask(delay: number, callback: () => void, onSourceDisposed?: () => void): Result<() => void> {
    return this.command(() => {
      if (finite(delay) <= 0) fail('InvalidDelay')
      if (typeof callback !== 'function') fail('InvalidCallback')
      return this.setTimer({ id: 0, index: 0, due: this.time + delay }, callback, onSourceDisposed)
    })
  }
  timerSnapshot(access: symbol, target: number) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    return this.#timerDeadlines.due((t) => reached(target, t)).sort((a, b) => a - b)
  }
  dueTimerCount(access: symbol, ids: readonly number[], target: number) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    return ids.filter((id) => {
      const timer = this.#timers.get(id)
      return timer && reached(target, timer.due)
    }).length
  }
  advanceTasks(access: symbol, ids: readonly number[]) {
    if (access !== schedulerAccess) fail('InvalidSchedulerAccess')
    for (const id of ids) {
      if (this.#status !== 'Alive') return
      const timer = this.#timers.get(id)
      if (timer && reached(this.time, timer.due)) {
        this.#timers.delete(id)
        this.#timerDeadlines.set(id, Infinity)
        this.session.dispatcher.observe(timer.callback)
        this.session.dispatcher.flush()
      }
    }
  }
  pressInput(value: string): Result<void> {
    return this.command(() => this.changeInput(value, 'Started'))
  }
  releaseInput(value: string): Result<void> {
    return this.command(() => this.changeInput(value, 'Released'))
  }
  cancelInput(value: string): Result<void> {
    return this.command(() => this.changeInput(value, 'Cancelled'))
  }
  clearInput(): Result<void> {
    return this.command(() => {
      for (const value of [...this.#heldInputs]) this.changeInput(value, 'Cancelled')
    })
  }
  private changeInput(value: string, transition: 'Started' | 'Released' | 'Cancelled') {
    this.#tag(value)
    if (transition === 'Started') {
      if (this.#heldInputs.has(value)) return
      this.#heldInputs.add(value)
    } else if (!this.#heldInputs.delete(value)) return
    const epoch = checkedIncrement(this.#inputEpochs.get(value) ?? 0)
    this.#inputEpochs.set(value, epoch)
    this.#version = checkedIncrement(this.#version)
    this.session.dispatcher.committed()
    const event = freeze({
      tag: `Event.Input.${transition}`,
      sourceId: this.id,
      payload: { inputTag: value },
    })
    if (transition === 'Started') {
      const grants = [...this.#state.grants.values()]
      for (const g of grants) {
        const index = g.definition.data.triggers.findIndex(
          (t) =>
            (t.kind === 'InputTriggered' || t.kind === 'WhileInputActive') &&
            matches(value, g.inputTag ?? t.tag),
        )
        if (index < 0) continue
        const trigger = g.definition.data.triggers[index]!
        if (trigger.kind === 'InputTriggered' || trigger.kind === 'WhileInputActive')
          this.triggerActivation(
            g,
            {
              kind: trigger.kind,
              index,
              tag: g.inputTag ?? trigger.tag,
              inputTag: value,
              epoch,
            },
            event,
          )
      }
    } else {
      const owned = [...this.#state.activations.values()].filter(
        (a) => a.active && a.trigger?.kind === 'WhileInputActive' && a.trigger.inputTag === value,
      )
      for (const a of owned)
        this.cancelAutomatically(
          a.handle,
          transition === 'Released' ? 'InputReleased' : 'InputCancelled',
        )
    }
    if (this.#status !== 'Alive') return
    this.inputs.publish({ tag: `Input.${transition}.${value}` })
    this.send(event)
  }
  private requireActivation(handle: Handle<'Activation'>): Activation {
    checkHandle(handle, this.id, 'Activation', this.#handles.Activation, this.#owner)
    const a = this.#state.activations.get(handle.id)
    if (!a?.active) reject('InvalidActivation')
    return a
  }
  commit(
    handle: Handle<'Activation'>,
    key: string,
    parts: readonly ('Cost' | 'Cooldown')[] = ['Cost', 'Cooldown'],
  ): Result<CommitReceipt> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Activation', this.#handles.Activation, this.#owner)
      tag(key)
      if (
        !parts.length ||
        parts.some((p) => p !== 'Cost' && p !== 'Cooldown') ||
        new Set(parts).size !== parts.length
      )
        fail('InvalidCommitParts')
      const receiptKey = `${handle.id}:${key}`,
        previous = this.#state.receipts.get(receiptKey),
        missing = parts.filter((p) => !previous?.parts.includes(p))
      if (!missing.length) return previous!
      const a = this.requireActivation(handle),
        data = a.definition.data,
        costs = previous ? [...previous.costs] : [],
        contributionCosts = previous ? [...previous.contributionCosts] : []
      const payment = missing.includes('Cost')
        ? this.debitResources(
            this.#state,
            this.spendPlan(a.definition, a.level, a.grant, a.target, a, key),
          )
        : undefined
      let next = payment?.state ?? this.#state,
        cooldownHandle = previous?.cooldown,
        cooldownContribution = previous?.cooldownContribution
      const notices: { tag: string; payload: unknown }[] = []
      if (missing.includes('Cooldown') && data.cooldown) {
        const tags = this.tagCounts(),
          definition = this.session.definitions.effect(data.cooldown)
        if (definition.data.grantedTags.some((t) => (tags.get(t) ?? 0) > 0)) reject('Cooldown')
        if (definition.data.period !== undefined) fail('InvalidCooldown')
        const applied = this.applyDraft(
          next,
          data.cooldown,
          {
            source: this,
            level: a.level,
            durationScale: a.cooldownScale,
            actionId: a.triggerEvent?.actionId ?? `${this.id}:activation:${handle.id}`,
            parentExecutionId: a.triggerEvent?.executionId,
            setByCaller: a.setByCaller,
            combat: { ...a.combat, targetId: this.id, hit: undefined },
          },
          this.allocator(next),
        )
        if (applied.value.kind === 'Executed') fail('InvalidCooldown')
        next = applied.state
        notices.push(...applied.notices)
        cooldownHandle = applied.value.effectHandle
        cooldownContribution =
          applied.value.kind === 'Added' || applied.value.kind === 'Stacked'
            ? applied.value.contributionHandle
            : undefined
      }
      if (payment) {
        for (const attribute of Object.keys(payment.receipt.changes))
          costs.push({
            attribute,
            baseSpent:
              this.#state.attributes[attribute]!.base - payment.state.attributes[attribute]!.base,
            currentDecrease:
              this.#state.attributes[attribute]!.current - payment.state.attributes[attribute]!.current,
          })
        contributionCosts.push(...payment.receipt.contributions)
      }
      const receipt = freeze({
        activation: handle,
        key,
        parts: [...(previous?.parts ?? []), ...missing],
        costs,
        contributionCosts,
        cooldown: cooldownHandle,
        cooldownContribution,
      })
      const receipts = new Map(this.#state.receipts)
      receipts.set(receiptKey, receipt)
      this.#committedAbilities.set(handle, a.definition)
      this.install({ ...next, receipts }, [...notices, { tag: 'Committed', payload: receipt }])
      return receipt
    })
  }
  getReceipt(handle: Handle<'Activation'>, key: string): Result<CommitReceipt> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Activation', this.#handles.Activation, this.#owner)
      tag(key)
      const receipt = this.#state.receipts.get(`${handle.id}:${key}`)
      if (!receipt) reject('MissingReceipt')
      return receipt
    })
  }
  compensate(
    handle: Handle<'Activation'>,
    commitKey: string,
    key: string,
    policy?: unknown,
  ): Result<CompensationReceipt> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Activation', this.#handles.Activation, this.#owner)
      tag(commitKey)
      tag(key)
      const receiptKey = `${handle.id}:${commitKey}`,
        compensationKey = `${receiptKey}:${key}`,
        receipt = this.#state.receipts.get(receiptKey)
      if (!receipt) reject('MissingReceipt')
      const supplied = policy ?? this.#committedAbilities.get(handle)?.data.compensation
      if (supplied === undefined) reject('MissingCompensationPolicy')
      const ref = freeze(extension(structuredClone(supplied), 'CompensationPolicy'))
      const normalize = (v: unknown): unknown =>
        Array.isArray(v)
          ? v.map(normalize)
          : v && typeof v === 'object'
            ? Object.fromEntries(
                Object.entries(v)
                  .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
                  .map(([k, v]) => [k, normalize(v)]),
              )
            : v
      const fingerprint = JSON.stringify(normalize(ref)),
        previous = this.#state.compensations.get(compensationKey)
      if (previous) {
        if (previous.policyFingerprint !== fingerprint) reject('CompensationKeyConflict')
        return previous
      }
      const spent = Object.fromEntries(receipt.costs.map((c) => [c.attribute, c.baseSpent])),
        refunded = this.#state.refundedBase.get(receiptKey) ?? {},
        remaining = Object.fromEntries(
          Object.entries(spent).map(([id, n]) => [id, finite(n - (refunded[id] ?? 0))]),
        )
      const refundedContributions = this.#state.refundedContributions.get(receiptKey) ?? {}
      const remainingContributions = receipt.contributionCosts
        .map((c) => ({
          ...c,
          amount: finite(c.amount - (refundedContributions[debitKey(c)] ?? 0)),
        }))
        .filter((c) => c.amount > 0)
      const effect = receipt.cooldown ? this.#state.effects.get(receipt.cooldown.id) : undefined
      const cooldownAvailable =
        !this.#state.refundedCooldown.has(receiptKey) &&
        !!receipt.cooldownContribution &&
        !!effect?.contributions.includes(receipt.cooldownContribution)
      const raw = this.session.calculate(() => {
        this.session.calculations.validate(ref)
        return this.session.calculations.compensations[ref.id]!.plan(
          freeze({
            receipt,
            remainingBase: remaining,
            remainingContributions,
            resources: this.resourceView(),
            cooldownAvailable,
            attributes: this.#state.attributes,
            parameters: ref.parameters,
          }),
        )
      })
      const plan = record(raw)
      keys(plan, ['base', 'removeCooldown', 'contributions'])
      if (plan.removeCooldown !== undefined && typeof plan.removeCooldown !== 'boolean')
        fail('InvalidBoolean')
      const requested: Record<string, number> = Object.create(null),
        bases = new Map<string, number>(),
        nextRefunds: Record<string, number> = Object.assign(Object.create(null), refunded)
      for (const [id, rawAmount] of Object.entries(record(plan.base ?? {}))) {
        tag(id)
        const amount = finite(rawAmount)
        if (amount < 0) fail('NegativeCompensation')
        if (amount > (remaining[id] ?? 0)) reject('CompensationLimit', id)
        const value = this.#state.attributes[id]
        if (!value) reject('MissingAttribute', id)
        requested[id] = amount
        bases.set(id, finite(value.base + amount))
        nextRefunds[id] = finite((nextRefunds[id] ?? 0) + amount)
      }
      if (
        plan.removeCooldown &&
        (!receipt.parts.includes('Cooldown') || this.#state.refundedCooldown.has(receiptKey))
      )
        reject('CompensationLimit', 'Cooldown')
      const effects = new Map(this.#state.effects)
      const requests = resourcePlan({
          kind: 'ResourcePlan',
          contributions: plan.contributions ?? [],
        }).contributions,
        restoredContributions: ContributionDebit[] = [],
        unavailableContributions: ContributionDebit[] = [],
        nextContributionRefunds: Record<string, number> = Object.assign(
          Object.create(null),
          refundedContributions,
        )
      for (const item of requests) {
        const key = debitKey(item),
          credit = receipt.contributionCosts.find(
            (c) => c.contribution === item.contribution && c.modifierIndex === item.modifierIndex,
          )
        if (!credit || item.amount > credit.amount - (nextContributionRefunds[key] ?? 0))
          reject('CompensationLimit', key)
        nextContributionRefunds[key] = finite((nextContributionRefunds[key] ?? 0) + item.amount)
        const owner = [...effects.values()].find((e) => e.contributions.includes(item.contribution))
        if (!owner) {
          unavailableContributions.push(item)
          continue
        }
        const spent = owner.spent.get(key) ?? 0
        if (item.amount > spent) reject('CompensationLimit', key)
        const ledger = new Map(owner.spent)
        if (spent === item.amount) ledger.delete(key)
        else ledger.set(key, finite(spent - item.amount))
        effects.set(owner.handle.id, { ...owner, spent: ledger })
        restoredContributions.push(item)
      }
      let removedCooldown = false
      if (plan.removeCooldown && effect && receipt.cooldownContribution) {
        const current = effects.get(effect.handle.id)!
        const contributions = current.contributions.filter((h) => h !== receipt.cooldownContribution)
        removedCooldown = contributions.length !== current.contributions.length
        if (!contributions.length) effects.delete(current.handle.id)
        else effects.set(current.handle.id, retainContributions(current, contributions))
      }
      const next = this.stage({ ...this.#state, effects }, bases),
        applied = Object.fromEntries(
          [...bases.keys()].map((id) => [
            id,
            finite(next.attributes[id]!.base - this.#state.attributes[id]!.base),
          ]),
        )
      const result = freeze({
        activation: handle,
        commitKey,
        key,
        policyFingerprint: fingerprint,
        requestedBase: requested,
        appliedBase: applied,
        restoredContributions,
        unavailableContributions,
        removedCooldown,
      })
      const compensations = new Map(next.compensations),
        refundedBase = new Map(next.refundedBase),
        refundedCooldown = new Set(next.refundedCooldown)
      compensations.set(compensationKey, result)
      refundedBase.set(receiptKey, freeze(nextRefunds))
      const contributionRefunds = new Map(next.refundedContributions)
      contributionRefunds.set(receiptKey, freeze(nextContributionRefunds))
      if (plan.removeCooldown) refundedCooldown.add(receiptKey)
      this.install(
        {
          ...next,
          compensations,
          refundedBase,
          refundedCooldown,
          refundedContributions: contributionRefunds,
        },
        [{ tag: 'Compensated', payload: result }],
      )
      return result
    })
  }
  end(handle: Handle<'Activation'>): Result<{ changed: boolean }> {
    return this.command(() => ({ changed: this.endNow(handle, 'Completed') }))
  }
  cancel(handle: Handle<'Activation'>): Result<{ changed: boolean }> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Activation', this.#handles.Activation, this.#owner)
      const a = this.#state.activations.get(handle.id)
      if (!a?.active) return { changed: false }
      if (!this.cancelAllowed(a, 'Explicit')) reject('NotCancelable')
      return { changed: this.endNow(handle, 'Cancelled') }
    })
  }
  private endNow(handle: Handle<'Activation'>, reason: string, force = false): boolean {
    checkHandle(handle, this.id, 'Activation', this.#handles.Activation, this.#owner)
    const a = this.#state.activations.get(handle.id)
    if (!a?.active) return false
    try {
      const activations = new Map(this.#state.activations)
      activations.delete(handle.id)
      const grants = new Map(this.#state.grants)
      const g = grants.get(a.grant.id)
      if (g?.pendingRemoval && ![...activations.values()].some((x) => x.active && x.grant === a.grant))
        grants.delete(a.grant.id)
      const next = this.stage({ ...this.#state, activations, grants })
      this.install(next, [{ tag: 'Ended', payload: { activation: handle, reason } }])
      this.clean(a.scope)
      if (g && !grants.has(g.handle.id)) this.clean(g.scope)
      return true
    } catch (e) {
      if (force) this.session.fault(failure(e))
      throw e
    }
  }
  /** Take a granted ability away, using the handle that grant returned. A running
   * activation is cancelled unless the mode is `RemoveOnEnd`; revoking again reports
   * `changed: false`. */
  revoke(
    handle: Handle<'Ability'>,
    mode: 'CancelImmediately' | 'RemoveOnEnd' = 'CancelImmediately',
  ): Result<{ changed: boolean }> {
    return this.command(() => {
      checkHandle(handle, this.id, 'Ability', this.#handles.Ability, this.#owner)
      if (mode !== 'CancelImmediately' && mode !== 'RemoveOnEnd') fail('InvalidRemovalPolicy')
      const g = this.#state.grants.get(handle.id)
      if (!g) return { changed: false }
      if (g.pendingRemoval && mode === 'RemoveOnEnd') return { changed: false }
      const active = [...this.#state.activations.values()].filter((a) => a.active && a.grant === handle),
        grants = new Map(this.#state.grants)
      if (active.length && mode === 'RemoveOnEnd') {
        grants.set(handle.id, { ...g, pendingRemoval: true })
        this.install({ ...this.#state, grants })
        return { changed: true }
      }
      const activations = new Map(this.#state.activations)
      for (const a of active) activations.delete(a.handle.id)
      grants.delete(handle.id)
      try {
        const next = this.stage({ ...this.#state, grants, activations })
        this.install(
          next,
          active.map((a) => ({
            tag: 'Ended',
            payload: { activation: a.handle, reason: 'Cancelled' },
          })),
        )
        for (const a of active) this.clean(a.scope)
        this.clean(g.scope)
      } catch (e) {
        this.session.fault(failure(e))
        throw e
      }
      return { changed: true }
    })
  }
  /** Send a gameplay event to this actor. It starts every granted ability whose
   * `GameplayEvent` trigger names the tag. */
  send(event: GameplayEvent): Result<void> {
    return this.command(() => {
      this.#tag(event.tag)
      for (const t of [...(event.sourceTags ?? []), ...(event.targetTags ?? [])]) this.#tag(t)
      if (event.magnitude !== undefined) finite(event.magnitude)
      if (event.combat) combatContext(event.combat)
      event.sourceTags?.forEach(tag)
      event.targetTags?.forEach(tag)
      if (event.sourceId !== undefined) integer(event.sourceId, 1)
      if (event.targetId !== undefined) integer(event.targetId, 1)
      if (this.#eventDepth >= 32) reject('EventDepthExceeded')
      const captured = freeze(structuredClone(event))
      const grants = [...this.#state.grants.values()]
      this.#eventDepth++
      try {
        for (const g of grants) {
          const index = g.definition.data.triggers.findIndex(
            (t) => t.kind === 'GameplayEvent' && matches(captured.tag, t.tag),
          )
          if (index >= 0)
            this.triggerActivation(
              g,
              { kind: 'GameplayEvent', index, tag: captured.tag, epoch: 0 },
              captured,
            )
        }
        if (this.#status !== 'Alive') return
        const result = this.events.publish(captured)
        if (result.status !== 'Succeeded')
          throw new CommandError(result.failures[0]!.code, undefined, result.status === 'Rejected')
      } finally {
        this.#eventDepth--
      }
    })
  }
  private clean(scope: Scope) {
    for (const error of this.session.cleanup(() => scope.close()))
      this.session.dispatcher.report(new CommandError(error.code, error.path))
  }
  dispose(): Result<void> {
    return this.session.dispatcher.run(() => this.close('Disposed'))
  }
  close(status: 'Disposed' | 'Faulted') {
    if (this.#status !== 'Alive') return
    this.anchorClock()
    this.#status = status
    this.#effectDeadlines = new Deadlines<number>()
    this.#timerDeadlines = new Deadlines<number>()
    for (const detach of this.#liveSubscriptions.values()) detach()
    this.#liveSubscriptions.clear()
    this.#manualCues.clear()
    this.#cueEffectIds = []
    this.session.unregister(schedulerAccess, this.id)
    const previous = this.#state
    this.#state = {
      ...previous,
      effects: new Map(),
      tags: new Map(),
      grants: new Map(),
      activations: new Map(),
      receipts: new Map(),
      sets: new Map(),
      thresholds: new Map(),
      stacks: new Map(),
      compensations: new Map(),
      refundedBase: new Map(),
      refundedContributions: new Map(),
      refundedCooldown: new Set(),
    }
    this.#version = checkedIncrement(this.#version)
    this.session.dispatcher.committed()
    const timers = [...this.#timers.values()]
    this.#timers.clear()
    for (const timer of timers) {
      try {
        timer.onSourceDisposed?.()
      } catch (error) {
        this.session.dispatcher.report(error)
      }
    }
    this.#heldInputs.clear()
    this.#inputEpochs.clear()
    this.#triggerEpochs.clear()
    this.inputs.dispose()
    this.cues.close(status === 'Faulted' ? 'Fault' : 'OwnerDisposed')
    for (const observer of [...this.#observers])
      if (observer.active) {
        try {
          observer.callback({
            tag: 'SystemDisposed',
            systemId: this.id,
            commitVersion: this.commitVersion,
            payload: status,
          })
        } catch (e) {
          this.session.dispatcher.report(e)
        }
      }
    for (const observer of this.#observers) observer.active = false
    this.#observers = []
    this.events.dispose()
    for (const a of previous.activations.values()) this.clean(a.scope)
    for (const g of previous.grants.values()) this.clean(g.scope)
  }
}
class ActivationRejection extends CommandError {
  constructor(
    readonly reasons: readonly Failure[],
    notEvaluated: readonly string[] = [],
  ) {
    super('ActivationRejected', undefined, true, reasons, notEvaluated)
  }
}
