import { z } from 'zod'
import { checkGameTree } from '../composition/game-tree.js'
import { freeze } from '../declarations.js'
import type { Ref, EventValue } from '../composition/schema.js'
import type { CompileOptions } from '../composition/algebra.js'
import {
  compileGame,
  type GamePlan,
  type Output,
  type Simulation,
  type ErrorHandling,
} from '../composition/game-compiler.js'
import type { Snapshot } from '../composition/snapshot.js'
import { compilePersistence, persistence, type SaveStore } from '../persistence/index.js'
import {
  asIssue,
  attempt,
  EngineFault,
  err,
  issue,
  ok,
  resultSchema,
  type EngineIssue,
  type Result,
} from '../result.js'
import type { Chunk } from './schema.js'
import { bindBodies, type StreamHit, type contacts } from './contacts.js'
import type { Sweep } from '../domains/schema.js'

export type Cell = { index: number; chunk: Chunk; size: number; plan?: GamePlan }

export type StreamOptions = {
  seed?: number
  load?: (asset: string, signal?: AbortSignal) => Result<unknown> | Promise<Result<unknown>>
}
export type StreamEvent = { chunk: string } & (
  { kind: 'output'; output: Output } | { kind: 'recovered' | 'unhandled'; error: EngineIssue }
)
export interface Transition {
  readonly active: readonly string[]
  readonly entered: readonly string[]
  readonly resumed: readonly string[]
  readonly left: readonly string[]
}
export interface ChunkView {
  readonly id: string
  read(ref: Ref): Result<number>
  snapshot(): Result<Snapshot>
  subscribe(ref: Ref, listener: (value: number, previous: number) => void): Result<() => void>
  send(event: string, value?: EventValue, entity?: string): Result<void>
  /** Absolute local time. Dormant cells consume no time. */
  advanceTo(time: number): Result<void>
}
export interface StreamSession {
  readonly active: readonly string[]
  probe(op: Sweep): Result<StreamHit | null>
  act(op: Sweep, value?: EventValue): Result<StreamHit>
  get(id: string): Result<ChunkView>
  query(...components: string[]): { chunk: string; entity: string }[]
  focus(xMeters: number, zMeters: number, signal?: AbortSignal): Promise<Result<Transition>>
  suspend(signal?: AbortSignal): Promise<Result<Transition>>
  /** Explicit abandonment after a storage conflict. No further writes. */
  discard(): Result<void>
  drain(): StreamEvent[]
}
type Resident = {
  cell: Cell
  plan: GamePlan
  run: Simulation
  revision: number
  visit: symbol
}
const assetResult = resultSchema(z.unknown())
const busy = () => err(issue('stream.busy', { kind: 'rejection' }))
function check(signal?: AbortSignal) {
  if (signal?.aborted)
    throw new EngineFault(issue('stream.cancelled', { phase: 'effect', kind: 'cancelled' }))
}
function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
async function link(
  cell: Cell,
  load: StreamOptions['load'],
  options: CompileOptions,
  signal?: AbortSignal,
) {
  if (cell.plan) return cell.plan
  const { source } = cell.chunk
  if (!('kind' in source) || !load)
    throw new EngineFault(issue('stream.loader', { phase: 'effect', kind: 'rejection' }))
  const data = await load(source.id, signal)
  check(signal)
  checkGameTree(data)
  return compileGame(unwrap(assetResult.parse(data)), options)
}

/** Only the manager holds a live simulation. Views carry a visit token, so
 * retaining an old view cannot target (or pin) a subsequently restored cell. */
