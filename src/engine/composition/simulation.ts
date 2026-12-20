import { collectDefinitions } from './assembly.js'
import { storedValues } from './data.js'
import { editInputs, type FieldSource, type FieldDescription } from './model.js'
import { nextStream, sampleStream, startStream } from '../random.js'
import {
  EngineFault,
  asIssue,
  attempt,
  causedBy,
  issue,
  type EngineIssue,
  type Result,
} from '../result.js'
import { releaseOnce } from '../subscription.js'
import { canonical } from '../interval.js'
import {
  changes,
  restructure,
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
import { checkTree, freeze } from '../declarations.js'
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
  linkGame,
  ticks,
  type Context,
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
import { failurePaths } from './failure-paths.js'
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
  seed?: number
  inputs?: readonly GameInput[]
  onEffect?: (event: EffectChange) => void
  onEmit?: (output: Output) => void
  onChange?: (trace: Trace) => void
  onDecision?: (decision: Decision) => void
  /** Handled means a recovery branch accepted the issue. That branch
   * can itself fail now or when a continuation resumes. */
  onError?: (error: EngineIssue, handling: ErrorHandling) => void
}
export type Observers = Omit<SimulationOptions, 'inputs' | 'seed'>
type Listener = (value: number, previous: number) => void
type Subscriptions = Map<Listener, () => void>

type Action = Layout['timers'][number]['action']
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
  failurePaths(rule?: string): ReturnType<typeof failurePaths>
  has(ref: Ref): boolean
  sourceOf(ref: Ref): FieldSource | undefined
  fields(entity: string): readonly FieldDescription[]
  withInitial(...changes: Part<InitialChange>[]): GamePlan
  checkDuration(seconds: number): void
  restore(snapshot: unknown, observers?: Observers): Simulation
  tryRestore(snapshot: unknown, observers?: Observers): ReturnType<typeof restoreGameResult>
}
export function restoreGame(
  snapshot: unknown,
  observers: Observers = {},
  options: CompileOptions = {},
): Simulation {
  const saved = readSnapshot(snapshot)
  const layout = linkGame(
    freeze(saved.game),
    options.algebra ? algebra(standardAlgebra, options.algebra) : standardAlgebra,
  )
  freeze(layout.description)
  return Simulation.from(layout, saved, observers)
}
export const restoreGameResult = (snapshot: unknown, observers?: Observers, options?: CompileOptions) =>
  attempt(() => restoreGame(snapshot, observers, options), 'validation', 'snapshot.invalid')
export const compileGameResult = (source: unknown, options?: CompileOptions) =>
  attempt(() => compileGame(source, options), 'compile', 'composition.invalid')
export function compileGame(source: unknown, options: CompileOptions = {}): GamePlan {
  checkTree(source)
  const ir = freeze(collectDefinitions(gameSchema.parse(source)))
  const layout = linkGame(
    ir,
    options.algebra ? algebra(standardAlgebra, options.algebra) : standardAlgebra,
  )
  const routes: EventRoutes = {
    accepts: (event, entity) => layout.actionsFor(event, entity) !== undefined,
    fieldsFor: layout.fieldsFor,
    requiresTarget: layout.requiresTarget,
    missingComponents: layout.missingComponents,
  }
  function prepare(options: SimulationOptions = {}) {
    return new Simulation(layout, options, prepareInputs(options.inputs, routes))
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
    graph: freeze(layout.description),
    ...observations(layout),
    failurePaths: (rule?: string) => failurePaths(layout, rule),
    has: (ref: Ref) => layout.slots.has(keyOf(ref)),
    sourceOf: (ref: Ref) => {
      const field = layout.sources.get(keyOf(ref))
      if (!field) return
      const { schema, initial, ...source } = field
      return freeze(source)
    },
    fields(entity: string) {
      return freeze(layout.fieldTable.get(entity) ?? [])
    },
    withInitial(...parts: Part<InitialChange>[]) {
      checkTree(parts)
      const updates = initialChangeSchema.array().min(1).parse(parts.flat())
      return compileGame(editInputs(ir, layout.sources, updates), options)
    },
    ...routes,
    checkDuration,
    ...recordings(routes, checkDuration, (seed, inputs) =>
      factory<Observers>((observers) => new Simulation(layout, { ...observers, seed }, inputs)),
    ),
    restore(data: unknown, observers: Observers = {}) {
      return Simulation.from(layout, readSnapshot(data), observers)
    },
    tryRestore(data: unknown, observers: Observers = {}) {
      return attempt(
        () => Simulation.from(layout, readSnapshot(data), observers),
        'validation',
        'snapshot.invalid',
      )
    },
    ...factory(prepare),
  })
}

