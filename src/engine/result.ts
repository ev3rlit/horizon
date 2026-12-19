import { z } from 'zod'
import { diagnosticLimit } from './diagnostic-page.js'
import { checkTree, freeze } from './declarations.js'

export const errorCode = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/)
export const errorKind = z.enum(['rejection', 'failure', 'cancelled', 'invariant'])
export const errorPhase = z.enum(['validation', 'compile', 'runtime', 'effect'])
export type ErrorKind = z.infer<typeof errorKind>
export type ErrorPhase = z.infer<typeof errorPhase>
export type SourcePath = (string | number)[]
export type ErrorContext = Record<string, z.infer<ReturnType<typeof z.json>>>
export type EngineIssue = {
  kind: ErrorKind
  code: string
  phase: ErrorPhase
  path: SourcePath
  context: ErrorContext
  message?: string
  cause?: EngineIssue
}
export type ErrorSelector = { code: string; kind?: ErrorKind }
export const errorSchema: z.ZodType<EngineIssue> = z.lazy(() =>
  z.strictObject({
    kind: errorKind,
    code: errorCode,
    phase: errorPhase,
    path: z.array(z.union([z.string(), z.int().nonnegative()])),
    context: z.record(z.string(), z.json()),
    message: z.string().optional(),
    cause: errorSchema.optional(),
  }),
)
export const resultSchema = <S extends z.ZodType>(value: S) =>
  z.discriminatedUnion('ok', [
    z.strictObject({ ok: z.literal(true), value }),
    z.strictObject({ ok: z.literal(false), error: errorSchema }),
  ])
export type Success<T> = Readonly<{ ok: true; value: T }>
export type Failure = Readonly<{ ok: false; error: EngineIssue }>
export type Result<T> = Success<T> | Failure
type Details = Partial<Omit<EngineIssue, 'code'>>

/** Parse detached, finite JSON before following cause links. Device handles,
 * cyclic causes and host exception objects never enter public diagnostics. */
export function readIssue(input: unknown): EngineIssue {
  checkTree(input)
  return freeze(errorSchema.parse(input))
}
export function issue(code: string, details: Details = {}): EngineIssue {
  return readIssue({ kind: 'failure', phase: 'runtime', path: [], context: {}, ...details, code })
}
export const ok = <T>(value: T): Success<T> => Object.freeze({ ok: true, value })
export const err = (error: EngineIssue): Failure => Object.freeze({ ok: false, error: readIssue(error) })
export const map =
  <T, U>(f: (item: T) => U) =>
  (input: Result<T>): Result<U> =>
    input.ok ? ok(f(input.value)) : input
export const flatMap =
  <T, U>(f: (item: T) => Result<U>) =>
  (input: Result<T>): Result<U> =>
    input.ok ? f(input.value) : input

type Fn<A, B> = (a: A) => B
export function pipe<A>(value: A): A
export function pipe<A, B>(value: A, ab: Fn<A, B>): B
export function pipe<A, B, C>(value: A, ab: Fn<A, B>, bc: Fn<B, C>): C
export function pipe<A, B, C, D>(value: A, ab: Fn<A, B>, bc: Fn<B, C>, cd: Fn<C, D>): D
export function pipe<A, B, C, D, E>(value: A, ab: Fn<A, B>, bc: Fn<B, C>, cd: Fn<C, D>, de: Fn<D, E>): E
export function pipe<A, B, C, D, E, F>(
  value: A,
  ab: Fn<A, B>,
  bc: Fn<B, C>,
  cd: Fn<C, D>,
  de: Fn<D, E>,
  ef: Fn<E, F>,
): F
export function pipe(value: unknown, ...steps: ((v: never) => unknown)[]) {
  return steps.reduce<unknown>((v, step) => step(v as never), value)
}
export function matchError<T extends Pick<EngineIssue, 'code' | 'kind'>>(
  error: T,
  selector: string | ErrorSelector,
) {
  return typeof selector === 'string'
    ? error.code === selector
    : error.code === selector.code && (selector.kind === undefined || error.kind === selector.kind)
}

// Recognise instances constructed here without following a thrown object's
// prototype chain or reading a user-defined "data" getter.
const faults = new WeakMap<object, EngineIssue>()

/** Exceptions are a compatibility boundary for existing throwing consumers.
 * New code can use Result and the same error data, without inspecting text. */
export class EngineFault extends Error {
  readonly data: EngineIssue
  constructor(data: EngineIssue) {
    const detached = readIssue(data)
    super(
      (detached.path.length ? detached.path.join('.') + ' · ' : '') +
        (detached.message ?? detached.code),
    )
    this.name = 'EngineFault'
    this.data = detached
    faults.set(this, detached)
  }
  get path() {
    return this.data.path
  }
  toJSON() {
    return this.data
  }
}

/** A valid-size declaration may produce many more diagnostic nodes than the
 * JSON tree budget. Do not construct a second unbounded error document. */
export function schemaIssue(error: z.ZodError, prefix: SourcePath = []): EngineIssue {
  const totalIssues = error.issues.length
  const issues = error.issues.slice(0, diagnosticLimit).map((item) => ({
    path: [
      ...prefix,
      ...item.path.map((k) =>
        typeof k === 'number' && Number.isSafeInteger(k) && k >= 0 ? k : String(k),
      ),
    ],
    code: item.code,
    message: item.message,
  }))
  const first = issues[0]
  const omittedIssues = totalIssues - issues.length
  return issue('schema.invalid', {
    phase: 'validation',
    path: first?.path ?? prefix,
    ...(first && { message: first.message }),
    context: { issues, ...(omittedIssues > 0 && { totalIssues, omittedIssues }) },
  })
}
export function asIssue(
  error: unknown,
  phase: ErrorPhase = 'runtime',
  code = 'engine.failed',
): EngineIssue {
  // Even a thrown object can define a failing message getter. Host objects
  // and their accessors are never used as public error data.
  try {
    const data = typeof error === 'object' && error !== null && faults.get(error)
    if (data) return data
    if (error instanceof z.ZodError) return schemaIssue(error)
    if (typeof error === 'string') return issue(code, { phase, message: error })
    if (error instanceof Error) {
      const own = Object.getOwnPropertyDescriptor(error, 'message')
      if (own && 'value' in own && typeof own.value === 'string')
        return issue(code, { phase, message: own.value })
    }
  } catch {
    // A malformed exception (including a revoked proxy) has no safe details.
  }
  return issue(code, { phase, message: code })
}
export function attempt<T>(
  run: () => T,
  phase: ErrorPhase = 'runtime',
  code = 'engine.failed',
): Result<T> {
  try {
    return ok(run())
  } catch (error) {
    return err(asIssue(error, phase, code))
  }
}

/** A handler can fail with a cause of its own. Attach the original rejection
 * at the end of the chain, rather than losing either of the two failures. */
export function causedBy(outer: EngineIssue, cause: EngineIssue): EngineIssue {
  const chain: EngineIssue[] = []
  for (let part: EngineIssue | undefined = outer; part; part = part.cause) chain.push(part)
  let count = chain.length
  for (let part: EngineIssue | undefined = cause; part; part = part.cause) count++
  if (count > 56)
    return issue('engine.causeDepth', { kind: 'invariant', context: { code: outer.code, depth: count } })
  return freeze(chain.reduceRight((inner, item) => ({ ...item, cause: inner }), cause))
}
