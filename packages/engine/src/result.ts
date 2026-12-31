/**
 * Return errors as data: create, transform and inspect results and structured issues.
 * @module
 */
import * as z from 'zod'
import { id } from './identifier.js'
import { diagnosticLimit } from './diagnostic-page.js'
import { checkTree, freeze, treeViolation } from './declarations.js'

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
/** Schema of a Result whose value has the given schema. */
export const resultSchema = <S extends z.ZodType>(value: S) =>
  z.discriminatedUnion('ok', [
    z.strictObject({ ok: z.literal(true), value }),
    z.strictObject({ ok: z.literal(false), error: errorSchema }),
  ])
export type Success<T> = Readonly<{ ok: true; value: T }>
export type Failure = Readonly<{ ok: false; error: EngineIssue }>
export type Result<T> = Success<T> | Failure
type Details = Partial<Omit<EngineIssue, 'code'>>

const verified = new WeakSet<EngineIssue>()

/** Parse detached, finite JSON before following cause links. Device handles,
 * cyclic causes and host exception objects never enter public diagnostics. */
export function readIssue(input: unknown): EngineIssue {
  if (input && typeof input === 'object' && verified.has(input as EngineIssue))
    return input as EngineIssue
  checkTree(input)
  const data = freeze(errorSchema.parse(input))
  verified.add(data)
  return data
}
/** Create structured error data from a code. */
export function issue(code: string, details: Details = {}): EngineIssue {
  const fields = Object.getOwnPropertyDescriptors(details)
  Reflect.deleteProperty(fields, 'code')
  return readIssue(
    Object.defineProperties({ kind: 'failure', phase: 'runtime', path: [], context: {}, code }, fields),
  )
}
export const errorDetailLimit = 32
export type ErrorDetails = Readonly<Record<string, number>>
const values = z.record(id, z.number())
const projections = new WeakMap<EngineIssue, ErrorDetails>()
/** Read the numeric details of an error. Project only bounded numeric observations, never
 * arbitrary context. */
export function errorDetails(problem: EngineIssue): ErrorDetails | undefined {
  // Only detached, immutable issues can share a projection. A caller may
  // edit an unvalidated record between two reads.
  const checked = readIssue(problem)
  const previous = projections.get(checked)
  if (previous) return previous
  const observed = checked.context.details
  if (
    !observed ||
    typeof observed !== 'object' ||
    Array.isArray(observed) ||
    Object.keys(observed).length > errorDetailLimit
  )
    return
  const result = values.safeParse(observed)
  if (!result.success) return
  const data = Object.freeze(result.data)
  projections.set(checked, data)
  return data
}
/** A successful Result. */
export const ok = <T>(value: T): Success<T> => Object.freeze({ ok: true, value })
/** A failed Result. */
export const err = (error: EngineIssue): Failure => Object.freeze({ ok: false, error: readIssue(error) })
/** Change the value of a success and pass a failure through. */
export const map =
  <T, U>(f: (item: T) => U) =>
  (input: Result<T>): Result<U> =>
    input.ok ? ok(f(input.value)) : input
/** Continue with a function that itself returns a Result. A failure passes through. */
export const flatMap =
  <T, U>(f: (item: T) => Result<U>) =>
  (input: Result<T>): Result<U> =>
    input.ok ? f(input.value) : input

type Fn<A, B> = (a: A) => B
/** Pass a value through functions from left to right. */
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
/** Whether an error has this code and, if given, this kind. */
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

/** An exception that carries structured error data. Exceptions are a compatibility boundary for
 * existing throwing consumers. New code can use Result and the same error data, without
 * inspecting text. */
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

// A union of a scalar and a record may fail at a field of the record.
// Use that branch only if every other alternative rejected the value's
// outer type. Never guess among multiple plausible shapes.
function memberIssues(item: z.core.$ZodIssue) {
  if (item.code !== 'invalid_union') return
  let selected: z.core.$ZodIssue[] | undefined
  for (const branch of item.errors) {
    if (branch.length === 1 && branch[0].code === 'invalid_type' && !branch[0].path.length) continue
    if (selected || !branch[0]?.path.length) return
    selected = branch
  }
  return selected
}

/** Convert a schema validation error into error data. A valid-size declaration may produce many
 * more diagnostic nodes than the JSON tree budget. Do not construct a second unbounded error
 * document. */
export function schemaIssue(error: z.ZodError, prefix: SourcePath = []): EngineIssue {
  let totalIssues = 0
  const issues: { path: SourcePath; code: string; message: string }[] = []
  for (const item of error.issues) {
    const members = memberIssues(item)
    const count = members?.length ?? 1
    totalIssues += count
    for (let i = 0; i < count && issues.length < diagnosticLimit; i++) {
      const detail = members?.[i] ?? item
      const path = members ? [...item.path, ...detail.path] : item.path
      issues.push({
        path: [
          ...prefix,
          ...path.map((k) =>
            typeof k === 'number' && Number.isSafeInteger(k) && k >= 0 ? k : String(k),
          ),
        ],
        code: detail.code,
        message: detail.message,
      })
    }
  }
  const first = issues[0]
  const omittedIssues = totalIssues - issues.length
  return issue('schema.invalid', {
    phase: 'validation',
    path: first?.path ?? prefix,
    ...(first && { message: first.message }),
    context: { issues, ...(omittedIssues > 0 && { totalIssues, omittedIssues }) },
  })
}
/** Convert anything thrown into error data. */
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
    const violation = treeViolation(error)
    if (violation)
      return issue(violation.code, {
        phase: 'validation',
        path: violation.path,
        message: violation.message,
      })
    // Validator instance checks may themselves consult properties of a
    // thrown value. Only try that protocol for an own data array of issues.
    if (
      error &&
      typeof error === 'object' &&
      Array.isArray(Object.getOwnPropertyDescriptor(error, 'issues')?.value) &&
      error instanceof z.ZodError
    )
      return schemaIssue(error)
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
/** Run a function and return what it throws as a failed Result. */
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

/** Attach the original error as the cause of a later one. A handler can fail with a cause of its
 * own. Attach the original rejection at the end of the chain, rather than losing either of the
 * two failures. */
export function causedBy(outer: EngineIssue, cause: EngineIssue): EngineIssue {
  // This public boundary also accepts detached JSON. Validate both inputs
  // before walking cause links or freezing any caller-owned references.
  let side = 'outer'
  try {
    outer = readIssue(outer)
    side = 'cause'
    cause = readIssue(cause)
  } catch {
    return issue('engine.invalidCause', { kind: 'invariant', phase: 'validation', context: { side } })
  }
  const chain: EngineIssue[] = []
  for (let part: EngineIssue | undefined = outer; part; part = part.cause) chain.push(part)
  let count = chain.length
  for (let part: EngineIssue | undefined = cause; part; part = part.cause) count++
  if (count > 56)
    return issue('engine.causeDepth', { kind: 'invariant', context: { code: outer.code, depth: count } })
  const joined = chain.reduceRight((inner, item) => ({ ...item, cause: inner }), cause)
  // Two individually valid envelopes can exceed the shared JSON budget.
  try {
    checkTree(joined)
  } catch {
    return issue('engine.causeLimit', {
      kind: 'invariant',
      context: { code: outer.code, cause: cause.code },
    })
  }
  verified.add(joined)
  return freeze(joined)
}
