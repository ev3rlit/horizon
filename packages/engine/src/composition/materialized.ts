import { freeze, sameData } from '../declarations.js'
import { receivers } from '../subscription.js'
import { checkedValue } from '../units/range.js'
import { isTemperature, type Unit } from '../units/catalog.js'
import { addTo, rounded, type Total } from './aggregate-sum.js'
import { numeric, scalar, type Measure, type Scalar } from './aggregation-plan.js'
import {
  connectChanges,
  type ChangeSet,
  type ChangeSource,
  type ConnectionEvent,
  type InitialReplay,
  type RowData,
  type RowId,
} from './change-set.js'
import { orderedIndex, type Index } from './ordered-index.js'
import { compileRecords, type Ports, type RecordOptions } from './record-plan.js'
import {
  fields,
  select,
  type Aggregate,
  type Metric,
  type Order,
  type Value,
} from './record-language.js'
import type { Pipeline } from './record-query.js'

// Internal probes observe work without inserting calls into an authored expression.
export type IndexOptions = {
  omitMembers?: boolean
  fixedKeys?: boolean
  directRow?: boolean
  shareInitial?: boolean
  skipInitialFields?: boolean
  observe?: (
    event:
      | ConnectionEvent
      | 'validate'
      | 'project'
      | 'contribute'
      | 'serialize-key'
      | 'member-write'
      | 'position'
      | 'singleton',
  ) => void
}

type Rank = readonly [number, number]
const emptyKeys: RowData = Object.freeze({})
const byRank = (a: Rank, b: Rank) => a[0] - b[0] || a[1] - b[1]
const ranks = orderedIndex<Rank, true>(byRank)
const numbers = orderedIndex<number, number>((a, b) => a - b)
const distinct = orderedIndex<Rank, Scalar>(byRank)
const occurrences = orderedIndex<string, Index<Rank, true>>((a, b) => (a < b ? -1 : a > b ? 1 : 0))
type Contribution = { token: string; keys: RowData; rank: Rank; values: (Scalar | Measure)[] }
type Cell = {
  total: Total
  unit?: Unit
  numbers?: Index<number, number>
  byValue?: Index<string, Index<Rank, true>>
  unique?: Index<Rank, Scalar>
}
type Position = { rank: Rank; keys: Exclude<Scalar, null>[]; types: string[] }
type Group = {
  keys: RowData
  size: number
  members: Index<Rank, true>
  cells: Cell[]
  position?: Position
  result?: RowData
}
type Change = { before?: RowData; after?: RowData }
export type ViewChange = Readonly<{ revision: number; groups: readonly Readonly<Change>[] }>

function adjust(
  cell: Cell,
  kind: Metric['kind'],
  v: Scalar | Measure,
  rank: Rank,
  delta: 1 | -1,
  size: number,
) {
  if (kind === 'count') return
  if (kind === 'distinct') {
    const key = JSON.stringify(v)
    const old = occurrences.get(cell.byValue, key)
    const next = ranks.put(old, rank, delta > 0 ? true : undefined)
    if (old) cell.unique = distinct.put(cell.unique, ranks.first(old).key)
    if (next) cell.unique = distinct.put(cell.unique, ranks.first(next).key, v as Scalar)
    cell.byValue = occurrences.put(cell.byValue, key, next)
    return
  }
  const value = v as number | Measure
  const unit = typeof value === 'number' ? undefined : value.unit
  const n = typeof value === 'number' ? value : value.value
  if (size && unit !== cell.unit) throw Error('Mixed units require an explicit conversion')
  if (unit && kind === 'sum' && isTemperature(unit)) throw Error('Cannot sum absolute temperatures')
  cell.unit = unit
  if (kind === 'min' || kind === 'max') {
    const count = (numbers.get(cell.numbers, n) ?? 0) + delta
    cell.numbers = numbers.put(cell.numbers, n, count || undefined)
  } else cell.total = addTo(cell.total, delta * n)
}
function output(cell: Cell, kind: Metric['kind'], size: number) {
  if (kind === 'count') return size
  if (kind === 'distinct') return distinct.values(cell.unique)
  if (!size) return kind === 'sum' ? 0 : null
  const n =
    kind === 'min'
      ? numbers.first(cell.numbers!).key
      : kind === 'max'
        ? numbers.last(cell.numbers!).key
        : rounded(cell.total) / (kind === 'avg' ? size : 1)
  return cell.unit ? { kind: 'quantity', unit: cell.unit, value: checkedValue(cell.unit, n, []) } : n
}

