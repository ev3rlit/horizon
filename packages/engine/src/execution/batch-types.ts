import type { CpuPool } from '../cpu/index.js'
import type { Result, SourcePath } from '../result.js'
import type {
  Dispatch,
  ExecutionDocument,
  ExecutionRequest,
  ExecutionSnapshot,
  Names,
  Path,
  Refusal,
  Registry,
  Report,
  Scope,
  Work,
} from './types.js'

export type ExecutionData =
  null | boolean | string | number | readonly ExecutionData[] | { readonly [key: string]: ExecutionData }
export type ExecutionValue = ExecutionData | Float32Array
export type ExecutionRegistration = Readonly<{ id: string; version: number; schema: string }>
export type ExecutionStep = Readonly<{
  work: string
  path: Path
  config: ExecutionData
  at: number
  seq: number
  inputs: Names<ExecutionValue>
}>
export type ExecutionPrepared =
  | Readonly<{
      status: 'ready'
      values: Names<ExecutionValue>
      outputs: readonly ExecutionData[]
      stop?: true
    }>
  | Refusal

/** An application-installed pure CPU implementation shared by owner and worker entry points. */
export type ExecutionAdapter = Readonly<{
  registration: ExecutionRegistration
  work: Registry['work']
  /** Validate a configuration and bound the scratch and reply bytes for one owner. */
  validate(config: ExecutionData): Result<{ workBytes: number; replyBytes: number }>
  /** Resolve declared writes to actual exclusive resources in this scope. */
  authorize(scope: Scope, path: Path, work: Work): Result<Names<string>>
  /** Compute only candidate values. No publication or attempt-dependent effects are permitted. */
  compute(step: ExecutionStep): Result<Names<ExecutionValue>>
  /** Check the exact application encoding on both sides of the wire. */
  validateResult(step: ExecutionStep, values: Names<ExecutionValue>): Result<void>
  /** Interpret the result only when the scheduler dispatches the real ticket. */
  prepare(job: Dispatch, computed: Result<Names<ExecutionValue>>): ExecutionPrepared
}>
export type ExecutionOwner = Readonly<{ scope: Scope; config: ExecutionData }>
export type ExecutionBatchSource = Readonly<{
  document: ExecutionDocument
  registry: Registry
  adapter: ExecutionRegistration
  sessions: readonly ExecutionOwner[]
}>
export type ExecutionBatchSnapshot = Readonly<{
  version: 1
  adapter: ExecutionRegistration
  sessions: readonly (ExecutionOwner & { snapshot: ExecutionSnapshot; lastSeq: number })[]
}>
export type ExecutionProfile = Readonly<{
  kind: 'sessions'
  version: 1
  reportId: string
  environment: string
  build: string
  source: ExecutionBatchSource
  observation: string
  workers: number
}>
export type ExecutionBatchOptions = (
  | { mode: 'serial'; pool?: never; placement?: never; workers?: never }
  | {
      mode?: 'auto'
      pool?: CpuPool
      placement?: never
      workers?: never
      profile?: ExecutionProfile
      deployment?: { environment: string; observation: string }
    }
  | { mode: 'parallel'; pool: CpuPool; placement: 'sessions'; workers: number }
  | { mode: 'parallel'; pool: CpuPool; placement: 'prepare'; workers: 1 | 2 }
) & { resume?: ExecutionBatchSnapshot }
export type ExecutionRow = Readonly<{ scope: Scope; report: Report; outputs: readonly ExecutionData[] }>
export type ExecutionBatchSelection = Readonly<{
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
export type ExecutionBatch = Readonly<{
  /** Execute the next deadline for each supplied scope and publish once, in submission order. */
  advance(
    requests: readonly ExecutionRequest[],
    control?: { signal?: AbortSignal },
  ): Promise<Result<{ publication: number; rows: readonly ExecutionRow[] }>>
  /** Save all owners at a closed boundary, with no pending retries. */
  checkpoint(): Promise<Result<ExecutionBatchSnapshot>>
  /** Inspect placement, capacity and the last externally published result. */
  execution(): ExecutionBatchSelection
  /** Cancel unpublished work and await the return of every slot owned by this batch. */
  close(): Promise<void>
}>
export type ExecutionHost = Readonly<{
  /** Validate a closed CPU graph and allocate independent owners before accepting a request. */
  openExecutionBatch(
    source: ExecutionBatchSource,
    options?: ExecutionBatchOptions,
  ): Promise<Result<ExecutionBatch>>
}>