/** One private state store per run. Compiled code and the graph are shareable. */
class Simulation {
  private base: Float64Array
  private readonly ctx: Context
  private schedule: Scheduler<Resume>
  private dirty: Uint8Array
  private edges: Uint8Array
  private causes: string[]
  private streams = new Map<string, number>()
  private modifiers = new Map<number, Modifier[]>()
  private listeners = new Map<number, Subscriptions>()
  private readonly previous = new Map<number, number>()
  private outputs: Output[] = []
  private direct = false
  private buffers?: BufferOwner
  // Per input, including every broadcast target. Output visibility cannot
  // depend on whether a headless host installed an observer.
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
  private earliest = Infinity
  private latest = -1
  // The heap may move in either direction. Cache only replay and expiry
  // times so replacing the earliest alarm cannot leave a stale wake-up.
  private wake = Infinity
  private pendingDeadlines?: Map<number, number>
  private waveStart?: Map<number, number>
  private get due() {
    return Math.min(this.wake, this.schedule.due)
  }
  private active = false
  private branch = 0
  private disposed = false
  private stopped?: EngineIssue
  private modifierCount = 0
  private cursor = 0
  private seed: number
  private atomicDepth = 0
  private revision = 1
  private data = new Map<string, StoredChange>()
  private generations: Map<string, number>
  private births: Uint32Array

