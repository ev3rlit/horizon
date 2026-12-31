import type { Recorder } from './telemetry.js'
import { sameData } from '../declarations.js'
import {
  optimizationSettings,
  type OptimizationSettings,
  type OptimizationCounts,
} from './optimization.js'
import { resultUnit, type Unit } from '../units/catalog.js'
import { checkUnit } from '../units/range.js'
import {
  EngineFault,
  issue,
  type ErrorContext,
  type ErrorPhase,
  type SourcePath as Path,
} from '../result.js'
import { bindCall, type Algebra, type OperationSite } from './algebra-core.js'
import { canonical } from '../interval.js'
import type { Count, Invoke, Location, Condition, Expression, EventValue, EventField } from './schema.js'

export const clock = '$time'
/** Error in a game declaration, with the path of the cause. */
export class CompositionError extends EngineFault {
  constructor(
    path: Path,
    message: string,
    code = 'composition.invalid',
    phase: ErrorPhase = 'compile',
    context: ErrorContext = {},
  ) {
    super(issue(code, { phase, path, message, context }))
  }
}
/** The linker expands every call it can resolve before compiling. */
export function missingFunction(node: Invoke, path: Path): never {
  throw new CompositionError(
    [...path, 'function'],
    '알 수 없는 함수 ' + node.function,
    'function.missing',
    'compile',
    { id: node.function },
  )
}
export function unbound(node: Extract<Expression, { kind: 'reported' | 'local' }>, path: Path): never {
  const at = [...path, 'id']
  if (node.kind === 'reported')
    throw new CompositionError(at, 'reported는 오류 처리기 안에서만 읽을 수 있습니다.', 'recovery.scope')
  throw new CompositionError(
    at,
    '이 이름을 선언한 withValue가 없습니다. ' + node.id,
    'binding.scope',
    'compile',
    { id: node.id },
  )
}
export function checked(value: number, path: Path) {
  if (!Number.isFinite(value))
    throw new CompositionError(
      path,
      '계산값이 유한한 수의 범위를 벗어났습니다.',
      'math.nonFinite',
      'runtime',
    )
  return value
}

export type FoldCounts = { expressions: number; predicates: number }
type Binary = Extract<Expression, { left: Expression }>
function constant(kind: Binary['kind'], a: number, b: number) {
  switch (kind) {
    case 'add':
      return a + b
    case 'multiply':
      return a * b
    case 'divide':
      return a / b
    case 'min':
      return Math.min(a, b)
    case 'max':
      return Math.max(a, b)
  }
}
// Only repeatable native reads and arithmetic are candidates. A call into
// an extension, a fallback or an effect must keep its exact evaluation count.
function repeatable(node: Expression): boolean {
  if (typeof node === 'number') return true
  switch (node.kind) {
    case 'add':
    case 'multiply':
    case 'min':
    case 'max':
      return repeatable(node.left) && repeatable(node.right)
    case 'ref':
    case 'related':
    case 'gameTime':
    case 'gameTick':
    case 'payload':
    case 'local':
      return true
    default:
      return false
  }
}
type Bindings<T> = {
  detail?: boolean
  settings?: OptimizationSettings
  optimized?: OptimizationCounts
  folded: FoldCounts
  registry: Algebra
  source: Path
  input: boolean | readonly EventField[]
  reads: { add(name: string): unknown }
  operations: OperationSite[]
  failures: { code: string; path: Path }[]
  charge?(path: Path): void
  count?(node: Count, path: Path): (context: T) => number
  read(node: Location, path: Path): (context: T) => number
  local?(id: string, path: Path): ((context: T) => number) | undefined
  reported?(id: string, path: Path, optional: boolean): ((context: T) => number | undefined) | undefined
}
/** Game instructions read prelinked slots. Read-only observations bind the
 * same algebra and predicates to a host-supplied port instead. */
