import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { asIssue, attempt, EngineFault, err, issue, ok, type Result } from '../result.js'
import { receivers } from '../subscription.js'
import { observations } from '../execution/observation.js'
import { owners, type SchedulerOwner } from './execution-owner.js'
import type {
  Bindings,
  Dispatch,
  ExecutionPlan,
  ExecutionRequest,
  ExecutionSnapshot,
  Group,
  Names,
  Report,
  Scope,
  Stamp,
} from '../execution/types.js'

export type WorldCommit<S> = Readonly<{
  scope: Scope
  tick: number
  at: number
  state: Readonly<S>
  outputs: readonly Stamp[]
  stopped: boolean
}>
export type WorldStep<S> = (
  state: Readonly<S>,
  job: Dispatch,
) => Readonly<{
  state: S
  /** Declared port names, in emission order. Event names may repeat. */
  outputs?: readonly string[]
  stop?: true
}>
export type WorldProgram<S> = Readonly<{
  scope: Scope
  state: S
  /** Pure transitions registered by work key. No external effects during preparation. */
  work: Names<WorldStep<S>>
  /** Explicit permission to save all domain state. Only detached JSON may be saved. */
  schema?: z.ZodType<S>
  sources?: Bindings['sources']
  initial?: Bindings['initial']
  authorize?: Bindings['authorize']
}>
export type SavedExecutionWorld = Readonly<{
  version: 1
  execution: ExecutionSnapshot
  state: unknown
  tick: number
  at: number
  revision: number
  stopped: boolean
}>
export type WorldAdvance = Pick<
  ExecutionRequest,
  'clock' | 'seq' | 'through' | 'maxTurns' | 'channel' | 'inputs' | 'cuts'
>
export type ExecutionWorld<S> = Readonly<{
  /** Inspect the next deadline without consuming a scheduling opportunity. */
  nextDue(clock: string): Result<number | null>
  /** Read the last complete instant. */
  read(): WorldCommit<S>
  /** Submit timestamped input before closing the target interval. */
  advance(
    request: Omit<WorldAdvance, 'inputs' | 'cuts'> & Partial<Pick<WorldAdvance, 'inputs' | 'cuts'>>,
  ): Result<Report>
  /** Pause the simulation independently of presentation. */
  setPaused(paused: boolean): Result<void>
  /** Observe committed states only. */
  subscribe(listener: (commit: WorldCommit<S>) => void): () => void
  /** Save state and execution cursors together at a closed boundary. */
  snapshot(): Result<SavedExecutionWorld>
  /** Close the session and release observers. */
  dispose(): void
}>

const savedWorld = z.strictObject({
  version: z.literal(1),
  execution: z.object({ version: z.literal(1) }).passthrough(),
  tick: z.int().nonnegative(),
  at: z.int().nonnegative(),
  revision: z.int().nonnegative(),
  state: z.unknown(),
  stopped: z.boolean(),
})
// A snapshot contains the committed value, not fresh input for a transform.
function checkpoint<T>(schema: z.ZodType<T>, state: unknown): T {
  const parsed = schema.parse(state)
  if (!sameData(parsed, state)) throw new EngineFault(issue('world.unsupported'))
  return parsed
}
function detached<T>(state: T, parsedRecord = false): T {
  checkTree(state)
  // Object parsing has already made a new root. Only scalar members are safe
  // to keep without cloning: a field schema may return an external reference.
  if (
    parsedRecord &&
    state !== null &&
    typeof state === 'object' &&
    Object.values(state).every((v) => v === null || typeof v !== 'object')
  )
    return Object.freeze(state)
  return freeze(structuredClone(state))
}

/** Open an opt-in world whose unit of commit is one logical instant. Existing game worlds
 * continue to use their own step scheduler and post queue. */
