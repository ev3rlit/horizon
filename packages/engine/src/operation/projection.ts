import type { Value } from '../composition/record-language.js'
import { isNode, mapChildren } from '../composition/record-tree.js'
import { z } from 'zod'
import type { Normal } from './normal.js'
import type { Inputs } from './plan.js'
import { directColumn, numericColumn, numericCondition } from './optimizer.js'

// Push only through a single-use record of total numeric lookups. This runs
// *after* validating the original IR. Parsing still checks the complete input.
export function selectColumns({ document, origins }: Normal, schemas: Inputs) {
  const columns = new Set<string>()
  const finish = (reason: string, candidate?: Value, slot?: string) => ({
    candidate,
    decision: {
      rule: 'select-columns',
      reason,
      columns: [...columns],
      paths: isNode(group) && origins.has(group) ? [origins.get(group)!] : [],
      ...(slot && { slot }),
    },
  })
  const root = document.value
  let group: Value = root
  // Preserve the output selector and any stable ordering over group keys and measures.
  while (isNode(group)) {
    if (
      'op' in group &&
      (group.op === 'first' || group.op === 'limit' || group.op === 'get') &&
      (group.args.length === 1 || typeof group.args[1] === 'number' || typeof group.args[1] === 'string')
    )
      group = group.args[0]
    else if ('order' in group) {
      const { order, as } = group
      if (order.some((key) => !directColumn(key.value, as))) return finish('computed ordering')
      group = group.from
    } else break
  }
  if (!isNode(group) || !('metrics' in group)) return finish('no aggregate consumer')
  const projection = group.from
  if (
    !isNode(projection) ||
    !('by' in projection) ||
    projection.select !== 'map' ||
    !isNode(projection.by) ||
    !('fields' in projection.by)
  )
    return finish('no direct record projection')
  if (Object.keys(document.views).length) return finish('shared view')
  const input = projection.from
  const filter = isNode(input) && 'by' in input && input.select === 'filter' ? input : undefined
  const source = filter ? filter.from : input
  if (!isNode(source) || !('read' in source) || !source.read.startsWith('input.'))
    return finish('unknown source')
  const slot = source.read.slice(6)
  const schema = schemas[slot]
  if (!(schema instanceof z.ZodArray) || schema.def.checks?.length)
    return finish('unknown input validation')
  if (filter && !numericCondition(filter.by, filter.as, schema.element, columns))
    return finish('filter may fail')
  const keys = new Map<string, string>()
  for (const [name, read] of Object.entries(projection.by.fields)) {
    const key = directColumn(read, projection.as)
    if (!key || !numericColumn(schema.element, key))
      return finish('projection may fail or observe the host')
    keys.set(name, key)
  }
  // Every group key and measure must name a statically known projected column.
  // A whole-row consumer, dynamic key, quantity or fold keeps the original map.
  let safe = true
  const rewritten = mapChildren(group, (child, path) => {
    if (path[0] === 'from') return input
    const output = directColumn(child, group.as)
    const key = output && keys.get(output)
    if (!key) {
      safe = false
      return child
    }
    columns.add(key)
    return { op: 'lookup', args: [{ read: group.as }, key] }
  })
  if (!safe) return finish('dynamic or computed consumer')
  if (columns.size === 0) return finish('no projected reads')
  function replace(value: Value): Value {
    if (value === group) return rewritten
    return isNode(value) ? mapChildren(value, replace) : value
  }
  return finish('inline numeric projection', replace(root), slot)
}
