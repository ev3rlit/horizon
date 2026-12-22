import { CommandBoundary } from './command-boundary.js'
import { checkTree, freeze } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import { referenceSchema, type Ref, type Game, type DataValue } from './schema.js'
import { keyOf } from './plan.js'
import type { Simulation } from './simulation.js'

/**
 * A processor owns a typed partition of one Simulation. Implementations are
 * linked explicitly, never looked up from ambient modules or saved functions.
 * prepare must only read. The returned commit observes the new clock and runs
 * before timers and inputs at that tick. Each published command is final.
 */
export type ProcessorHost = {
  simulation(): Simulation
  commands(...options: ConstructorParameters<typeof CommandBoundary>): CommandBoundary
  publish(name: string, value: unknown): void
}
export type ProcessorNotice = Readonly<{
  processor: string
  tick: number
  name: string
  value: unknown
}>
export interface ProcessorInstance<T> {
  readonly api: T
  prepare?(tick: number): (() => void) | undefined
  output?(entity: string, name: string, value: number): void
  save(): DataValue
  dispose(): void
}
export type ProcessorDependencies = Readonly<{
  reads: readonly string[]
  writes: readonly string[]
  emits: readonly string[]
}>
export interface ProcessorPlan<T> {
  readonly dependencies: ProcessorDependencies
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
export function linkProcessors(game: Game, available: readonly Processor[] = []): Linked[] {
  const seen = new Set<string>()
  const samples = new Set<string>()
  const entities = new Set(game.entities.map((e) => e.id))
  return (game.processors ?? []).map(({ id, version, parameters }, index) => {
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
    for (const sample of plan.samples ?? []) {
      const signal = referenceSchema.required({ entity: true }).parse(sample.signal)
      const key = keyOf(signal)
      if (entities.has(signal.entity) || samples.has(key))
        throw new EngineFault(
          issue('processor.duplicateSample', { phase: 'compile', path, context: { name: key } }),
        )
      samples.add(key)
    }
    return { id, version, plan }
  })
}

/** The owner can move on rollback. A host must never keep a candidate's
 * stale tick, listeners or command ports after the ownership transfer. */
export class Partitions {
  private readonly instances = new Map<string, ProcessorInstance<unknown>>()
  private readonly samples = new Map<string, () => number>()
  private boundary?: CommandBoundary
  private owner: Simulation
  constructor(
    owner: Simulation,
    readonly plans: readonly Linked[],
    private deliver?: (notice: ProcessorNotice) => void,
    saved?: ProcessorState,
  ) {
    this.owner = owner
    if (saved && saved.length !== plans.length) this.invalid()
    try {
      for (const [index, { id, version, plan }] of plans.entries()) {
        const entry = saved?.[index]
        if (saved && (entry?.id !== id || entry.version !== version)) this.invalid()
        const instance = plan.open(
          {
            simulation: () => this.owner,
            commands: (...options) => {
              if (this.boundary && options.length) throw new EngineFault(issue('processor.commands'))
              return (this.boundary ??= new CommandBoundary(...options))
            },
            publish: (name, value) =>
              this.deliver?.(Object.freeze({ processor: id, tick: this.owner.tick, name, value })),
          },
          entry?.state,
        )
        this.instances.set(id, instance)
        for (const sample of plan.samples ?? [])
          this.samples.set(keyOf(sample.signal), () => sample.read(instance.api))
      }
    } catch (error) {
      this.dispose()
      throw error
    }
  }
  private invalid(): never {
    throw new EngineFault(issue('snapshot.processor', { phase: 'validation', path: ['processors'] }))
  }
  move(owner: Simulation, deliver?: (notice: ProcessorNotice) => void) {
    this.owner = owner
    this.deliver = deliver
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
    if (this.boundary?.busy) throw new EngineFault(issue('processor.busy'))
    const value = this.samples.get(keyOf(signal))?.()
    if (value === undefined || !Number.isFinite(value))
      throw new EngineFault(issue('processor.sample', { context: { name: keyOf(signal) } }))
    return value
  }
  save(): ProcessorState {
    if (this.boundary?.busy) throw new EngineFault(issue('processor.busy'))
    return this.plans.map(({ id, version }) => {
      const state = this.instances.get(id)!.save()
      checkTree(state, 4_000_000, 76)
      return { id, version, state: structuredClone(state) }
    })
  }
  prepare(tick: number) {
    const changes: (() => void)[] = []
    for (const instance of this.instances.values()) {
      const commit = instance.prepare?.(tick)
      if (commit) changes.push(commit)
    }
    return () => {
      for (const commit of changes) commit()
    }
  }
  output(entity: string, name: string, value: number) {
    for (const instance of this.instances.values()) instance.output?.(entity, name, value)
  }
  dispose() {
    this.deliver = undefined
    for (const instance of this.instances.values()) instance.dispose()
    this.instances.clear()
    this.samples.clear()
  }
}

export const processorDependencies = (plans: readonly Linked[]) =>
  freeze(plans.map(({ id, version, plan }) => ({ id, version, ...structuredClone(plan.dependencies) })))
