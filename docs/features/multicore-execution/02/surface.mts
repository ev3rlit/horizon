// 02 only. A type-level consumer of the proposed boundary, with no runnable implementation.
import { parallel, runtime, world } from '../../../../packages/engine/src/public.js'
import { nodeWorldPool } from '../../../../packages/engine/src/worlds/node.js'
import type { Result, SourcePath } from '../../../../packages/engine/src/result.js'
import type {
  WorldHandle,
  WorldOutput,
  WorldPool,
  WorldRuntime,
} from '../../../../packages/engine/src/worlds/index.js'
import type { CompileOptions } from '../../../../packages/engine/src/composition/algebra.js'

type Options = Omit<CompileOptions, 'optimizations'> & {
  optimizations?: CompileOptions['optimizations'] & { batchBroadcast?: boolean }
}
type Driver = Readonly<{ id: string; version: number }>
type Json = null | string | boolean | number | readonly Json[] | { readonly [key: string]: Json }
type Profile = Readonly<{
  version: 1
  reportId: string
  build: string
  environment: string
  planId: string
  declaration: runtime.IR
  groups: readonly (readonly string[])[]
  driver?: Driver
  observation: string
  workers: number
}>
type Limit =
  | 'batchBytes'
  | 'pendingRequests'
  | 'pendingBytes'
  | 'maxChunkBytes'
  | 'requestBytes'
  | 'replyBytes'
  | 'installBytes'
  | 'checkpointBytes'
  | 'checkpointInterval'
  | 'journalBytes'
  | 'attemptsPerPacket'
  | 'managedBytes'
  | 'timeoutMs'
type Resume = Readonly<{ version: 1; data: Uint8Array }>
type Open = Readonly<{
  mode?: 'serial' | 'auto' | 'parallel'
  pool?: WorldPool
  profile?: Profile
  deployment?: Readonly<{ environment: string; observation: string }>
  onPublished?: (batch: Readonly<{ commit: number; outputs: readonly WorldOutput[] }>) => void
  coLocate?: readonly (readonly string[])[]
  driver?: Driver
  limits?: Partial<Record<Limit, number>>
  resume?: Resume
}>
type Control = { signal?: AbortSignal }
type Drive = Readonly<{
  targets: readonly WorldHandle[]
  inputs: Readonly<Record<string, Json>>
  projection: Readonly<{ name: string; targets: readonly WorldHandle[] }>
}>
type Report = Readonly<{
  requested: NonNullable<Open['mode']>
  selected: 'serial' | 'resident'
  reason:
    | 'requested'
    | 'no-pool'
    | 'unsupported'
    | 'unmeasured'
    | 'profile-mismatch'
    | 'busy'
    | 'incompatible'
    | 'measured'
  sourcePath: SourcePath
  profileId?: string
  slots: number
  owners: readonly { world: WorldHandle; slot: number; ownerGeneration: number }[]
  lastPublished: number
  pending: number
  bytes: number
}>
type Common = {
  execution(): Report
  drive(
    input: Drive,
    control?: Control,
  ): Promise<
    Result<{
      commit: number
      rows: readonly {
        world: WorldHandle
        steps: number
        status: ReturnType<WorldRuntime['inspect']>['status']
      }[]
      shown: readonly Json[]
      records: readonly Json[]
    }>
  >
  checkpoint(): Promise<Resume>
  close(): Promise<void>
}
type Session = Common & {
  dispatch(request: runtime.Request, control?: Control): Promise<ReturnType<typeof runtime.dispatch>>
}
type Method =
  | 'instantiate'
  | 'start'
  | 'post'
  | 'step'
  | 'advance'
  | 'pause'
  | 'resume'
  | 'stop'
  | 'setVisible'
  | 'inspect'
  | 'read'
  | 'list'
  | 'entity'
  | 'snapshot'
  | 'restore'
  | 'reset'
  | 'dispose'
  | 'connect'
  | 'disconnect'
  | 'connections'
  | 'scenes'
  | 'place'
  | 'unload'
  | 'readScene'
  | 'postScene'
  | 'inspectContext'
  | 'applyContext'
type AsyncWorldRuntime = Common & {
  [K in Method]: (...args: Parameters<WorldRuntime[K]>) => Promise<ReturnType<WorldRuntime[K]>>
}
export type ProposedRuntime = {
  compile(input: unknown, options?: Options): runtime.Plan
  runAsync(input: runtime.Plan | runtime.Declaration, options?: Open): Promise<Session>
}
export type ProposedWorldPlan = { createAsync(options?: Open): Promise<AsyncWorldRuntime> }

export async function useProject(api: ProposedRuntime, project: runtime.Project) {
  const plan = api.compile(project, { optimizations: { batchBroadcast: true } })
  const pool = nodeWorldPool(2)
  try {
    const session = await api.runAsync(plan, { pool, mode: 'parallel' })
    try {
      const operation = parallel(world.step(world.ref('A')), world.step(world.ref('B')))
      const result = await session.dispatch({ verb: 'execute', operation })
      if (!result.ok) throw new Error(result.error.code)
      const view = await session.dispatch({ verb: 'query', query: world.inspect(world.ref('A')) })
      if (!view.ok) throw new Error(view.error.code)
      return [view.value, session.execution()]
    } finally {
      await session.close()
    }
  } finally {
    await pool.close()
  }
}

export async function useWorlds(plan: ProposedWorldPlan, pool: WorldPool) {
  const live = await plan.createAsync({ pool, mode: 'parallel' })
  try {
    const a = await live.instantiate('play', 'A', 71)
    await live.start(a)
    const failures = await live.advance(1, 'virtual', { maxSteps: 90 })
    return { steps: (await live.inspect(a)).steps, failures, saved: await live.checkpoint() }
  } finally {
    await live.close()
  }
}

// Negative type checks. No negative case is invoked.
export function incompatible(
  session: Session,
  plan: ProposedWorldPlan,
  live: AsyncWorldRuntime,
  h: WorldHandle,
) {
  // @ts-expect-error An asynchronous session has no synchronous host handle.
  runtime.host(session)
  // @ts-expect-error A shared buffer is not a world execution mode.
  plan.createAsync({ mode: 'shared' })
  // @ts-expect-error Query and execute have distinct request shapes.
  session.dispatch({ verb: 'query', operation: world.step(world.ref('A')) })
  // @ts-expect-error An inspection crosses the asynchronous boundary.
  return live.inspect(h).steps
}
