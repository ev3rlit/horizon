import { z } from 'zod'
import type { TelemetryOptions } from './telemetry.js'
import type { Optimizations } from './optimization.js'
import { isDuration, ticks } from '../chrono/ticks.js'
import { checkTree, freeze } from '../declarations.js'
import {
  EngineFault,
  attempt,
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
import {
  checkSpace,
  fieldSchema,
  prepare,
  spaceSchema,
  type Field,
  type Space,
} from '../field/scalar.js'
import { prepareTrack, trackSchema, type Track } from '../animation/track.js'
import { prepareBlendChannel, blendChannelSchema } from '../animation/blend.js'
import { hash } from '../hash.js'
import { blendWithin, canonical, finiteSpan, interpolateRange } from '../interval.js'
import { operationOptions, type Bounds, type Call, type Expression } from './schema.js'
import { equals } from './dsl.js'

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

const safeInteger = primitive({
  id: 'math.isSafeInteger',
  version: 1,
  parameters: ['value'],
  options: z.null(),
  bind: () => (value) => (Number.isSafeInteger(value) ? 1 : 0),
})
/** Whole values in [-(2^53 - 1), 2^53 - 1]. Never round or clamp the input. */
export const isSafeInteger = (value: Expression) => equals(safeInteger(null, value), 1)

const length2 = primitive({
  id: 'math.magnitude',
  version: 1,
  parameters: ['x', 'y'],
  options: z.null(),
  failures: [{ code: 'math.nonFinite', kind: 'failure' }],
  bind: () => (x, y) => {
    const value = Math.hypot(x, y)
    return Number.isFinite(value) ? value : err(issue('math.nonFinite', { context: { x, y } }))
  },
})
const mix = primitive({
  id: 'math.interpolate',
  version: 1,
  parameters: ['from', 'to', 'amount'],
  options: z.null(),
  failures: [{ code: 'math.nonFinite', kind: 'failure' }],
  bind: () => (from, to, amount) => {
    if (amount === 0) return from
    if (amount === 1) return to
    const value = from + (to - from) * amount
    if (Number.isFinite(value)) return value
    // A representable result can have a difference or product up to twice
    // the largest finite value. Rescale only the overflowing path.
    const scaled = 2 * (from / 2 + (to / 2 - from / 2) * amount)
    return Number.isFinite(scaled)
      ? scaled
      : err(issue('math.nonFinite', { context: { from, to, amount } }))
  },
})
const duration = primitive({
  id: 'time.durationTicks',
  version: 1,
  parameters: ['seconds'],
  options: z.null(),
  failures: [{ code: 'time.duration', kind: 'rejection' }],
  bind: () => (seconds) =>
    isDuration(seconds)
      ? canonical(ticks(seconds))
      : err(issue('time.duration', { kind: 'rejection', path: ['seconds'], context: { seconds } })),
})
/** Convert an authored interval to the nearest integer microsecond. */
export const durationTicks = (seconds: Expression) => duration(null, seconds)

const convex = primitive({
  id: 'math.blend',
  version: 1,
  parameters: ['from', 'to', 'weight'],
  options: z.null(),
  failures: [{ code: 'math.weight', kind: 'rejection' }],
  bind: () => (from, to, weight) =>
    weight >= 0 && weight <= 1
      ? blendWithin(from, to, weight)
      : err(issue('math.weight', { kind: 'rejection', path: ['weight'], context: { weight } })),
})
/** Mix two values by a weight. A weight outside 0 to 1 is rejected. */
export const blend = (from: Expression, to: Expression, weight: Expression) =>
  convex(null, from, to, weight)
const sqrt = primitive({
  id: 'math.sqrt',
  version: 1,
  parameters: ['value'],
  options: z.null(),
  failures: [{ code: 'math.negativeRoot', kind: 'failure' }],
  bind: () => (value) =>
    value < 0
      ? err(issue('math.negativeRoot', { path: ['value'], context: { value } }))
      : canonical(Math.sqrt(value)),
})
/** Square root. A negative value fails with math.negativeRoot. */
export const squareRoot = (value: Expression) => sqrt(null, value)
/** Length of a two-dimensional vector. */
export const magnitude = (x: Expression, y: Expression) => length2(null, x, y)
/** Linear interpolation. An amount outside 0 to 1 extrapolates. */
export const interpolate = (from: Expression, to: Expression, amount: Expression) =>
  mix(null, from, to, amount)
const keyed = primitive({
  id: 'random.keyed',
  version: 1,
  parameters: ['x', 'y', 'seed'],
  options: z.null(),
  failures: [{ code: 'random.key', kind: 'rejection' }],
  bind: () => (x, y, seed) =>
    [x, y, seed].every(Number.isSafeInteger)
      ? hash(x, y, seed)
      : err(issue('random.key', { kind: 'rejection', context: { x, y, seed } })),
})
/** A fraction from 0 up to 1 that belongs to a pair of whole numbers and a seed. It consumes no
 * random stream, so any order of evaluation gives the same values. */
export const keyedRandom = (x: Expression, y: Expression, seed: Expression) => keyed(null, x, y, seed)
const interval = z.strictObject({ min: z.number(), max: z.number() }).refine(finiteSpan)
const transfer = primitive({
  id: 'math.remap',
  version: 1,
  parameters: ['value'],
  options: z.strictObject({ from: interval, to: interval }),
  failures: [{ code: 'math.outOfRange', kind: 'failure' }],
  bind:
    ({ from, to }) =>
    (value) =>
      value < from.min || value > from.max
        ? err(issue('math.outOfRange', { path: ['value'], context: { value, ...from } }))
        : interpolateRange(value, from, to),
})
const endpoints = ({ min, max }: Bounds) => ({ min, max })
/** Map a value linearly from one range to another. A value outside the first range fails. */
export const mapRange = (value: Expression, from: Bounds, to: Bounds) =>
  transfer({ from: endpoints(from), to: endpoints(to) }, value)
const readField = primitive({
  id: 'field.sample',
  version: 1,
  parameters: ['x', 'z'],
  options: z.strictObject({ field: fieldSchema, space: spaceSchema }),
  failures: [{ code: 'field.outside', kind: 'rejection' }],
  bind: ({ field, space }) =>
    attempt(
      () => {
        const grid = prepare(field, ['field'])
        checkSpace(space, field.lattice.space, ['space'], 'compile')
        const path: SourcePath = []
        return (x: number, z: number) => {
          try {
            return grid.read(x, z, path, 'runtime')
          } catch (error) {
            return err(asIssue(error, 'runtime', 'field.invalid'))
          }
        }
      },
      'compile',
      'field.invalid',
    ),
})
/** A position in a coordinate space for sampleAt. */
export const coordinates = <S extends Space>(space: S, x: Expression, z: Expression) => ({ space, x, z })
/** Read a spatial field at a position. A position outside the field is rejected. */
export const sampleAt = <S extends Space>(
  field: Field<S>,
  at: { space: NoInfer<S>; x: Expression; z: Expression },
) => readField({ field, space: at.space }, at.x, at.z)
const animationSample = primitive({
  id: 'animation.sample',
  version: 1,
  parameters: ['time'],
  options: trackSchema,
  failures: [{ code: 'animation.time', kind: 'rejection' }],
  bind: (options) => attempt(() => prepareTrack(options).sample, 'compile', 'animation.invalid'),
})
export const sampleTrack = (source: Track, time: Expression) => animationSample(source, time)
export const animationBlend = primitive({
  id: 'animation.blend',
  version: 1,
  parameters: ['time', 'driver'],
  options: blendChannelSchema,
  failures: [{ code: 'animation.time', kind: 'rejection' }],
  bind: (options) => attempt(() => prepareBlendChannel(options).sample, 'compile', 'animation.invalid'),
})
// Model dimensions use the same versioned scalar calls as simulation rules.
const real = (x: number) => (Number.isFinite(x) ? canonical(x) : err(issue('math.domain')))
const unaryMath = (name: string, fn: (x: number) => number) =>
  primitive({
    id: 'math.' + name,
    version: 1,
    parameters: ['x'],
    options: z.null(),
    failures: ['math.domain'],
    bind: () => (x) => real(fn(x)),
  })
const binaryMath = (name: string, fn: (a: number, b: number) => number) =>
  primitive({
    id: 'math.' + name,
    version: 1,
    parameters: ['a', 'b'],
    options: z.null(),
    failures: ['math.domain'],
    bind: () => (a, b) => real(fn(a, b)),
  })
export const numeric = {
  sin: unaryMath('sin', Math.sin),
  cos: unaryMath('cos', Math.cos),
  tan: unaryMath('tan', Math.tan),
  asin: unaryMath('asin', Math.asin),
  acos: unaryMath('acos', Math.acos),
  atan: unaryMath('atan', Math.atan),
  // JSON normalizes -0 to 0. Keep the branch cut stable after saving a plan.
  atan2: binaryMath('atan2', (y, x) => Math.atan2(canonical(y), canonical(x))),
  pow: binaryMath('pow', Math.pow),
  exp: unaryMath('exp', Math.exp),
  log: unaryMath('log', Math.log),
  ceil: unaryMath('ceil', Math.ceil),
  sign: unaryMath('sign', Math.sign),
  fract: unaryMath('fract', (x) => x - Math.floor(x)),
  smoothstep: primitive({
    id: 'math.smoothstep',
    version: 1,
    parameters: ['lo', 'hi', 'x'],
    options: z.null(),
    failures: ['math.interval'],
    bind: () => (lo, hi, x) => {
      if (!(hi > lo) || !Number.isFinite(hi - lo)) return err(issue('math.interval', { path: ['hi'] }))
      const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)))
      return t * t * (3 - 2 * t)
    },
  }),
}
export const standardAlgebra = algebra(
  ...Object.values(numeric),
  length2,
  mix,
  transfer,
  readField,
  sqrt,
  animationSample,
  convex,
  animationBlend,
  duration,
  safeInteger,
  keyed,
)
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
