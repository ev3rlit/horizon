import { EntityChanges, type Projection } from './entity-changes.js'
import {
  keepsLinks,
  linkProcessors,
  validateProcessorLinks,
  Partitions,
  processorDependencies,
  type Processor,
  type ProcessorNotice,
} from './processor.js'
import { ruleIndex, type RuleIndex, type CompilationReport } from './incremental.js'
import {
  collection,
  Recorder,
  causeOf,
  noTelemetry,
  type Collection,
  type TelemetryReport,
  type CauseReport,
} from './telemetry.js'
import { BroadcastRun, broadcastFor, recordingSimulations, type BroadcastStats } from './broadcast.js'
import { optimizationSettings, type OptimizationSettings } from './optimization.js'
import { collectDefinitions } from './assembly.js'
import { storedValues } from './data.js'
import { Relink, revisable, type RelinkReason, type RevisableLayout, type Revision } from './revision.js'
import { editInputs, type FieldSource, type FieldDescription } from './model.js'
import { nextStream, sampleStream, scaleSample, startStream, validRange } from '../random.js'
import {
  EngineFault,
  asIssue,
  attempt,
  causedBy,
  issue,
  type EngineIssue,
  type Result,
  type SourcePath,
} from '../result.js'
import { releaseOnce } from '../subscription.js'
import { canonical } from '../interval.js'
import {
  changes,
  restructure,
  draftEdit,
  type EditReport,
  type StructuralChange,
  type EntityHandle,
} from './structure.js'
import {
  prepareWrites,
  notify,
  contribution,
  constrain,
  type Modifier,
  type Write,
  type EffectChange,
} from './modifiers.js'
export type { EffectChange } from './modifiers.js'
import { readSnapshot, unpack, type Snapshot } from './snapshot.js'
export { snapshotSchema, type Snapshot } from './snapshot.js'
import type { Part } from './dsl.js'
import type { EventMessage } from './batch.js'
import {
  saveFlow,
  restoreFlow,
  activeBinding,
  type Done,
  type Recovery,
  type Resume,
  type Group,
  type Branch,
} from './continuation.js'
import { checkGameTree } from './game-tree.js'
import { checkTree, descend, freeze, sameData } from '../declarations.js'
import {
  gameSchema,
  initialChangeSchema,
  type StoredChange,
  type InitialChange,
  type GameInput,
  type Game,
  type DataValue,
  type Ref,
  type EventValue,
} from './schema.js'
import { captureValue, invalidValue, matchesChange, type EventRoutes } from './fields.js'
import { eventBuffer, type BufferOwner, type EventBuffer, type Sent } from './buffer.js'
import {
  busy,
  invalidSeed,
  prepareInputs,
  requestedTick,
  checkedTick,
  unknownEvent,
  type TriggerSource,
  type ErrorHandling,
} from './input.js'
export type { ErrorHandling, TriggerSource } from './input.js'
import {
  keyOf,
  instructionsIn,
  linkGame,
  ticks,
  type Context,
  type Draw,
  type GameGraph,
  type Instruction,
  type Layout,
} from './plan.js'
import {
  checkSchedule,
  Scheduler,
  maxTimers,
  tooManyTimers,
  type ScheduledTimer,
  maxWaits,
  tooManyWaits,
} from './schedule.js'
export type { ScheduledTimer } from './schedule.js'
import { parallelFailure, ParallelFailures, belongsTo, type BranchState } from './parallel.js'
import { observations } from './observation.js'
import { recordings } from './recording.js'
import { explain, handlerIndex } from './reason.js'
import { bindPublishers, type Publisher } from './publication.js'
import { explainPlan, type ExplanationOptions } from './explanation.js'
import { failurePaths } from './failure-paths.js'
import { declarationSite, type DeclarationSite } from './function-link.js'
import { algebra, standardAlgebra, type CompileOptions } from './algebra.js'

import type { Output, Decision } from './events.js'
export type { Output, Decision } from './events.js'
const noOutputs: readonly Output[] = Object.freeze([])
export type Trace = {
  time: number
  rule: string
  target: string
  before: number
  after: number
}
export type SimulationOptions = {
  /** Maximum candidate bytes for a single numeric broadcast. Smaller budgets use scalar dispatch. */
  broadcastBytes?: number
  seed?: number
  inputs?: readonly GameInput[]
  /** Explicit host receivers for committed output and modifier lifecycles. */
  publishers?: readonly Publisher[]
  onNotice?: (notice: ProcessorNotice) => void
  onEffect?: (event: EffectChange) => void
  onEmit?: (output: Output) => void
  onChange?: (trace: Trace) => void
  onDecision?: (decision: Decision) => void
  /** Handled means a recovery branch accepted the issue. That branch
   * can itself fail now or when a continuation resumes. */
  onError?: (error: EngineIssue, handling: ErrorHandling) => void
}
export type Observers = Omit<SimulationOptions, 'inputs' | 'seed'>
export type InputSample = {
  tick: number
  cursor: number
  before: Record<string, number>
  values: Record<string, number>
}
type InputCapture = { read: () => Record<string, number>; samples: InputSample[] }
type Listener = (value: number, previous: number) => void
type Subscriptions = Map<Listener, () => void>

type Action = Layout['timers'][number]['action']
type Assignment = Extract<Instruction, { kind: 'set' | 'increment' }>
type Before = {
  slot: number
  base: number
  value: number
  cause: string
  previous: boolean
  effects: boolean
  list?: Modifier[]
}
type Stage = {
  parent?: number
  action: Action
  body: Instruction[]
  payload: EventValue
  done?: Done
  recovery?: Recovery
  transaction?: Extract<Instruction, { kind: 'atomic' }>
}

function finite(value: number, name: string) {
  if (!Number.isFinite(value))
    throw new EngineFault(
      issue('math.nonFinite', { context: { name }, message: '유한한 숫자가 필요합니다. ' + name }),
    )
  return canonical(value)
}

export interface SimulationFactory<Options> {
  tryPrepare(options?: Options): Result<Simulation>
  tryCreate(options?: Options): Result<Simulation>
  prepare(options?: Options): Simulation
  create(options?: Options): Simulation
}

function factory<Options>(prepare: (options?: Options) => Simulation): SimulationFactory<Options> {
  function create(options?: Options) {
    const run = prepare(options)
    try {
      run.advanceTo(0)
      return run
    } catch (error) {
      run.dispose()
      throw error
    }
  }
  return {
    prepare,
    create,
    tryPrepare: (options) => attempt(() => prepare(options)),
    tryCreate: (options) => attempt(() => create(options)),
  }
}

export interface GamePlan
  extends
    ReturnType<typeof observations>,
    ReturnType<typeof recordings>,
    EventRoutes,
    SimulationFactory<SimulationOptions> {
  readonly ir: Game
  readonly graph: GameGraph
  readonly processors: ReturnType<typeof processorDependencies>
  /** Where the author wrote the declaration at a reported path, and the
   * function calls that lead there. */
  declarationOf(path: SourcePath): DeclarationSite
  explain(options?: ExplanationOptions): ReturnType<typeof explainPlan>
  failurePaths(rule?: string): ReturnType<typeof failurePaths>
  has(ref: Ref): boolean
  hasSample(ref: Ref): boolean
  sourceOf(ref: Ref): FieldSource | undefined
  fields(entity: string): readonly FieldDescription[]
  withInitial(...changes: Part<InitialChange>[]): GamePlan
  checkDuration(seconds: number): void
  restore(snapshot: unknown, observers?: Observers): Simulation
  tryRestore(snapshot: unknown, observers?: Observers): ReturnType<typeof restoreGameResult>
}
/** Resume a simulation from a snapshot. Pass the same custom algebra that compiled it. */
export function restoreGame(
  snapshot: unknown,
  observers: Observers = {},
  options: CompileOptions = {},
): Simulation {
  const saved = readSnapshot(snapshot)
  const layout = linkGame(
    freeze(saved.game),
    registry(options),
    optimizationSettings(options.optimizations),
    collection(options.telemetry),
  )
  return Simulation.from(layout, saved, observers, linkProcessors(layout, options.processors))
}
/** Like restoreGame, but returns errors as data. */
export const restoreGameResult = (snapshot: unknown, observers?: Observers, options?: CompileOptions) =>
  attempt(() => restoreGame(snapshot, observers, options), 'validation', 'snapshot.invalid')
/** Like compileGame, but returns errors as data. */
export const compileGameResult = (source: unknown, options?: CompileOptions) =>
  attempt(() => compileGame(source, options), 'compile', 'composition.invalid')
function gameIR(source: unknown) {
  checkGameTree(source)
  return freeze(collectDefinitions(gameSchema.parse(source)))
}
function registry(options: CompileOptions) {
  return options.algebra ? algebra(standardAlgebra, options.algebra) : standardAlgebra
}
/** Check a game declaration and build its execution plan. Start a run with plan.create. Pass
 * custom primitives as the algebra option. */
export function compileGame(source: unknown, options: CompileOptions = {}): GamePlan {
  return gamePlan(
    linkGame(
      gameIR(source),
      registry(options),
      optimizationSettings(options.optimizations),
      collection(options.telemetry),
    ),
    options,
  )
}

export type GameCompilation = Readonly<{ plan: GamePlan; report: CompilationReport }>
/** Create a compiler for a game that is edited repeatedly. Cache one successful version. Invalid
 * edits never replace the last good version, and simulations still get fresh stores, timers and
 * RNG streams. */
export function createGameCompiler() {
  let previous:
    | {
        ir: Game
        index: RuleIndex
        settings: OptimizationSettings
        capture: Collection
        algebra: CompileOptions['algebra']
      }
    | undefined
  let active = false
  function compile(source: unknown, options: CompileOptions = {}): GameCompilation {
    if (active) busy()
    active = true
    try {
      const ir = gameIR(source)
      const settings = optimizationSettings(options.optimizations)
      const capture = collection(options.telemetry)
      const changed =
        previous && previous.algebra !== options.algebra
          ? 'registry'
          : previous &&
              (JSON.stringify(previous.settings) !== JSON.stringify(settings) ||
                previous.capture.level !== capture.level)
            ? 'options'
            : undefined
      const cache = ruleIndex(ir, previous, changed)
      const plan = gamePlan(linkGame(ir, registry(options), settings, capture, cache), options)
      const { index, report } = cache.finish()
      previous = { ir, index, settings, capture, algebra: options.algebra }
      return Object.freeze({ plan, report })
    } finally {
      active = false
    }
  }
  return Object.freeze({
    compile,
    tryCompile: (source: unknown, options?: CompileOptions) =>
      attempt(() => compile(source, options), 'compile', 'composition.invalid'),
    clear() {
      if (active) busy()
      previous = undefined
    },
  })
}
function gamePlan(layout: Layout, options: CompileOptions): GamePlan {
  const { ir } = layout
  const processors = linkProcessors(layout, options.processors)
  if (layout.settings.batchBroadcast)
    for (const { broadcast } of layout.link.store.events.values())
      if (broadcast?.length) broadcastFor(layout, broadcast)
  const compileOptions = {
    processors: options.processors?.slice(),
    algebra: options.algebra,
    optimizations: layout.settings,
    telemetry: layout.collection,
  }
  const routes: EventRoutes = {
    accepts: (event, entity) => layout.actionsFor(event, entity) !== undefined,
    fieldsFor: layout.fieldsFor,
    requiresTarget: layout.requiresTarget,
    missingComponents: layout.missingComponents,
  }
  function prepare(options: SimulationOptions = {}) {
    return new Simulation(layout, options, prepareInputs(options.inputs, routes), false, processors)
  }
  function checkDuration(seconds: number) {
    if (!Number.isFinite(seconds) || seconds < 0 || !Number.isSafeInteger(ticks(seconds)))
      throw new EngineFault(
        issue('runtime.duration', {
          kind: 'rejection',
          phase: 'validation',
          path: ['duration'],
          message: '잘못된 재생 길이입니다.',
          context: { committed: false },
        }),
      )
    checkSchedule(layout.timers, ticks(seconds))
  }
  return Object.freeze({
    ir,
    get graph() {
      return layout.description
    },
    processors: processorDependencies(processors),
    ...observations(layout),
    declarationOf: (path: SourcePath) => freeze(declarationSite(ir, path)),
    explain: (query?: ExplanationOptions) => explainPlan(layout, query),
    failurePaths: (rule?: string) => failurePaths(layout, rule),
    has: (ref: Ref) => layout.slots.has(keyOf(ref)),
    hasSample: (ref: Ref) =>
      processors.some((p) => p.plan.samples?.some((s) => keyOf(s.signal) === keyOf(ref))),
    sourceOf: (ref: Ref) => {
      const field = layout.sources.get(keyOf(ref))
      if (!field) return
      const { schema, initial, ...source } = layout.place(field)
      return freeze(source)
    },
    fields(entity: string) {
      return freeze(layout.fieldsOf(entity))
    },
    withInitial(...parts: Part<InitialChange>[]) {
      checkTree(parts)
      const updates = initialChangeSchema.array().min(1).parse(parts.flat())
      let revised: Game
      try {
        revised = editInputs(ir, layout.sources, updates)
      } catch (error) {
        throw located(layout, error)
      }
      return compileGame(revised, compileOptions)
    },
    ...routes,
    checkDuration,
    ...recordings(routes, checkDuration, (seed, inputs) =>
      factory<Observers>(
        (observers) => new Simulation(layout, { ...observers, seed }, inputs, false, processors),
      ),
    ),
    restore(data: unknown, observers: Observers = {}) {
      return Simulation.from(layout, readSnapshot(data), observers, processors)
    },
    tryRestore(data: unknown, observers: Observers = {}) {
      return attempt(
        () => Simulation.from(layout, readSnapshot(data), observers, processors),
        'validation',
        'snapshot.invalid',
      )
    },
    ...factory(prepare),
  })
}

