import { freeze } from '../declarations.js'
/** Internal failures are normalized at public command boundaries. */
export interface Failure {
  readonly code: string
  readonly path?: string
  readonly details?: string
}
export interface NotificationError extends Failure {
  readonly operationId: number
}
interface ResultBase {
  readonly operationId: number
  readonly stateCommitted: boolean
  readonly failures: readonly Failure[]
  readonly notEvaluated: readonly string[]
  readonly notificationErrors: readonly NotificationError[]
}
/** The answer of a command. Only `Succeeded` carries a value. `Rejected` is a
 * normal refusal and `Error` a wrong call; both explain themselves in `failures`. */
export type Result<T> = ResultBase &
  (
    | { readonly status: 'Succeeded'; readonly value: T }
    | { readonly status: 'Rejected' | 'Error'; readonly value?: never }
  )
/** Error thrown to fail or reject a record command. */
export class CommandError extends Error {
  constructor(
    readonly code: string,
    readonly path?: string,
    readonly rejected = false,
    readonly reasons?: readonly Failure[],
    readonly notEvaluated: readonly string[] = [],
  ) {
    super(code)
  }
}
export function fail(code: string, path?: string): never {
  throw new CommandError(code, path)
}
export function reject(code: string, path?: string): never {
  throw new CommandError(code, path, true)
}
export function failure(error: unknown): Failure {
  return error instanceof CommandError
    ? { code: error.code, path: error.path }
    : { code: 'CallbackError', details: String(error) }
}
export function finite(value: unknown, path?: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail('InvalidNumber', path)
  return Object.is(value, -0) ? 0 : value
}
export function integer(value: unknown, min = 0, path?: string): number {
  const n = finite(value, path)
  if (!Number.isSafeInteger(n) || n < min) fail('InvalidInteger', path)
  return n
}
export function checkedIncrement(n: number): number {
  return integer(n + 1)
}
export function boundary<T>(action: () => T): Result<T> {
  try {
    return freeze({
      status: 'Succeeded',
      value: action(),
      operationId: 0,
      stateCommitted: false,
      failures: [],
      notEvaluated: [],
      notificationErrors: [],
    })
  } catch (e) {
    return freeze({
      status: e instanceof CommandError && e.rejected ? 'Rejected' : 'Error',
      operationId: 0,
      stateCommitted: false,
      failures: e instanceof CommandError && e.reasons ? e.reasons : [failure(e)],
      notEvaluated: e instanceof CommandError ? e.notEvaluated : [],
      notificationErrors: [],
    })
  }
}
/** Async work enters through CompletionQueue; core callbacks cannot outlive their transaction. */
export function ensureSynchronous(value: unknown): void {
  if (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  ) {
    Promise.resolve(value).catch(() => {})
    fail('AsyncCallbackUnsupported')
  }
}
export function synchronous<A extends unknown[], R>(callback: (...args: A) => R): (...args: A) => R {
  if (typeof callback !== 'function') fail('InvalidCallback')
  if (callback.constructor.name === 'AsyncFunction') fail('AsyncCallbackUnsupported')
  return (...args: A) => {
    const value = callback(...args)
    ensureSynchronous(value)
    return value
  }
}
export interface OperationDiagnostic {
  readonly operationId: number
  readonly parentOperationId?: number
  readonly depth: number
  readonly status: 'Succeeded' | 'Rejected' | 'Error'
  readonly stateCommitted: boolean
  readonly duration?: number
  readonly queuedBatches: number
  readonly notificationErrors: number
}
export interface Diagnostics {
  readonly now?: () => number
  readonly observe: (record: OperationDiagnostic) => void
}
interface Frame {
  readonly id: number
  committed: boolean
}
interface Batch {
  readonly operationId: number
  readonly notifications: readonly (() => void)[]
  readonly continuation?: () => void
}
/** Run commands one at a time and deliver their notifications after the state is committed. Commit
 * ordered notifications before continuations. One boundary per Simulation. */
