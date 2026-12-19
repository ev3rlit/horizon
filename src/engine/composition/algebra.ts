import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import {
  EngineFault,
  err,
  issue,
  errorCode,
  asIssue,
  readIssue,
  type Result,
  type SourcePath,
} from '../result.js'
import { finiteSpan, interpolateRange } from '../interval.js'
import type { Bounds, Call, Expression } from './schema.js'

type Tuple<Names extends readonly string[], T> = { -readonly [K in keyof Names]: T }
type Evaluation = number | Result<number>
type Operation = {
  id: string
  version: number
  parameters: readonly string[]
  failures: readonly string[]
  schema: z.ZodType
  bind: (options: unknown) => (...args: number[]) => Evaluation
}
export type Primitive = { readonly operation: Operation }
export type Algebra = {
  operations: readonly Operation[]
  resolve(id: string): Operation | undefined
  catalog(): readonly {
    id: string
    version: number
    parameters: readonly string[]
    pure: true
    failures: readonly string[]
    options: ReturnType<z.ZodType['toJSONSchema']>
  }[]
}

const signature = z.strictObject({
  id: errorCode,
  version: z.int().positive(),
  parameters: z.array(errorCode).max(32),
  failures: z.array(errorCode).max(64),
})
/** The host binds a versioned pure numeric operation once per call site.
 * Neither executable code nor a handle to simulation state crosses the IR. */
export function primitive<const Names extends readonly string[], S extends z.ZodType>(config: {
  id: string
  version: number
  parameters: Names
  options: S
  failures?: readonly string[]
  bind: (options: z.output<S>) => (...args: Tuple<Names, number>) => Evaluation
}) {
  const { options, bind } = config
  const spec = freeze(
    signature.parse({
      id: config.id,
      version: config.version,
      parameters: config.parameters,
      failures: config.failures ?? [],
    }),
  )
  for (const values of [spec.parameters, spec.failures])
    if (new Set(values).size !== values.length)
      throw new TypeError('중복된 연산 매개변수 또는 오류 코드 · ' + spec.id)
  const operation: Operation = Object.freeze({
    ...spec,
    schema: options,
    bind: (input: unknown) => {
      const evaluate = bind(options.parse(input))
      if (typeof evaluate !== 'function') throw new TypeError('연산 구현이 필요합니다. ' + spec.id)
      return evaluate as (...args: number[]) => Evaluation
    },
  })
  const declare = (options: z.input<S>, ...args: Tuple<Names, Expression>): Call => {
    checkTree(options)
    return { kind: 'call', id: spec.id, version: spec.version, options: z.json().parse(options), args }
  }
  return Object.freeze(Object.assign(declare, { operation }))
}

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
        operations.map(({ id, version, parameters, failures, schema }) => ({
          id,
          version,
          parameters,
          failures,
          pure: true as const,
          options: schema.toJSONSchema({ io: 'input' }),
        })),
      ),
  })
}

const length2 = primitive({
  id: 'math.magnitude',
  version: 1,
  parameters: ['x', 'y'],
  options: z.null(),
  bind: () => Math.hypot,
})
const mix = primitive({
  id: 'math.interpolate',
  version: 1,
  parameters: ['from', 'to', 'amount'],
  options: z.null(),
  bind: () => (from, to, t) => from + (to - from) * t,
})
export const magnitude = (x: Expression, y: Expression) => length2(null, x, y)
export const interpolate = (from: Expression, to: Expression, amount: Expression) =>
  mix(null, from, to, amount)
const interval = z.strictObject({ min: z.number(), max: z.number() }).refine(finiteSpan)
const transfer = primitive({
  id: 'math.remap',
  version: 1,
  parameters: ['value'],
  options: z.strictObject({ from: interval, to: interval }),
  failures: ['math.outOfRange'],
  bind:
    ({ from, to }) =>
    (value) =>
      value < from.min || value > from.max
        ? err(issue('math.outOfRange', { context: { value, ...from } }))
        : interpolateRange(value, from, to),
})
const endpoints = ({ min, max }: Bounds) => ({ min, max })
export const mapRange = (value: Expression, from: Bounds, to: Bounds) =>
  transfer({ from: endpoints(from), to: endpoints(to) }, value)
export const standardAlgebra = algebra(length2, mix, transfer)
export type CompileOptions = { algebra?: Algebra }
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
  let evaluate: ReturnType<Operation['bind']>
  try {
    evaluate = op.bind(call.options)
  } catch (error) {
    if (error instanceof z.ZodError)
      return invalid(
        'operation.options',
        [
          ...path,
          'options',
          ...error.issues[0].path.map((k) => (typeof k === 'number' ? k : String(k))),
        ],
        error.issues[0].message,
      )
    throw new EngineFault(
      issue('operation.bind', {
        kind: 'invariant',
        phase: 'compile',
        path,
        context,
        cause: asIssue(error, 'compile'),
      }),
    )
  }
  return {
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
        if (!op.failures.includes(problem.code))
          throw new EngineFault(
            issue('operation.contract', { kind: 'invariant', context, path, cause: problem }),
          )
        throw new EngineFault(issue(problem.code, { kind: problem.kind, context, path, cause: problem }))
      }
      const value = typeof result === 'number' ? result : result?.ok ? result.value : undefined
      if (typeof value !== 'number' || !Number.isFinite(value))
        throw new EngineFault(issue('operation.contract', { kind: 'invariant', context, path }))
      return value
    },
  }
}
