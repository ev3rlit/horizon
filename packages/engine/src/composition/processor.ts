import { CommandBoundary, type Diagnostics } from './command-boundary.js'
import { lastSimulationTick } from '../chrono/ticks.js'
import { checkTree, freeze } from '../declarations.js'
import { EngineFault, asIssue, issue, type SourcePath } from '../result.js'
import type { Output } from './events.js'
import { referenceSchema, type Ref, type Game, type DataValue } from './schema.js'
import { keyOf, type GameGraph } from './plan.js'
import type { Simulation } from './simulation.js'

/**
 * A processor owns a typed partition of one Simulation. Implementations are
 * linked explicitly, never looked up from ambient modules or saved functions.
 * prepare must only read. The returned commit observes the new clock and runs
 * before timers and inputs at that tick. Each published command is final.
 */
export type ProcessorHost = {
  simulation(): Simulation
  commands(hooks?: { guard?: () => void; onOverflow?: () => void }): CommandBoundary
  publish(name: string, value: unknown): void
  /** Re-evaluate a change outside the game clock, e.g. a visibility revision.
   * The optional update runs only after the owner accepts the request. */
  invalidate?(apply?: () => void): void
}
/** One committed input prefix, shared by every participating processor.
 * Sequence is local to the owning simulation. Restore resumes the saved position. */
export type CommitReceipt = Readonly<{
  sequence: number
  tick: number
  cause: 'initial' | 'restore' | 'game' | 'command' | 'invalidate'
  outputs: readonly Readonly<Output>[]
}>

// Borrow the existing write journal only during installation. It is cleared
// after delivery and must never become part of a saved or public receipt.
type ColumnJournal = {
  owner: Simulation
  previous: ReadonlyMap<number, number>
  names: readonly string[]
}
const journals = new WeakMap<CommitReceipt, ColumnJournal>()
export function committedColumns(receipt: CommitReceipt, owner: Simulation) {
  const journal = journals.get(receipt)
  return journal?.owner === owner ? journal : undefined
}
export type ProcessorNotice = Readonly<{
  processor: string
  tick: number
  name: string
  value: unknown
}>
/** A validated candidate for the entire output prefix at one publication boundary.
 * Commit must be infallible. External effects belong in publish, after every
 * participating partition has installed its candidate. */
export type ProcessorProjection = { commit(): void; publish?(): void }
export interface ProcessorInstance<T> {
  readonly api: T
  /** Resolve other typed partitions after every instance is open, including on restore. */
  connect?(get: <U>(key: Processor<U>) => U): void
  /** Select a committed action at the old clock, before any partition samples
   * time. Selection is pure. A later failure cannot undo this action. */
  beforeSample?(tick: number): (() => void) | undefined
  /** A pure request for the next clock sample, in absolute microseconds.
   * It must be strictly later than now. Return null while dormant. */
  nextTick?(now: number): number | null
  prepare?(tick: number): (() => void) | undefined
  /** Pure. A later stage may extend this batch or fail and keep the earlier prefix.
   * A clock sample also projects an empty batch so time-only changes can settle. */
  project?(tick: number, outputs: readonly Readonly<Output>[]): ProcessorProjection | undefined
  /** Install reads after raw projections and tracked rows. The returned
   * notification runs only once every participant has installed its reads. */
  settle?(receipt: CommitReceipt): void | (() => void)
  /** Consume installed reads at the same commit, before any external notice. */
  consume?(receipt: CommitReceipt): void | (() => void)
  output?(entity: string, name: string, value: number): void
  save(): DataValue
  dispose(): void
}
export type ProcessorDependencies = Readonly<{
  reads: readonly string[]
  writes: readonly string[]
  emits: readonly string[]
}>
/** Part of the game that a processor was linked to: an entity, an output that
 * some rule emits, or an output of one entity. */
