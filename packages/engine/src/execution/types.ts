import type { EngineIssue, Result } from '../result.js'
import type { FrequencyTrigger } from '../composition/schema.js'

export type Names<T> = Readonly<Record<string, T>>
export type Path = readonly string[]
export type Ref = Readonly<{ child?: string; port: string }>
export type Read = Readonly<
  { from: Ref; map?: string } & (
    | { mode: 'same' | 'windowOf'; initial?: never }
    | { mode: 'hold'; initial?: string }
    | { mode: 'before'; initial: string }
  )
>
export type Trigger =
  | FrequencyTrigger
  | Readonly<{ kind: 'event' | 'change'; from: Ref }>
  | Readonly<{ kind: 'request'; channel: string }>
export type Unit = Readonly<{
  kind: 'unit'
  id: string
  clock: string
  when: Trigger
  work: string
  reads: Names<Read>
}>
export type Group = Readonly<{
  kind: 'group'
  id: string
  pause: 'inherit' | 'independent'
  inputs: Names<Ref>
  children: readonly (Unit | Group)[]
  outputs: Names<Ref>
}>
export type ExecutionDocument = Readonly<{
  version: 1
  root: Group
  sources: Names<{ clock: string; contract: string }>
  maps: Names<{ from: string; to: string }>
}>
export type Work = Readonly<{
  executor: string
  inputs: Names<string>
  outputs: Names<string>
  writes: readonly string[]
  effects: readonly string[]
}>
export type Registry = Readonly<{ work: Names<Work>; contracts: Names<'value' | 'event'> }>

export type Scope = Readonly<{ id: string; generation: number }>
export type Stamp = Readonly<{
  scope: Scope
  source: Path
  clock: string
  at: number
  revision: number
}>
export type Cut = Readonly<{ scope: Scope; through: number; revision: number }>
export type ExecutionRequest = Readonly<{
  scope: Scope
  clock: string
  seq: number
  through: number
  inputs: readonly Stamp[]
  cuts: Names<Cut>
  channel?: string
  maxTurns?: number
}>
export type Ticket = Readonly<{
  scope: Scope
  clock: string
  at: number
  path: Path
  run: number
  attempt: number
}>
export type Selection = Stamp | readonly Stamp[] | Readonly<{ initial: string }>
export type Dispatch = Readonly<{
  ticket: Ticket
  seq: number
  work: string
  reason: Trigger['kind']
  cause?: Stamp
  reads: Names<Selection>
}>
export type Ready = Readonly<{ outputs: readonly Stamp[]; stop?: true }>
export type Refusal = Readonly<{ status: 'failed'; error: EngineIssue; retry: boolean }>
export type Prepared = Readonly<{ status: 'ready' } & Ready> | Refusal
export type Completion = Readonly<{ ticket: Ticket; result: Prepared }>
export type Turn = readonly [Dispatch, ...Dispatch[]]
export type Committed = Readonly<{ status: 'committed'; warnings: readonly EngineIssue[] }>
export type Receipt = Committed | Refusal
export type Notice = Readonly<
  { turn: Turn } & (
    { receipt: Committed; outputs: readonly Stamp[] } | { receipt: Refusal; outputs: readonly [] }
  )
>
export type Report = Readonly<{
  notices: readonly Notice[]
  pending: readonly Ticket[]
  waiting: readonly { path: Path; at: number; reason: 'input' | 'budget' | 'paused' }[]
  stopped: boolean
}>
export type Bindings = Readonly<{
  scope: Scope
  sources: Names<{ scope: Scope; source: Path }>
  initial: Names<Stamp>
  authorize(path: Path, work: Work): Result<Names<string>>
  prepare(job: Dispatch): Prepared | { status: 'pending' }
  commit(turn: Turn): Receipt
  discard(turn: Turn): void
}>
export type ExecutionSession = Readonly<{
  /** Inspect the next logical deadline without executing or consuming anything. */
  nextDue(clock: string): Result<number | null>
  /** Save the last closed boundary, including unread inputs and delayed reads. */
  snapshot(): Result<ExecutionSnapshot>
  /** Fund one logical clock or resume its pending request. */
  advance(request: ExecutionRequest): Result<Report>
  /** Finish the outstanding preparation for this exact attempt. */
  complete(message: Completion): Result<Report>
  /** Pause or resume the clocks inherited by a group. */
  setPaused(group: Path, paused: boolean): Result<void>
  /** Release pending work and retained selections. */
  dispose(): void
}>
export type ExecutionPlan = Readonly<{
  document: ExecutionDocument
  /** Open a fresh owner, optionally from a snapshot in an earlier generation. */
  open(bindings: Bindings, snapshot?: ExecutionSnapshot): Result<ExecutionSession>
}>

export type ExecutionSnapshot = Readonly<{
  version: 1
  scope: Scope
  document: ExecutionDocument
  registry: Registry
  state: unknown
}>