/** Above every rank. A small integer keeps the propagation bounds unboxed. */
const noStep = 2 ** 30 - 1
/** Compiled sources name rows. Diagnostics name entities in document order. */
function located(layout: Layout, error: unknown) {
  if (!(error instanceof EngineFault)) return error
  const data = layout.place(error.data)
  return data === error.data ? error : new EngineFault(data)
}

type Edited = {
  columns: Map<number, { value: number; cause: string }>
  latches: Map<number, number>
}
/** What the rules of an edit produced, held back until it is accepted. */
type Played = {
  outputs: Output[]
  lives: EffectChange[]
  decisions: Decision[]
  errors: EngineIssue[]
}
type Undo = { slot: number; base: number; value: number; cause: string; previous: boolean }
/** One private state store per run. Compiled code and the graph are shareable. */
class Simulation {
  private broadcasts?: BroadcastRun
  private partitions?: Partitions
  processor<T>(key: Processor<T>) {
    this.usable()
    if (!this.partitions) throw new EngineFault(issue('processor.missing', { context: { id: key.id } }))
    return this.partitions.get(key)
  }
  /** Sample a declared processor view at a settled command boundary. */
  readSample(signal: Ref) {
    this.usable()
    if (!this.partitions) throw new EngineFault(issue('processor.sample'))
    return this.partitions.sample(signal)
  }
  // The arrays of the plan that every propagation reads. An edit rebinds them.
  private steps!: Layout['steps']
  private sequence!: Layout['sequence']
  private positions!: Layout['positions']
  private dependents!: Layout['dependents']
  private names!: Layout['names']
  private base: Float64Array
  private readonly ctx: Context
  private schedule: Scheduler<Resume>
  private dirty: Uint8Array
  private edges: Uint8Array
  private causes: string[]
  private streams = new Map<string, number>()
  private modifiers = new Map<number, Modifier[]>()
  private listeners = new Map<number, Subscriptions>()
  private entityChanges?: EntityChanges
  private readonly previous = new Map<number, number>()
  private readonly outputSources: Parameters<typeof keepsLinks>[2] = new Map()
  private outputs: Output[] = []
  private direct = false
  private buffers?: BufferOwner
  // Per input, including every broadcast target. Output visibility cannot
  // depend on whether a headless host installed an observer.
  private publishTo?: ReturnType<typeof bindPublishers>
  private committed = false
  private emitted = false
  private readonly lifecycle: EffectChange[] = []
  private readonly writes: Write[] = []
  private readonly deferrals: { time: number; resume: Resume }[] = []
  private readonly traces: Trace[] = []
  private readonly decisions: Decision[] = []
  private ready: Stage[] = []
  // Reuse the high-water storage touched by a single propagation pass.
  // Each entry is restored in reverse order, including repeated writes.
  private readonly journal: Before[] = []
  private touched = 0
  private readonly changedEdges: number[] = []
  private readonly completedJoins: Extract<Done, { kind: 'join' | 'branch' }>[] = []
  private failures = new ParallelFailures()
  private staging = false
  private readonly diagnostics: EngineIssue[] = []
  private earliest = noStep
  private latest = -1
  // The heap may move in either direction. Cache only replay and expiry
  // times so replacing the earliest alarm cannot leave a stale wake-up.
  private wake = Infinity
  private pendingDeadlines?: Map<number, number>
  private waveStart?: Map<number, number>
  private get due() {
    return Math.min(this.wake, this.schedule.due, this.partitions?.due ?? Infinity)
  }
  private active = false
  private branch = 0
  private disposed = false
  private stopped?: EngineIssue
  private modifierCount = 0
  private cursor = 0
  private seed: number
  private atomicDepth = 0
  private savepoint?: { slots: Undo[]; edges: number[] }
  private revision = 1
  private data = new Map<string, StoredChange>()
  /** First value of every column and latch that an edit in progress changed. */
  private edited?: Edited
  private readonly structural = { revised: 0, relinked: {} as Partial<Record<RelinkReason, number>> }
  private generations: Map<string, number>
  private births: Uint32Array

