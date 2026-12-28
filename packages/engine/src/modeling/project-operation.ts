import { z } from 'zod'
import type { Value } from '../composition/record-language.js'
import { checkTree } from '../declarations.js'
import { compile, execute, type Document } from '../operation/index.js'
import { documentSchema } from '../operation/normal.js'
import { kernels } from '../operation/kernels.js'
import { EngineFault, issue, type Result, type SourcePath } from '../result.js'
import type { ProjectLimits } from './project-source.js'

const name = /^(?!(?:input|tick|seed|result|constructor|prototype)$)[A-Za-z][A-Za-z0-9_]{0,63}$/
const scalarOps = new Set([
  'add',
  'sub',
  'mul',
  'div',
  'mod',
  'min',
  'max',
  'lt',
  'lte',
  'eq',
  'not',
  'floor',
  'round',
  'hypot',
  'array',
  'range',
  'lookup',
  'length',
  'first',
  'limit',
  'choose',
  'and',
  'or',
])
// Only constant-footprint shape queries are valid here. Parameterized mesh allocation
// belongs to the output layer where the complete candidate's byte allowance is known.
const spatialOps = new Set(['model_geometry_box', 'model_geometry_transform', 'model_analysis_bounds'])
const checked = <T>(result: Result<T>): T => {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
const fail = (code: string, path: SourcePath, budget?: string, limit?: number): never => {
  throw new EngineFault(
    issue('model.project.' + code, {
      phase: 'compile',
      kind: 'rejection',
      path,
      context: budget && limit !== undefined ? { budget, limit } : {},
    }),
  )
}
const record = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x)
type Values = Record<string, unknown>
type Cost = (args: Values) => number
type Estimate = { count?: Cost; cost: Cost }
const zero: Cost = () => 0
const scalar: Estimate = { cost: zero }
const total = (items: Estimate[]): Cost => {
  const active = items.filter((item) => item.cost !== zero)
  return active.length === 0 ? zero : (args) => active.reduce((sum, item) => sum + item.cost(args), 0)
}

/** Recover a trusted Operation plan only after checking every read, kernel and potential
 * allocation, including unused views. The estimator never runs authored code. */