export function openExecutionWorld<S>(
  plan: ExecutionPlan,
  options: WorldProgram<S>,
  saved?: SavedExecutionWorld,
): Result<ExecutionWorld<S>> {
  return attempt(
    () => {
      const { schema } = options
      // An object-level refinement or overwrite can retain or replace the parsed object.
      const parsedRecord = schema instanceof z.ZodObject && !schema.def.checks?.length
      const scope = detached(options.scope)
      const work = { ...options.work }
      const verify = (group: Group, path: string[]) => {
        for (const child of group.children) {
          const address = [...path, child.id]
          if (child.kind === 'group') verify(child, address)
          else if (!Object.hasOwn(work, child.work) || typeof work[child.work] !== 'function')
            throw new EngineFault(issue('world.work', { path: address }))
        }
      }
      verify(plan.document.root, [plan.document.root.id])
      if (saved) {
        if (!schema) throw new EngineFault(issue('world.unsupported'))
        checkTree(saved)
        savedWorld.parse(saved)
        if (
          saved.execution.scope.id !== scope.id ||
          saved.execution.scope.generation >= scope.generation
        )
          throw new EngineFault(issue('world.generation'))
      }
      const listeners = receivers<[WorldCommit<S>]>()
      const initial = saved
        ? checkpoint(schema!, detached(saved.state))
        : schema
          ? schema.parse(options.state)
          : options.state
      let current: WorldCommit<S> = freeze({
        scope,
        at: saved?.at ?? 0,
        tick: saved?.tick ?? 0,
        state: detached(initial, parsedRecord),
        outputs: [],
        stopped: saved?.stopped ?? false,
      })
      let revision = saved?.revision ?? 0
      let staged = current.state
      let outputs: Stamp[] = []
      let stop = false
      let closed = false
      const reset = () => {
        staged = current.state
        outputs = []
        stop = false
      }
      const session = plan.open(
        {
          scope,
          sources: options.sources ?? {},
          initial: options.initial ?? {},
          authorize(path, descriptor) {
            if (options.authorize) return options.authorize(path, descriptor)
            if (descriptor.executor !== 'cpu' || descriptor.effects.length)
              return err(issue('world.unsupported', { path: [...path] }))
            return ok(
              Object.fromEntries(
                descriptor.writes.map((key) => [key, JSON.stringify([...path.slice(0, -1), key])]),
              ),
            )
          },
          prepare(job) {
            try {
              const change = work[job.work](staged, job)
              staged = detached(schema ? schema.parse(change.state) : change.state, parsedRecord)
              const made = (change.outputs ?? []).map((port, i) =>
                freeze({
                  scope,
                  source: [...job.ticket.path, port],
                  clock: job.ticket.clock,
                  at: job.ticket.at,
                  revision: revision + outputs.length + i + 1,
                }),
              )
              outputs.push(...made)
              stop = change.stop === true
              return { status: 'ready', outputs: made, ...(stop && { stop: true as const }) }
            } catch (error) {
              return {
                status: 'failed',
                retry: false,
                error: asIssue(error, 'runtime', 'world.prepare'),
              }
            }
          },
          commit(turn) {
            current = freeze({
              scope,
              at: turn[0].ticket.at,
              tick: current.tick + 1,
              state: staged,
              outputs,
              stopped: stop,
            })
            revision += outputs.length
            reset()
            try {
              listeners.deliver(current)
              return { status: 'committed', warnings: [] }
            } catch (error) {
              return { status: 'committed', warnings: [asIssue(error, 'effect', 'world.observer')] }
            }
          },
          discard: reset,
        },
        saved?.execution,
      )
      if (!session.ok) throw new EngineFault(session.error)
      const owner = session.value
      const world: ExecutionWorld<S> = {
        read: () => current,
        nextDue: owner.nextDue,
        advance(request) {
          if (control.claimed) return err(issue('world.owner'))
          return control.advance(request)
        },
        setPaused: (paused) =>
          control.busy ? err(issue('world.busy')) : owner.setPaused([plan.document.root.id], paused),
        subscribe(listener) {
          if (closed) throw new EngineFault(issue('world.closed'))
          return listeners.subscribe(listener)
        },
        snapshot: () => (control.busy ? err(issue('world.busy')) : control.snapshot()),
        dispose() {
          if (!closed) {
            closed = true
            owner.dispose()
            listeners.clear()
            reset()
          }
        },
      }
      const control: SchedulerOwner = {
        saved: saved && detached(saved),
        started: false,
        claimed: false,
        busy: false,
        get closed() {
          return closed
        },
        readClock: observations.get(owner),
        snapshot() {
          if (!schema) return err(issue('world.unsupported'))
          if (closed) return err(issue('world.closed'))
          const execution = owner.snapshot()
          if (!execution.ok) return execution
          return attempt(() =>
            detached({
              version: 1 as const,
              execution: execution.value,
              state: checkpoint(schema, current.state),
              tick: current.tick,
              at: current.at,
              revision,
              stopped: current.stopped,
            }),
          )
        },
        advance(request) {
          if (closed || current.stopped) return err(issue('world.closed'))
          const result = owner.advance({ inputs: [], cuts: {}, ...request, scope })
          if (result.ok && result.value.waiting[0]?.reason !== 'paused') control.started = true
          return result
        },
      }
      owners.set(world, control)
      return world
    },
    'runtime',
    'world.execution',
  )
}
