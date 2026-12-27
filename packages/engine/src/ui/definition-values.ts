import { z } from 'zod'
import { checkTree } from '../declarations.js'
import { compile, execute, type Document, type Plan } from '../operation/index.js'
import { attempt, EngineFault, type SourcePath } from '../result.js'
import { fail } from './definition-codec.js'
import type { Definition, Port, Fields } from './definition-types.js'

export const record = (value: unknown): value is Fields =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** Check values supplied by the host against the same type used to connect definitions. */
export function validatePort(p: Port, value: unknown): boolean {
  if (value === undefined) return !!p.optional || Object.hasOwn(p, 'default')
  if (p.range && (!finite(value) || value < p.range[0] || value > p.range[1])) return false
  if (
    p.fields &&
    (!record(value) ||
      Object.entries(p.fields).some(
        ([k, field]) => !validatePort(field, Object.hasOwn(value, k) ? value[k] : undefined),
      ))
  )
    return false
  if (p.item && (!Array.isArray(value) || value.some((v) => !validatePort(p.item!, v)))) return false
  switch (p.type) {
    case 'string':
    case 'text':
      return typeof value === 'string'
    case 'message':
      return typeof value === 'string' || (record(value) && typeof value.key === 'string')
    case 'boolean':
    case 'bool':
      return typeof value === 'boolean'
    case 'ratio':
      return finite(value) && value >= 0 && value <= 1
    case 'number':
    case 'scalar':
      return finite(value)
    case 'integer':
      return Number.isSafeInteger(value)
    case 'list':
      return Array.isArray(value)
    case 'record':
      return record(value)
    case 'range': {
      if (!record(value)) return false
      const { current, min = 0, max, unit } = value
      return (
        (!p.unit || unit === p.unit) &&
        finite(current) &&
        finite(min) &&
        finite(max) &&
        max > min &&
        current >= min &&
        current <= max
      )
    }
    default:
      return (
        typeof value !== 'function' &&
        typeof value !== 'symbol' &&
        typeof value !== 'bigint' &&
        (!record(value) || !p.unit || !value.unit || p.unit === value.unit)
      )
  }
}

export function compatible(source: Port, dest: Port, path: SourcePath, doc: Definition) {
  if (dest.unit && source.unit !== dest.unit) fail('unit', path, doc)
  if (
    source.type !== dest.type ||
    (dest.space && source.space !== dest.space) ||
    (dest.clock && source.clock !== dest.clock) ||
    (source.optional && !dest.optional && source.default === undefined)
  )
    fail('type', path, doc)
  if (
    dest.range &&
    (!source.range || source.range[0] < dest.range[0] || source.range[1] > dest.range[1])
  )
    fail('range', path, doc)
  for (const [name, field] of Object.entries(dest.fields ?? {})) {
    const given = source.fields?.[name]
    if (given) compatible(given, field, [...path, name], doc)
    else if (!field.optional) fail('type', [...path, name], doc)
  }
  if (dest.item) {
    if (!source.item) fail('type', path, doc)
    compatible(source.item, dest.item, path, doc)
  }
}

const plans = new WeakMap<object, Plan>()
function prepare(expr: Fields, path: SourcePath, doc?: Definition) {
  if (!record(expr.compute) || expr.compute.kind !== 'operation' || !record(expr.args))
    fail('operation', path, doc)
  const args = Object.keys(expr.args)
  const schema = Object.fromEntries(args.map((k) => [k, z.unknown()]))
  const result = compile(expr.compute as Document, { inputs: schema })
  if (!result.ok) fail('operation', [...path, 'compute', ...result.error.path], doc)
  const reads = result.value.explain().reads
  if (reads.some((p) => !p.startsWith('input.'))) fail('operation', path, doc)
  return result.value
}

/** Supply only evaluated arguments. Compiled immutable expressions reuse the linked operation. */
export function evaluateOperation(expression: object, values: Fields) {
  return attempt(
    () => {
      checkTree(values)
      let plan = plans.get(expression)
      if (!plan) {
        checkTree(expression)
        plan = prepare(expression as Fields, [])
      }
      const output = execute(plan, { inputs: values })
      if (!output.ok) throw new EngineFault(output.error)
      return output.value
    },
    'runtime',
    'ui.operation',
  )
}

export function expression(expr: unknown, path: SourcePath, doc: Definition, target?: Port) {
  if (record(expr)) {
    for (const kind of ['input', 'state', 'context'] as const) {
      if (!Object.hasOwn(expr, kind)) continue
      const name = expr[kind],
        declared = kind === 'input' ? doc.inputs : doc[kind]
      if (
        typeof name !== 'string' ||
        (kind !== 'context' && (!declared || !Object.hasOwn(declared, name)))
      )
        fail('reference', [...path, kind], doc)
      if (
        expr.path !== undefined &&
        (!Array.isArray(expr.path) || expr.path.some((k) => typeof k !== 'string'))
      )
        fail('type', path, doc)
      if (kind === 'input' && target && !expr.path) compatible(doc.inputs![name], target, path, doc)
      return
    }
    if ('event' in expr || 'item' in expr) {
      const keys = expr.event ?? expr.item
      if (!Array.isArray(keys) || keys.some((k) => typeof k !== 'string')) fail('type', path, doc)
      return
    }
    if ('compute' in expr) {
      const plan = prepare(expr, path, doc)
      plans.set(expr, plan)
      for (const [key, arg] of Object.entries(expr.args as Fields))
        expression(arg, [...path, 'args', key], doc)
      return
    }
  }
  const value = record(expr) && 'constant' in expr ? expr.constant : expr
  if (target && !validatePort(target, value))
    fail(target.type === 'ratio' || target.range ? 'range' : 'type', path, doc)
}
