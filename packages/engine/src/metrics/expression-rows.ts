import { ref } from '../composition/dsl.js'
import { committedColumns, type CommitReceipt } from '../composition/processor.js'
import type { DataValue, Query } from '../composition/schema.js'
import type { Simulation } from '../composition/simulation.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import { checkedValue } from '../units/range.js'
import type { Shape } from './measurement-shape.js'

type Row = { id: string; generation: number } & Record<string, DataValue>
type Projection = { sequence: number; rows: Row[]; indices: Map<string, number> }

export function fixedMembers(query: Query) {
  return query.limit === undefined && !query.traverse && !query.where && !query.within && !query.orderBy
}

/** One projection per open execution, structure and visibility. Only a
 * component membership query is stable between edits. Keep row order and
 * generation from select, even if writes arrive in a different order. */
export function projectRows(
  query: Query,
  fields: Readonly<Record<string, string>>,
  shape: Shape,
  at: SourcePath,
  allowed: readonly string[] | null,
) {
  const fixed = fixedMembers(query)
  if (allowed && !fixed) throw new EngineFault(issue('measurement.visibility', { path: at }))
  const visible = allowed && new Set(allowed)
  const columns = Object.entries(fields).map(([alias, name]) => {
    const [component, ...suffix] = name.split('.')
    return { alias, field: ref(component, suffix), type: shape.element!.fields!.get(alias)! }
  })
  const stable = fixed && !query.include && columns.every(({ type }) => type.kind === 'number')
  const names = new Set(Object.values(fields))
  let prior: Projection | undefined
  function row(run: Simulation, id: string, generation: number) {
    const result: Row = { id, generation }
    for (const { alias, field, type } of columns) {
      const value = run.value({ ...field, entity: id })
      if (value === undefined) throw new EngineFault(issue('measurement.missing', { path: at }))
      result[alias] = type.unit && typeof value === 'number' ? checkedValue(type.unit, value, at) : value
    }
    return result
  }

  return (run: Simulation, receipt: CommitReceipt) => {
    // Nested operations may request the same named query for several owners.
    // Their scalar inputs vary, the visible candidate rows do not.
    if (prior?.sequence === receipt.sequence) return prior.rows
    const journal = prior && prior.sequence + 1 === receipt.sequence && committedColumns(receipt, run)
    if (!prior || !journal) {
      const rows = run
        .select(query.id)
        .filter((id) => !visible || visible.has(id))
        .map((id) => row(run, id, run.handle(id).generation))
      if (stable)
        prior = { sequence: receipt.sequence, rows, indices: new Map(rows.map(({ id }, i) => [id, i])) }
      return rows
    }
    const { rows, indices } = prior
    // The complete list (or a row in it) may still be pinned by a caller.
    // Never patch it in place, even when this key is normally an aggregate.
    let next = rows
    if (journal.previous.size >= rows.length) {
      next = rows.map(({ id, generation }) => row(run, id, generation))
    } else {
      for (const slot of journal.previous.keys()) {
        const key = journal.names[slot]
        const split = key.indexOf('.')
        if (!names.has(key.slice(split + 1))) continue
        const index = indices.get(key.slice(0, split))
        if (index === undefined || next[index] !== rows[index]) continue
        if (next === rows) next = rows.slice()
        const { id, generation } = rows[index]
        next[index] = row(run, id, generation)
      }
    }
    prior = { sequence: receipt.sequence, rows: next, indices }
    return next
  }
}
