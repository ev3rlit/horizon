// Private to the operation compiler. Keep diagnostics and differential-test
// switches out of saved documents, public options and running worlds.
import { z } from 'zod'
import { sameData } from '../declarations.js'
import type { Aggregate, Value } from '../composition/record-language.js'
import { isNode, mapChildren } from '../composition/record-tree.js'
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
export type Inspection = { combine?: boolean; report?: (decision: Decision) => void }

export function directColumn(node: Value, alias: string) {
  if (!isNode(node) || !('op' in node) || node.op !== 'lookup' || node.args.length !== 2) return
  const [owner, key] = node.args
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

export function numericCondition(node: Value, alias: string, row: unknown, columns: Set<string>) {
  if (
    !isNode(node) ||
    !('op' in node) ||
    !['lt', 'lte', 'eq'].includes(node.op) ||
    node.args.length !== 2
  )
    return false
  return node.args.every((arg) => {
    if (typeof arg === 'number') return Number.isFinite(arg)
    const key = directColumn(arg, alias)
    if (!key || !numericColumn(row, key)) return false
    columns.add(key)
    return true
  })
}

function reduction(node: Value) {
  if (
    !isNode(node) ||
    !('op' in node) ||
    node.op !== 'get' ||
    node.args.length !== 2 ||
    node.args[1] !== 'result'
  )
    return
  const group = node.args[0]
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

export function analyzePair(normal: Normal, schemas: Inputs, ports: object) {
  const { document, origins, uses } = normal
  const root = document.value
  const paths: SourcePath[] = []
  const columns = new Set<string>()
  const finish = (reason: string, candidate?: Aggregate, slot?: string) => ({
    candidate,
    decision: { rule: 'combine-count-sum', reason, paths, columns: [...columns], ...(slot && { slot }) },
  })
  if (!isNode(root) || !('fields' in root) || Object.keys(root.fields).length !== 2)
    return finish('expected two independent measures')
  const entries = Object.entries(root.fields)
  const groups: Aggregate[] = []
  for (const [name, node] of entries) {
    const group = reduction(node)
    if (!group) return finish('expected a single unconditional reduction per field')
    paths.push(origins.get(group) ?? ['fields', name, 'args', 0])
    groups.push(group)
  }
  const [left, right] = groups
  const metrics = groups.map((g) => g.metrics.result)
  const sum = metrics.find((m) => m.kind === 'sum')
  if (!sum || sum.kind !== 'sum' || !metrics.some((m) => m.kind === 'count'))
    return finish(metrics.some((m) => m.kind === 'fold') ? 'ordered fold' : 'expected count and sum')
  if (Object.keys(schemas).length !== 1) return finish('expected one input')
  if (!sameData(left.from, right.from)) return finish('different sources or filters')
  let from = left.from
  if (isNode(from) && 'view' in from) {
    if (uses[from.view]?.length !== 2) return finish('other view consumers')
    from = document.views[from.view]
  }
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
  const by = metrics[0] === sum ? left : right
  const key = directColumn(sum.value, by.as)
  if (!key || !numericColumn(row, key))
    return finish(barrier(sum.value, ports) ?? 'sum requires a finite numeric column')
  columns.add(key)
  return finish(
    'compatible',
    {
      select: 'aggregate',
      group: null,
      as: by.as,
      from,
      metrics: Object.fromEntries(entries.map(([name], i) => [name, metrics[i]])),
    },
    slot,
  )
}