  constructor(
    private layout: Layout,
    private options: SimulationOptions,
    private inputs: GameInput[],
    restoring = false,
  ) {
    this.seed = canonical(options.seed ?? 0)
    if (!Number.isInteger(this.seed) || this.seed < 0 || this.seed > 0xffffffff) invalidSeed()
    this.base = layout.initial.slice()
    this.ctx = { values: layout.initial.slice(), tick: 0, payload: 0 }
    this.schedule = new Scheduler(layout.timers)
    if (inputs.length) this.wake = ticks(inputs[0].at)
    this.dirty = new Uint8Array(layout.steps.length)
    this.edges = new Uint8Array(layout.steps.length)
    this.causes = layout.names.slice()
    this.births = new Uint32Array(layout.names.length).fill(this.revision)
    this.generations = new Map(layout.ir.entities.map((e) => [e.id, this.revision]))
    if (restoring) return
    this.initializeFields()
    this.initialize()
  }
  static from(layout: Layout, s: Snapshot, observers: Observers) {
    const parts = unpack(layout, s)
    const run = new Simulation(layout, { ...observers, seed: s.seed }, s.inputs, true)
    run.ctx.tick = canonical(s.tick)
    run.revision = s.revision
    if (s.data) run.data = storedValues(layout, s.data)
    run.generations = parts.generations
    run.births.set(s.births)
    run.base.set(s.base)
    run.ctx.values.set(s.base)
    run.cursor = s.cursor
    run.streams = parts.streams
    run.modifiers = parts.modifiers
    run.modifierCount = parts.count
    run.schedule = new Scheduler<Resume>(parts.timers)
    for (const { due, resume } of parts.pending) run.schedule.defer(due, resume)
    for (const slot of run.modifiers.keys()) run.refresh(slot, '$restore')
    run.initialize(parts.checkDeadlines)
    run.causes = s.causes
    run.findNext()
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
      return freeze<Snapshot>({
        kind: 'everlight.snapshot',
        version: 1,
        game: this.ir,
        tick: this.tick,
        seed: this.seed,
        inputs: this.inputs.map((input) => ({ ...input })),
        cursor: this.cursor,
        revision: this.revision,
        generations: this.ir.entities.map((e) => this.generations.get(e.id)!),
        births: [...this.births],
        base: [...this.base],
        ...(this.data.size && { data: [...this.data.values()] }),
        causes: [...this.causes],
        modifiers: Array.from(this.modifiers, ([slot, layers]) => ({
          slot,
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
          const candidate = Simulation.from(this.layout, readSnapshot(data), this.options)
          this.detachListeners()
          this.adopt(candidate)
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
    if (this.buffers) {
      this.buffers.current = undefined
      this.buffers = undefined
    }
    for (const group of this.listeners.values()) for (const stop of group.values()) stop()
    this.listeners.clear()
  }
  dispose() {
    if (this.disposed) return
    if (this.active) busy()
    this.disposed = true
    this.detachListeners()
    this.options = {}
    this.data.clear()
    this.inputs = []
    this.schedule = new Scheduler<Resume>([])
    this.modifiers.clear()
    this.streams.clear()
    this.wake = Infinity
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
    this.dirty.fill(1)
    this.earliest = 0
    this.latest = this.dirty.length - 1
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
          path: this.layout.deadlines.get(slot)!,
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
    return Number.isFinite(this.due) ? this.due : null
  }
  /** Next armed occurrence of each timer, including unconsumed siblings.
   * Replay inputs, modifier expiry and wait continuations are separate. */
  timerQueue(): Result<readonly ScheduledTimer[]> {
    return attempt(() => {
      this.usable()
      return freeze(this.schedule.queue())
    })
  }
  get time() {
    return this.ctx.tick / 1e6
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
    return freeze(this.layout.fieldTable.get(entity) ?? [])
  }
  relations(entity: string, role: string, reverse = false) {
    this.usable()
    return [...this.layout.relationships.adjacent(entity, role, reverse)]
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
  query(...required: string[]) {
    return (
      this.layout.columns
        .get(required[0])
        ?.filter((id) => required.every((k) => this.layout.members.has(id + '.' + k))) ?? []
    )
  }
  select(id: string) {
    this.usable()
    const run = this.layout.queries.get(id)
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

  inspect() {
    const { names } = this.layout
    return {
      time: this.time,
      waiting: this.schedule.waiting,
      next: Number.isFinite(this.due) ? this.due / 1e6 : null,
      values: Object.fromEntries(names.map((name, i) => [name, this.ctx.values[i]])),
      causes: Object.fromEntries(names.map((name, i) => [name, this.causes[i]])),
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

  /** Structural edits are cold-path commands. Build a candidate, rebind the
   * suspended graph by identity, then swap the plan once at a safe point. */
  edit(...parts: Part<StructuralChange>[]) {
    return attempt<EditReport>(
      () => {
        this.begin()
        let committed = false
        try {
          const batch = changes(...parts)
          const { layout, spawned, despawned, retained, rules, events } = restructure(
            this.layout,
            batch,
            this.revision,
          )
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
              onEffect: this.options.onEffect ? (e) => lives.push(e) : undefined,
              onEmit: (o) => outputs.push(o),
              onDecision: this.options.onDecision ? (d) => decisions.push(d) : undefined,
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
          for (const [key, slot] of layout.slots) {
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
          for (const entry of restoreFlow(layout, flow, this.tick))
            next.schedule.defer(entry.due, entry.resume)
          // The candidate owns its scheduler, tentative events and state.
          // Check combined invariants only after applying its ordinary game inputs.
          next.atomicDepth++
          next.initializeFields(retained)
          next.initialize()
          next.findNext()
          next.advanceToTick(this.tick)
          for (const input of events) next.send(input.event, input.value, input.entity)
          next.atomicDepth--
          layout.validate(next.ctx)
          for (const [key, slot] of layout.slots) {
            if (!retained(key)) continue
            const previous = this.layout.slots.get(key)!
            const list = this.listeners.get(previous)
            if (list) next.listeners.set(slot, list)
            const before = this.ctx.values[previous],
              after = next.ctx.values[slot]
            if (before === after) continue
            if (list) this.previous.set(slot, before)
            if (this.options.onChange)
              this.traces.push({ time: this.time, target: key, before, after, rule: '$structure' })
          }
          if (this.options.onEffect) {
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
          committed = true
          this.outputs = outputs
          this.decisions.push(...decisions)
          this.diagnostics.push(...errors)
          this.flush()
          return freeze({
            generation: this.revision,
            spawned: [...spawned],
            despawned: [...despawned],
            cancelledWaits,
          })
        } catch (error) {
          if (!committed && error instanceof EngineFault)
            throw new EngineFault({
              ...error.data,
              context: { ...error.data.context, committed: false },
            })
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
    this.layout = next.layout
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
    this.earliest = Infinity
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

  private mark(indices: number[]) {
    for (const i of indices) {
      this.dirty[i] = 1
      this.earliest = Math.min(this.earliest, i)
      this.latest = Math.max(this.latest, i)
    }
  }
  private publish(slot: number, after: number, rule: string) {
    const before = this.ctx.values[slot]
    if (before === after) return
    const target = this.layout.names[slot]
    if (this.waveStart && this.layout.observedChanges.has(slot) && !this.waveStart.has(slot))
      this.waveStart.set(slot, before)
    if (this.pendingDeadlines && this.layout.deadlines.has(slot)) {
      this.validateDeadline(slot, after)
      if (!this.pendingDeadlines.has(slot)) this.pendingDeadlines.set(slot, before)
    }
    after = finite(after, target)
    this.ctx.values[slot] = after
    this.causes[slot] = rule
    if (this.listeners.has(slot) && !this.previous.has(slot)) this.previous.set(slot, before)
    if (this.options.onChange) this.traces.push({ time: this.time, target, before, after, rule })
    this.mark(this.layout.dependents[slot])
  }
  private settle(initial = false) {
    // Downstream reactions always have a higher rank. A diamond therefore
    // observes both updated inputs and executes once per change set.
    for (let i = this.earliest; i <= this.latest; i++) {
      if (!this.dirty[i]) continue
      this.dirty[i] = 0
      const step = this.layout.steps[i]
      if (step.kind === 'derive') {
        const value = step.compute(this.ctx)
        if (!initial && value !== this.ctx.values[step.slot]) this.remember(step.slot)
        this.publish(step.slot, value, this.layout.names[step.slot])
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
        const enabled = Number(step.test(this.ctx))
        const rise = !initial && enabled && !this.edges[i]
        if (!initial && enabled !== this.edges[i]) this.changedEdges.push(i)
        this.edges[i] = enabled
        // Synchronous errors still reject this wave. A later continuation
        // belongs to the triggered rule, not to its already completed caller.
        if (rise) {
          // This is a new trigger. It cannot inherit the sender's record.
          this.ctx.payload = 0
          this.run(step.action)
        }
      }
    }
    this.earliest = Infinity
    this.latest = -1
  }
  private refresh(slot: number, rule: string) {
    let value = this.base[slot]
    const list = this.modifiers.get(slot)
    if (list) {
      let size = 0
      for (const modifier of list) {
        if (modifier.end <= this.tick) {
          if (this.options.onEffect)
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
      const path =
        this.layout.actions.get(rule)?.path ??
        this.layout.description.nodes.find((node) => node.id === target)?.path ??
        []
      throw new EngineFault(issue('math.nonFinite', { path, context: { target, rule } }))
    }
    this.publish(slot, constrain(this.layout, slot, value), rule)
  }
  private complete(done?: Done) {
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
        this.ready.push({ action, body: stages[index], payload, recovery, done: tail })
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
        action,
        body: op.body,
        payload: this.ctx.payload,
        done: complete,
        transaction: op,
        recovery,
      })
    } else if (op.kind === 'withValue') {
      const outer = this.ctx.locals
      const binding = { op, value: finite(op.value(this.ctx), action.id), outer }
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
      this.ready.push({ action, body: op.body, payload, done: complete, recovery: boundary })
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
      const state = nextStream(this.streams.get(action.id) ?? startStream(this.seed, action.id))
      this.streams.set(action.id, state)
      this.committed = true
      const roll = sampleStream(state)
      const accepted = roll < op.probability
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
      if (op.kind === 'emit') {
        this.emitted = true
        if (this.options.onEmit || this.direct)
          this.outputs.push(
            Object.freeze({
              time: this.time,
              rule: action.id,
              entity: action.entity,
              name: op.name,
              value,
            }),
          )
      } else this.writes.push({ op, value })
      this.complete(complete)
    }
  }
  private assign(
    action: Action,
    op: Extract<Instruction, { kind: 'set' | 'increment' }>,
    value: number,
  ) {
    const slot = op.slot
    const next = op.kind === 'increment' ? this.base[slot] + value : value
    if (!Number.isFinite(next))
      throw new EngineFault(
        issue('math.nonFinite', { path: op.path, context: { target: this.layout.names[slot] } }),
      )
    this.remember(slot)
    this.base[slot] = constrain(this.layout, slot, next)
    this.publish(slot, this.base[slot], action.id)
  }
  private commit(action: Action) {
    if (!this.writes.length) return
    if (this.writes.length === 1) {
      const { op, value } = this.writes[0]
      if ((op.kind === 'set' || op.kind === 'increment') && !this.modifiers.has(op.slot))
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
      this.options.onEffect ? this.lifecycle : undefined,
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
  private run(action: Action, body = action.instructions, done?: Done, recovery?: Recovery) {
    try {
      // A solitary scalar write needs no buffer or continuation to join.
      const op = body[0]
      if (
        !done &&
        body.length === 1 &&
        (op.kind === 'increment' || op.kind === 'set') &&
        !this.modifiers.has(op.slot)
      )
        return this.assign(action, op, finite(op.value(this.ctx), action.id))
      this.prepare(action, body, done, recovery)
      if (this.schedule.waiting + this.deferrals.length > maxWaits) tooManyWaits()
      this.commit(action)
    } catch (error) {
      const problem = asIssue(error)
      throw new EngineFault({
        ...problem,
        path: problem.path.length ? problem.path : action.path,
        context: { ...problem.context, entity: action.entity, rule: action.id, tick: this.tick },
      })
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
  ) {
    const now = this.tick,
      count = this.modifierCount,
      output = this.outputs.length,
      ready = this.ready.length,
      trace = this.traces.length,
      effects = this.lifecycle.length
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
      if (!this.atomicDepth) this.layout.validate(this.ctx)
      if (this.emitted || this.touched || this.deferrals.length || this.changedEdges.length)
        this.committed = true
      for (const { time, resume } of this.deferrals) this.schedule.defer(time, resume)
    } catch (error) {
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
      this.earliest = Infinity
      this.latest = -1
      this.ctx.tick = now
      this.findNext()
      const problem = asIssue(error)
      if (problem.context.tick !== undefined) throw error
      throw new EngineFault({
        ...problem,
        context: {
          ...problem.context,
          tick: at,
          ...(action && { rule: action.id, entity: action.entity }),
        },
      })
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

  /** Atomic declarations are synchronous. Only values reachable from their
   * compiled write set are journaled; unrelated ECS columns never get copied. */
  private transaction(task: Stage, block: Extract<Instruction, { kind: 'atomic' }>) {
    const { slots, edges } = block.save
    const undo = slots.map((slot) => ({
      slot,
      base: this.base[slot],
      value: this.ctx.values[slot],
      cause: this.causes[slot],
      previous: this.previous.has(slot),
    }))
    const latches = edges.map((i) => this.edges[i])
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
      this.stage(task.action, block.body)
      this.drain()
      if (this.atomicDepth === 1) this.layout.validate(this.ctx)
    } catch (error) {
      for (const entry of undo) {
        this.base[entry.slot] = entry.base
        this.ctx.values[entry.slot] = entry.value
        this.causes[entry.slot] = entry.cause
        if (!entry.previous) this.previous.delete(entry.slot)
      }
      for (const [i, index] of edges.entries()) this.edges[index] = latches[i]
      this.outputs.length = output
      this.traces.length = trace
      this.committed = committed
      this.decisions.length = decision
      this.dirty.fill(0)
      this.earliest = Infinity
      this.latest = -1
      throw error
    } finally {
      this.atomicDepth--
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
    let problem = asIssue(error)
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
      if (this.options.onError) this.diagnostics.push(problem)
      // A handler gets the outer continuation. Its own failure crosses the
      // original boundary with the original error attached as a cause.
      const recovery: Recovery = { action, payload, done, parent, cause: problem }
      this.ready.push({ action, payload, body: branch.body, done, recovery })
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
          else this.stage(action, body, done, recovery)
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
      !this.lifecycle.length &&
      !this.previous.size &&
      !this.outputs.length &&
      !this.traces.length &&
      !this.decisions.length &&
      !this.diagnostics.length &&
      !interruption
    )
      return noOutputs
    let failures: unknown[] | undefined
    const deliver = <T>(fn: (item: T) => void, item: T) => {
      try {
        fn(item)
      } catch (error) {
        ;(failures ??= []).push(error)
      }
    }
    for (const [slot, before] of this.previous) {
      const value = this.ctx.values[slot]
      const listeners = this.listeners.get(slot)
      if (before !== value && listeners)
        for (const fn of [...listeners.keys()]) {
          try {
            fn(value, before)
          } catch (error) {
            ;(failures ??= []).push(error)
          }
        }
    }
    this.previous.clear()
    for (const decision of this.decisions) deliver(this.options.onDecision!, decision)
    this.decisions.length = 0
    for (const trace of this.traces) deliver(this.options.onChange!, trace)
    this.traces.length = 0
    for (const change of this.lifecycle) deliver(this.options.onEffect!, change)
    this.lifecycle.length = 0
    if (this.options.onEmit) for (const output of this.outputs) deliver(this.options.onEmit, output)
    const report = this.options.onError
    if (report) {
      for (const diagnostic of this.diagnostics) deliver((e) => report(e, 'handled'), diagnostic)
      if (interruption) deliver((e) => report(e, 'unhandled'), interruption)
    }
    this.diagnostics.length = 0
    if (capture && this.outputs.length && (failures || interruption))
      capture.outputs = Object.freeze(this.outputs.slice())
    if (failures) {
      this.outputs.length = 0
      throw new EngineFault(
        issue('delivery.failed', {
          phase: 'effect',
          message: '확정된 변경을 전달하지 못했습니다.',
          context: { committed: true, tick: this.tick, count: failures.length },
          cause: asIssue(failures[0], 'effect', 'delivery.receiver'),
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
    if (error instanceof EngineFault && error.data.phase === 'effect') throw error
    const failure = asIssue(error)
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
    if (this.stopped) throw new EngineFault(this.stopped)
    if (this.active) busy()
  }
  private begin() {
    this.checkIdle()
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
  }
  private dispatch(name: string, value: EventValue = 1, entity?: string, prepared?: Sent) {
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
    for (const action of actions) {
      this.ctx.payload = value
      this.stage(action)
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
    if (!this.layout.temporal.length && !this.modifiers.size) {
      this.ctx.tick = t
      return
    }
    this.stage(undefined, undefined, undefined, undefined, t)
    this.drain()
    this.commitDeadlines()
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
  private advance(target: number) {
    if (target === this.tick && this.due > target) return
    this.active = true
    let source: TriggerSource = 'clock'
    this.committed = false
    try {
      if (this.schedule.due <= target) this.schedule.check(target)
      let remaining = maxTimers
      while (this.due <= target) {
        const t = this.due
        this.wake = Infinity
        source = 'clock'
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
          if ('done' in next) this.complete(next.done)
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
          this.dispatch(input.event, input.value, input.entity)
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