export class CommandBoundary {
  #sequence = 0
  #frames: Frame[] = []
  #queue: Batch[] = []
  #draining = false
  #errors: NotificationError[] = []
  #delivered = 0
  #overflowed = false
  #reporting = false
  #diagnosticViolation = false
  #changed = false
  #deferred = false
  #drainDepth = 0
  constructor(
    readonly limit = 10000,
    readonly onOverflow: () => void = () => {},
    readonly guard: () => void = () => {},
    readonly diagnostics?: Diagnostics,
    private readonly commits?: { defer(): boolean; settle(): void },
  ) {
    integer(limit, 1)
    if (
      diagnostics &&
      (typeof diagnostics.observe !== 'function' ||
        (diagnostics.now !== undefined && typeof diagnostics.now !== 'function'))
    )
      fail('InvalidDiagnostics')
    this.diagnostics = diagnostics
      ? Object.freeze({ now: diagnostics.now, observe: diagnostics.observe })
      : undefined
  }
  get busy() {
    return this.#frames.length > 0 || this.#draining
  }
  /** Also guard direct calls into the surrounding simulation from a callback. */
  checkMutation() {
    if (this.#reporting) {
      this.#diagnosticViolation = true
      fail('MutationDuringDiagnostics')
    }
    this.guard()
  }
  get sequence() {
    return this.#sequence
  }
  restoreSequence(value: number) {
    if (this.busy) fail('CommandInProgress')
    this.#sequence = integer(value)
  }
  run<T>(action: () => T): Result<T> {
    if (this.#reporting) {
      this.#diagnosticViolation = true
      return {
        status: 'Error',
        operationId: 0,
        stateCommitted: false,
        failures: [{ code: 'MutationDuringDiagnostics' }],
        notEvaluated: [],
        notificationErrors: [],
      }
    }
    const root = this.#frames.length === 0 && !this.#draining
    if (root) {
      this.#errors = []
      this.#delivered = 0
      this.#overflowed = false
    }
    const frame: Frame = {
      id: (this.#sequence = checkedIncrement(this.#sequence)),
      committed: false,
    }
    const parentOperationId = this.#frames.at(-1)?.id
    this.#frames.push(frame)
    const started = this.diagnosticClock()
    let value: T | undefined,
      error: unknown,
      failed = false
    try {
      this.guard()
      value = action()
    } catch (e) {
      failed = true
      error = e
    }
    if (root) this.drain()
    else if (this.#draining && this.#frames.length === this.#drainDepth + 1) this.settle()
    if (this.diagnostics) {
      const ended = this.diagnosticClock()
      this.#reporting = true
      this.#diagnosticViolation = false
      try {
        ensureSynchronous(
          this.diagnostics.observe(
            Object.freeze({
              operationId: frame.id,
              parentOperationId,
              depth: this.#frames.length,
              status: failed
                ? error instanceof CommandError && error.rejected
                  ? 'Rejected'
                  : 'Error'
                : 'Succeeded',
              stateCommitted: frame.committed,
              duration:
                started === undefined || ended === undefined ? undefined : Math.max(0, ended - started),
              queuedBatches: this.#queue.length,
              notificationErrors: this.#errors.length,
            }),
          ),
        )
      } catch (e) {
        this.report(e)
      } finally {
        this.#reporting = false
      }
      if (this.#diagnosticViolation) this.report(new CommandError('MutationDuringDiagnostics'))
    }
    this.#frames.pop()
    const base = {
      operationId: frame.id,
      stateCommitted: frame.committed,
      failures: failed
        ? error instanceof CommandError && error.reasons
          ? error.reasons
          : [failure(error)]
        : [],
      notEvaluated: failed && error instanceof CommandError ? error.notEvaluated : [],
      notificationErrors: root ? [...this.#errors] : [],
    }
    return freeze(
      failed
        ? {
            ...base,
            status: error instanceof CommandError && error.rejected ? 'Rejected' : 'Error',
          }
        : { ...base, status: 'Succeeded', value: value as T },
    ) as Result<T>
  }
  private diagnosticClock(): number | undefined {
    if (!this.diagnostics?.now) return undefined
    this.#reporting = true
    this.#diagnosticViolation = false
    try {
      const value = this.diagnostics.now()
      ensureSynchronous(value)
      if (typeof value !== 'number' || !Number.isFinite(value)) fail('InvalidDiagnosticClock')
      return value
    } catch (error) {
      this.report(error)
      return undefined
    } finally {
      this.#reporting = false
      if (this.#diagnosticViolation) this.report(new CommandError('MutationDuringDiagnostics'))
    }
  }
  committed() {
    for (const f of this.#frames) f.committed = true
    if (this.commits && !this.commits.defer()) this.#changed = true
  }
  private settle() {
    if (!this.#changed) return
    this.#changed = false
    try {
      this.commits!.settle()
    } catch (error) {
      this.report(error)
    }
  }
  enqueue(notifications: readonly (() => void)[], continuation?: () => void) {
    this.#queue.push({
      operationId: this.#frames.at(-1)?.id ?? 0,
      notifications,
      continuation,
    })
  }
  observe(callback: () => void, operationId = this.#frames.at(-1)?.id ?? 0) {
    if (this.#overflowed) return
    if (++this.#delivered > this.limit) {
      this.#overflowed = true
      this.#queue = []
      this.onOverflow()
      this.report(new CommandError('NotificationLimitExceeded'))
      return
    }
    try {
      ensureSynchronous(callback())
    } catch (e) {
      this.#errors.push({ ...failure(e), operationId })
    }
  }
  report(error: unknown) {
    this.#errors.push({
      ...failure(error),
      operationId: this.#frames.at(-1)?.id ?? 0,
    })
  }
  /** Used between scheduled executions, not inside callbacks. */
  flush() {
    if (!this.#draining) this.drain()
  }
  /** Deliver a clock sample's queued notices only after the owning game has
   * installed that tick's other inputs. Caller reports errors after commit. */
  resume(failed: (error: unknown) => void) {
    if (!this.#deferred || this.#draining) return
    this.#deferred = false
    const before = this.#errors.length
    this.drain()
    if (!this.busy) for (let i = before; i < this.#errors.length; i++) failed(this.#errors[i])
  }
  discard() {
    this.#queue = []
  }
  private drain() {
    if (this.#deferred || this.commits?.defer()) {
      this.#deferred = true
      return
    }
    this.settle()
    this.#drainDepth = this.#frames.length
    this.#draining = true
    try {
      while (this.#queue.length) {
        const b = this.#queue.shift()!
        for (const cb of b.notifications) {
          this.observe(cb, b.operationId)
          this.settle()
        }
        if (b.continuation) {
          this.observe(b.continuation, b.operationId)
          this.settle()
        }
      }
    } catch (e) {
      this.#errors.push({
        ...failure(e),
        operationId: this.#frames.at(-1)?.id ?? 0,
      })
      this.#queue = []
    } finally {
      this.#draining = false
    }
  }
}