export function session(
  id: string,
  select: (x: number, z: number) => Cell[],
  store: SaveStore,
  { seed, load }: StreamOptions,
  options: CompileOptions,
  collide: ReturnType<typeof contacts>,
): StreamSession {
  const saves = compilePersistence(persistence('stream.' + id, 1), store)
  let active = new Map<string, Resident>()
  let locked = false
  let notices: StreamEvent[] = []
  function view(id: string, visit: symbol): ChunkView {
    function access<T>(read: (run: Simulation) => T, mutate = false): Result<T> {
      const state = active.get(id)
      if (state?.visit !== visit)
        return err(issue('stream.stale', { kind: 'rejection', context: { chunk: id } }))
      if (mutate && locked) return busy()
      if (mutate) locked = true
      try {
        return attempt(() => read(state.run))
      } finally {
        if (mutate) locked = false
      }
    }
    return Object.freeze<ChunkView>({
      id,
      read: (ref) => access((run) => run.read(ref)),
      snapshot: () => access((run) => run.snapshot()),
      subscribe: (ref, listener) => access((run) => run.subscribe(ref, listener), true),
      send: (name, value, entity) =>
        access((run) => {
          run.send(name, value, entity)
        }, true),
      advanceTo: (time) =>
        access((run) => {
          run.advanceTo(time)
        }, true),
    })
  }
  async function replace(target: Cell[], signal?: AbortSignal): Promise<Result<Transition>> {
    if (locked) return busy()
    locked = true
    const staged: Resident[] = []
    const next = new Map<string, Resident>()
    const saved: string[] = []
    const resumed: string[] = []
    let pending: StreamEvent[] | undefined = []
    let cell: Cell | undefined
    let step: 'source' | 'load' | 'start' | 'save' | 'body' = 'source'
    try {
      check(signal)
      for (const current of target) {
        cell = current
        const { id } = current.chunk
        const existing = active.get(id)
        if (existing) {
          next.set(id, existing)
          continue
        }
        step = 'source'
        const plan = await link(current, load, options, signal)
        check(signal)
        if (!current.plan) {
          step = 'body'
          bindBodies(current.chunk, current.size, plan)
        }
        step = 'load'
        const checkpoint = unwrap(await saves.find(id, signal))
        check(signal)
        const observers = {
          onEmit: (output: Output) => (pending ?? notices).push({ chunk: id, kind: 'output', output }),
          onError: (error: EngineIssue, handling: ErrorHandling) =>
            (pending ?? notices).push({
              chunk: id,
              kind: handling === 'handled' ? 'recovered' : 'unhandled',
              error,
            }),
        }
        if (!checkpoint) step = 'start'
        const run = checkpoint
          ? unwrap(plan.tryRestore(checkpoint.snapshot, observers))
          : plan.prepare({ ...observers, seed })
        const resident = {
          cell: current,
          plan,
          run,
          revision: checkpoint?.revision ?? 0,
          visit: Symbol(id),
        }
        staged.push(resident)
        if (checkpoint) resumed.push(id)
        else run.advanceTo(0)
        next.set(id, resident)
      }
      // A store commits one cell at a time. Keep acknowledged revisions even
      // when a later write fails so a retry cannot clobber another author.
      step = 'save'
      for (const [id, previous] of active) {
        if (next.has(id)) continue
        cell = previous.cell
        check(signal)
        previous.revision = unwrap(await saves.save(id, previous.run, previous.revision, signal))
        saved.push(id)
      }
      check(signal)
      for (const id of saved) active.get(id)!.run.dispose()
      active = next
      for (const event of pending) notices.push(event)
      pending = undefined
      return ok(
        freeze({
          active: [...active.keys()],
          left: saved,
          entered: staged.map((s) => s.cell.chunk.id),
          resumed,
        }),
      )
    } catch (e) {
      for (const state of staged) state.run.dispose()
      const cause = asIssue(e, step === 'start' ? 'runtime' : 'effect', 'stream.' + step)
      if (step === 'body' && cell)
        return err({
          ...cause,
          path: ['chunks', cell.index, ...cause.path],
          context: { ...cause.context, committed: false, saved },
        })
      const fromGame = step === 'source' || step === 'start'
      const path = cell ? ['chunks', cell.index] : []
      const inline = cell && !('kind' in cell.chunk.source)
      if (fromGame) path.push('source')
      if (fromGame && inline) path.push(...cause.path)
      // Paths inside an asset or save do not refer to nodes of the manifest.
      // A partially executed startup still has no published game effects.
      return err({
        ...cause,
        path,
        context: {
          ...cause.context,
          ...(cell && { chunk: cell.chunk.id }),
          saved,
          ...(fromGame && { committed: false }),
          ...((!inline || !fromGame) && cause.path.length > 0 && { detailPath: cause.path }),
        },
      })
    } finally {
      locked = false
    }
  }
  return Object.freeze<StreamSession>({
    get active() {
      return [...active.keys()]
    },
    probe: (op) => attempt(() => collide(active, op, false), 'runtime', 'stream.contact'),
    act(op, value) {
      if (locked) return busy()
      locked = true
      try {
        return attempt(() => collide(active, op, true, value)!, 'runtime', 'stream.contact')
      } finally {
        locked = false
      }
    },
    get(id) {
      const state = active.get(id)
      return state
        ? ok(view(id, state.visit))
        : err(issue('stream.inactive', { kind: 'rejection', context: { chunk: id } }))
    },
    query(...components) {
      return [...active].flatMap(([chunk, { run }]) =>
        run.query(...components).map((entity) => ({ chunk, entity })),
      )
    },
    async focus(x, z, signal) {
      const result = attempt(() => select(x, z))
      return result.ok ? replace(result.value, signal) : result
    },
    suspend: (signal) => replace([], signal),
    discard() {
      if (locked) return busy()
      for (const state of active.values()) state.run.dispose()
      active.clear()
      return ok(undefined)
    },
    drain() {
      const result = notices
      notices = []
      return result
    },
  })
}
