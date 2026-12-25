import { algebra, standardAlgebra, type CompileOptions } from '../composition/algebra.js'
import { calculation, clock } from '../composition/calculation.js'
import { keyOf } from '../composition/model.js'
import type { Condition, Expression, Ref } from '../composition/schema.js'
import { EngineFault, issue, type Result, type SourcePath } from '../result.js'
import type { Recorder } from './report.js'
import type { TestFrame } from './schema.js'

export function unwrap<T>(result: Result<T>, base: SourcePath): T {
  if (result.ok) return result.value
  throw new EngineFault({ ...result.error, path: [...base, ...result.error.path] })
}

export function invalid(code: string, path: SourcePath): never {
  throw new EngineFault(issue(code, { phase: 'compile', path }))
}

function name(ref: Ref) {
  return ref.entity ? keyOf(ref) : ref.component
}
type Data = { tick: number; payload: number; values: Record<string, number> }

// Use the same expression compiler as gameplay. Only the binding of references
// changes: a checked field in a captured frame or a column in a pure calculation.
export function expressions(options: CompileOptions, resolve: (ref: Ref, path: SourcePath) => void) {
  const reads = new Set<string>()
  const compiler = calculation<Data>({
    registry: options.algebra ? algebra(standardAlgebra, options.algebra) : standardAlgebra,
    folded: { expressions: 0, predicates: 0 },
    input: false,
    source: [],
    reads,
    operations: [],
    failures: [],
    read(node, path) {
      if (node.kind !== 'ref') invalid('test.reference', path)
      resolve(node, path)
      const key = name(node)
      return (ctx) => ctx.values[key]
    },
  })
  return { ...compiler, usesClock: () => reads.has(clock) }
}

function operand(expr: Expression, frame: TestFrame) {
  if (typeof expr === 'number') return expr
  if (expr.kind === 'ref') return frame.values[name(expr)]
}

// The public between() helper lowers to two negated comparisons. Describe
// that interval only when both operands address the same captured column.
function interval(condition: Condition, frame: TestFrame) {
  if (condition.kind !== 'and' || condition.conditions.length !== 2) return
  const [first, second] = condition.conditions
  if (first.kind !== 'not' || second.kind !== 'not') return
  const low = first.condition,
    high = second.condition
  if (low.kind !== 'below' || high.kind !== 'above') return
  if (
    typeof low.left === 'number' ||
    low.left.kind !== 'ref' ||
    typeof high.left === 'number' ||
    high.left.kind !== 'ref'
  )
    return
  const target = name(low.left)
  if (target !== name(high.left)) return
  const min = operand(low.right, frame),
    max = operand(high.right, frame)
  if (min !== undefined && max !== undefined)
    return { target, expected: '[' + min + ', ' + max + ']', actual: frame.values[target] }
}

export function assertion(
  compiler: ReturnType<typeof expressions>,
  condition: Condition,
  path: SourcePath,
  stagePath?: SourcePath,
) {
  const accepts = compiler.condition(condition, [...path, 'condition'])
  return ({ row, fail }: Recorder, frame: TestFrame) => {
    row.checks++
    if (accepts({ tick: frame.tick ?? 0, payload: 0, values: frame.values })) return
    const { tick, cursor } = frame
    // Never re-run a potentially failing host operation to format a diagnostic.
    const range = interval(condition, frame)
    const direct = 'left' in condition
    const target =
      direct && typeof condition.left !== 'number' && condition.left.kind === 'ref'
        ? name(condition.left)
        : undefined
    const expected = direct ? operand(condition.right, frame) : undefined
    const actual = direct ? operand(condition.left, frame) : undefined
    fail({
      code: 'test.mismatch',
      path,
      condition,
      ...(stagePath && { stage: frame.stage, stagePath }),
      ...(tick !== undefined && { tick }),
      ...(cursor !== undefined && { cursor }),
      ...(target && { target }),
      ...(range ??
        (expected !== undefined && actual !== undefined
          ? { expected, actual }
          : { expected: true, actual: false })),
    })
  }
}
