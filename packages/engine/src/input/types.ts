import type { Result } from '../result.js'
import type { Document, Plan } from './plan.js'
import type { Decision } from './predicate.js'
import type { Bundle } from '../execution/bundle.js'

export type Source = {
  sourceId: string
  sourceEpoch: number
  sequence: number
  atUs: number
  player?: string
  scope?: string
  generation?: number
}
export type Raw = Source & { channel: string; value: unknown; repeat?: boolean; initial?: boolean }
export type Injection = Source & { actionId: string; value: unknown }
export type Permission = Source & { kind: 'semantic' | 'raw'; channel?: string; actionId?: string }
export type Receipt = { status: 'accepted' | 'duplicate'; ordinal: number }
export type Phase = 'started' | 'triggered' | 'ongoing' | 'completed' | 'canceled'
export type Cause = {
  sourceId: string
  sourceEpoch: number
  sequence: number
  channel?: string
  mapping?: string
  deadline?: number
}
export type ActionEvent = {
  scope: string
  generation: number
  player: string
  actionId: string
  sequence: number
  lifetime: number
  phase: Phase
  atUs: number
  before: unknown
  after: unknown
  causes: Cause[]
  reason: string
  cut: number
  revision: number
}
export type ActionState = {
  value: unknown
  previousValue: unknown
  state: 'idle' | 'pending' | 'active'
  active: boolean
  sinceUs: number
  changedAtUs: number
  lastSequence: number
  lifetime: number
  contributors: string[]
}
export type Trace = {
  atUs: number
  kind: string
  cut: number
  revision: number
  reason?: string
  channel?: string
  mapping?: string
  ordinal?: number
  sequence?: number
  actionId?: string
  context?: string
  active?: Decision
  phase?: Phase
  sourceId?: string
  dependencies?: Record<string, number>
}
export type Provider = { revision: number; value?: unknown; authorized?: boolean; generation?: number }
export type Bindings = Record<string, Provider>
export type Options = {
  scope?: string
  generation?: number
  player?: string
  slot?: number
  seed?: number
  capacity?: number
  retention?: number
  trace?: boolean
  traceLimit?: number
  sampleRate?: number
  record?: boolean
  /** Rechecked at admission, dispatch, deadlines and idle clock advances.
   * A live contribution keeps its origin sequence while atUs identifies the current check. */
  authorize?: (request: Permission) => boolean
  allowAction?: (id: string, active: Readonly<Record<string, Decision>>) => boolean
  bindings?: Bindings
  channels?: readonly string[]
  requireAck?: boolean
  full?: boolean
  clock?: () => number
  migrate?: (previous: Plan, next: Plan) => boolean
}
export type Control =
  | { kind: 'bindings'; values: Bindings }
  | { kind: 'disconnect'; sourceId: string; sourceEpoch: number }
  | { kind: 'revoke'; sourceId: string }
  | { kind: 'pause'; paused: boolean }
  | { kind: 'block'; channels: string[] }
  | { kind: 'gap'; sourceId: string; sourceEpoch: number }
export type Entry = (
  { kind: 'sample'; data: Raw | Injection; injected: boolean; ordinal: number } | Control
) & { atUs: number }
export type Command =
  | Entry
  | {
      kind: 'advance'
      atUs: number
      denied?: Pick<Source, 'sourceId' | 'sourceEpoch' | 'sequence' | 'atUs'>[]
    }
  | { kind: 'close'; atUs: number }
  | { kind: 'edit'; document: Document; atUs: number }
  | { kind: 'ack'; ordinal: number; atUs: number }
export type Recording = {
  version: 1
  document: Document
  scope: string
  generation: number
  player: string
  slot: number
  seed: number
  bindings: Bindings
  complete: boolean
  /** Action declarations for each edit in a semantic-only export. */
  actionSchemas?: Document['actions'][]
  commands: Command[]
  events: ActionEvent[]
  throughUs: number
}
export type Report = { events: ActionEvent[]; processed: number }
export interface Session {
  readonly plan: Plan
  readonly revision: number
  readonly throughUs: number
  readonly player: string
  readonly scope: string
  readonly generation: number
  submit(sample: Raw): Result<Receipt>
  inject(sample: Injection): Result<Receipt>
  injectRaw(sample: Raw): Result<Receipt>
  advance(throughUs: number): Result<Report>
  commit(values: Bindings, atUs?: number): Result<Readonly<Record<string, Decision>>>
  disconnect(sourceId: string, sourceEpoch: number, atUs: number): Result<void>
  /** Report a lost transition so that this source cannot remain pressed. */
  gap(sourceId: string, sourceEpoch: number, atUs: number): Result<void>
  revoke(sourceId: string, atUs: number): Result<void>
  block(channels: string[], atUs: number): Result<void>
  setPaused(paused: boolean, atUs: number): Result<void>
  state(actionId: string): ActionState | undefined
  contexts(): Readonly<Record<string, Decision>>
  read(after?: number): Result<ActionEvent[]>
  ack(ordinal: number): Result<void>
  diagnostics(): {
    queued: number
    outstanding: number
    cut: number
    nextDue: number | null
    paused: boolean
  }
  edit(document: unknown, baseRevision: number, preview?: boolean): Result<Plan>
  undo(baseRevision: number): Result<Plan>
  redo(baseRevision: number): Result<Plan>
  trace(): Trace[]
  metrics(): Record<string, number>
  recording(): Recording
  snapshot(): Result<Bundle>
  close(): void
}
