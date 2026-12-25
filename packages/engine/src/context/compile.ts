import { checkTree, freeze } from '../declarations.js'
import { type SourcePath } from '../result.js'
import { resultUnit } from '../units/catalog.js'
import { checkedValue } from '../units/range.js'
import {
  contextSchema,
  contextKey,
  invalid,
  validateValue,
  valueTypeSchema,
  type ContextValue,
  type ValueType,
  type Expression,
  type ContextInput,
  type DerivedContext,
} from './schema.js'

/** Host implementations live outside the declaration. Their arguments are the only
 * observable inputs. Resource preparation and publication are separate effects. */
export interface ContextOperation {
  id: string
  version: number
  inputs: readonly ValueType[]
  output: ValueType
  evaluate: (args: readonly ContextValue[]) => ContextValue
}
type Reader = (key: string) => ContextValue
/** Optional provenance of the registered operation producing the selected
 * result. Calls used only as arguments or selectors cannot overwrite it. */
export type Invocation = { id: string; version: number; args: readonly ContextValue[] }
type Formula = (read: Reader, record?: (call: Invocation) => void) => ContextValue
type Linked = { type: ValueType; run: Formula }
type Field = ContextInput | DerivedContext
export interface Calculation {
  field: DerivedContext
  path: SourcePath
  run: Formula
  possible: Set<string>
  required: Set<string>
}

function compatible(a: ValueType, b: ValueType, path: SourcePath) {
  if (a.type !== b.type) invalid('type', path, { expected: b.type, actual: a.type })
  if (a.unit !== b.unit) invalid('unit', path, { expected: b.unit ?? null, actual: a.unit ?? null })
}

const math = {
  sum: (a: number, b: number) => a + b,
  difference: (a: number, b: number) => a - b,
  times: (a: number, b: number) => a * b,
  per: (a: number, b: number) => a / b,
}
function binary(op: keyof typeof math, args: Linked[], path: SourcePath): Linked {
  if (args.length !== 2 || args.some((a) => a.type.type !== 'number')) invalid('arguments', path)
  const [a, b] = args
  const x = a.type.unit,
    y = b.type.unit
  let unit: ValueType['unit']
  if (x === 'px' || y === 'px') {
    if ((op === 'sum' || op === 'difference') && x === y) unit = 'px'
    else if (op === 'times' && (x === 'ratio' || y === 'ratio')) unit = 'px'
    else if (op === 'per' && x === 'px' && (y === 'px' || y === 'ratio'))
      unit = y === 'px' ? 'ratio' : 'px'
    else invalid('unit', path)
  } else if (x && y) unit = resultUnit(op, x, y, path)
  else if (x || y) invalid('unit', path)
  return {
    type: { type: 'number', ...(unit && { unit }) },
    run: (read) => {
      const result = math[op](a.run(read) as number, b.run(read) as number)
      if (!Number.isFinite(result)) invalid('number', path, {}, 'runtime')
      return unit && unit !== 'px' ? checkedValue(unit, result, path) : result
    },
  }
}