export type Requirement = { readonly entity?: string; readonly output?: string }
export interface ProcessorPlan<T> {
  readonly dependencies: ProcessorDependencies
  /** All clients use one sequence, one diagnostics sink and the tightest drain limit. */
  readonly commands?: { limit?: number; diagnostics?: Diagnostics }
  /** Check links that may be invalidated by an entity edit. Does not open a new instance. */
  validateStructure?(game: Game, graph: GameGraph): void
  /** Everything validateStructure depends on. An edit then looks at these links
   * alone. Without them it has to link and validate the whole game again. */
  readonly requires?: readonly Requirement[]
  /** Explicit read-only views, separate from mutable component slots. */
  readonly samples?: readonly { signal: Ref; read(api: T): number }[]
  open(host: ProcessorHost, saved: DataValue | undefined): ProcessorInstance<T>
}
export interface Processor<T = unknown> {
  readonly id: string
  readonly version: number
  link(parameters: DataValue, path: SourcePath, game: Game): ProcessorPlan<T>
}
type Linked = { id: string; version: number; plan: ProcessorPlan<unknown> }
export type ProcessorState = { id: string; version: number; state: DataValue }[]
/** Processors that inspect the structure are the only reason to expand the graph. */
type Structure = { readonly ir: Game; readonly description: GameGraph }
export function linkProcessors(structure: Structure, available: readonly Processor[] = []): Linked[] {
  const game = structure.ir
  const seen = new Set<string>()
  const plans = (game.processors ?? []).map(({ id, version, parameters }, index) => {
    const path = ['processors', index]
    const matches = available.filter((p) => p.id === id)
    const problem =
      seen.has(id) || matches.length > 1
        ? 'duplicate'
        : !matches.length
          ? 'missing'
          : matches[0].version !== version
            ? 'version'
            : undefined
    if (problem)
      throw new EngineFault(
        issue('processor.' + problem, {
          phase: 'compile',
          path: [...path, problem === 'version' ? 'version' : 'id'],
          context: { id, version },
        }),
      )
    seen.add(id)
    const plan = matches[0].link(parameters, [...path, 'parameters'], game)
    return { id, version, plan }
  })
  validateProcessorLinks(structure, plans)
  return plans
}
export function validateProcessorLinks(structure: Structure, plans: readonly Linked[]) {
  if (!plans.length) return
  const game = structure.ir
  const samples = new Set<string>()
  const entities = new Set(game.entities.map((e) => e.id))
  const sinks = new Set<Diagnostics>()
  for (const [index, { plan }] of plans.entries()) {
    const path = ['processors', index]
    if (plan.commands?.diagnostics && sinks.add(plan.commands.diagnostics).size > 1)
      throw new EngineFault(issue('processor.diagnostics', { phase: 'compile', path }))
    plan.validateStructure?.(game, structure.description)
    for (const sample of plan.samples ?? []) {
      const signal = referenceSchema.required({ entity: true }).parse(sample.signal)
      const key = keyOf(signal)
      if (entities.has(signal.entity) || samples.has(key))
        throw new EngineFault(
          issue('processor.duplicateSample', { phase: 'compile', path, context: { name: key } }),
        )
      samples.add(key)
    }
  }
}

type Rows = {
  readonly entities: readonly Row[]
  rowOf(id: string): Row | undefined
}
type Row = { readonly entity: { readonly id: string }; readonly rules: readonly { emits: string[] }[] }
/** Whether an edited game still offers what its processors were linked to.
 * `sources` remembers who emitted each output, so a check rarely searches. */
export function keepsLinks(
  rows: Rows,
  plans: readonly Linked[],
  sources: Map<Requirement, string>,
): boolean {
  const emits = (row: Row | undefined, output: string) =>
    !!row?.rules.some((rule) => rule.emits.includes(output))
  return plans.every(
    ({ plan }) =>
      plan.requires?.every((link) => {
        const { entity, output } = link
        if (entity !== undefined) {
          const row = rows.rowOf(entity)
          return !!row && (output === undefined || emits(row, output))
        }
        if (output === undefined) return true
        const known = sources.get(link)
        if (known !== undefined && emits(rows.rowOf(known), output)) return true
        const source = rows.entities.find((row) => emits(row, output))
        if (source) sources.set(link, source.entity.id)
        return !!source
      }) ?? true,
  )
}