// Only row-local expressions may be evaluated on a singleton. A second
// read of input, clock, or a view with hidden dependencies is not local.
function inspect(value: Value, as: string, dependencies: Set<string>) {
  if (value === null || typeof value !== 'object') return
  if ('read' in value) {
    const [root, name] = value.read.split('.')
    if (root !== 'data' && root !== as)
      throw Error('Non-local read in materialized query: ' + value.read)
    if (root === as) dependencies.add(name ?? '*')
  } else if ('fields' in value) {
    for (const child of Object.values(value.fields)) inspect(child, as, dependencies)
  } else if ('args' in value) {
    const [owner, key] = value.args
    if (
      'op' in value &&
      (value.op === 'lookup' || value.op === 'get') &&
      owner &&
      typeof owner === 'object' &&
      'read' in owner &&
      owner.read === as &&
      typeof key === 'string'
    ) {
      dependencies.add(key)
      return
    }
    for (const arg of value.args) inspect(arg, as, dependencies)
  } else throw Error('Expected a row-local expression in materialized query')
}

/** Decide whether a query can be kept current from row changes alone, and
 * link the row-local parts once. The result holds no session state. */
export function compileIndex(
  ir: Pipeline,
  options: Pick<RecordOptions, 'algebra'> & {
    /** Engine-owned pure arithmetic and geometry only. Never pass caller ports here. */
    kernels?: Ports
    opening?: IndexOptions
    projectRow?: (node: Aggregate) => Value | undefined
  } = {},
) {
  const observe = options.opening?.observe
  let node = ir.value,
    limit = Infinity,
    first = false,
    reduced = false
  let order: Order[] = [],
    alias = 'row'
  if (node && typeof node === 'object' && 'op' in node && node.op === 'first') {
    first = true
    limit = 1
    node = node.args[0]
  }
  if (node && typeof node === 'object' && 'op' in node && node.op === 'limit') {
    const size = node.args[1]
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0)
      throw Error('Expected a fixed limit')
    limit = Math.min(limit, size)
    node = node.args[0]
  }
  if (node && typeof node === 'object' && 'order' in node) {
    order = node.order
    alias = node.as
    node = node.from
  }
  if (
    node &&
    typeof node === 'object' &&
    'op' in node &&
    node.op === 'get' &&
    node.args[1] === 'result'
  ) {
    reduced = true
    node = node.args[0]
  }
  if (!node || typeof node !== 'object' || !('group' in node))
    throw Error('Materialization requires a grouped or whole-input aggregate')
  const whole = node.group === null
  if (
    (whole && (order.length || limit !== Infinity)) ||
    (reduced && (!whole || !Object.hasOwn(node.metrics, 'result')))
  )
    throw Error('Invalid aggregate result shape')
  const metrics = Object.entries(node.metrics)
  const keys = node.group ?? {}
  const deps = new Set<string>()
  const expressions: Record<string, Value> = {}
  metrics.forEach(([name, m]) => {
    if (m.kind === 'fold') throw Error('An arbitrary fold needs an ordered snapshot')
    if (m.kind !== 'count') expressions[name] = m.value
  })
  for (const v of [...Object.values(keys), ...Object.values(expressions)]) inspect(v, node.as, deps)
  let from = node.from
  while (
    from &&
    typeof from === 'object' &&
    'select' in from &&
    (from.select === 'filter' || from.select === 'map' || from.select === 'flatMap')
  ) {
    if (from.select !== 'filter') deps.clear()
    inspect(from.by, from.as, deps)
    from = from.from
  }
  if (!from || typeof from !== 'object' || !('read' in from) || from.read !== 'input')
    throw Error('Materialized input must start at input with row-local transformations')
  order.forEach((k) => inspect(k.value, alias, new Set()))
  const fixedKeys = whole && options.opening?.fixedKeys !== false
  const direct =
    fixedKeys && options.opening?.directRow !== false ? options.projectRow?.(node) : undefined
  const views = {
    contributions:
      direct ??
      select(
        'map',
        node.from,
        node.as,
        fixedKeys ? fields(expressions) : fields({ keys: fields(keys), values: fields(expressions) }),
      ),
    order: select('map', from, alias, { op: 'array', args: order.map((k) => k.value) }),
  }
  const fail = (): never => {
    throw Error('Expected a pure query')
  }
  const program = { views, data: ir.data ?? {}, commands: {} }
  const run = compileRecords('Index', {}, program, options.kernels ?? {}, options).open(
    fail,
    {},
    0,
    fail,
  )
  function project(row: RowData, sequence: number): Contribution[] {
    observe?.('project')
    if (direct) {
      const values = run.read('contributions', 0, row) as Contribution['values'] | null
      if (values === null) return []
      observe?.('contribute')
      // The record array belongs to this row. Normalize it in metric order.
      for (let i = 0; i < metrics.length; i++)
        if (metrics[i][1].kind !== 'count') values[i] = numeric(values[i])
      return [{ token: '[]', keys: emptyKeys, rank: [sequence, 0], values }]
    }
    observe?.('singleton')
    const results = run.read('contributions', 0, [row]) as RowData[]
    return results.map((result, i) => {
      observe?.('contribute')
      const values = fixedKeys ? result : (result.values as RowData)
      const keys = fixedKeys ? emptyKeys : (result.keys as RowData)
      if (!fixedKeys) observe?.('serialize-key')
      return {
        token: fixedKeys ? '[]' : JSON.stringify(Object.values(keys).map(scalar)),
        keys: fixedKeys
          ? emptyKeys
          : Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, scalar(v)])),
        rank: [sequence, i],
        values: metrics.map(([name, m]) =>
          m.kind === 'count'
            ? null
            : m.kind === 'distinct'
              ? scalar(values[name])
              : numeric(values[name]),
        ),
      }
    })
  }
  function position(row: RowData, rank: Rank): Position {
    observe?.('position')
    const values = order.length ? (run.read('order', 0, [row]) as unknown[][])[0] : []
    const types: string[] = []
    const keys = values.map((raw) => {
      if (raw && typeof raw === 'object') {
        const q = numeric(raw) as Measure
        types.push(q.unit)
        return q.value
      }
      const key = scalar(raw)
      if (key === null) throw Error('Incompatible sort keys')
      types.push(typeof key)
      return key
    })
    return { rank, keys, types }
  }
  const positions = orderedIndex<Position, RowData>((a, b) => {
    if (a.types.some((type, i) => type !== b.types[i])) throw Error('Incompatible sort keys')
    for (let i = 0; i < order.length; i++) {
      if (a.keys[i] !== b.keys[i])
        return (a.keys[i] < b.keys[i] ? -1 : 1) * (order[i].direction === 'asc' ? 1 : -1)
    }
    return byRank(a.rank, b.rank)
  })
  // Only grouped output needs the first surviving member and the index
  // of result positions. Whole aggregates read their sole group directly.
  // Distinct keeps its own occurrences independently of both trees.
  const rankGroups = !whole || options.opening?.omitMembers === false
  return {
    metrics,
    whole,
    project,
    position,
    positions,
    limit,
    first,
    reduced,
    deps,
    observe,
    rankGroups,
  }
}

