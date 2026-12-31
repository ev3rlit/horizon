import * as z from 'zod'
import type { TelemetryOptions } from './telemetry.js'
import type { Optimizations } from './optimization.js'
import { checkTree, freeze } from '../declarations.js'
import {
  EngineFault,
  ok,
  err,
  issue,
  errorCode,
  errorKind,
  type ErrorKind,
  type ErrorSelector,
  asIssue,
  schemaIssue,
  readIssue,
  type Result,
  type SourcePath,
} from '../result.js'
import { canonical } from '../interval.js'
import { operationOptions, type Call, type Expression } from './schema.js'

type Tuple<Names extends readonly string[], T> = { -readonly [K in keyof Names]: T }
type Evaluation = number | Result<number>
type Evaluator<Names extends readonly string[] = string[]> = (
  ...args: Tuple<Names, number>
) => Evaluation
type FailureKinds = Readonly<Partial<Record<string, ErrorKind>>>
type Operation = {
  id: string
  version: number
  parameters: readonly string[]
  failures: readonly string[]
  failureKinds?: FailureKinds
  schema: z.ZodType
  bind: (options: unknown) => Evaluator
  tryBind?: (options: unknown) => Result<Evaluator>
}
// Only primitives created here have an internal binder. The weak keys
// never hold on to host libraries or the configuration being compiled.
const bindDeclaration = new WeakMap<Operation, (options: unknown) => Result<Evaluator>>()
export type Primitive = { readonly operation: Operation }
export type Algebra = {
  operations: readonly Operation[]
  /** Find an operation by id. */
  resolve(id: string): Operation | undefined
  /** List every operation with its parameters, options and failure codes. */
  catalog(): readonly {
    id: string
    version: number
    parameters: readonly string[]
    pure: true
    failures: readonly string[]
    failureKinds?: FailureKinds
    options: ReturnType<z.ZodType['toJSONSchema']>
  }[]
}

function guardBinding(prepare: () => Result<Evaluator>): Result<Evaluator> {
  try {
    return prepare()
  } catch (error) {
    return err(
      issue('operation.bind', {
        kind: 'invariant',
        phase: 'compile',
        cause: asIssue(error, 'compile'),
      }),
    )
  }
}
export function failureKind(op: Operation | undefined, code: string) {
  const kinds = op?.failureKinds
  return kinds && Object.hasOwn(kinds, code) ? kinds[code] : undefined
}

const signature = z.strictObject({
  id: errorCode,
  version: z.int().positive(),
  parameters: z.array(errorCode).max(32),
  failures: z.array(z.union([errorCode, z.strictObject({ code: errorCode, kind: errorKind })])).max(64),
})
/** Define a custom math function that the engine lacks, such as a logarithm.
 * Include it in algebra and pass that to compileGame. The host binds a
 * versioned pure numeric operation once per call site. Neither executable
 * code nor a handle to simulation state crosses the IR. */
export function primitive<const Names extends readonly string[], S extends z.ZodType>(config: {
  id: string
  version: number
  parameters: Names
  options: S
  failures?: readonly (string | Required<ErrorSelector>)[]
  bind: (options: z.output<S>) => Evaluator<Names> | Result<Evaluator<Names>>
}) {
  const { options, bind } = config
  const { failures, ...identity } = signature.parse({
    id: config.id,
    version: config.version,
    parameters: config.parameters,
    failures: config.failures ?? [],
  })
  const typed = failures.filter((item) => typeof item !== 'string')
  const spec = freeze({
    ...identity,
    failures: failures.map((item) => (typeof item === 'string' ? item : item.code)),
    ...(typed.length > 0 && {
      failureKinds: Object.fromEntries(typed.map((item) => [item.code, item.kind])),
    }),
  })
  for (const values of [spec.parameters, spec.failures])
    if (new Set(values).size !== values.length)
      throw new TypeError('중복된 연산 매개변수 또는 오류 코드 · ' + spec.id)
  const fromDeclaration = (input: unknown) =>
    guardBinding(() => {
      const parsed = options.safeParse(input)
      if (!parsed.success) {
        const { path, message, context } = schemaIssue(parsed.error)
        return err(
          issue('operation.options', {
            phase: 'compile',
            path,
            context,
            ...(message !== undefined && { message }),
          }),
        )
      }
      const prepared = bind(parsed.data)
      if (typeof prepared !== 'function' && prepared?.ok === false) return err(prepared.error)
      const evaluate =
        typeof prepared === 'function' ? prepared : prepared?.ok === true && prepared.value
      if (typeof evaluate !== 'function') throw new TypeError('연산 구현이 필요합니다. ' + spec.id)
      return ok(evaluate as Evaluator)
    })
  const tryBind = (input: unknown): Result<Evaluator> => {
    try {
      checkTree(input)
      return fromDeclaration(operationOptions.parse(input))
    } catch (error) {
      return err(asIssue(error, 'validation', 'declaration.value'))
    }
  }
  const operation = Object.freeze({
    ...spec,
    schema: options,
    tryBind,
    bind: (input: unknown) => {
      const prepared = tryBind(input)
      if (!prepared.ok) throw new EngineFault(prepared.error)
      return prepared.value
    },
  })
  bindDeclaration.set(operation, fromDeclaration)
  const declare = (options: z.input<S>, ...args: Tuple<Names, Expression>): Call => {
    checkTree(options)
    return {
      kind: 'call',
      id: spec.id,
      version: spec.version,
      options: operationOptions.parse(options),
      args,
    }
  }
  return Object.freeze(Object.assign(declare, { operation }))
}

