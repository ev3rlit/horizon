// Private to the operation compiler. Keep diagnostics and differential-test
// switches out of saved documents, public options and running worlds.
import { z } from 'zod'
import { sameData } from '../declarations.js'
import {
  choose,
  letIn,
  op,
  read,
  type Aggregate,
  type Metric,
  type Value,
} from '../composition/record-language.js'
import { isNode, mapChildren } from '../composition/record-tree.js'
import type { IndexOptions } from '../composition/materialized.js'
import type { Sequence } from '../composition/record-plan.js'
import type { SourcePath } from '../result.js'
import type { Normal } from './normal.js'
import type { Inputs } from './plan.js'

type Decision = {
  rule: string
  reason: string
  paths: SourcePath[]
  columns: string[]
  slot?: string
}
export const diagnostics = Symbol('operation diagnostics')
export type Inspection = {
  visit?: (stage: string) => void
  opening?: IndexOptions
  project?: boolean
  combine?: boolean
  multi?: boolean
  sequences?: boolean | Partial<Record<Sequence['kind'] | 'every', boolean>>
  report?: (decision: Decision) => void
}

export function directColumn(node: Value, alias: string) {
  if (!isNode(node) || !('op' in node) || node.op !== 'lookup' || node.args.length !== 2) return
  const [owner, key] = node.args
  // Zod can omit this key from parsed objects even if the shape requires it.
  // A runtime lookup may fail, so it cannot be moved or skipped.
  if (key === '__proto__') return
  if (isNode(owner) && 'read' in owner && owner.read === alias && typeof key === 'string') return key
}

// Only required, plain numeric columns are known finite after parsing.
// In particular a refinement/overwrite can change even a scalar's value.
export function numericColumn(row: unknown, key: string) {
  if (!(row instanceof z.ZodObject) || row.def.checks?.length || !Object.hasOwn(row.shape, key))
    return false
  const type = row.shape[key]
  return type instanceof z.ZodNumber && !type.def.checks?.length
}

export function numericCondition(
  node: Value,
  alias: string,
  row: unknown,
  columns: Set<string>,
): boolean {
  if (isNode(node) && 'op' in node && node.op === 'not' && node.args.length === 1)
    return numericCondition(node.args[0], alias, row, columns)
  if (
    !isNode(node) ||
    !('op' in node) ||
    !['lt', 'lte', 'eq'].includes(node.op) ||
    node.args.length !== 2
  )
    return false
  return node.args.every((arg) => {
    if (typeof arg === 'number') return Number.isFinite(arg)
    if (isNode(arg) && 'read' in arg && arg.read === alias)
      return row instanceof z.ZodNumber && !row.def.checks?.length
    const key = directColumn(arg, alias)
    if (!key || !numericColumn(row, key)) return false
    columns.add(key)
    return true
  })
}

// A row contributes either no value (null) or one ordered tuple. Keep the
// original predicate and metric expressions in the record compiler, including
// their distinct lexical aliases. Never evaluate a metric for a rejected row.
export function rowProjection(node: Aggregate, schema: z.ZodType) {
  if (node.group !== null || !(schema instanceof z.ZodArray) || schema.def.checks?.length) return
  const row = schema.element
  if (!(row instanceof z.ZodObject) || row.def.checks?.length) return
  const from = node.from
  const filter = isNode(from) && 'select' in from && from.select === 'filter' ? from : undefined
  const source = filter ? filter.from : from
  if (!isNode(source) || !('read' in source) || source.read !== 'input') return
  if (filter && !numericCondition(filter.by, filter.as, row, new Set())) return
  const values: Value[] = []
  for (const metric of Object.values(node.metrics)) {
    if (metric.kind === 'count') {
      values.push(null)
      continue
    }
    if (metric.kind === 'distinct' || metric.kind === 'fold') return
    const key = directColumn(metric.value, node.as)
    if (!key || !numericColumn(row, key)) return
    values.push(metric.value)
  }
  const tuple = letIn(node.as, read('input'), op('array', ...values))
  return filter ? choose(letIn(filter.as, read('input'), filter.by), tuple, null) : tuple
}

function reduction(node: Value, views: Normal['document']['views']) {
  if (
    !isNode(node) ||
    !('op' in node) ||
    node.op !== 'get' ||
    node.args.length !== 2 ||
    node.args[1] !== 'result'
  )
    return
  const child = node.args[0]
  const group = isNode(child) && 'view' in child ? views[child.view] : child
  if (
    isNode(group) &&
    'metrics' in group &&
    group.group === null &&
    Object.keys(group.metrics).length === 1 &&
    Object.hasOwn(group.metrics, 'result')
  )
    return group
}

// Explain an unsafe expression without evaluating it or opening a port.
function barrier(node: Value, ports: object): string | undefined {
  if (!isNode(node)) return
  if ('kind' in node) return 'versioned call'
  if ('op' in node && Object.hasOwn(ports, node.op)) return 'host read'
  if ('read' in node && /^(tick|seed|input)(\.|$)/.test(node.read)) return 'non-local read'
  if ('op' in node && node.op === 'choose') return 'conditional evaluation'
  let found: string | undefined
  mapChildren(node, (child) => {
    found ??= barrier(child, ports)
    return child
  })
  return found
}