/** The owner can move on rollback. A host must never keep a candidate's
 * stale tick, listeners or command ports after the ownership transfer. */
export class Partitions {
  private readonly instances = new Map<string, ProcessorInstance<unknown>>()
  private readonly alarms: { id: string; read: (now: number) => number | null }[] = []
  private sampling = false
  readonly receivers: ((output: Output) => void)[] = []
  private readonly projections: NonNullable<ProcessorInstance<unknown>['project']>[] = []
  private readonly observers: NonNullable<ProcessorInstance<unknown>['settle']>[] = []
  private position?: { sequence: number; tick: number; generation: number }
  private reading = false
  private advancing = false
  private pending: ProcessorProjection[] = []
  private readonly samples = new Map<string, () => number>()
  private readonly boundary: CommandBoundary
  private owner: Simulation
  constructor(
    owner: Simulation,
    readonly plans: readonly Linked[],
    private readonly checkOwner: (owner: Simulation) => void,
    private deliver?: (notice: ProcessorNotice) => void,
    saved?: ProcessorState,
    sequence?: number,
  ) {
    this.owner = owner
    if (saved && saved.length !== plans.length) this.invalid()
    const limits = plans.flatMap(({ plan }) => plan.commands?.limit ?? [])
    const guards: (() => void)[] = []
    const overflow: (() => void)[] = []
    this.boundary = new CommandBoundary(
      limits.length ? Math.min(...limits) : undefined,
      () => {
        for (const stop of overflow) stop()
      },
      () => {
        if (this.sampling) throw new EngineFault(issue('processor.busy'))
        for (const guard of guards) guard()
      },
      plans.find(({ plan }) => plan.commands?.diagnostics)?.plan.commands?.diagnostics,
      {
        defer: () => this.advancing,
        settle: () => {
          if (this.position) this.finish('command', [], (error) => this.boundary.report(error))
        },
      },
    )
    try {
      for (const [index, { id, version, plan }] of plans.entries()) {
        const entry = saved?.[index]
        if (saved && (entry?.id !== id || entry.version !== version)) this.invalid()
        const instance = plan.open(
          {
            simulation: () => this.owner,
            invalidate: (apply) => {
              this.checkOwner(this.owner)
              this.checkIdle()
              if (!this.position) throw new EngineFault(issue('processor.busy'))
              this.publishCurrent('invalidate', apply)
            },
            commands: (hooks) => {
              if (hooks?.guard) guards.push(hooks.guard)
              if (hooks?.onOverflow) overflow.push(hooks.onOverflow)
              return this.boundary
            },
            publish: (name, value) =>
              this.deliver?.(Object.freeze({ processor: id, tick: this.owner.tick, name, value })),
          },
          entry?.state,
        )
        this.instances.set(id, instance)
        if (instance.nextTick) this.alarms.push({ id, read: instance.nextTick.bind(instance) })
        if (instance.project) this.projections.push(instance.project.bind(instance))
        if (instance.settle) this.observers.push(instance.settle.bind(instance))
        if (instance.output)
          this.receivers.push(({ entity, name, value }) => instance.output!(entity, name, value))
        for (const sample of plan.samples ?? [])
          this.samples.set(keyOf(sample.signal), () => sample.read(instance.api))
      }
      for (const instance of this.instances.values()) {
        instance.connect?.((key) => this.get(key))
        if (instance.consume) this.observers.push(instance.consume.bind(instance))
      }
      // Rebinding subscriptions can use commands internally. Only published
      // command numbers survive a restore, regardless of registration order.
      if (sequence !== undefined) this.boundary.restoreSequence(sequence)
    } catch (error) {
      this.dispose()
      throw error
    }
  }
  private invalid(): never {
    throw new EngineFault(issue('snapshot.processor', { phase: 'validation', path: ['processors'] }))
  }
  /** Called after the Simulation has bound these partitions and initialized fields. */
  start(saved?: { commitSequence?: number }) {
    if (saved && (saved.commitSequence !== undefined) !== Boolean(this.observers.length)) this.invalid()
    if (!this.observers.length) return
    this.position = {
      sequence: saved?.commitSequence ?? 0,
      tick: this.owner.tick,
      generation: this.owner.generation,
    }
    this.finish(saved ? 'restore' : 'initial', [], (error) => {
      throw error
    })
  }
  get observes() {
    return this.position !== undefined
  }
  get installing() {
    return this.reading
  }
  get unsettled() {
    return (
      this.position &&
      (this.owner.tick !== this.position.tick || this.owner.generation !== this.position.generation)
    )
  }
  /** A committed action outside a game flush still delivers to every reader.
   * A failing observer cannot erase or replay that action. */
  private publishCurrent(cause: 'game' | 'invalidate', apply?: () => void) {
    let failure: EngineFault | undefined
    this.finish(
      cause,
      [],
      (error) => {
        failure ??= new EngineFault(
          issue('delivery.failed', {
            phase: 'effect',
            context: { committed: true, tick: this.owner.tick },
            cause: asIssue(error, 'effect', 'delivery.receiver'),
          }),
        )
      },
      apply,
    )
    if (failure) throw failure
  }
  move(owner: Simulation, deliver?: (notice: ProcessorNotice) => void) {
    this.owner = owner
    this.deliver = deliver
  }
  checkMutation() {
    if (this.sampling) throw new EngineFault(issue('processor.busy'))
    if (this.boundary.busy) this.boundary.checkMutation()
  }
  checkIdle() {
    if (this.sampling || this.boundary.busy) throw new EngineFault(issue('processor.busy'))
  }
  /** Ask only processors that opted in. Polling, cancellation, restore and
   * owner transfer all read from the same authoritative state. */
  get due() {
    if (!this.alarms.length) return Infinity
    if (this.sampling) throw new EngineFault(issue('processor.busy'))
    const now = this.owner.tick
    let due = Infinity
    this.sampling = true
    try {
      for (const alarm of this.alarms) {
        const value = alarm.read(now)
        if (value === null) continue
        if (!Number.isSafeInteger(value) || value <= now || value > lastSimulationTick)
          throw new EngineFault(
            issue('processor.deadline', { kind: 'invariant', context: { id: alarm.id, now } }),
          )
        due = Math.min(due, value)
      }
      return due
    } finally {
      this.sampling = false
    }
  }
  get projects() {
    return this.projections.length > 0
  }
  get projected() {
    return this.pending.length > 0
  }
  project(tick: number, outputs: readonly Output[]) {
    if (!this.projects) return
    const batch = Object.freeze(outputs.slice())
    const next: ProcessorProjection[] = []
    this.sampling = true
    try {
      for (const project of this.projections) {
        const candidate = project(tick, batch)
        if (candidate) next.push(candidate)
      }
    } finally {
      this.sampling = false
    }
    // Only replace the last accepted prefix if every projection succeeded.
    this.pending = next
  }
  private finish(
    cause: CommitReceipt['cause'],
    outputs: readonly Output[],
    failed: (error: unknown) => void,
    apply?: () => void,
    journal?: ColumnJournal,
  ) {
    const position = this.position!
    this.sampling = true
    try {
      apply?.()
      if (cause !== 'initial' && cause !== 'restore') position.sequence++
      position.tick = this.owner.tick
      position.generation = this.owner.generation
      const receipt = Object.freeze({
        sequence: position.sequence,
        tick: position.tick,
        cause,
        outputs: Object.freeze(outputs.slice()),
      })
      const publications: (() => void)[] = []
      this.reading = true
      if (journal) journals.set(receipt, journal)
      try {
        for (const settle of this.observers) {
          try {
            const publish = settle(receipt)
            if (publish) publications.push(publish)
          } catch (error) {
            failed(error)
          }
        }
      } finally {
        if (journal) journals.delete(receipt)
      }
      for (const publish of publications) {
        try {
          publish()
        } catch (error) {
          failed(error)
        }
      }
    } finally {
      this.reading = false
      this.sampling = false
    }
  }
  settle(
    failed: (error: unknown) => void,
    outputs: readonly Output[],
    changed: boolean,
    installRows?: () => () => void,
    journal?: ColumnJournal,
  ) {
    const batch = this.pending
    this.pending = []
    let installed = 0
    let notifyRows: (() => void) | undefined
    // A visibility predicate is a read. It must not start an actor command
    // against a half-installed game while a row source is being prepared.
    this.sampling = this.observes
    try {
      for (const candidate of batch) {
        try {
          candidate.commit()
          batch[installed++] = candidate
        } catch (error) {
          failed(error)
        }
      }
      notifyRows = installRows?.()
    } finally {
      this.sampling = false
    }
    if (this.observes && (changed || outputs.length || installed || this.unsettled))
      this.finish('game', outputs, failed, undefined, journal)
    for (let i = 0; i < installed; i++) {
      try {
        batch[i].publish?.()
      } catch (error) {
        failed(error)
      }
    }
    notifyRows?.()
    if (this.observes) this.boundary.resume(failed)
  }
  get<T>(key: Pick<Processor<T>, 'id' | 'version'> & Partial<Processor<T>>): T {
    const instance = this.instances.get(key.id)
    if (!instance || !this.plans.some((p) => p.id === key.id && p.version === key.version))
      throw new EngineFault(
        issue('processor.missing', { context: { id: key.id, version: key.version } }),
      )
    return instance.api as T
  }
  sample(signal: Ref) {
    if (!this.installing) this.checkIdle()
    const value = this.samples.get(keyOf(signal))?.()
    if (value === undefined || !Number.isFinite(value))
      throw new EngineFault(issue('processor.sample', { context: { name: keyOf(signal) } }))
    return value
  }
  save() {
    this.checkIdle()
    const processors = this.plans.map(({ id, version }) => {
      const state = this.instances.get(id)!.save()
      checkTree(state, 4_000_000, 76)
      return { id, version, state: structuredClone(state) }
    })
    return {
      processors,
      commandSequence: this.boundary.sequence,
      ...(this.position && { commitSequence: this.position.sequence }),
    }
  }
  beforeSample(tick: number, committed: () => void) {
    for (const instance of this.instances.values()) {
      const action = instance.beforeSample?.(tick)
      if (action) {
        committed()
        const previous = this.position?.sequence
        try {
          action()
        } finally {
          // A nested command may have already published this old-clock action.
          if (previous !== undefined && this.position?.sequence === previous) this.publishCurrent('game')
        }
      }
    }
  }
  prepare(tick: number) {
    const changes: { id: string; commit: () => void }[] = []
    for (const [id, instance] of this.instances) {
      const commit = instance.prepare?.(tick)
      if (commit) changes.push({ id, commit })
    }
    return () => {
      // The clock is already visible. Skipping the rest would silently lose
      // their deadlines since a retry at the same tick does not resample time.
      let failure: EngineFault | undefined
      this.advancing = this.observes
      try {
        for (const { id, commit } of changes) {
          try {
            commit()
          } catch (error) {
            if (failure) continue
            const problem = asIssue(error, 'runtime', 'processor.commit')
            failure = new EngineFault(
              issue(problem.code, {
                ...problem,
                context: { ...problem.context, id, committed: true },
              }),
            )
          }
        }
      } finally {
        this.advancing = false
      }
      if (failure) throw failure
    }
  }
  // A failed release is reported after every owner is closed. During a
  // rollback the validated branch still takes over at the same boundary.
  dispose() {
    this.position = undefined
    this.observers.length = 0
    this.deliver = undefined
    this.receivers.length = 0
    this.projections.length = 0
    this.pending.length = 0
    this.alarms.length = 0
    let failure: EngineFault | undefined
    for (const [id, instance] of this.instances) {
      try {
        instance.dispose()
      } catch (error) {
        failure ??= new EngineFault(
          issue('processor.dispose', {
            phase: 'effect',
            context: { id, committed: true },
            cause: asIssue(error, 'effect'),
          }),
        )
      }
    }
    this.instances.clear()
    this.samples.clear()
    return failure
  }
}

export const processorDependencies = (plans: readonly Linked[]) =>
  freeze(plans.map(({ id, version, plan }) => ({ id, version, ...structuredClone(plan.dependencies) })))