export function calculation<T extends { tick: number; payload: EventValue; recorder?: Recorder }>({
  registry,
  folded,
  settings = optimizationSettings(),
  optimized,
  detail = false,
  source,
  input,
  reads,
  operations,
  failures,
  charge,
  read,
  count,
  local,
  reported,
}: Bindings<T>) {
  type Compute = (context: T) => number
  type Predicate = (context: T) => boolean
  // Even the reference executor must reject statically zero denominators
  // at link time. Track their values independently of code specialization.
  const known = settings.foldConstants ? undefined : new WeakMap<Compute, number>()
  const products = settings.fuseArithmetic
    ? new WeakMap<Compute, { left: Compute; right: Compute; path: Path }>()
    : undefined
  const compute = (value: number | Compute): Compute => (typeof value === 'number' ? () => value : value)
  const test = (value: boolean | Predicate): Predicate =>
    typeof value === 'boolean' ? () => value : value
  function expression(node: Expression, path: Path = [...source, 'value']): Compute {
    const value = operand(node, path)
    if (detail && typeof value === 'number')
      return (ctx) => {
        ctx.recorder?.note(
          { kind: 'compute', op: typeof node === 'number' ? 'literal' : node.kind, value },
          path,
        )
        return value
      }
    return compute(value)
  }
  // Specialize only arithmetic with two known operands. Never reorder reads,
  // short-circuit a multiply by zero, or run a registered operation here.
  function operand(node: Expression, path: Path): number | Compute {
    const op = linkOperand(node, path)
    if (
      !detail ||
      typeof op === 'number' ||
      typeof node === 'number' ||
      node.kind === 'ref' ||
      node.kind === 'related' ||
      node.kind === 'call'
    )
      return op
    const factor =
      'left' in node
        ? {
            ...(typeof node.left === 'number' && { left: node.left }),
            ...(typeof node.right === 'number' && { right: node.right }),
          }
        : {}
    const run: Compute = (ctx) => {
      const value = op(ctx)
      ctx.recorder?.note({ kind: 'compute', op: node.kind, value, ...factor }, path)
      return value
    }
    const knownValue = known?.get(op)
    if (knownValue !== undefined) known!.set(run, knownValue)
    const product = products?.get(op)
    if (product) products!.set(run, product)
    return run
  }
  function linkOperand(node: Expression, path: Path): number | Compute {
    charge?.(source)
    if (typeof node === 'number') return node
    switch (node.kind) {
      case 'invoke':
        return missingFunction(node, path)
      case 'call': {
        const op = bindCall(registry, node, path)
        operations.push({ id: node.id, version: node.version, path, parameters: op.parameters })
        for (const code of op.failures) failures.push({ code, path })
        const inputs = node.args.map((arg, i) => expression(arg, [...path, 'args', i]))
        const values = new Array<number>(inputs.length)
        return (ctx) => {
          // Expose portable values to host implementations. Standalone
          // arithmetic observations still follow native signed-zero rules.
          for (let i = 0; i < inputs.length; i++) values[i] = canonical(inputs[i](ctx))
          const value = op.run(values)
          if (detail)
            ctx.recorder?.note({ kind: 'compute', op: node.id, args: values.slice(), value }, path)
          return value
        }
      }
      case 'choose': {
        const test = predicate(node.condition, [...path, 'condition'])
        const value = compute(operand(node.value, [...path, 'value']))
        const otherwise = compute(operand(node.otherwise, [...path, 'otherwise']))
        // Both branches stay linked and checked, even when one is certain.
        if (typeof test === 'boolean') return test ? value : otherwise
        return (ctx) => (test(ctx) ? value(ctx) : otherwise(ctx))
      }
      case 'count':
        if (!count) throw new CompositionError(path, '관계 인덱스가 없는 범위입니다.', 'relation.scope')
        return count(node, path)
      case 'related':
      case 'ref':
        return read(node, path)
      case 'local':
        return local?.(node.id, path) ?? unbound(node, path)
      case 'reported': {
        const at = [...path, 'id']
        const resolve = reported?.(node.id, path, node.fallback !== undefined)
        if (!resolve) unbound(node, path)
        const fallback =
          node.fallback === undefined ? undefined : expression(node.fallback, [...path, 'fallback'])
        if (!fallback) failures.push({ code: 'recovery.missingDetail', path: at })
        return (ctx) => {
          const value = resolve(ctx)
          if (value !== undefined) return canonical(value)
          if (fallback) return fallback(ctx)
          throw new CompositionError(
            at,
            '오류 정보에 값이 없습니다. ' + node.id,
            'recovery.missingDetail',
            'runtime',
            { id: node.id },
          )
        }
      }
      case 'payload': {
        if (!input)
          throw new CompositionError(
            path,
            'payload는 입력 이벤트나 값 변경 규칙에서만 읽을 수 있습니다.',
          )
        const field = node.field
        if (input === true && field === undefined) return (ctx) => ctx.payload as number
        if (input !== true && field !== undefined && input.some((part) => part.id === field))
          return (ctx) => (ctx.payload as Record<string, number>)[field]
        throw new CompositionError(
          field === undefined ? path : [...path, 'field'],
          '이 규칙이 받은 데이터의 필드 이름을 지정하세요.',
          'input.unknownField',
        )
      }
      case 'gameTick':
        reads.add(clock)
        return (ctx) => ctx.tick
      case 'gameTime':
        reads.add(clock)
        return (ctx) => ctx.tick / 1e6
      case 'sine': {
        reads.add(clock)
        const rate = (2 * Math.PI) / node.period
        failures.push({ code: 'math.nonFinite', path })
        return (ctx) => checked(Math.sin((ctx.tick / 1e6) * rate + node.phase), path)
      }
      default: {
        const a = operand(node.left, [...path, 'left'])
        const b = operand(node.right, [...path, 'right'])
        const leftValue = typeof a === 'number' ? a : known?.get(a)
        const rightValue = typeof b === 'number' ? b : known?.get(b)
        if (node.kind === 'divide' && rightValue === 0)
          throw new CompositionError(path, '0으로 나눌 수 없습니다.', 'math.divideByZero')
        if (leftValue !== undefined && rightValue !== undefined) {
          const value = constant(node.kind, leftValue, rightValue)
          if (Number.isFinite(value)) {
            if (known) {
              const left = compute(a),
                right = compute(b)
              const run: Compute = (ctx) => constant(node.kind, left(ctx), right(ctx))
              known.set(run, value)
              return run
            }
            folded.expressions++
            return value
          }
          // A finite-input overflow can be guarded, skipped, or recovered.
          // Keep the fault at its original evaluation point and source.
          failures.push({ code: 'math.nonFinite', path })
          return () => checked(value, path)
        }
        const left = compute(a),
          right = compute(b)
        if (node.kind !== 'min' && node.kind !== 'max') failures.push({ code: 'math.nonFinite', path })
        if (
          settings.reuseOperands &&
          node.kind !== 'divide' &&
          repeatable(node.left) &&
          sameData(node.left, node.right)
        ) {
          if (optimized) optimized.reused++
          if (node.kind === 'add')
            return (ctx) => {
              const v = left(ctx)
              return checked(v + v, path)
            }
          if (node.kind === 'multiply')
            return (ctx) => {
              const v = left(ctx)
              return checked(v * v, path)
            }
          return left
        }
        switch (node.kind) {
          case 'add': {
            const product = products?.get(left)
            if (product) {
              if (optimized) optimized.fused++
              // Keep both rounding points and both source paths. The
              // addend is evaluated only after the product passed validation.
              if (detail)
                return (ctx) => {
                  const a = product.left(ctx),
                    b = product.right(ctx)
                  const value = checked(a * b, product.path)
                  ctx.recorder?.note(
                    { kind: 'compute', op: 'multiply', left: a, right: b, value },
                    product.path,
                  )
                  return checked(value + right(ctx), path)
                }
              return (ctx) =>
                checked(checked(product.left(ctx) * product.right(ctx), product.path) + right(ctx), path)
            }
            return (ctx) => checked(left(ctx) + right(ctx), path)
          }
          case 'multiply': {
            const run: Compute = (ctx) => checked(left(ctx) * right(ctx), path)
            products?.set(run, { left, right, path })
            return run
          }
          case 'divide': {
            if (typeof b === 'number') return (ctx) => checked(left(ctx) / b, path)
            if (rightValue !== undefined) return (ctx) => checked(left(ctx) / right(ctx), path)
            const code = 'math.divideByZero'
            failures.push({ code, path })
            return (ctx) => {
              const denominator = right(ctx)
              if (denominator === 0)
                throw new CompositionError(path, '0으로 나눌 수 없습니다.', code, 'runtime')
              return checked(left(ctx) / denominator, path)
            }
          }
          case 'min':
            return (ctx) => Math.min(left(ctx), right(ctx))
          case 'max':
            return (ctx) => Math.max(left(ctx), right(ctx))
        }
      }
    }
  }
  function condition(node: Condition, path: Path = [...source, 'trigger']): Predicate {
    const read = test(predicate(node, path))
    if (!detail) return read
    return (ctx) => {
      const accepted = read(ctx)
      ctx.recorder?.note({ kind: 'test', op: node.kind, accepted }, path)
      return accepted
    }
  }
  function foldedTest(value: boolean) {
    folded.predicates++
    return value
  }
  function predicate(node: Condition, path: Path): boolean | Predicate {
    charge?.(source)
    if (node.kind === 'invoke') return missingFunction(node, path)
    if (node.kind === 'not') {
      const child = predicate(node.condition, [...path, 'condition'])
      return typeof child === 'boolean' ? foldedTest(!child) : (ctx) => !child(ctx)
    }
    if ('conditions' in node) {
      // Still link every branch to check references and count compiler work.
      const children = node.conditions.map((term, i) => predicate(term, [...path, 'conditions', i]))
      if (settings.foldConstants && children.every((child) => typeof child === 'boolean'))
        return foldedTest(node.kind === 'and' ? children.every(Boolean) : children.some(Boolean))
      // Link all terms first. Eliminate neutral constants and the suffix
      // after a known short circuit, never an earlier dynamic operand.
      if (settings.prunePredicates && children.some((x) => typeof x === 'boolean')) {
        const stop = node.kind === 'or'
        const active: (boolean | Predicate)[] = []
        for (const item of children) {
          if (typeof item !== 'boolean') active.push(item)
          else if (item === stop) {
            active.push(item)
            break
          }
        }
        if (optimized) optimized.pruned += children.length - active.length
        if (active.length === 1)
          return typeof active[0] === 'boolean' ? foldedTest(active[0]) : active[0]
        const terms = active.map(test)
        return node.kind === 'and'
          ? (ctx) => terms.every((f) => f(ctx))
          : (ctx) => terms.some((f) => f(ctx))
      }
      const terms = children.map(test)
      return node.kind === 'and'
        ? (ctx) => terms.every((term) => term(ctx))
        : (ctx) => terms.some((term) => term(ctx))
    }
    const a = operand(node.left, [...path, 'left']),
      b = operand(node.right, [...path, 'right'])
    if (settings.foldConstants && typeof a === 'number' && typeof b === 'number')
      return foldedTest(node.kind === 'above' ? a > b : node.kind === 'below' ? a < b : a === b)
    const left = compute(a),
      right = compute(b)
    switch (node.kind) {
      case 'above':
        return (ctx) => left(ctx) > right(ctx)
      case 'below':
        return (ctx) => left(ctx) < right(ctx)
      case 'equals':
        return (ctx) => left(ctx) === right(ctx)
    }
  }
  return { expression, condition }
}

