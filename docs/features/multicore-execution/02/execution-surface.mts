// 02 only. These types describe a consumer of the proposed host, not engine exports.
import type {
  ExecutionDocument,
  ExecutionRequest,
  ExecutionSnapshot,
  Dispatch,
  Registry,
  Report,
  Scope,
  Work,
} from '../../../../packages/engine/src/execution/index.js'
import type { Result, SourcePath } from '../../../../packages/engine/src/result.js'
import type { WorldPool } from '../../../../packages/engine/src/worlds/index.js'
import type { ProposedWorldPlan } from './surface.mjs'

type Data = null | boolean | string | number | readonly Data[] | { readonly [name: string]: Data }
type Registration = Readonly<{ id: string; version: number; schema: string }>
type Value = Data | Float32Array
type Step = Readonly<{
  work: string
  path: readonly string[]
  config: Data
  at: number
  seq: number
  inputs: Readonly<Record<string, Value>>
}>
type Prepared =
  | { status: 'ready'; values: Readonly<Record<string, Value>>; outputs: readonly Data[]; stop?: true }
  | { status: 'failed'; error: Extract<Result<never>, { ok: false }>['error']; retry: boolean }
type Adapter = Readonly<{
  registration: Registration
  work: Registry['work']
  validate(config: Data): Result<{ workBytes: number; replyBytes: number }>
  authorize(scope: Scope, path: readonly string[], work: Work): Result<Readonly<Record<string, string>>>
  compute(step: Step): Result<Readonly<Record<string, Value>>>
  validateResult(step: Step, values: Readonly<Record<string, Value>>): Result<void>
  prepare(job: Dispatch, computed: ReturnType<Adapter['compute']>): Prepared
}>
declare const cpu: unique symbol
type CpuPool = Readonly<{
  [cpu]: true
  size: number
  inspect(): Readonly<{ used: number; retiring: number; pending: number; bytes: number }>
  close(): Promise<void>
}>
type Owner = Readonly<{ scope: Scope; config: Data }>
type Source = Readonly<{
  document: ExecutionDocument
  registry: Registry
  adapter: Registration
  sessions: readonly Owner[]
}>
type Saved = Readonly<{
  version: 1
  adapter: Registration
  sessions: readonly (Owner & { snapshot: ExecutionSnapshot; lastSeq: number })[]
}>
type Profile = Readonly<{
  kind: 'sessions'
  version: 1
  reportId: string
  environment: string
  build: string
  source: Source
  observation: string
  workers: number
}>
type Options = (
  | { mode: 'serial'; pool?: never; placement?: never; workers?: never }
  | {
      mode?: 'auto'
      pool?: CpuPool
      placement?: never
      workers?: never
      profile?: Profile
      deployment?: { environment: string; observation: string }
    }
  | { mode: 'parallel'; pool: CpuPool; placement: 'sessions'; workers: number }
  | { mode: 'parallel'; pool: CpuPool; placement: 'prepare'; workers: 1 | 2 }
) & { resume?: Saved }
type Row = Readonly<{ scope: Scope; report: Report; outputs: readonly Data[] }>
type Selection = Readonly<{
  requested: 'serial' | 'auto' | 'parallel'
  selected: 'serial' | 'sessions' | 'prepare'
  reason:
    | 'requested'
    | 'no-pool'
    | 'unmeasured'
    | 'profile-mismatch'
    | 'busy'
    | 'unsupported'
    | 'incompatible'
    | 'measured'
  sourcePath: SourcePath
  profileId?: string
  state: 'open' | 'running' | 'faulted' | 'closing' | 'closed'
  workers: number
  pending: number
  bytes: number
  lastPublished: number
}>
type Batch = Readonly<{
  advance(
    requests: readonly ExecutionRequest[],
    control?: { signal?: AbortSignal },
  ): Promise<
    Result<{
      publication: number
      rows: readonly Row[]
    }>
  >
  checkpoint(): Promise<Result<Saved>>
  execution(): Selection
  close(): Promise<void>
}>
export type ProposedExecution = {
  openExecutionBatch(source: Source, options?: Options): Promise<Result<Batch>>
}
export type ProposedRegistration = {
  createExecutionHost(adapters: readonly Adapter[]): Result<ProposedExecution>
}
export type ProposedPools = {
  nodeCpuPool(size: number, entry: URL): CpuPool
  webCpuPool(size: number, entry: URL): CpuPool
  asWorldPool(pool: CpuPool, slots?: number): WorldPool
}

// The two owners share a capacity counter. The world's reservation is returned first.
export async function alternate(
  api: ProposedExecution & ProposedPools,
  plan: ProposedWorldPlan,
  entry: URL,
  source: Source,
  requests: readonly ExecutionRequest[],
) {
  const pool = api.webCpuPool(4, entry)
  const view = api.asWorldPool(pool)
  try {
    const world = await plan.createAsync({ mode: 'parallel', pool: view })
    try {
      await world.list()
    } finally {
      await world.close()
    }
    return await evaluate(api, source, requests, {
      mode: 'parallel',
      placement: 'sessions',
      workers: 4,
      pool,
    })
  } finally {
    await view.close()
    await pool.close()
  }
}

async function evaluate(
  api: ProposedExecution,
  source: Source,
  requests: readonly ExecutionRequest[],
  options: Options,
) {
  const opened = await api.openExecutionBatch(source, options)
  if (!opened.ok) return opened.error
  const batch = opened.value
  try {
    const result = await batch.advance(requests)
    if (!result.ok) return result.error
    return { selection: batch.execution(), rows: result.value.rows, saved: await batch.checkpoint() }
  } finally {
    await batch.close()
  }
}

// A separate host needs no world. The caller owns and closes its pool.
export function fields(
  api: ProposedExecution,
  pool: CpuPool,
  source: Source,
  request: ExecutionRequest,
) {
  return evaluate(api, source, [request], { mode: 'parallel', placement: 'prepare', workers: 2, pool })
}

export function fromRegistration(
  factory: ProposedRegistration,
  adapter: Adapter,
  source: Source,
  profile: Profile,
  deployment: { environment: string; observation: string },
  pool: CpuPool,
) {
  const host = factory.createExecutionHost([adapter])
  if (!host.ok) return host.error
  return host.value.openExecutionBatch(source, { mode: 'auto', profile, pool, deployment })
}

export function incompatible(
  api: ProposedExecution,
  source: Source,
  pool: CpuPool,
  legacy: WorldPool,
  batch: Batch,
  request: ExecutionRequest,
) {
  // @ts-expect-error A prediction pool does not provide a CPU lease.
  api.openExecutionBatch(source, { mode: 'parallel', placement: 'sessions', workers: 2, pool: legacy })
  // @ts-expect-error An automatic placement cannot request speculative preparation.
  api.openExecutionBatch(source, { mode: 'auto', placement: 'prepare', pool })
  // @ts-expect-error This two-producer contract cannot use three workers.
  api.openExecutionBatch(source, { mode: 'parallel', placement: 'prepare', workers: 3, pool })
  // @ts-expect-error A request cannot carry an implementation.
  api.openExecutionBatch({ ...source, adapter: () => 1 })
  // @ts-expect-error Completion tickets are private to the owner.
  batch.complete({ ticket: 1 })
  // @ts-expect-error No observation before the asynchronous boundary.
  return batch.advance([request]).value
}