export function linkContexts(source: unknown, functions: readonly ContextOperation[] = []) {
  checkTree(source)
  const ir = freeze(contextSchema.parse(source))
  const operations = new Map<string, ContextOperation>()
  for (const fn of functions) {
    const { id, version, evaluate } = fn
    if (
      !contextKey.safeParse(id).success ||
      !Number.isSafeInteger(version) ||
      version < 1 ||
      typeof evaluate !== 'function' ||
      Object.hasOwn(math, id) ||
      operations.has(id)
    )
      invalid('operation', ['operations', id])
    const inputs = fn.inputs.map((t) => valueTypeSchema.parse(t)),
      output = valueTypeSchema.parse(fn.output)
    if ([...inputs, output].some((t) => t.unit && t.type !== 'number'))
      invalid('unit', ['operations', id])
    operations.set(id, { id, version, evaluate, inputs, output })
  }
  const fields = new Map<string, Field>()
  const inputs = new Map<string, ContextInput>()
  const calculations = new Map<string, Calculation>()
  for (const group of ['inputs', 'derived'] as const)
    ir[group].forEach((field, i) => {
      const path = [group, i]
      if (fields.has(field.id)) invalid('duplicate', [...path, 'id'], { id: field.id })
      if (
        (field.type !== 'number' &&
          [field.unit, field.min, field.max, field.integer].some((v) => v !== undefined)) ||
        (field.choices &&
          (field.type !== 'string' || new Set(field.choices).size !== field.choices.length)) ||
        (field.min !== undefined && field.max !== undefined && field.min > field.max)
      )
        invalid('constraint', path)
      fields.set(field.id, field)
      if ('default' in field) {
        validateValue(field, field.default, [...path, 'default'])
        if (
          (field.persistence === 'simulation' && field.boundary !== 'tick') ||
          (field.boundary === 'tick' &&
            (field.persistence === 'profile' || field.authority?.some((a) => a !== 'server')))
        )
          invalid('authority', path)
        inputs.set(field.id, field)
      }
    })
  ir.derived.forEach((field, i) => {
    const path: SourcePath = ['derived', i, 'value']
    const possible = new Set<string>(),
      required = new Set<string>()
    function link(expr: Expression, at: SourcePath, conditional = false): Linked {
      if ('read' in expr) {
        const target = fields.get(expr.read)
        if (!target) invalid('missing', [...at, 'read'], { id: expr.read })
        if (field.boundary === 'tick' && target.boundary !== 'tick')
          invalid('presentationRead', [...at, 'read'], { id: expr.read })
        possible.add(expr.read)
        if (!conditional) required.add(expr.read)
        return { type: target, run: (read) => read(expr.read) }
      }
      if ('literal' in expr) {
        const v = expr.literal
        if (expr.unit && typeof v !== 'number') invalid('unit', at)
        if (typeof v === 'number' && expr.unit && expr.unit !== 'px') checkedValue(expr.unit, v, at)
        const type: ValueType = {
          type: typeof v === 'object' ? 'json' : (typeof v as ValueType['type']),
          ...(expr.unit && { unit: expr.unit }),
        }
        return { type, run: () => v }
      }
      if ('select' in expr) {
        const key = link(expr.select, [...at, 'select'], conditional)
        if (key.type.type === 'json' || key.type.unit) invalid('selector', [...at, 'select'])
        const other = link(expr.otherwise, [...at, 'otherwise'], true)
        const branches = new Map<string, Formula>()
        for (const [name, child] of Object.entries(expr.cases)) {
          const branch = [...at, 'cases', name]
          const linked = link(child, branch, true)
          compatible(linked.type, other.type, branch)
          branches.set(name, linked.run)
        }
        return {
          type: other.type,
          run: (read, record) => (branches.get(String(key.run(read))) ?? other.run)(read, record),
        }
      }
      const args = expr.args.map((a, j) => link(a, [...at, 'args', j], conditional))
      const builtin = Object.hasOwn(math, expr.call)
      const fn = operations.get(expr.call)
      if (!fn && !builtin) invalid('operation', [...at, 'call'], { id: expr.call })
      if (expr.version !== (fn?.version ?? 1)) invalid('version', [...at, 'version'])
      if (!fn) return binary(expr.call as keyof typeof math, args, at)
      if (args.length !== fn.inputs.length) invalid('arguments', [...at, 'args'])
      args.forEach((a, j) => compatible(a.type, fn.inputs[j], [...at, 'args', j]))
      return {
        type: fn.output,
        run: (read, record) => {
          const values = args.map((a) => a.run(read))
          record?.({ id: fn.id, version: fn.version, args: Object.freeze(values) })
          const result = fn.evaluate(values)
          checkTree(result)
          validateValue({ id: fn.id, ...fn.output }, result, at)
          return typeof result === 'object' ? freeze(structuredClone(result)) : result
        },
      }
    }
    const value = link(field.value, path)
    compatible(value.type, field, path)
    calculations.set(field.id, { field, path, possible, required, run: value.run })
  })
  // Only unconditional cycles fail linking. Guarded reads are checked in the selected branch.
  const stack = new Set<string>(),
    done = new Set<string>()
  function visit(id: string) {
    const node = calculations.get(id)
    if (!node || done.has(id)) return
    if (stack.has(id)) invalid('cycle', node.path, { chain: [...stack, id] })
    if (stack.size >= 256) invalid('depth', node.path)
    stack.add(id)
    for (const dep of node.required) visit(dep)
    stack.delete(id)
    done.add(id)
  }
  for (const key of calculations.keys()) visit(key)
  // Subscribers must not observe a different order when a branch changes
  // or the evaluator chooses another traversal of the same declarations.
  const ordinal = new Map(Array.from(fields.keys(), (key, index) => [key, index]))
  return {
    ir,
    inputs,
    fields,
    calculations,
    compare: (a: string, b: string) => ordinal.get(a)! - ordinal.get(b)!,
  }
}
export type LinkedContexts = ReturnType<typeof linkContexts>

/** Linking rejects even a conditional read from a frame inside a tick,
 * so this subgraph is closed and never executes presentation callbacks. */
export function simulationPlan(plan: LinkedContexts, keys?: readonly string[]): LinkedContexts {
  const supplied = keys && new Set(keys)
  for (const [i, key] of (keys ?? []).entries()) {
    const input = plan.inputs.get(key)
    if (!input) invalid('missing', ['inputs', i], { key })
    if (input.boundary !== 'tick') invalid('presentationRead', ['inputs', i], { key })
  }
  // Do not manufacture a remote value from a local default. Exclude every
  // path to an unbound input, including inactive branches and guarded cycles.
  const omitted = new Set<string>()
  const readers = new Map<string, string[]>()
  for (const input of plan.inputs.values())
    if (input.boundary !== 'tick' || (supplied && !supplied.has(input.id))) omitted.add(input.id)
  for (const [key, node] of plan.calculations) {
    if (node.field.boundary !== 'tick') {
      omitted.add(key)
      continue
    }
    for (const dep of node.possible) {
      const list = readers.get(dep)
      if (list) list.push(key)
      else readers.set(dep, [key])
    }
  }
  for (const key of omitted) for (const reader of readers.get(key) ?? []) omitted.add(reader)
  const inputs = plan.ir.inputs.filter((field) => !omitted.has(field.id))
  const derived = plan.ir.derived.filter((field) => !omitted.has(field.id))
  return {
    ir: freeze({ version: 1 as const, inputs, derived }),
    fields: new Map([...inputs, ...derived].map((field) => [field.id, field])),
    inputs: new Map(inputs.map((field) => [field.id, field])),
    calculations: new Map(derived.map((field) => [field.id, plan.calculations.get(field.id)!])),
    compare: plan.compare,
  }
}