export function materialize(
  ir: Pipeline,
  source: ChangeSource,
  plan = compileIndex(ir),
  // The caller may find a more precise reason for refusing a batch.
  refuse: (error: unknown, batch: ChangeSet) => unknown = (error) => error,
  replay?: InitialReplay,
) {
  const {
    metrics,
    whole,
    project,
    position,
    positions,
    limit,
    first,
    reduced,
    deps,
    observe,
    rankGroups,
  } = plan
  const contributions = new Map<RowId, Contribution[]>()
  const groups = new Map<string, Group>()
  const events = receivers<[ViewChange]>()
  let index: Index<Position, RowData>
  let revision = -1,
    closed = false
  let scanned = 0,
    updated = 0,
    affected = 0
  function close() {
    closed = true
    index = undefined
    groups.clear()
    contributions.clear()
    events.clear()
  }
  function active() {
    if (closed) throw Error('Inactive materialized query')
  }
  const participant = {
    close,
    prepare(batch: ChangeSet) {
      const rows = new Map<RowId, Contribution[]>()
      const dirty = new Map<string, Group>()
      let evaluated = 0
      function edit(token: string, keys: RowData) {
        let group = dirty.get(token)
        if (group) return group
        const old = groups.get(token)
        group = old
          ? { ...old, cells: old.cells.map((c) => ({ ...c })) }
          : { keys, size: 0, members: undefined, cells: metrics.map(() => ({ total: 0 })) }
        dirty.set(token, group)
        return group
      }
      function apply(c: Contribution, delta: 1 | -1) {
        const group = edit(c.token, c.keys)
        if (rankGroups) {
          observe?.('member-write')
          group.members = ranks.put(group.members, c.rank, delta === 1 ? true : undefined)
        }
        for (let i = 0; i < metrics.length; i++)
          adjust(group.cells[i], metrics[i][1].kind, c.values[i], c.rank, delta, group.size)
        group.size += delta
      }
      if (whole && revision < 0) edit('[]', emptyKeys)
      for (const { id, before, after, fields } of batch.changes) {
        if (
          before &&
          after &&
          before.order === after.order &&
          !deps.has('*') &&
          !fields.some((k) => deps.has(k))
        )
          continue
        const previous = contributions.get(id)
        if (previous) for (const c of previous) apply(c, -1)
        if (after) evaluated++
        rows.set(id, after ? project(after.row, after.order) : [])
      }
      for (const list of rows.values()) for (const c of list) apply(c, 1)
      let candidate = index
      const changed: Change[] = []
      for (const group of dirty.values())
        if (group.position) candidate = positions.put(candidate, group.position)
      for (const group of dirty.values()) {
        const before = group.result
        const previous = group.position
        if (!group.size && !whole) {
          if (before) changed.push({ before })
          continue
        }
        const row: Record<string, unknown> = { ...group.keys }
        metrics.forEach(([name, m], i) => {
          row[name] = output(group.cells[i], m.kind, group.size)
        })
        group.result = freeze(row)
        let moved = false
        if (rankGroups) {
          group.position = position(row, whole ? [0, 0] : ranks.first(group.members!).key)
          candidate = positions.put(candidate, group.position, group.result)
          moved = !previous || byRank(previous.rank, group.position.rank) !== 0
        }
        if (!before || moved || !sameData(before, row))
          changed.push({ ...(before && { before }), after: group.result })
      }
      return {
        install() {
          for (const [id, list] of rows)
            if (list.length) contributions.set(id, list)
            else contributions.delete(id)
          for (const [token, g] of dirty)
            if (g.size || whole) groups.set(token, g)
            else groups.delete(token)
          index = candidate
          scanned += evaluated
          updated += rows.size
          affected += dirty.size
          revision = batch.revision
        },
        notify() {
          if (changed.length) events.deliver(freeze({ revision, groups: changed }))
        },
      }
    },
  }
  const { release: stop } = connectChanges(
    source,
    {
      ...participant,
      prepare(batch) {
        try {
          return participant.prepare(batch)
        } catch (error) {
          throw refuse(error, batch)
        }
      },
    },
    { observe, replay },
  )
  return {
    get revision() {
      return revision
    },
    dependencies: freeze([...deps]),
    statistics: () => ({ scanned, updated, affected, groups: groups.size }),
    subscribe(listener: (event: ViewChange) => void) {
      active()
      return events.subscribe(listener)
    },
    read() {
      active()
      if (whole) {
        const row = groups.get('[]')!.result!
        return reduced ? row.result : row
      }
      const rows = positions.values(index, limit)
      return first ? (rows[0] ?? null) : rows
    },
    dispose() {
      stop()
      close()
    },
  }
}