/** Combine primitives and other algebras into the set of operations given to compileGame.
 * Duplicate ids are an error. */
export function algebra(...members: (Primitive | Algebra)[]): Algebra {
  const index = new Map<string, Operation>()
  for (const member of members)
    for (const op of 'operation' in member ? [member.operation] : member.operations) {
      if (index.has(op.id))
        throw new EngineFault(
          issue('operation.duplicate', { phase: 'compile', path: ['operations', op.id] }),
        )
      index.set(op.id, op)
    }
  const operations = Object.freeze([...index.values()])
  return Object.freeze({
    operations,
    resolve: (id: string) => index.get(id),
    catalog: () =>
      freeze(
        operations.map(({ id, version, parameters, failures, failureKinds, schema }) => ({
          id,
          version,
          parameters,
          failures,
          ...(failureKinds && { failureKinds }),
          pure: true as const,
          options: schema.toJSONSchema({ io: 'input' }),
        })),
      ),
  })
}

export type CompileOptions = {
  processors?: readonly import('./processor.js').Processor[]
  algebra?: Algebra
  optimizations?: Optimizations
  telemetry?: TelemetryOptions
}
export type OperationSite = {
  id: string
  version: number
  path: SourcePath
  parameters: readonly string[]
}

export function bindCall(registry: Algebra, call: Call, path: SourcePath) {
  const context = { operation: call.id, version: call.version }
  const invalid = (code: string, at: SourcePath = path, message = code): never => {
    throw new EngineFault(issue(code, { phase: 'compile', path: at, context, message }))
  }
  const op = registry.resolve(call.id)
  if (!op) return invalid('operation.missing')
  if (op.version !== call.version) return invalid('operation.version', [...path, 'version'])
  if (op.parameters.length !== call.args.length) return invalid('operation.arity', [...path, 'args'])
  // Both graph compilation and observation compilation have inspected the
  // complete tree and parsed the call. Still validate the operator's schema.
  const bind = bindDeclaration.get(op)
  const prepared = bind
    ? bind(call.options)
    : op.tryBind
      ? op.tryBind(call.options)
      : guardBinding(() => ok(op.bind(call.options)))
  if (!prepared.ok) {
    const problem = prepared.error
    throw new EngineFault(
      issue(problem.code, {
        phase: 'compile',
        kind: problem.kind,
        path: problem.kind === 'invariant' ? path : [...path, 'options', ...problem.path],
        context,
        ...(problem.message !== undefined && { message: problem.message }),
        cause: problem,
      }),
    )
  }
  const evaluate = prepared.value
  return {
    operation: op,
    parameters: op.parameters,
    failures: op.failures,
    run(args: number[]) {
      let result: Evaluation
      try {
        result = evaluate(...args)
      } catch (error) {
        throw new EngineFault(
          issue('operation.contract', { kind: 'invariant', context, path, cause: asIssue(error) }),
        )
      }
      if (result && typeof result === 'object' && result.ok === false) {
        let problem
        try {
          problem = readIssue(result.error)
        } catch {
          throw new EngineFault(issue('operation.contract', { kind: 'invariant', context, path }))
        }
        const promised = failureKind(op, problem.code)
        if (!op.failures.includes(problem.code) || (promised !== undefined && promised !== problem.kind))
          throw new EngineFault(
            issue('operation.contract', { kind: 'invariant', context, path, cause: problem }),
          )
        // A local error may name one parameter. Capture its numeric slot
        // here so a diagnostic reader needs neither the algebra nor the host.
        const [name] = problem.path
        const index =
          typeof name === 'string' && problem.path.length === 1 ? op.parameters.indexOf(name) : -1
        throw new EngineFault(
          issue(problem.code, {
            kind: problem.kind,
            context: index < 0 ? context : { ...context, argument: index },
            path,
            cause: problem,
          }),
        )
      }
      const value = typeof result === 'number' ? result : result?.ok ? result.value : undefined
      if (typeof value !== 'number' || !Number.isFinite(value))
        throw new EngineFault(issue('operation.contract', { kind: 'invariant', context, path }))
      return canonical(value)
    },
  }
}
