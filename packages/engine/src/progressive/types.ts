import type { z } from 'zod'
import type { Declaration, Document } from '../operation/index.js'
import type { EngineIssue, Result, SourcePath } from '../result.js'

export type Part = { readonly id: string }
export type Section<T extends Part> = { readonly id: string; readonly cutAfter?: true } & (
  { readonly items: readonly T[] } | { readonly child: Recipe<T> }
)
export type Recipe<T extends Part> = {
  readonly kind: 'progressive'
  readonly version: 1
  readonly sections: readonly Section<T>[]
  readonly partition: Document<string[][]>
}
export type Domain<T extends Part> = {
  readonly id: string
  readonly schema: z.ZodType<T>
  readonly reads?: readonly string[]
  readonly writes?: readonly string[]
  readonly effects?: readonly string[]
  readonly maxBatch?: number
  readonly revise?: boolean
  deferPreview?(issue: EngineIssue): boolean
  validateSequence?(items: readonly T[]): Result<void>
  validate?(items: readonly T[]): Result<void>
}
export type Base = { readonly revision: number | null }
export type Revision<T extends Part> = {
  readonly kind: 'revise'
  readonly edits: readonly { readonly key: string; readonly beforeDigest: string; readonly item: T }[]
}
export type Batch<T extends Part> = {
  readonly initial: readonly { readonly key: string; readonly item: T }[]
  readonly revisions: readonly Revision<T>[]
}
export type Receipt = Base & {
  readonly kind: 'committed' | 'unchanged'
  readonly historyAdded: number
  readonly changed?: readonly string[]
}
export type Binding<T extends Part, S extends Base, Prepared, P = unknown> = {
  readonly domain?: string
  read(): S
  prepare(base: S, batch: Batch<T>): Promise<Result<Prepared>>
  commit(job: Prepared): Result<Receipt>
  discard(job: Prepared): void
  preview?(base: S, items: readonly T[]): Promise<Result<P>>
  release?(preview: P): void
}
export type Supply<T extends Part> =
  { kind: 'append'; section: string; items: readonly T[]; more?: true } | { kind: 'cut' | 'end' }
export type Command<T extends Part> =
  | Supply<T>
  | Revision<T>
  | { kind: 'next' | 'pause' | 'resume' | 'stop' }
  | { kind: 'replan'; partition: Declaration<string[][]>; cutAfterKey?: string }
export type Status =
  'waiting' | 'ready' | 'pending' | 'paused' | 'blocked' | 'uncertain' | 'done' | 'stopped'
export type Report = Readonly<
  Base & {
    run: number
    generation: number
    version: number
    state: Status
    open: boolean
    count: number
    lastKey?: string
    next: readonly string[]
    pending: readonly { key: string; id: string; digest: string }[]
    reason?: string
    problem?: EngineIssue
    previewId?: string
    outcome: 'acceptedInput' | 'preview' | 'committed' | 'unchanged' | 'control'
    historyAdded: number
    changed?: readonly string[]
  }
>
export type Run<T extends Part, P = unknown> = {
  read(): Report
  send(command: Command<T>, canCommit?: () => void): Promise<Result<Report>>
  preview(id: string): Result<P>
  invalidate(reason: 'edit' | 'history'): void
  refresh(canCommit?: () => void): Promise<Result<Report>>
  dispose(): void
}
export type OpenOptions = { input: 'finite' | 'open'; run?: number; generation?: number }
export type Plan<T extends Part> = {
  readonly document: Recipe<T>
  explain(): {
    domain: string
    reads: readonly string[]
    writes: readonly string[]
    effects: readonly string[]
    policy: string
    maxBatch?: number
    openBoundary: 'cut' | 'chunk' | 'section' | 'input'
    size?: number
    origins: readonly { key: string; path: SourcePath }[]
    groups: readonly (readonly string[])[]
    boundaries: readonly string[]
  }
  open<S extends Base, J, P = unknown>(
    binding: Binding<T, S, J, P>,
    options?: OpenOptions,
  ): Result<Run<T, P>>
}
