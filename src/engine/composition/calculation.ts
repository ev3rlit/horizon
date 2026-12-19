import { EngineFault, issue, type ErrorPhase, type SourcePath as Path } from '../result.js'
import { bindCall, type Algebra, type OperationSite } from './algebra.js'
import type { Location, Condition, Expression } from './schema.js'

export const clock = '$time'
export class CompositionError extends EngineFault {
  constructor(path: Path, message: string, code = 'composition.invalid', phase: ErrorPhase = 'compile') {
    super(issue(code, { phase, path, message }))
  }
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

type Bindings<T> = {
  registry: Algebra
  source: Path
  input: boolean
  reads: Set<string>
  operations: OperationSite[]
  failures: { code: string; path: Path }[]
  charge?(path: Path): void
  read(node: Location, path: Path): (context: T) => number
}
/** Game instructions read prelinked slots. Read-only observations bind the
 * same algebra and predicates to a host-supplied port instead. */
export function calculation<T extends { time: number; payload: number }>({
  registry,
  source,
  input,
  reads,
  operations,
  failures,
  charge,
  read,
}: Bindings<T>) {
  type Compute = (context: T) => number
  type Predicate = (context: T) => boolean
  function expression(node: Expression, path: Path = [...source, 'value']): Compute {
    charge?.(source)
    if (typeof node === 'number') return () => node
    switch (node.kind) {
      case 'call': {
        const op = bindCall(registry, node, path)
        operations.push({ id: node.id, version: node.version, path, parameters: op.parameters })
        for (const code of op.failures) failures.push({ code, path })
        const inputs = node.args.map((arg, i) => expression(arg, [...path, 'args', i]))
        const values = new Array<number>(inputs.length)
        return (ctx) => {
          for (let i = 0; i < inputs.length; i++) values[i] = inputs[i](ctx)
          return op.run(values)
        }
      }
      case 'related':
      case 'ref':
        return read(node, path)
      case 'payload':
        if (!input) throw new CompositionError(source, 'payload는 입력 이벤트에서만 읽을 수 있습니다.')
        return (ctx) => ctx.payload
      case 'sine': {
        reads.add(clock)
        const rate = (2 * Math.PI) / node.period
        failures.push({ code: 'math.nonFinite', path })
        return (ctx) => checked(Math.sin(ctx.time * rate + node.phase), path)
      }
      default: {
        const left = expression(node.left, [...path, 'left']),
          right = expression(node.right, [...path, 'right'])
        if (node.kind !== 'min' && node.kind !== 'max') failures.push({ code: 'math.nonFinite', path })
        switch (node.kind) {
          case 'add':
            return (ctx) => checked(left(ctx) + right(ctx), path)
          case 'multiply':
            return (ctx) => checked(left(ctx) * right(ctx), path)
          case 'divide': {
            const code = 'math.divideByZero'
            failures.push({ code, path })
            if (node.right === 0) throw new CompositionError(path, '0으로 나눌 수 없습니다.', code)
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
    charge?.(source)
    if (node.kind === 'not') {
      const test = condition(node.condition, [...path, 'condition'])
      return (ctx) => !test(ctx)
    }
    if ('conditions' in node) {
      const terms = node.conditions.map((term, i) => condition(term, [...path, 'conditions', i]))
      return node.kind === 'and'
        ? (ctx) => terms.every((test) => test(ctx))
        : (ctx) => terms.some((test) => test(ctx))
    }
    const left = expression(node.left, [...path, 'left']),
      right = expression(node.right, [...path, 'right'])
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