/** Infer dimensions from typed operands using the engine unit algebra. Plain
 * numeric literals use the context's unit for sums and denote scale factors
 * for products. A reference never converts cm to m implicitly. */
export function dimensions(resolve: (ref: Location, path: Path) => Unit | undefined) {
  function infer(node: Expression, path: Path): Unit | undefined {
    if (typeof node === 'number') return
    if (node.kind === 'ref' || node.kind === 'related') return resolve(node, path)
    if (node.kind === 'call') node.args.forEach((arg, i) => infer(arg, [...path, 'args', i]))
    if (node.kind === 'choose') predicate(node.condition, [...path, 'condition'])
    if (!('left' in node) && node.kind !== 'choose') return
    const left =
      node.kind === 'choose'
        ? infer(node.value, [...path, 'value'])
        : infer(node.left, [...path, 'left'])
    const right =
      node.kind === 'choose'
        ? infer(node.otherwise, [...path, 'otherwise'])
        : infer(node.right, [...path, 'right'])
    if (!left || !right) return left ?? right
    if (node.kind === 'add') return resultUnit('sum', left, right, path)
    if (node.kind === 'multiply') return resultUnit('times', left, right, path)
    if (node.kind === 'divide') return resultUnit('per', left, right, path)
    checkUnit(right, left, path)
    return left
  }
  function predicate(node: Condition, path: Path) {
    if ('conditions' in node) node.conditions.forEach((c, i) => predicate(c, [...path, 'conditions', i]))
    else if (node.kind === 'not') predicate(node.condition, [...path, 'condition'])
    else if (node.kind !== 'invoke') {
      const left = infer(node.left, [...path, 'left']),
        right = infer(node.right, [...path, 'right'])
      if (left && right) checkUnit(right, left, path)
    }
  }
  return { infer, predicate }
}