  constructor(
    private layout: Layout,
    private options: SimulationOptions,
    private inputs: GameInput[],
    restoring = false,
    private readonly processors: ReturnType<typeof linkProcessors> = [],
  ) {
    if (options.publishers?.length) {
      this.options = { ...options, publishers: [...options.publishers] }
      this.publishTo = bindPublishers(this.options.publishers!)
    }
    this.seed = canonical(options.seed ?? 0)
    if (!Number.isInteger(this.seed) || this.seed < 0 || this.seed > 0xffffffff) invalidSeed()
    this.bind(layout)
    this.base = layout.initial.slice()
    this.ctx = { values: layout.initial.slice(), links: [], tick: 0, payload: 0 }
    if (layout.collection.level !== 'off')
      this.ctx.recorder = new Recorder(layout.collection, (path) => this.layout.place(path))
    this.schedule = new Scheduler(layout.timers)
    if (inputs.length) this.wake = ticks(inputs[0].at)
    this.dirty = new Uint8Array(layout.sequence.length)
    this.edges = new Uint8Array(layout.steps.length)
    this.causes = layout.names.slice()
    this.births = new Uint32Array(layout.names.length).fill(this.revision)
    this.generations = new Map(layout.entities.map((row) => [row.entity.id, this.revision]))
    if (restoring) return
    try {
      this.initializeFields()
      if (processors.length)
        this.partitions = new Partitions(
          this,
          processors,
          (owner) => owner.checkIdle(),
          options.onNotice,
        )
      this.initialize()
      this.partitions?.start()
      this.ctx.recorder?.finish(0, true)
    } catch (error) {
      this.partitions?.dispose()
      this.entityChanges?.close()
      throw located(layout, error)
    }
  }
  static from(
    layout: Layout,
    s: Snapshot,
    observers: Observers,
    processors: ReturnType<typeof linkProcessors>,
  ) {
    if (
      (s.processors?.length ?? 0) !== processors.length ||
      (s.commandSequence !== undefined) !== Boolean(processors.length) ||
      (s.commitSequence !== undefined && !processors.length)
    )
      throw new EngineFault(issue('snapshot.processor', { phase: 'validation', path: ['processors'] }))
    const parts = unpack(layout, s)
    const slots = layout.canonical
    const run = new Simulation(layout, { ...observers, seed: s.seed }, s.inputs, true, processors)
    run.ctx.tick = canonical(s.tick)
    run.revision = s.revision
    if (s.data) run.data = storedValues(layout, s.data)
    run.generations = parts.generations
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]
      run.births[slot] = s.births[i]
      run.base[slot] = run.ctx.values[slot] = s.base[i]
    }
    run.cursor = s.cursor
    run.streams = parts.streams
    run.modifiers = parts.modifiers
    run.modifierCount = parts.count
    run.schedule = new Scheduler<Resume>(parts.timers)
    for (const { due, resume } of parts.pending) run.schedule.defer(due, resume)
    try {
      for (const slot of run.modifiers.keys()) run.refresh(slot, '$restore')
      run.initialize(parts.checkDeadlines)
    } catch (error) {
      throw located(layout, error)
    }
    run.ctx.recorder?.reset('restore')
    for (let i = 0; i < slots.length; i++) run.causes[slots[i]] = s.causes[i]
    run.findNext()
    if (processors.length) {
      run.partitions = new Partitions(
        run,
        processors,
        (owner) => owner.checkIdle(),
        observers.onNotice,
        s.processors,
        s.commandSequence,
      )
      try {
        run.partitions.start(s)
      } catch (error) {
        run.partitions.dispose()
        run.entityChanges?.close()
        throw error
      }
    }
    return run
  }
  /** A checkpoint is a detached, transportable value. Original input callbacks
   * and all external resources stay in their current branch. */
  trySnapshot() {
    return attempt(() => this.snapshot())
  }
  snapshot(): Snapshot {
    this.begin()
    try {
      const slots = this.layout.canonical
      const dense = new Map<number, number>()
      if (this.modifiers.size) for (let i = 0; i < slots.length; i++) dense.set(slots[i], i)
      return freeze<Snapshot>({
        kind: 'everlight.snapshot',
        version: 1,
        game: this.ir,
        ...this.partitions?.save(),
        tick: this.tick,
        seed: this.seed,
        inputs: this.inputs.map((input) => ({ ...input })),
        cursor: this.cursor,
        revision: this.revision,
        generations: this.ir.entities.map((e) => this.generations.get(e.id)!),
        births: Array.from(slots, (slot) => this.births[slot]),
        base: Array.from(slots, (slot) => this.base[slot]),
        ...(this.data.size && { data: [...this.data.values()] }),
        causes: Array.from(slots, (slot) => this.causes[slot]),
        modifiers: Array.from(this.modifiers, ([slot, layers]) => ({
          slot: dense.get(slot)!,
          layers: layers.map((m) => ({ ...m })),
        })),
        streams: Array.from(this.streams, ([rule, state]) => ({ rule, state })),
        timers: Array.from(this.schedule.timers(), ([rule, position]) => ({ rule, ...position })).sort(
          (a, b) => (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0),
        ),
        flow: saveFlow(this.schedule.waits()),
      })
    } finally {
      this.end()
    }
  }
  /** Swap only after the entire checkpoint is validated. Options observe the
   * new branch, but slot subscriptions and cached readers belong to the old one. */
  rollback(data: unknown) {
    return attempt(
      () => {
        this.begin()
        try {
          const candidate = Simulation.from(
            this.layout,
            readSnapshot(data),
            this.options,
            this.processors,
          )
          this.detachListeners()
          const failure = this.partitions?.dispose()
          this.partitions = candidate.partitions
          this.partitions?.move(this, this.options.onNotice)
          this.entityChanges = candidate.entityChanges
          this.entityChanges?.move(this)
          this.adopt(candidate)
          this.ctx.recorder?.reset('rollback')
          if (failure) throw failure
          return this.time
        } finally {
          this.end()
        }
      },
      'validation',
      'snapshot.invalid',
    )
  }
  private detachListeners() {
    this.branch++
    this.entityChanges?.close()
    if (this.buffers) {
      this.buffers.current = undefined
      this.buffers = undefined
    }
    for (const group of this.listeners.values()) for (const stop of group.values()) stop()
    this.listeners.clear()
  }
  dispose() {
    if (this.disposed) return
    this.partitions?.checkMutation()
    if (this.active) busy()
    this.disposed = true
    const failure = this.partitions?.dispose()
    this.partitions = undefined
    this.detachListeners()
    this.options = {}
    this.publishTo = undefined
    this.ctx.recorder = undefined
    this.broadcasts = undefined
    this.data.clear()
    this.inputs = []
    this.schedule = new Scheduler<Resume>([])
    this.modifiers.clear()
    this.streams.clear()
    this.wake = Infinity
    if (failure) throw failure
  }
  private usable() {
    if (this.disposed)
      throw new EngineFault(
        issue('runtime.disposed', { kind: 'cancelled', context: { committed: false } }),
      )
  }
  private initializeFields(retained?: (key: string) => boolean) {
    for (const { name, slot, compute } of this.layout.initializers) {
      if (retained?.(name)) continue
      this.base[slot] = this.ctx.values[slot] = finite(compute(this.ctx), name)
    }
  }
  private initialize(verify?: (values: Float64Array) => void) {
    const { sequence } = this.layout
    for (let i = 0; i < sequence.length; i++) this.dirty[i] = Number(sequence[i] >= 0)
    this.earliest = 0
    this.latest = sequence.length - 1
    this.settle(true)
    if (!this.atomicDepth) this.layout.validate(this.ctx)
    verify?.(this.ctx.values)
    if (this.layout.observedChanges.size) this.waveStart = new Map()
    if (this.layout.deadlines.size) {
      this.pendingDeadlines = new Map()
      for (const slot of this.layout.deadlines.keys()) {
        const value = this.ctx.values[slot]
        this.validateDeadline(slot, value)
        this.schedule.arm(slot, value, this.tick, true)
      }
    }
    this.traces.length = 0
  }
  private validateDeadline(slot: number, value: number) {
    if (!Number.isSafeInteger(value) || value < 0)
      throw new EngineFault(
        issue('schedule.deadline', {
          kind: 'rejection',
          path: this.layout.place(this.layout.deadlineOf(slot)!),
          context: { target: this.layout.names[slot], value },
          message: '예약 시각은 음수가 아닌 안전한 정수 마이크로초여야 합니다.',
        }),
      )
  }
  /** Reconcile only after the whole action, including nested transactions
   * and recovery. A rolled-back write cannot cancel a due sibling. */
  private commitDeadlines() {
    const changes = this.pendingDeadlines
    if (!changes?.size) return
    for (const [slot, before] of changes) {
      const value = this.ctx.values[slot]
      if (value !== before) this.schedule.arm(slot, value, this.tick)
    }
    changes.clear()
  }
  get generation() {
    return this.revision
  }
  get ir() {
    return this.layout.ir
  }
  get graph() {
    return this.layout.description
  }
  /** Changes with every structural edit, without expanding the graph. */
  get structure(): object {
    return this.layout.token
  }
  handle(id: string): EntityHandle {
    this.usable()
    const generation = this.generations.get(id)
    if (!generation)
      throw new EngineFault(issue('ecs.missing', { kind: 'rejection', context: { entity: id } }))
    return Object.freeze({ id, generation })
  }
  alive(handle: EntityHandle) {
    return (
      !this.disposed &&
      this.generations.has(handle.id) &&
      this.generations.get(handle.id) === handle.generation
    )
  }
  private stale(name: string): never {
    throw new EngineFault(
      issue('ecs.stale', {
        kind: 'rejection',
        message: '참조의 수명이 만료되었습니다. ' + name,
        context: { name, committed: false },
      }),
    )
  }
  /** Index of the next recorded input. Refusals still consume their entry.
   * Kept outside the issue so equivalent live and replay inputs agree. */
  get replayCursor() {
    return this.cursor
  }
  get nextTick() {
    const due = this.due
    return Number.isFinite(due) ? due : null
  }
  /** Next armed occurrence of each timer, including unconsumed siblings.
   * Replay inputs, modifier expiry and wait continuations are separate. */
  timerQueue(): Result<readonly ScheduledTimer[]> {
    return attempt(() => {
      this.usable()
      return freeze(this.schedule.queue())
    })
  }
  get initialSeed() {
    return this.seed
  }
  get time() {
    return this.ctx.tick / 1e6
  }
  /** Read dispatch counts without attaching an observer or changing the selected path. */
  broadcastStats(): Readonly<BroadcastStats> {
    this.usable()
    const stats = this.broadcasts?.stats
    if (!stats) return Object.freeze({ scalar: 0, batch: 0, rows: 0, peakBytes: 0 })
    const { excluded, ...counts } = stats
    return freeze({
      ...counts,
      ...(excluded && {
        excluded: { reason: excluded.reason, path: this.layout.place([...excluded.path]) },
      }),
    })
  }
  telemetry(): TelemetryReport {
    this.usable()
    if (this.active) busy()
    return this.ctx.recorder?.report() ?? noTelemetry()
  }
  explainCause(target: Ref): Result<CauseReport> {
    return attempt(() => {
      const report = this.telemetry()
      const slot = this.slot(target)
      return causeOf(report, this.layout.names[slot], this.tick, this.ctx.values[slot])
    })
  }
  get tick() {
    return this.ctx.tick
  }
  private slot(ref: Ref) {
    this.usable()
    const slot = this.layout.slots.get(keyOf(ref))
    if (slot === undefined)
      throw new EngineFault(
        issue('ecs.component', {
          kind: 'rejection',
          path: ['component'],
          context: { name: keyOf(ref), committed: false },
          message: '알 수 없는 컴포넌트 ' + keyOf(ref),
        }),
      )
    return slot
  }
  tryRead(ref: Ref) {
    return attempt(() => this.read(ref))
  }
  read(ref: Ref) {
    return this.ctx.values[this.slot(ref)]
  }
  /** Read a typed leaf. Numeric expressions and subscriptions keep their
   * narrower read()/reader() contract. A missing optional field is undefined. */
  value(ref: Ref): DataValue | undefined {
    this.usable()
    const key = keyOf(ref)
    const changed = this.data.get(key)
    if (changed) return changed.value
    const field = this.layout.stored.get(key)
    return field ? field.value : this.read(ref)
  }
  fields(entity: string): readonly FieldDescription[] {
    this.usable()
    return freeze(this.layout.fieldsOf(entity))
  }
  relations(entity: string, role: string, reverse = false) {
    this.usable()
    // The tables name rows by serial. Report the place in the document, as the
    // graph does.
    return this.layout.relationships
      .adjacent(entity, role, reverse)
      .map((edge) => freeze(this.layout.place(edge)))
  }
  traverse(entity: string, role: string) {
    this.usable()
    return this.layout.relationships.traverse(entity, role)
  }
  related(entity: string, relation: string) {
    return this.layout.links.get(entity + '.' + relation)
  }
  /** A read handle resolves the column only once, e.g. for a frame uniform. */
  reader(ref: Ref) {
    const name = keyOf(ref)
    let slot = this.slot(ref),
      revision = this.revision
    const born = this.births[slot],
      branch = this.branch
    return () => {
      if (branch !== this.branch) return this.stale(name)
      if (revision !== this.revision) {
        const next = this.layout.slots.get(name)
        if (next === undefined || this.births[next] !== born) return this.stale(name)
        slot = next
        revision = this.revision
      }
      return this.ctx.values[slot]
    }
  }
  track(projection: Projection, visible: (id: string) => boolean) {
    if (this.partitions?.installing) this.usable()
    else this.checkIdle()
    this.entityChanges ??= new EntityChanges(this, (owner, key) => owner.layout.members.has(key))
    return this.entityChanges.track(projection, visible)
  }
  query(...required: string[]) {
    return (
      this.layout.columns
        .get(required[0])
        ?.filter((id) => required.every((k) => this.layout.members.has(id + '.' + k))) ?? []
    )
  }
  select(id: string) {
    this.usable()
    const run = this.layout.query(id)
    if (!run) throw new EngineFault(issue('query.missing', { kind: 'rejection', context: { id } }))
    return run(this.ctx)
  }
  rows(id: string) {
    const include = this.ir.queries?.find((query) => query.id === id)?.include ?? []
    return this.select(id).map((entity) => ({
      id: entity,
      relations: Object.fromEntries(include.map((role) => [role, this.relations(entity, role)])),
    }))
  }
  subscribe(ref: Ref, listener: Listener) {
    const slot = this.slot(ref)
    const list = this.listeners.get(slot) ?? new Map<Listener, () => void>()
    const subscribed = list.get(listener)
    if (subscribed) return subscribed
    const name = keyOf(ref)
    const stop = releaseOnce(() => {
      list.delete(listener)
      const current = this.layout.slots.get(name)
      if (!list.size && current !== undefined && this.listeners.get(current) === list)
        this.listeners.delete(current)
    })
    list.set(listener, stop)
    this.listeners.set(slot, list)
    return stop
  }

  /** Exact size of this instance's value, generation and propagation arrays.
   * Excludes the shared plan, JS heap objects, and processor-owned storage. */
  storage() {
    this.usable()
    return {
      entities: this.layout.entities.length,
      fields: this.layout.canonical.length,
      bytes:
        this.base.byteLength +
        this.ctx.values.byteLength +
        this.births.byteLength +
        this.dirty.byteLength +
        this.edges.byteLength,
    }
  }

  inspect() {
    const { names, canonical: slots } = this.layout
    const due = this.due
    return {
      time: this.time,
      waiting: this.schedule.waiting,
      next: Number.isFinite(due) ? due / 1e6 : null,
      values: Object.fromEntries(Array.from(slots, (i) => [names[i], this.ctx.values[i]])),
      causes: Object.fromEntries(Array.from(slots, (i) => [names[i], this.causes[i]])),
      boosts: [...this.modifiers].flatMap(([slot, list]) =>
        list.map((m) => ({
          target: names[slot],
          rule: m.rule,
          owner: m.owner,
          source: m.source,
          ...(m.id && { id: m.id }),
          start: m.start / 1e6,
          end: m.end / 1e6,
          amount: m.amount,
          pulse: m.pulse,
        })),
      ),
    }
  }

  /** How many edits changed the running plan, and why others linked it again. */
  structuralWork() {
    return freeze({ revised: this.structural.revised, relinked: { ...this.structural.relinked } })
  }

  /** Change only the rows a batch touches. Undefined means that the batch needs
   * the full linker, which also reports the exact problem of a refused edit. */
  private revise(batch: readonly StructuralChange[]): EditReport | undefined {
    try {
      const report = this.reviseRows(batch)
      this.structural.revised++
      return report
    } catch (error) {
      if (!(error instanceof Relink)) throw error
      const { relinked } = this.structural
      relinked[error.reason] = (relinked[error.reason] ?? 0) + 1
    }
  }
  private revisablePlan() {
    if ('revise' in this.layout) return this.layout as RevisableLayout
    if (!this.layout.compact) throw new Relink('unsupported')
    const layout = revisable(this.layout)
    this.bind(layout)
    // The private copy keeps every slot and step, with gaps between the steps.
    this.dirty = new Uint8Array(layout.sequence.length)
    return layout
  }
  private reviseRows(batch: readonly StructuralChange[]): EditReport {
    const now = this.tick
    if (this.processors.some(({ plan }) => plan.validateStructure && !plan.requires))
      throw new Relink('processor')
    const { events, spawned, despawned, delta } = draftEdit(this.layout, batch, this.revision)
    if (this.revision >= 0xffffffff) throw new Relink('refused')
    for (const { plan } of this.processors)
      for (const { signal } of plan.samples ?? [])
        if (spawned.has(signal.entity!)) throw new Relink('refused')
    const layout = this.revisablePlan()
    const revision = layout.revise(delta)
    // Work that is due now, and the events of the batch, run inside the edit.
    const playing =
      events.length > 0 ||
      this.schedule.due <= now ||
      this.wake <= now ||
      revision.rows.some(({ timers }) =>
        timers.some(({ first, action }) => first <= 0 && !revision.rebound.has(action.id)),
      )
    // A stored value can name an entity, so check survivors after a removal.
    const affected = despawned.size || delta.reset.size || batch.some((op) => op.kind === 'store')
    const retained = (key: string) => {
      const [entity, component] = key.split('.', 2)
      return layout.stored.has(key) && !spawned.has(entity) && !delta.reset.has(entity + '.' + component)
    }
    const restore = this.checkpoint(playing)
    const edited: Edited = (this.edited = { columns: new Map(), latches: new Map() })
    const { modifiers, schedule } = this
    const { recorder } = this.ctx
    try {
      if (
        delta.removed.size + delta.changed.size &&
        !keepsLinks(layout, this.processors, this.outputSources)
      )
        throw new Relink('refused')
      this.checkReplay(layout, despawned)
      const data = affected ? storedValues(layout, batch, this.data, retained) : this.data
      this.ctx.recorder = undefined
      this.waveStart = this.pendingDeadlines = undefined
      const alarms = this.stageRows(layout, revision, edited)
      const waits = schedule.waits()
      // Gameplay resumes copies, so a refused edit still owns the originals.
      const flow =
        waits.length && (playing || revision.ended.size || revision.rebound.size)
          ? saveFlow(waits, (id) => !revision.ended.has(id))
          : undefined
      const pending = flow && restoreFlow(layout, flow, now)
      if (playing) this.schedule = schedule.copyTimers()
      this.data = data
      this.previous.clear()
      this.traces.length = 0
      this.installRows(layout, revision, alarms, pending)
      this.revision++
      for (const id of despawned) this.generations.delete(id)
      for (const id of spawned) this.generations.set(id, this.revision)
      const played = playing ? this.play(events) : undefined
      this.ctx.recorder = recorder
      this.collectChanges(revision, edited, modifiers, played)
      revision.commit()
      this.ctx.recorder?.reset('edit')
      this.entityChanges?.edit(batch, spawned, despawned)
      return freeze({
        generation: this.revision,
        spawned: [...spawned],
        despawned: [...despawned],
        cancelledWaits: flow ? waits.length - flow.waits.length : 0,
      })
    } catch (error) {
      for (const [slot, { value, cause }] of edited.columns) {
        this.ctx.values[slot] = value
        this.causes[slot] = cause
      }
      for (const [step, latch] of edited.latches) this.edges[step] = latch
      restore()
      revision.rollback()
      this.bind(layout)
      if (error instanceof Relink) throw error
      throw new Relink(error instanceof EngineFault ? 'refused' : 'fault', error)
    } finally {
      this.edited = undefined
      this.ctx.payload = 0
    }
  }
  private reserve() {
    const { names, steps, sequence } = this.layout
    const grow = <T extends Float64Array | Uint32Array | Uint8Array>(list: T, size: number): T => {
      if (list.length >= size) return list
      const next = new (list.constructor as new (size: number) => T)(
        Math.max(size, list.length + (list.length >> 1)),
      )
      next.set(list)
      return next
    }
    this.base = grow(this.base, names.length)
    this.ctx.values = grow(this.ctx.values, names.length)
    this.births = grow(this.births, names.length)
    this.edges = grow(this.edges, steps.length)
    this.dirty = grow(this.dirty, sequence.length)
    this.bind(this.layout)
  }
  /** Prepare to return to this exact state. Structural work logs the few
   * columns it changes. Only an edit that runs rules has to copy all of them. */
  private checkpoint(playing: boolean) {
    this.reserve()
    const { modifiers, modifierCount, waveStart, pendingDeadlines, wake, data, revision } = this
    const { base, births, edges, causes, streams, generations, schedule, cursor } = this
    const { values, recorder } = this.ctx
    if (playing) {
      this.base = base.slice()
      this.births = births.slice()
      this.edges = edges.slice()
      this.causes = causes.slice()
      this.streams = new Map(streams)
      this.generations = new Map(generations)
      this.ctx.values = values.slice()
    }
    return () => {
      Object.assign(this, { modifiers, modifierCount, waveStart, pendingDeadlines, wake, data })
      Object.assign(this, { base, births, edges, causes, streams, generations, schedule, cursor })
      Object.assign(this.ctx, { values, recorder })
      this.revision = revision
      this.stopped = undefined
      this.previous.clear()
      this.traces.length = this.lifecycle.length = this.outputs.length = 0
      this.decisions.length = this.diagnostics.length = 0
      this.dirty.fill(0)
      this.earliest = noStep
      this.latest = -1
    }
  }
  private checkReplay(layout: Layout, despawned: ReadonlySet<string>) {
    for (let i = this.cursor; i < this.inputs.length; i++) {
      const { event, entity, value } = this.inputs[i]
      const actions = layout.actionsFor(event, entity)
      if (
        (entity && despawned.has(entity)) ||
        !actions ||
        invalidValue(actions[0].fields, value) !== undefined
      )
        throw new EngineFault(issue('ecs.replayTarget', { kind: 'rejection', path: ['inputs', i] }))
    }
  }
  /** Give new columns their values and settle what depends on them. Returns
   * the columns whose alarms have to follow. */
  private stageRows(layout: RevisableLayout, revision: Revision, edited: Edited) {
    const { rows, fresh, released, ended, initializers } = revision
    for (const slot of fresh) {
      this.births[slot] = this.revision + 1
      this.base[slot] = this.ctx.values[slot] = layout.initial[slot]
      this.causes[slot] = layout.names[slot]
    }
    for (const row of rows) for (const step of row.steps) this.edges[step] = 0
    const kept: [number, Modifier[]][] = []
    const shortened: number[] = []
    for (const [slot, layers] of this.modifiers) {
      const gone = released.has(slot)
      const active = gone ? [] : layers.filter((m) => m.targetOwned || !ended.has(m.rule))
      this.modifierCount -= layers.length - active.length
      if (active.length) kept.push([slot, active])
      if (!gone && active.length !== layers.length) shortened.push(slot)
    }
    // A full link collects the layers column by column.
    this.modifiers = new Map(kept.sort((a, b) => layout.compareSlots(a[0], b[0])))
    for (const slot of shortened) this.refresh(slot, '$structure')
    for (const { name, slot, compute } of initializers)
      if (fresh.has(slot)) this.base[slot] = this.ctx.values[slot] = finite(compute(this.ctx), name)
    for (const row of rows) this.mark(row.steps)
    this.settle(true)
    const own = new Set(rows.flatMap((row) => row.slots))
    const alarms = new Set<number>()
    let contained = true
    for (const slot of edited.columns.keys()) {
      if (!own.has(slot)) contained = false
      if (layout.deadlines.has(slot)) alarms.add(slot)
    }
    if (contained) layout.validateRows(this.ctx, rows)
    else layout.validate(this.ctx)
    for (const row of rows)
      for (const { deadline } of row.timers) if (deadline !== undefined) alarms.add(deadline)
    for (const slot of alarms) this.validateDeadline(slot, this.ctx.values[slot])
    return alarms
  }
  /** Follow the rules that ended, started or were compiled again. */
  private installRows(
    layout: RevisableLayout,
    { rows, ended, rebound }: Revision,
    alarms: ReadonlySet<number>,
    pending: ReturnType<typeof restoreFlow> | undefined,
  ) {
    const { schedule } = this
    for (const rule of ended) {
      schedule.remove(rule)
      this.streams.delete(rule)
    }
    for (const row of rows)
      for (const timer of row.timers) {
        if (rebound.has(timer.action.id)) schedule.rebind(timer)
        else schedule.add(timer, this.tick)
      }
    for (const slot of alarms) schedule.arm(slot, this.ctx.values[slot], this.tick, true)
    if (pending) {
      schedule.cancel(() => true)
      for (const { due, resume } of pending) schedule.defer(due, resume)
    }
    this.waveStart = layout.observedChanges.size ? new Map() : undefined
    this.pendingDeadlines = layout.deadlines.size ? new Map() : undefined
    this.findNext()
  }
  /** Run the batch without letting any observer see it yet. */
  private play(events: readonly EventMessage[]): Played {
    const played: Played = { outputs: [], lives: [], decisions: [], errors: [] }
    const { options, publishTo, partitions, listeners, entityChanges } = this
    const { onEffect, onDecision, onError } = options
    this.options = {
      onEffect:
        onEffect || publishTo || this.layout.collection.level !== 'off'
          ? (e) => played.lives.push(e)
          : undefined,
      onEmit: (o) => played.outputs.push(o),
      onDecision: onDecision ? (d) => played.decisions.push(d) : undefined,
      onError: onError ? (e) => played.errors.push(e) : undefined,
    }
    this.publishTo = this.partitions = this.entityChanges = undefined
    this.listeners = new Map()
    this.active = false
    this.atomicDepth++
    try {
      this.advanceToTick(this.tick)
      for (const input of events) this.send(input.event, input.value, input.entity)
    } finally {
      this.atomicDepth--
      this.active = true
      this.options = options
      this.publishTo = publishTo
      this.partitions = partitions
      this.listeners = listeners
      this.entityChanges = entityChanges
    }
    // Check combined invariants only after the ordinary game inputs.
    this.layout.validate(this.ctx)
    if (played.outputs.length) this.partitions?.project(this.tick, played.outputs)
    return played
  }
  /** Queue what observers learn about the edit. Names of ended columns are
   * still known here. */
  private collectChanges(
    { fresh, released, ended }: Revision,
    { columns }: Edited,
    modifiers: ReadonlyMap<number, Modifier[]>,
    played?: Played,
  ) {
    const { names, compareSlots } = this.layout
    const changed = [...columns].filter(
      ([slot, { value }]) => !fresh.has(slot) && !released.has(slot) && this.ctx.values[slot] !== value,
    )
    for (const [slot, { value: before }] of changed.sort((a, b) => compareSlots(a[0], b[0]))) {
      const target = names[slot]
      const after = this.ctx.values[slot]
      if (this.listeners.has(slot) || this.entityChanges?.observes(target))
        this.previous.set(slot, before)
      if (this.options.onChange)
        this.traces.push({ time: this.time, target, before, after, rule: '$structure' })
    }
    if (this.options.onEffect || this.publishTo || this.ctx.recorder) {
      for (const [slot, layers] of modifiers)
        for (const m of layers) {
          if (released.has(slot)) notify(this.lifecycle, 'targetRemoved', this.time, names[slot], m)
          else if (!m.targetOwned && ended.has(m.rule))
            notify(this.lifecycle, 'ownerRemoved', this.time, names[slot], m)
        }
      for (const change of played?.lives ?? []) this.lifecycle.push(change)
    }
    if (played) {
      this.outputs = played.outputs
      for (const decision of played.decisions) this.decisions.push(decision)
      for (const error of played.errors) this.diagnostics.push(error)
    }
    // No registrations are released until the entire candidate is valid.
    if (this.listeners.size)
      for (const slot of released) {
        const group = this.listeners.get(slot)
        if (!group) continue
        for (const stop of group.values()) stop()
        this.listeners.delete(slot)
      }
  }

  /** Structural edits are cold-path commands. Build a candidate, rebind the
   * suspended graph by identity, then swap the plan once at a safe point. */
  edit(...parts: Part<StructuralChange>[]) {
    return attempt<EditReport>(
      () => {
        this.begin()
        let committed = false
        try {
          const batch = changes(...parts)
          const rebind = batch.some((op) => op.kind === 'replaceFunction')
          if (rebind && this.processors.length)
            throw new EngineFault(
              issue('live.incompatible', {
                kind: 'rejection',
                path: ['processors'],
                context: { restart: true },
              }),
            )
          const revised = this.revise(batch)
          if (revised) {
            committed = true
            this.flush()
            return revised
          }
          const { layout, spawned, despawned, retained, rules, events } = restructure(
            this.layout,
            batch,
            this.revision,
          )
          validateProcessorLinks(layout, this.processors)
          for (let i = this.cursor; i < this.inputs.length; i++) {
            const { event, entity, value } = this.inputs[i]
            const actions = layout.actionsFor(event, entity)
            if (
              (entity && despawned.has(entity)) ||
              !actions ||
              invalidValue(actions[0].fields, value) !== undefined
            )
              throw new EngineFault(
                issue('ecs.replayTarget', { kind: 'rejection', path: ['inputs', i] }),
              )
          }
          const outputs: Output[] = [],
            lives: EffectChange[] = [],
            decisions: Decision[] = [],
            errors: EngineIssue[] = []
          const next = new Simulation(
            layout,
            {
              seed: this.seed,
              onEffect:
                rebind || this.options.onEffect || this.publishTo || this.ctx.recorder
                  ? (e) => lives.push(e)
                  : undefined,
              onEmit: (o) => outputs.push(o),
              onDecision: rebind || this.options.onDecision ? (d) => decisions.push(d) : undefined,
              onError: this.options.onError ? (e) => errors.push(e) : undefined,
            },
            this.inputs,
            true,
          )
          next.data = storedValues(layout, batch, this.data, retained)
          next.ctx.tick = this.tick
          next.cursor = this.cursor
          next.revision = this.revision + 1
          if (next.revision > 0xffffffff)
            throw new EngineFault(issue('ecs.generationLimit', { kind: 'invariant' }))
          for (const id of next.generations.keys())
            next.generations.set(id, spawned.has(id) ? next.revision : this.generations.get(id)!)
          next.births.fill(next.revision)
          for (const slot of layout.canonical) {
            const key = layout.names[slot]
            if (!retained(key)) continue
            const previous = this.layout.slots.get(key)!
            next.births[slot] = this.births[previous]
            next.base[slot] = this.base[previous]
            next.ctx.values[slot] = this.ctx.values[previous]
            next.causes[slot] = this.causes[previous]
            const mods = this.modifiers.get(previous)
            if (mods) {
              const active = mods.filter((m) => m.targetOwned || rules.has(m.rule))
              if (active.length) next.modifiers.set(slot, active)
              next.modifierCount += active.length
              next.refresh(slot, '$structure')
            }
          }
          for (const [id, rng] of this.streams) if (rules.has(id)) next.streams.set(id, rng)
          const timers = this.schedule.timers()
          next.schedule = new Scheduler<Resume>(
            layout.timers.flatMap((timer) => {
              const id = timer.action.id
              if (timer.deadline !== undefined) {
                const due = rules.has(id) ? timers.get(id)?.due : undefined
                return [{ ...timer, first: due ?? Infinity }]
              }
              const position = rules.has(id)
                ? timers.get(id)
                : { due: this.tick + timer.first, origin: this.tick }
              if (!position) return []
              return [
                { ...timer, first: position.due, ...(timer.frequency && { origin: position.origin }) },
              ]
            }),
          )
          const flow = saveFlow(this.schedule.waits(), (id) => rules.has(id))
          const cancelledWaits = this.schedule.waiting - flow.waits.length
          if (rebind) {
            // A suspended rule has already begun. Its continuation must still
            // refer to the same expanded instructions, including call bodies.
            for (const owner of new Set(flow.waits.map((wait) => wait.owner))) {
              const before = this.layout.actions.get(owner)
              const after = layout.actions.get(owner)
              const oldPath = before && this.layout.place(before.path)
              const newPath = after && layout.place(after.path)
              const prior = oldPath && descend(this.layout.program, oldPath)
              if (!prior || !newPath || !sameData(prior, descend(layout.program, newPath)))
                throw new EngineFault(
                  issue('live.incompatible', {
                    kind: 'rejection',
                    path: oldPath ?? ['flow'],
                    context: { reason: 'activeWait', restart: true },
                  }),
                )
            }
          }
          for (const entry of restoreFlow(layout, flow, this.tick))
            next.schedule.defer(entry.due, entry.resume)
          // The candidate owns its scheduler, tentative events and state.
          // Check combined invariants only after applying its ordinary game inputs.
          next.atomicDepth++
          if (!rebind) next.initializeFields(retained)
          next.initialize()
          next.findNext()
          if (rebind) {
            // Only settle derived values and edge baselines. In particular, do not
            // consume even an input scheduled at the current tick.
            const after = next.schedule.timers()
            if (
              cancelledWaits ||
              next.modifierCount !== this.modifierCount ||
              next.streams.size !== this.streams.size ||
              timers.size !== after.size ||
              [...timers].some(([key, position]) => !sameData(position, after.get(key))) ||
              outputs.length ||
              lives.length ||
              decisions.length
            )
              throw new EngineFault(
                issue('live.incompatible', {
                  kind: 'rejection',
                  path: ['schedule'],
                  context: { restart: true },
                }),
              )
          } else {
            next.advanceToTick(this.tick)
            for (const input of events) next.send(input.event, input.value, input.entity)
          }
          next.atomicDepth--
          layout.validate(next.ctx)
          if (outputs.length) this.partitions?.project(this.tick, outputs)
          for (const slot of layout.canonical) {
            const key = layout.names[slot]
            if (!retained(key)) continue
            const previous = this.layout.slots.get(key)!
            const list = this.listeners.get(previous)
            if (list) next.listeners.set(slot, list)
            const before = this.ctx.values[previous],
              after = next.ctx.values[slot]
            if (before === after) continue
            if (list || this.entityChanges?.observes(key)) this.previous.set(slot, before)
            if (this.options.onChange)
              this.traces.push({ time: this.time, target: key, before, after, rule: '$structure' })
          }
          if (this.options.onEffect || this.publishTo || this.ctx.recorder) {
            for (const [slot, mods] of this.modifiers) {
              const key = this.layout.names[slot]
              for (const m of mods) {
                if (!retained(key)) notify(this.lifecycle, 'targetRemoved', this.time, key, m)
                else if (!m.targetOwned && !rules.has(m.rule))
                  notify(this.lifecycle, 'ownerRemoved', this.time, key, m)
              }
            }
            for (const e of lives) this.lifecycle.push(e)
          }
          // No registrations are released until the entire candidate is valid.
          for (const [slot, group] of this.listeners)
            if (!retained(this.layout.names[slot])) for (const stop of group.values()) stop()
          this.adopt(next)
          this.entityChanges?.edit(batch, spawned, despawned)
          this.ctx.recorder?.reset('edit')
          committed = true
          this.outputs = outputs
          for (const decision of decisions) this.decisions.push(decision)
          for (const error of errors) this.diagnostics.push(error)
          this.flush()
          return freeze({
            generation: this.revision,
            spawned: [...spawned],
            despawned: [...despawned],
            cancelledWaits,
          })
        } catch (error) {
          if (!committed && error instanceof EngineFault) {
            const data = this.layout.place(error.data)
            throw new EngineFault({ ...data, context: { ...data.context, committed: false } })
          }
          throw error
        } finally {
          this.end()
        }
      },
      'compile',
      'ecs.invalid',
    )
  }

  private adopt(next: Simulation) {
    this.bind(next.layout)
    this.data = next.data
    this.generations = next.generations
    this.revision = next.revision
    this.births = next.births
    this.base = next.base
    this.ctx.values = next.ctx.values
    this.ctx.tick = next.tick
    this.ctx.payload = 0
    this.schedule = next.schedule
    this.wake = next.wake
    this.pendingDeadlines = next.pendingDeadlines
    this.waveStart = next.waveStart
    this.dirty = next.dirty
    this.earliest = noStep
    this.latest = -1
    this.edges = next.edges
    this.causes = next.causes
    this.streams = next.streams
    this.modifiers = next.modifiers
    this.modifierCount = next.modifierCount
    this.listeners = next.listeners
    this.inputs = next.inputs
    this.cursor = next.cursor
    this.seed = next.seed
  }

  private bind(layout: Layout) {
    this.layout = layout
    this.steps = layout.steps
    this.sequence = layout.sequence
    this.positions = layout.positions
    this.dependents = layout.dependents
    this.names = layout.names
  }
  private mark(indices: readonly number[]) {
    const { positions } = this
    for (let index = 0; index < indices.length; index++) {
      const i = positions[indices[index]]
      this.dirty[i] = 1
      if (i < this.earliest) this.earliest = i
      if (i > this.latest) this.latest = i
    }
  }
  private publish(slot: number, after: number, rule: string) {
    const before = this.ctx.values[slot]
    if (before === after) return
    const target = this.names[slot]
    if (this.waveStart && this.layout.observedChanges.has(slot) && !this.waveStart.has(slot))
      this.waveStart.set(slot, before)
    if (this.pendingDeadlines && this.layout.deadlines.has(slot)) {
      this.validateDeadline(slot, after)
      if (!this.pendingDeadlines.has(slot)) this.pendingDeadlines.set(slot, before)
    }
    after = finite(after, target)
    if (this.edited && !this.edited.columns.has(slot))
      this.edited.columns.set(slot, { value: before, cause: this.causes[slot] })
    this.ctx.values[slot] = after
    this.causes[slot] = rule
    this.ctx.recorder?.note(
      { kind: 'change', target, before, after },
      this.layout.actions.get(rule)?.path ?? this.layout.tracePath(target),
      rule,
    )
    if (
      (this.listeners.has(slot) || this.entityChanges?.observes(target) || this.partitions?.observes) &&
      !this.previous.has(slot)
    )
      this.previous.set(slot, before)
    if (this.options.onChange) this.traces.push({ time: this.time, target, before, after, rule })
    const dependents = this.dependents[slot]
    if (dependents.length) this.mark(dependents)
  }
  private settle(initial = false) {
    // Downstream reactions always have a higher rank. A diamond therefore
    // observes both updated inputs and executes once per change set.
    const { sequence, steps } = this
    for (let i = this.earliest; i <= this.latest; i++) {
      if (!this.dirty[i]) continue
      this.dirty[i] = 0
      const id = sequence[i]
      const step = steps[id]
      if (step.kind === 'derive') {
        if (this.ctx.recorder) {
          const id = this.layout.names[step.slot]
          this.ctx.recorder.enter(id, this.layout.tracePath(id))
        }
        const value = step.compute(this.ctx)
        if (!initial && value !== this.ctx.values[step.slot]) this.remember(step.slot)
        this.publish(step.slot, value, this.names[step.slot])
      } else if (step.kind === 'changed') {
        if (initial) continue
        const { slot, direction } = step.action.change!
        const before = this.waveStart!.get(slot)!
        const after = this.ctx.values[slot]
        if (!matchesChange(direction, before, after)) continue
        // A continuation can outlive the next transition on this column.
        this.ctx.payload = { before, after }
        this.run(step.action)
      } else {
        this.ctx.recorder?.enter(step.action.id, step.action.path)
        this.ctx.links = step.action.links
        const enabled = Number(step.test(this.ctx))
        const rise = !initial && enabled && !this.edges[id]
        if (!initial && enabled !== this.edges[id]) this.changedEdges.push(id)
        if (this.edited && !this.edited.latches.has(id)) this.edited.latches.set(id, this.edges[id])
        this.edges[id] = enabled
        // Synchronous errors still reject this wave. A later continuation
        // belongs to the triggered rule, not to its already completed caller.
        if (rise) {
          // This is a new trigger. It cannot inherit the sender's record.
          this.ctx.payload = 0
          this.run(step.action)
        }
      }
    }
    this.earliest = noStep
    this.latest = -1
  }
  private refresh(slot: number, rule: string) {
    let value = this.base[slot]
    const list = this.modifiers.get(slot)
    if (list) {
      let size = 0
      for (const modifier of list) {
        if (modifier.end <= this.tick) {
          if (this.options.onEffect || this.publishTo || this.ctx.recorder)
            notify(this.lifecycle, 'expire', this.time, this.layout.names[slot], modifier)
          this.modifierCount--
          rule = modifier.rule
          continue
        }
        list[size++] = modifier
        value += contribution(modifier, this.tick)
        this.wake = Math.min(this.wake, modifier.end)
        if (modifier.pulse) rule = modifier.rule
      }
      list.length = size
      // A rollback must retain the original iteration order until the stage commits.
      if (!size && !this.staging) this.modifiers.delete(slot)
    }
    if (!Number.isFinite(value)) {
      const target = this.layout.names[slot]
      const path = this.layout.actions.get(rule)?.path ?? this.layout.pathOf(target)
      throw new EngineFault(issue('math.nonFinite', { path, context: { target, rule } }))
    }
    this.publish(slot, constrain(this.layout, slot, value), rule)
  }
  private complete(done?: Done, parent = this.ctx.recorder?.currentStage) {
    while (done) {
      if (done.kind === 'join') {
        if (this.staging) this.completedJoins.push(done)
        if (--done.remaining) return
        done = done.next
      } else if (done.kind === 'branch') {
        if (this.staging) this.completedJoins.push(done)
        const { group, index } = done
        group.states[index] = 'completed'
        if (group.states.some((s) => s !== 'completed')) return
        done = group.done
      } else {
        const { action, sequence, index, payload, recovery } = done
        const stages = sequence.stages
        const tail = index + 1 < stages.length ? { ...done, index: index + 1 } : done.done
        this.ready.push({ action, body: stages[index], payload, recovery, done: tail, parent })
        return
      }
    }
  }

  private prepare(action: Action, instructions: Instruction[], done?: Done, recovery?: Recovery) {
    const complete: Done | undefined =
      done && instructions.length > 1
        ? { kind: 'join', remaining: instructions.length, next: done }
        : done
    for (const op of instructions) this.prepareOne(action, op, complete, recovery)
  }

  private parallel(
    action: Action,
    group: Extract<Instruction, { kind: 'parallel' }>,
    done?: Done,
    recovery?: Recovery,
  ) {
    const { body, path } = group
    if (body.length === 1) return this.prepareOne(action, body[0], done, recovery)
    const track: Group | undefined = group.staged
      ? {
          kind: 'parallel',
          op: group,
          action,
          payload: this.ctx.payload,
          done,
          recovery,
          states: new Array(body.length).fill('pending'),
        }
      : undefined
    const join: Done | undefined =
      !track && done ? { kind: 'join', remaining: body.length, next: done } : undefined
    const states: BranchState[] = []
    let failed = false
    for (const op of body) {
      const deferred = this.deferrals.length,
        ready = this.ready.length
      try {
        if (track) {
          const branch: Branch = { kind: 'branch', group: track, index: states.length, parent: recovery }
          this.prepareOne(action, op, branch, branch)
        } else this.prepareOne(action, op, join, recovery)
        states.push(
          this.deferrals.length !== deferred || this.ready.length !== ready || op.kind === 'wait'
            ? 'pending'
            : 'ready',
        )
      } catch (error) {
        failed = true
        const problem = asIssue(error)
        states.push(problem)
        if (problem.kind === 'invariant') {
          while (states.length < body.length) states.push('skipped')
          break
        }
      }
    }
    if (failed) throw parallelFailure(path, states)
  }

  private prepareOne(action: Action, op: Instruction, complete?: Done, recovery?: Recovery): void {
    if (op.kind === 'wait') {
      if (complete)
        this.deferrals.push({
          time: this.tick + op.duration,
          resume: { owner: action.id, done: complete, recovery },
        })
    } else if (op.kind === 'sequence') {
      const next: Done | undefined =
        op.stages.length > 1
          ? {
              kind: 'next',
              action,
              sequence: op,
              index: 1,
              done: complete,
              payload: this.ctx.payload,
              recovery,
            }
          : complete
      this.prepare(action, op.stages[0], next, recovery)
    } else if (op.kind === 'parallel') this.parallel(action, op, complete, recovery)
    else if (op.kind === 'atomic') {
      this.ready.push({
        parent: this.ctx.recorder?.currentStage,
        action,
        body: op.body,
        payload: this.ctx.payload,
        done: complete,
        transaction: op,
        recovery,
      })
    } else if (op.kind === 'withValue') {
      const outer = this.ctx.locals
      const value =
        typeof op.value === 'function' ? op.value(this.ctx) : this.drawRandom(action, op.value)
      const binding = { op, value: finite(value, action.id), outer }
      const frame: Recovery = {
        action,
        payload: this.ctx.payload,
        done: complete,
        parent: recovery,
        binding,
      }
      this.ctx.locals = binding
      try {
        this.prepare(action, op.body, complete, frame)
      } finally {
        this.ctx.locals = outer
      }
    } else if (op.kind === 'recover') {
      const payload = this.ctx.payload
      const boundary: Recovery = {
        action,
        payload,
        done: complete,
        parent: recovery,
        trap: op,
      }
      this.ready.push({
        action,
        body: op.body,
        payload,
        done: complete,
        recovery: boundary,
        parent: this.ctx.recorder?.currentStage,
      })
    } else if ('code' in op) {
      if (op.kind === 'ensure' && op.test(this.ctx)) this.complete(complete)
      else throw new EngineFault(explain(op, this.ctx))
    } else if (op.kind === 'guard') {
      const accepted = op.test(this.ctx)
      if (this.options.onDecision)
        this.decisions.push({ time: this.time, rule: action.id, kind: op.kind, accepted })
      if (accepted) this.prepare(action, op.body, complete, recovery)
      else this.complete(complete)
    } else if (op.kind === 'chance') {
      const roll = this.roll(action)
      const accepted = roll < op.probability
      this.ctx.recorder?.note({ kind: 'test', op: 'chance', accepted, sample: roll }, op.path)
      if (this.options.onDecision)
        this.decisions.push({
          time: this.time,
          rule: action.id,
          kind: op.kind,
          probability: op.probability,
          sample: roll,
          accepted,
        })
      if (accepted) this.prepare(action, op.body, complete, recovery)
      else this.complete(complete)
    } else if ('id' in op) {
      this.writes.push({ op, value: 0 })
      this.complete(complete)
    } else {
      const value = finite(op.value(this.ctx), action.id)
      if (op.kind === 'emit') this.enqueueOutput(action, op, value)
      else this.writes.push({ op, value })
      this.complete(complete)
    }
  }
  /** Every draw advances the rule's own stream by exactly one position. */
  private roll(action: Action) {
    const state = nextStream(this.streams.get(action.id) ?? startStream(this.seed, action.id))
    this.streams.set(action.id, state)
    this.committed = true
    return sampleStream(state)
  }
  private drawRandom(action: Action, { min, max, integer, path }: Draw) {
    const left = min(this.ctx),
      right = max(this.ctx)
    if (!validRange(left, right, integer))
      throw new EngineFault(issue('random.range', { path, context: { min: left, max: right, integer } }))
    const value = scaleSample(this.roll(action), left, right, integer)
    this.ctx.recorder?.note({ kind: 'compute', op: 'random', left, right, value }, path)
    return value
  }
  private enqueueOutput(action: Action, op: Extract<Instruction, { kind: 'emit' }>, value: number) {
    this.emitted = true
    this.ctx.recorder?.note({ kind: 'output', name: op.name, value }, op.path)
    if (
      this.options.onEmit ||
      this.publishTo ||
      this.direct ||
      this.partitions?.receivers.length ||
      this.partitions?.projects ||
      this.partitions?.observes
    )
      this.outputs.push(
        Object.freeze({
          time: this.time,
          rule: action.id,
          entity: action.entity,
          name: op.name,
          value,
        }),
      )
  }
  private assigned(slot: number, op: Assignment, value: number) {
    const next = op.kind === 'increment' ? this.base[slot] + value : value
    if (!Number.isFinite(next))
      throw new EngineFault(
        issue('math.nonFinite', { path: op.path, context: { target: this.layout.names[slot] } }),
      )
    return constrain(this.layout, slot, next)
  }
  private assign(action: Action, op: Assignment, value: number) {
    const slot = action.links[op.operand]
    const next = this.assigned(slot, op, value)
    this.remember(slot)
    this.base[slot] = next
    this.publish(slot, next, action.id)
  }
  private commit(action: Action) {
    if (!this.writes.length) return
    if (this.writes.length === 1) {
      const { op, value } = this.writes[0]
      if (
        (op.kind === 'set' || op.kind === 'increment') &&
        !this.modifiers.has(action.links[op.operand])
      )
        return this.assign(action, op, value)
    }
    const batch = prepareWrites(
      action,
      this.writes,
      this.layout,
      this.tick,
      this.generations.get(action.entity)!,
      this.base,
      this.modifiers,
      this.modifierCount,
      this.options.onEffect || this.publishTo || this.ctx.recorder ? this.lifecycle : undefined,
    )
    this.modifierCount = batch.count
    for (const [slot, { base, list }] of batch.pending) {
      this.remember(slot, true)
      this.base[slot] = base
      if (list.length || this.modifiers.has(slot)) this.modifiers.set(slot, list)
      this.refresh(slot, action.id)
    }
    if (batch.removed) this.findNext()
  }
  private remember(slot: number, effects = false) {
    const i = this.touched++
    const row = (this.journal[i] ??= {
      slot: 0,
      base: 0,
      value: 0,
      cause: '',
      previous: false,
      effects: false,
    })
    row.slot = slot
    row.base = this.base[slot]
    row.value = this.ctx.values[slot]
    row.cause = this.causes[slot]
    row.previous = this.previous.size > 0 && this.previous.has(slot)
    row.effects = effects
    if (effects) row.list = this.modifiers.get(slot)
  }
  private actionFailure(action: Action, error: unknown): never {
    const problem = this.layout.place(asIssue(error))
    throw new EngineFault({
      ...problem,
      path: problem.path.length ? problem.path : this.layout.place(action.path),
      context: { ...problem.context, entity: action.entity, rule: action.id, tick: this.tick },
    })
  }
  private stageFailure(error: unknown, at: number, action?: Action): never {
    const problem = this.layout.place(asIssue(error))
    if (problem.context.tick !== undefined) throw error
    throw new EngineFault({
      ...problem,
      context: {
        ...problem.context,
        tick: at,
        ...(action && { rule: action.id, entity: action.entity }),
      },
    })
  }
  private run(action: Action, body = action.instructions, done?: Done, recovery?: Recovery) {
    this.ctx.recorder?.enter(action.id, action.path)
    this.ctx.links = action.links
    try {
      // A lone output has no pending writes or continuations to join.
      // Keep it staged until validation, just like the general case.
      const op = body[0]
      if (!done && body.length === 1 && op.kind === 'emit')
        return this.enqueueOutput(action, op, finite(op.value(this.ctx), action.id))
      if (
        !done &&
        body.length === 1 &&
        (op.kind === 'increment' || op.kind === 'set') &&
        !this.modifiers.has(action.links[op.operand])
      )
        return this.assign(action, op, finite(op.value(this.ctx), action.id))
      this.prepare(action, body, done, recovery)
      if (this.schedule.waiting + this.deferrals.length > maxWaits) tooManyWaits()
      this.commit(action)
    } catch (error) {
      this.actionFailure(action, error)
    } finally {
      if (this.writes.length) this.writes.length = 0
    }
  }
  /** A stage is visible only when its derived values and rising edges have
   * settled. Earlier sequence stages stay committed. Waits enter the heap
   * after that boundary, so a failed wave cannot leave an orphaned resume. */
  private stage(
    action?: Action,
    body?: Instruction[],
    done?: Done,
    recovery?: Recovery,
    at = this.tick,
    parent?: number,
  ) {
    const now = this.tick,
      count = this.modifierCount,
      output = this.outputs.length,
      ready = this.ready.length,
      trace = this.traces.length,
      effects = this.lifecycle.length
    const recorder = this.ctx.recorder
    const mark = recorder?.begin(at, action?.id ?? '$time', action?.path, parent) ?? 0
    if (recorder && action?.event && !body)
      recorder.note({ kind: 'input', event: action.event, value: this.ctx.payload }, [
        ...action.path,
        'trigger',
      ])
    this.staging = true
    try {
      if (action) this.run(action, body, done, recovery)
      else {
        this.ctx.tick = at
        this.mark(this.layout.temporal)
        for (const [slot, list] of this.modifiers) {
          this.remember(slot, true)
          // An expiry compacts the array. Keep the original intact for undo.
          if (list.some((layer) => layer.end <= at)) this.modifiers.set(slot, list.slice())
          this.refresh(slot, '$time')
        }
      }
      this.settle()
      if (!this.atomicDepth) {
        this.layout.validate(this.ctx)
        if (this.outputs.length !== output || now !== this.tick)
          this.partitions?.project(this.tick, this.outputs)
      }
      if (this.emitted || this.touched || this.deferrals.length || this.changedEdges.length)
        this.committed = true
      if (this.deferrals.length)
        for (const { time, resume } of this.deferrals) {
          recorder?.defer(resume)
          this.schedule.defer(time, resume)
        }
      if (recorder) {
        for (let i = effects; i < this.lifecycle.length; i++) {
          const change = this.lifecycle[i]
          recorder.note(
            { kind: 'effect', change },
            this.layout.actions.get(change.rule)?.path ?? [],
            change.rule,
          )
        }
        if (!this.atomicDepth) recorder.finish(mark, true)
      }
      if (this.savepoint) this.retain(this.savepoint)
    } catch (error) {
      if (recorder) {
        recorder.finish(mark, false)
        recorder.problem(asIssue(error))
      }
      for (let i = this.touched - 1; i >= 0; i--) {
        const entry = this.journal[i],
          slot = entry.slot
        this.base[slot] = entry.base
        this.ctx.values[slot] = entry.value
        this.causes[slot] = entry.cause
        if (!entry.previous) this.previous.delete(slot)
        if (entry.effects) {
          if (entry.list) this.modifiers.set(slot, entry.list)
          else this.modifiers.delete(slot)
        }
      }
      for (const edge of this.changedEdges) this.edges[edge] ^= 1
      for (const join of this.completedJoins) {
        if (join.kind === 'branch') join.group.states[join.index] = 'pending'
        else join.remaining++
      }
      this.modifierCount = count
      this.outputs.length = output
      this.ready.length = ready
      this.traces.length = trace
      this.lifecycle.length = effects
      this.dirty.fill(0)
      this.earliest = noStep
      this.latest = -1
      this.ctx.tick = now
      this.findNext()
      this.stageFailure(error, at, action)
    } finally {
      for (let i = 0; i < this.touched; i++) {
        const entry = this.journal[i]
        if (entry.effects) {
          if (this.modifiers.get(entry.slot)?.length === 0) this.modifiers.delete(entry.slot)
          entry.list = undefined
        }
      }
      this.touched = 0
      this.waveStart?.clear()
      if (this.changedEdges.length) this.changedEdges.length = 0
      if (this.completedJoins.length) this.completedJoins.length = 0
      if (this.deferrals.length) this.deferrals.length = 0
      this.emitted = false
      this.staging = false
    }
  }

  /** A settled stage can still belong to an unfinished transaction. */
  private retain({ slots, edges }: { slots: Undo[]; edges: number[] }) {
    for (let i = 0; i < this.touched; i++) {
      const { slot, base, value, cause, previous } = this.journal[i]
      slots.push({ slot, base, value, cause, previous })
    }
    for (const edge of this.changedEdges) edges.push(edge)
  }
  /** Atomic declarations are synchronous. Every column is journaled when it
   * first changes, so rows created later need no entry in a compiled list. */
  private transaction(task: Stage, block: Extract<Instruction, { kind: 'atomic' }>) {
    const traceStart = this.ctx.recorder?.mark ?? 0
    const enclosing = this.savepoint
    const undo = (this.savepoint = { slots: [] as Undo[], edges: [] as number[] })
    const output = this.outputs.length,
      trace = this.traces.length,
      decision = this.decisions.length
    const committed = this.committed
    const outer = this.ready,
      failures = this.failures
    this.ready = []
    this.failures = new ParallelFailures()
    try {
      this.atomicDepth++
      this.stage(task.action, block.body, undefined, undefined, this.tick, task.parent)
      this.drain()
      if (this.atomicDepth === 1) {
        this.layout.validate(this.ctx)
        if (this.outputs.length !== output) this.partitions?.project(this.tick, this.outputs)
        this.ctx.recorder?.finish(traceStart, true)
      }
      if (enclosing) {
        for (const entry of undo.slots) enclosing.slots.push(entry)
        for (const edge of undo.edges) enclosing.edges.push(edge)
      }
    } catch (error) {
      this.ctx.recorder?.finish(traceStart, false)
      for (let i = undo.slots.length - 1; i >= 0; i--) {
        const entry = undo.slots[i]
        this.base[entry.slot] = entry.base
        this.ctx.values[entry.slot] = entry.value
        this.causes[entry.slot] = entry.cause
        if (!entry.previous) this.previous.delete(entry.slot)
      }
      for (const edge of undo.edges) this.edges[edge] ^= 1
      this.outputs.length = output
      this.traces.length = trace
      this.committed = committed
      this.decisions.length = decision
      this.dirty.fill(0)
      this.earliest = noStep
      this.latest = -1
      throw error
    } finally {
      this.atomicDepth--
      this.savepoint = enclosing
      this.ready = outer
      this.failures = failures
      this.ctx.payload = task.payload
    }
    this.complete(task.done)
  }

  private abandoned(scope?: Recovery) {
    for (let frame = scope; frame; frame = frame.parent) if (frame.failed) return true
    return false
  }
  private abandon(frame: Recovery) {
    frame.failed = true
    this.schedule.cancel((resume) => this.abandoned(resume.recovery))
    this.findNext()
  }
  private recoverStage(error: unknown, scope?: Recovery) {
    let problem = this.layout.place(asIssue(error))
    for (let frame = scope; frame; frame = frame.parent) {
      if ('kind' in frame) {
        if (problem.kind === 'invariant') continue
        this.abandon(frame)
        this.failures.record(frame, problem)
        return
      }
      if (frame.cause) problem = causedBy(problem, frame.cause)
      if (!frame.trap) continue
      const { handlers } = frame.trap
      const index = handlerIndex(problem, handlers)
      if (index < 0) continue
      const branch = handlers[index]
      this.abandon(frame)
      const { action, payload, done, parent } = frame
      this.ctx.recorder?.note(
        { kind: 'recover', code: problem.code },
        [...frame.trap.path, 'handlers', index],
        action.id,
        'observed',
      )
      if (this.options.onError) this.diagnostics.push(problem)
      // A handler gets the outer continuation. Its own failure crosses the
      // original boundary with the original error attached as a cause.
      const recovery: Recovery = { action, payload, done, parent, cause: problem }
      this.ready.push({
        action,
        payload,
        body: branch.body,
        done,
        recovery,
        parent: this.ctx.recorder?.currentStage,
      })
      return
    }
    throw new EngineFault(problem)
  }

  private drain() {
    for (;;) {
      for (let i = 0; i < this.ready.length; i++) {
        const task = this.ready[i]
        const { action, body, payload, done, recovery, transaction } = task
        if (this.abandoned(recovery)) continue
        this.ctx.payload = payload
        // An atomic block starts a separate recovery stack. It still sees
        // the enclosing handler and locals until a nearer scope shadows them.
        const enclosing = this.ctx.caught
        const outer = this.ctx.locals
        this.ctx.locals = activeBinding(recovery) ?? outer
        for (let frame = recovery; frame; frame = frame.parent) {
          if (!('kind' in frame) && frame.cause) {
            this.ctx.caught = frame.cause
            break
          }
        }
        try {
          if (transaction) this.transaction(task, transaction)
          else this.stage(action, body, done, recovery, this.tick, task.parent)
        } catch (error) {
          this.recoverStage(error, recovery)
        } finally {
          this.ctx.caught = enclosing
          this.ctx.locals = outer
        }
      }
      this.ready.length = 0
      if (!this.failures.size) return
      const group = this.failures.innermost()
      const related = this.schedule.collect(this.tick, (r) => belongsTo(group, r.recovery))
      if (related.length) {
        for (const resume of related) this.complete(resume.done)
        this.findNext()
      } else this.recoverStage(this.failures.finish(group, this.tick), group.recovery)
    }
  }
  private flush(interruption?: EngineIssue, capture?: Sent) {
    if (
      !this.partitions?.projected &&
      !this.partitions?.unsettled &&
      !this.lifecycle.length &&
      !this.previous.size &&
      !this.entityChanges?.pending &&
      !this.outputs.length &&
      !this.traces.length &&
      !this.decisions.length &&
      !this.diagnostics.length &&
      !interruption
    )
      return noOutputs
    return this.deliverBatch(interruption, capture)
  }
  // Only allocate the receiver closures when something needs delivery.
  private deliverBatch(interruption?: EngineIssue, capture?: Sent) {
    let failures = 0
    let firstFailure: unknown
    let failedPath: Action['path'] = []
    // Resolve the emitting instruction only on a failed delivery. Identical
    // names in different branches are ambiguous, so keep their owning rule.
    const failed = (error: unknown, site?: string | Action['path'], output?: string) => {
      if (++failures !== 1) return
      firstFailure = error
      if (site === undefined) return
      if (typeof site !== 'string') {
        failedPath = site
        return
      }
      const action = this.layout.actions.get(site)
      if (!action) {
        failedPath = this.layout.pathOf(site)
        return
      }
      failedPath = action.path
      if (output === undefined) return
      let match: Action['path'] | undefined
      for (const op of instructionsIn(action.instructions)) {
        if (op.kind !== 'emit' || op.name !== output) continue
        if (match) return
        match = op.path
      }
      if (match) failedPath = match
    }
    let delivered = 0
    const deliver = <T>(
      fn: (item: T) => void,
      item: T,
      site: string | Action['path'],
      name?: string,
    ) => {
      delivered++
      try {
        fn(item)
      } catch (error) {
        failed(error, site, name)
      }
    }
    const installRows = this.entityChanges?.active
      ? () => this.entityChanges!.install(this.previous, this.layout.names, this.ctx.values, failed)
      : undefined
    if (this.partitions?.observes)
      this.partitions.settle(
        failed,
        this.outputs,
        !!(this.previous.size || this.lifecycle.length),
        installRows,
        { owner: this, previous: this.previous, names: this.layout.names },
      )
    else {
      if (this.partitions?.projected) this.partitions.settle(failed, this.outputs, false)
      installRows?.()()
    }
    for (const [slot, before] of this.previous) {
      const value = this.ctx.values[slot]
      const listeners = this.listeners.get(slot)
      if (before !== value && listeners)
        for (const fn of [...listeners.keys()]) {
          delivered++
          try {
            fn(value, before)
          } catch (error) {
            failed(error, this.layout.names[slot])
          }
        }
    }
    this.previous.clear()
    for (const decision of this.decisions) deliver(this.options.onDecision!, decision, decision.rule)
    this.decisions.length = 0
    for (const trace of this.traces) deliver(this.options.onChange!, trace, trace.rule)
    this.traces.length = 0
    if (this.publishTo)
      delivered += (this.options.publishers?.length ?? 0) * (this.lifecycle.length + this.outputs.length)
    let retryable = 0
    if (this.publishTo && (this.lifecycle.length || this.outputs.length))
      this.publishTo(this.tick, this.revision, this.lifecycle, this.outputs, (problem, item) => {
        if (problem.context.retryable === true) retryable++
        failed(new EngineFault(problem), item.rule, 'name' in item ? item.name : undefined)
      })
    if (this.options.onEffect)
      for (const change of this.lifecycle) deliver(this.options.onEffect, change, change.rule)
    this.lifecycle.length = 0
    if (this.partitions?.receivers.length)
      for (const output of this.outputs)
        for (const receiver of this.partitions.receivers)
          deliver(receiver, output, output.rule, output.name)
    if (this.options.onEmit)
      for (const output of this.outputs) deliver(this.options.onEmit, output, output.rule, output.name)
    const report = this.options.onError
    if (report) {
      for (const diagnostic of this.diagnostics)
        deliver((e) => report(e, 'handled'), diagnostic, diagnostic.path)
      if (interruption) deliver((e) => report(e, 'unhandled'), interruption, interruption.path)
    }
    this.diagnostics.length = 0
    if (delivered)
      this.ctx.recorder?.note(
        { kind: 'delivery', count: delivered, failed: failures, retryable },
        failedPath,
        '$publish',
        'observed',
      )
    if (capture && this.outputs.length && (failures || interruption))
      capture.outputs = Object.freeze(this.outputs.slice())
    if (failures) {
      this.outputs.length = 0
      throw new EngineFault(
        issue('delivery.failed', {
          phase: 'effect',
          message: '확정된 변경을 전달하지 못했습니다.',
          path: this.layout.place(failedPath),
          context: { committed: true, tick: this.tick, count: failures, retryable },
          cause: asIssue(firstFailure, 'effect', 'delivery.receiver'),
        }),
      )
    }
    if (this.direct && this.outputs.length) {
      const batch = this.outputs
      this.outputs = []
      return Object.freeze(batch)
    }
    this.outputs.length = 0
    return noOutputs
  }
  private interrupted(error: unknown, source: TriggerSource, capture?: Sent): never {
    this.commitDeadlines()
    this.findNext()
    if (error instanceof EngineFault && error.data.phase === 'effect') {
      // A processor may report failed delivery before the simulation has
      // drained its own committed changes. A failed flush has already emptied
      // these buffers, so this never redelivers a batch.
      try {
        this.flush(undefined, capture)
      } catch (delivery) {
        throw new EngineFault(causedBy(asIssue(delivery), error.data))
      }
      throw error
    }
    const failure = this.layout.place(asIssue(error))
    // A replay cursor or timer can have advanced even when no gameplay
    // change survived. Never infer that a failure is safe to retry.
    const problem = issue(failure.code, {
      ...failure,
      context: {
        ...failure.context,
        source,
        ...(source !== 'input' && { consumed: source === 'timer' || source === 'continuation' }),
        committed: this.committed || failure.context.committed === true,
      },
    })
    if (problem.kind === 'invariant') this.stopped = problem
    try {
      this.flush(problem, capture)
    } catch (delivery) {
      throw new EngineFault(causedBy(asIssue(delivery), problem))
    }
    throw new EngineFault(problem)
  }
  private findNext() {
    // A failed input was consumed. Rebuild the wake-up point so a second
    // input at the very same tick (or the next timer) is still reachable.
    this.wake = Infinity
    if (this.cursor < this.inputs.length) this.wake = ticks(this.inputs[this.cursor].at)
    for (const list of this.modifiers.values())
      for (const modifier of list) this.wake = Math.min(this.wake, modifier.end)
  }
  private checkIdle() {
    this.usable()
    this.partitions?.checkMutation()
    if (this.stopped) throw new EngineFault(this.stopped)
    if (this.active) busy()
  }
  private begin() {
    this.checkIdle()
    this.partitions?.checkIdle()
    this.active = true
  }
  private end() {
    this.ctx.payload = 0
    this.active = false
    this.direct = false
    if (this.outputs.length) this.outputs.length = 0
    if (this.traces.length) this.traces.length = 0
    if (this.decisions.length) this.decisions.length = 0
    if (this.lifecycle.length) this.lifecycle.length = 0
    if (this.ready.length) this.ready.length = 0
    if (this.failures.size) this.failures.clear()
    if (this.diagnostics.length) this.diagnostics.length = 0
    if (this.previous.size) this.previous.clear()
    this.entityChanges?.reset()
  }
  /** In declaration order, settle a single scalar write and at most one
   * terminal derivation. The next rule can read this result immediately.
   * General stages take over at the first handler that could change the
   * preconditions (for example by installing a modifier or a continuation). */
  private scalarAssignment(action: Action): boolean {
    const { instructions, links } = action
    const op = instructions[0]
    if (instructions.length !== 1 || (op.kind !== 'set' && op.kind !== 'increment')) return false
    const slot = links[op.operand]
    const next = this.dependents[slot]
    if (next.length > 1) return false
    const derived = next.length ? this.steps[next[0]] : undefined
    if (derived && (derived.kind !== 'derive' || this.dependents[derived.slot].length)) return false
    const ctx = this.ctx
    ctx.links = links
    let base: number
    try {
      base = this.assigned(slot, op, finite(op.value(ctx), action.id))
    } catch (error) {
      this.actionFailure(action, error)
    }
    const before = ctx.values[slot]
    if (before !== base) {
      // A pure derivation reads ctx.values. Only this one cell has to
      // change before it succeeds. Defer the base and both causes.
      try {
        ctx.values[slot] = finite(base, this.names[slot])
        if (derived) {
          const value = derived.compute(ctx)
          const column = derived.slot
          if (value !== ctx.values[column]) {
            ctx.values[column] = finite(value, this.names[column])
            this.causes[column] = this.names[column]
          }
        }
      } catch (error) {
        ctx.values[slot] = before
        this.stageFailure(error, this.tick, action)
      }
      this.causes[slot] = action.id
    }
    this.base[slot] = base
    this.committed = true
    return true
  }

  private tryBroadcast(
    actions: readonly Action[],
    value: EventValue,
    entity?: string,
    prepared?: Sent,
    sampled?: boolean,
  ) {
    const run = (this.broadcasts ??= new BroadcastRun())
    const path = actions[0].path
    if (!this.layout.settings.batchBroadcast) return run.scalar('disabled', path)
    if (entity !== undefined || actions[0].fields) return run.scalar('target', path)
    if (typeof value !== 'number' || !Number.isFinite(value)) return run.scalar('numeric', path)
    if (prepared && prepared.revision !== this.revision) return run.scalar('revision', path)
    const o = this.options
    if (
      sampled ||
      recordingSimulations.has(this) ||
      this.ctx.recorder ||
      this.listeners.size ||
      this.entityChanges?.active ||
      this.edited ||
      this.publishTo ||
      o.onChange ||
      o.onDecision ||
      o.onError ||
      o.onEffect ||
      o.onNotice
    )
      return run.scalar('observer', path)
    if (
      this.partitions ||
      this.atomicDepth ||
      this.savepoint ||
      this.modifierCount ||
      this.ready.length ||
      this.earliest !== noStep ||
      this.staging
    )
      return run.scalar('effects', path)
    return run.apply(
      this.layout,
      actions,
      value,
      this.base,
      this.ctx.values,
      this.causes,
      o.broadcastBytes,
    )
  }

  private dispatch(
    name: string,
    value: EventValue = 1,
    entity?: string,
    prepared?: Sent,
    sampled?: boolean,
  ) {
    this.committed = false
    const actions = this.layout.actionsFor(name, entity)
    if (!actions) unknownEvent(this.layout, name, entity)
    // Replay and restore already validated and detached every pending input.
    if (
      this.direct &&
      prepared?.revision !== this.revision &&
      (actions[0].fields || !Number.isFinite(value))
    )
      value = captureValue(actions[0].fields, value, name, entity)
    if (actions.length && this.tryBroadcast(actions, value, entity, prepared, sampled)) {
      this.committed = true
      return
    }
    // The linked handler list is immutable during dispatch. Use its slots
    // directly so a broadcast does not allocate an iterator result per rule.
    const { store } = this.layout.link
    let plain =
      !this.staging &&
      !this.atomicDepth &&
      !this.savepoint &&
      !this.edited &&
      !this.waveStart &&
      !this.pendingDeadlines &&
      !this.ctx.recorder &&
      !this.listeners.size &&
      !this.entityChanges?.active &&
      !this.options.onChange &&
      !this.partitions &&
      !this.modifierCount &&
      !this.ready.length &&
      this.earliest === noStep &&
      !store.ranges.length &&
      !store.limits.length
    for (let index = 0; index < actions.length; index++) {
      this.ctx.payload = value
      if (plain && this.scalarAssignment(actions[index])) continue
      plain = false
      this.stage(actions[index])
      if (this.ready.length) this.drain()
      this.commitDeadlines()
    }
  }
  trySend(name: string, value: EventValue = 1, entity?: string | EntityHandle) {
    return attempt(() => this.send(name, value, entity))
  }
  eventBuffer(capacity = 256): Result<EventBuffer> {
    return attempt(() => {
      this.checkIdle()
      this.buffers ??= {
        current: {
          halted: () => this.stopped !== undefined,
          idle: () => {
            this.checkIdle()
            return this.revision
          },
          resolve: (event, entity, path) => {
            if (entity && typeof entity !== 'string' && !this.alive(entity)) this.stale(entity.id)
            const id = typeof entity === 'string' ? entity : entity?.id
            const actions = this.layout.actionsFor(event, id)
            if (!actions) unknownEvent(this.layout, event, id, path)
            return { fields: actions[0].fields, ...(id !== undefined && { target: this.handle(id) }) }
          },
          send: (event, value, target, capture) => this.sendInput(event, value, target, capture),
        },
      }
      return eventBuffer(this.buffers, capacity)
    })
  }
  tryAdvanceToTick(tick: number) {
    return attempt(() => {
      this.advanceToTick(tick)
      return this.tick
    })
  }
  /** Sample selected columns around recorded inputs without splitting a batch
   * or running user callbacks inside dispatch. The failing input is included. */
  inputSampler(fields: readonly Ref[]) {
    this.checkIdle()
    if (fields.length > 128) throw new EngineFault(issue('replay.columns', { phase: 'validation' }))
    const slots = Array.from(fields, (ref) => ({ key: keyOf(ref), slot: this.slot(ref) }))
    const revision = this.revision,
      branch = this.branch
    const read = () => Object.fromEntries(slots.map(({ key, slot }) => [key, this.ctx.values[slot]]))
    return (tick: number) => {
      const samples: InputSample[] = []
      const result = attempt(() => {
        this.checkIdle()
        if (revision !== this.revision || branch !== this.branch) this.stale('replay')
        this.advance(checkedTick(tick, this.tick), { read, samples })
        return this.tick
      })
      return { result, samples }
    }
  }
  tryAdvanceTo(time: number) {
    return attempt(() => {
      this.advanceTo(time)
      return this.time
    })
  }
  /** Returns only effects emitted during this input. Deferred effects are
   * observed at their scheduled time by onEmit, never by a later input. */
  send(name: string, value: EventValue = 1, entity?: string | EntityHandle): readonly Output[] {
    return this.sendInput(name, value, entity)
  }
  private sendInput(name: string, value: EventValue, entity?: string | EntityHandle, capture?: Sent) {
    this.begin()
    this.direct = true
    this.committed = false
    try {
      if (entity && typeof entity !== 'string' && !this.alive(entity)) this.stale(entity.id)
      this.dispatch(name, value, typeof entity === 'string' ? entity : entity?.id, capture)
      return this.flush(undefined, capture)
    } catch (error) {
      this.interrupted(error, 'input', capture)
    } finally {
      this.end()
    }
  }
  private sample(t: number) {
    if (t === this.tick) return
    this.partitions?.beforeSample(t, () => {
      this.committed = true
    })
    const commit = this.partitions?.prepare(t)
    if (!this.layout.temporal.length && !this.modifiers.size) {
      this.partitions?.project(t, noOutputs)
      this.ctx.tick = t
    } else {
      this.stage(undefined, undefined, undefined, undefined, t)
      this.drain()
      this.commitDeadlines()
    }
    if (commit) {
      this.committed = true
      commit()
    }
  }
  /** Absolute seconds, monotonic. Recreate the run to replay from zero. */
  advanceTo(seconds: number) {
    this.checkIdle()
    this.advance(requestedTick(seconds, this.tick))
  }
  /** Absolute integer microseconds. Avoid a lossy detour through seconds. */
  advanceToTick(tick: number) {
    this.checkIdle()
    this.advance(checkedTick(tick, this.tick))
  }
  private advance(target: number, capture?: InputCapture) {
    if (target === this.tick && this.due > target) return
    this.active = true
    let source: TriggerSource = 'clock'
    this.committed = false
    try {
      if (this.schedule.due <= target) this.schedule.check(target)
      let remaining = maxTimers,
        extraSamples = maxTimers
      for (;;) {
        source = 'clock'
        const t = this.due
        if (t > target) break
        // Dynamically requested samples cannot all be counted in advance.
        // Bound them without charging a processor for an existing wake-up.
        if (t < this.wake && t < this.schedule.due && --extraSamples < 0)
          tooManyTimers(target, 'runtime', true)
        this.wake = Infinity
        this.committed = false
        this.sample(t)
        while (this.schedule.due === t) {
          if (remaining === 0 && this.schedule.timerDue) {
            source = 'clock'
            tooManyTimers(target, 'runtime', true)
          }
          const next = this.schedule.take()
          source = 'done' in next ? 'continuation' : 'timer'
          this.committed = false
          if ('done' in next) this.complete(next.done, this.ctx.recorder?.parent(next) ?? 0)
          else {
            remaining--
            this.ctx.payload = 0
            this.stage(next)
          }
          this.drain()
          this.commitDeadlines()
        }
        while (this.cursor < this.inputs.length) {
          const input = this.inputs[this.cursor]
          if (ticks(input.at) > t) {
            this.wake = Math.min(this.wake, ticks(input.at))
            break
          }
          this.cursor++
          source = 'input'
          if (!capture) this.dispatch(input.event, input.value, input.entity)
          else {
            const before = capture.read()
            try {
              this.dispatch(input.event, input.value, input.entity, undefined, true)
            } finally {
              capture.samples.push({ tick: t, cursor: this.cursor, before, values: capture.read() })
            }
          }
        }
        this.flush()
      }
      source = 'clock'
      this.committed = false
      this.sample(target)
      this.flush()
    } catch (error) {
      this.interrupted(error, source)
    } finally {
      this.end()
    }
  }
}
export type { Simulation }