export function analyzeMeasures(normal: Normal, schemas: Inputs, ports: object, multi = true) {
  const { document, origins } = normal
  const root = document.value
  const paths: SourcePath[] = []
  const columns = new Set<string>()
  const finish = (reason: string, candidate?: Aggregate, slot?: string) => ({
    candidate,
    decision: { rule: 'combine-measures', reason, paths, columns: [...columns], ...(slot && { slot }) },
  })
  if (!isNode(root) || !('fields' in root) || Object.keys(root.fields).length < 2)
    return finish('expected independent measures')
  const entries = Object.entries(root.fields)
  const groups: Aggregate[] = []
  for (const [name, node] of entries) {
    const group = reduction(node, document.views)
    if (!group) return finish('expected a single unconditional reduction per field')
    paths.push([
      ...(isNode(node) ? (origins.get(node) ?? ['fields', name]) : ['fields', name]),
      'args',
      0,
    ])
    groups.push(group)
  }
  const metrics = groups.map((g) => g.metrics.result)
  const pair =
    metrics.length === 2 &&
    metrics.some((m) => m.kind === 'sum') &&
    metrics.some((m) => m.kind === 'count')
  if (!pair && !multi) return finish('multi-measure optimization disabled')
  if (metrics.some((m) => m.kind === 'fold')) return finish('ordered fold')
  if (metrics.some((m) => m.kind === 'distinct')) return finish('ordered distinct')
  if (Object.keys(schemas).length !== 1) return finish('expected one input')
  // The entire root consists of reductions. Repeated metrics may themselves
  // be named views, so counting references to the filter would undercount.
  let from = groups[0].from
  if (!groups.every((g) => sameData(g.from, from))) return finish('different sources or filters')
  if (isNode(from) && 'view' in from) from = document.views[from.view]
  const filter = isNode(from) && 'select' in from && from.select === 'filter' ? from : undefined
  const source = filter ? filter.from : from
  if (!isNode(source) || !('read' in source) || !source.read.startsWith('input.'))
    return finish('unsupported source')
  const slot = source.read.slice(6)
  const schema = schemas[slot]
  if (!(schema instanceof z.ZodArray) || schema.def.checks?.length)
    return finish('unknown input validation')
  const row = schema.element
  if (filter && !numericCondition(filter.by, filter.as, row, columns))
    return finish(barrier(filter.by, ports) ?? 'filter may fail')
  const as = groups[0].as
  const measures: [string, Metric][] = []
  for (const [i, [name]] of entries.entries()) {
    const metric = metrics[i]
    if (metric.kind === 'count') {
      measures.push([name, metric])
      continue
    }
    const key = directColumn(metric.value, groups[i].as)
    if (!key || !numericColumn(row, key))
      return finish(barrier(metric.value, ports) ?? metric.kind + ' requires a finite numeric column')
    columns.add(key)
    measures.push([name, { ...metric, value: { op: 'lookup', args: [{ read: as }, key] } }])
  }
  return finish(
    'compatible',
    {
      select: 'aggregate',
      group: null,
      as,
      from,
      metrics: Object.fromEntries(measures),
    },
    slot,
  )
}

// A prefix consumer may only drop work whose inputs have already been validated.
// No crossing a named view, sort, dynamic limit, port or arbitrary call.
export function analyzePrefix(root: Value, schemas: Inputs) {
  if (!isNode(root)) return
  const some = 'select' in root && root.select === 'some' ? root : undefined
  const take = 'op' in root && (root.op === 'first' || root.op === 'limit') ? root : undefined
  if (!some && !take) return
  const count = take?.op === 'limit' ? take.args[1] : 1
  if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return
  const source = some ? some.from : take!.args[0]
  if (!isNode(source) || !('by' in source)) return
  const columns = new Set<string>()
  function shape(node: Value): unknown {
    if (!isNode(node)) return
    if ('read' in node && node.read.startsWith('input.')) {
      const input = schemas[node.read.slice(6)]
      return input instanceof z.ZodArray && !input.def.checks?.length ? input.element : undefined
    }
    if (!('by' in node)) return
    const row = shape(node.from)
    if (!row) return
    if (node.select === 'filter')
      return numericCondition(node.by, node.as, row, columns) ? row : undefined
    if (node.select !== 'map' && node.select !== 'flatMap') return
    const key = directColumn(node.by, node.as)
    let type: unknown
    if (key && row instanceof z.ZodObject && !row.def.checks?.length && Object.hasOwn(row.shape, key)) {
      columns.add(key)
      type = row.shape[key]
    } else if (isNode(node.by) && 'read' in node.by && node.by.read === node.as) type = row
    if (node.select === 'flatMap')
      return type instanceof z.ZodArray && !type.def.checks?.length ? type.element : undefined
    return type instanceof z.ZodNumber && !type.def.checks?.length ? type : undefined
  }
  const row = shape(source)
  if (!row || (some && !numericCondition(some.by, some.as, row, columns))) return
  return { consumer: root, source, count, columns: [...columns] }
}