export function linkOperation(
  document: Document,
  types: Record<string, unknown>,
  limits: ProjectLimits,
) {
  checkTree(document, limits.operationNodes, limits.depth)
  checkTree(types, limits.operationNodes, limits.depth)
  const doc = documentSchema.parse(document)
  function shape(data: Record<string, unknown>, path: SourcePath) {
    return Object.fromEntries(
      Object.entries(data).map(([key, type]) => {
        if (!name.test(key)) fail('type', [...path, key])
        return [key, schema(type, [...path, key])]
      }),
    )
  }
  function schema(type: unknown, path: SourcePath): z.ZodType {
    if (record(type) && Object.keys(type).length === 1 && record(type.record))
      return z.strictObject(shape(type.record, path))
    if (type === 'integer') return z.int()
    if (type === 'boolean') return z.boolean()
    if (type === 'string') return z.string()
    if (typeof type === 'string' && /^(number|length\.(mm|m|in)|angle\.(deg|rad))$/.test(type))
      return z.number()
    return fail('type', path)
  }
  const schemas = shape(types, ['inputs'])
  const argumentsSchema = z.strictObject(schemas)
  const visiting = new Set<string>()
  const known = new Map<string, Estimate>()
  let visited = 0
  function bounded(n: number, path: SourcePath): number {
    if (!Number.isSafeInteger(n) || n < 0 || n > limits.rows)
      return fail('limit', path, 'rows', limits.rows)
    return n
  }
  function bound(raw: Value, path: SourcePath): Cost {
    if (typeof raw === 'number' && Number.isSafeInteger(raw)) return () => raw
    if (raw && typeof raw === 'object' && 'read' in raw && raw.read.startsWith('input.')) {
      const slot = raw.read.slice(6)
      if (Object.hasOwn(types, slot) && types[slot] === 'integer') return (args) => args[slot] as number
    }
    return fail('limit', path, 'rows', limits.rows)
  }
  function view(id: string): Estimate {
    const path = ['views', id]
    if (!Object.hasOwn(doc.views, id)) return fail('reference', path)
    if (visiting.has(id)) return fail('cycle', path)
    if (visiting.size >= limits.callDepth) return fail('limit', path, 'callDepth', limits.callDepth)
    const old = known.get(id)
    if (old) return old
    visiting.add(id)
    const estimate = visit(doc.views[id], path, new Map())
    visiting.delete(id)
    known.set(id, estimate)
    return estimate
  }
  function visit(node: Value, path: SourcePath, locals: Map<string, Cost | undefined>): Estimate {
    if (++visited > limits.totalNodes) return fail('limit', path, 'totalNodes', limits.totalNodes)
    if (!node || typeof node !== 'object') return scalar
    if ('read' in node) {
      if (locals.has(node.read)) return { count: locals.get(node.read), cost: zero }
      const [base, key] = node.read.split('.')
      if (base !== 'input' || !Object.hasOwn(schemas, key)) return fail('external', path)
      return scalar
    }
    if ('view' in node) {
      if (
        !node.input ||
        typeof node.input !== 'object' ||
        !('read' in node.input) ||
        node.input.read !== 'input'
      )
        return fail('external', path)
      return view(node.view)
    }
    if ('fields' in node)
      return {
        cost: total(
          Object.entries(node.fields).map(([k, v]) => visit(v, [...path, 'fields', k], locals)),
        ),
      }
    if ('let' in node) {
      const val = visit(node.value, [...path, 'value'], locals)
      const result = visit(node.in, [...path, 'in'], new Map(locals).set(node.let, val.count))
      return { count: result.count, cost: total([val, result]) }
    }
    if ('select' in node && 'by' in node && ['map', 'flatMap', 'filter'].includes(node.select)) {
      const src = visit(node.from, [...path, 'from'], locals)
      const item = visit(node.by, [...path, 'by'], new Map(locals).set(node.as, undefined))
      const size = src.count,
        width = node.select === 'flatMap' ? item.count : () => 1
      if (!size || !width) return fail('limit', path, 'rows', limits.rows)
      const count: Cost = (args) => bounded(size(args) * width(args), path)
      return {
        count,
        cost: (args) => bounded(src.cost(args) + size(args) * item.cost(args) + count(args), path),
      }
    }
    if ('op' in node || 'kind' in node) {
      if ('kind' in node) {
        if (!node.id.startsWith('math.')) return fail('external', path)
      } else if (
        !scalarOps.has(node.op) &&
        !(
          Object.hasOwn(kernels, node.op) &&
          (/^(model_vector_|model_transform_)/.test(node.op) || spatialOps.has(node.op))
        )
      )
        return fail('external', [...path, 'op'])
      const children = node.args.map((a, i) => visit(a, [...path, 'args', i], locals))
      const cost = total(children)
      if (!('op' in node)) return { cost }
      if (node.op === 'array') {
        const n = bounded(node.args.length, path)
        return { count: () => n, cost: (args) => bounded(cost(args) + n, path) }
      }
      if (node.op === 'range') {
        const from = bound(node.args[0], path),
          to = bound(node.args[1], path)
        const count: Cost = (args) => bounded(Math.max(0, to(args) - from(args)), path)
        if (node.args.every((n) => typeof n === 'number')) count({})
        return { cost: count, count }
      }
      if (node.op === 'limit') {
        const size = children[0]?.count
        if (!size) return fail('limit', path, 'rows', limits.rows)
        return { count: size, cost: (args) => bounded(cost(args) + size(args), path) }
      }
      if (node.op === 'choose' && children.length === 3) {
        const [condition, yes, no] = children
        return {
          count:
            yes.count && no.count ? (args) => Math.max(yes.count!(args), no.count!(args)) : undefined,
          cost: (args) => bounded(condition.cost(args) + Math.max(yes.cost(args), no.cost(args)), path),
        }
      }
      return { cost }
    }
    return fail('external', path)
  }
  for (const id of Object.keys(doc.views)) view(id)
  const estimate = visit(doc.value, ['value'], new Map())
  const plan = checked(compile(doc, { inputs: schemas, optimize: { fold: false } }))
  return (args: Values, reserve?: (n: { rows: number }) => void) => {
    checkTree(args, limits.operationNodes, limits.depth)
    const inputs = argumentsSchema.parse(args)
    for (const key of Object.keys(types)) {
      if (
        types[key] === 'integer' &&
        Math.abs(inputs[key] as number) > Math.min(limits.axis, limits.rows)
      )
        fail('limit', ['inputs', key], 'axis', limits.axis)
    }
    const rows = bounded(estimate.cost(inputs), ['value'])
    reserve?.({ rows })
    return checked(execute(plan, { inputs }))
  }
}
