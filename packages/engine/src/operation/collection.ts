import { invoke, type Lambda } from '../composition/functional.js'
import { EngineFault, issue } from '../result.js'
import * as rows from '../composition/aggregation.js'
import {
  op,
  letIn,
  read,
  select as choose,
  type Metric,
  type Scalar,
  type Operand,
  type Operation,
  type Order as SortKey,
  type OutputOf,
  type Value,
} from '../composition/record-language.js'
import { fill, lower } from '../composition/record-tree.js'
import { build, fields, fresh, isLambda, select, type Selected, type Selector } from './authoring.js'

type Source<T> = Operation<readonly T[]>
/** The sum of quantities is a quantity, except that no rows give plain zero. */
type Total<V> = [V] extends [number] ? number : V | 0

/** The rows that pass a test, in their order. */
export function filter<T>(source: Source<T>, predicate: Selector<T>): Operation<T[]> {
  const { as, body } = select(predicate)
  return choose('filter', source, as, body)
}
/** One value for each row. */
export function map<T, const S extends Selector<T>>(
  source: Source<T>,
  selector: S,
): Operation<Selected<S>[]> {
  const { as, body } = select(selector as Selector<T>)
  return choose('map', source, as, body)
}
/** Project each row to the named columns. Only explicitly named fields are retained. */
export function project<T, const C extends Record<string, Operand>>(
  source: Source<T>,
  columns: C,
): Operation<{ [K in keyof C]: OutputOf<C[K]> }[]> {
  return map(source, fields(columns))
}
/** Build a dictionary from key/value records. The last entry wins and __proto__ is reserved. */
export function fromEntries<T>(
  source: Source<{ key: string; value: T }>,
): Operation<Partial<Record<string, T>>> {
  return { fromEntries: source }
}

/** Index rows by a string selector. The last row for each key wins in input order. */
export function keyBy<T>(
  source: Source<T>,
  key:
    | Operand<string>
    | ((row: Operation<T>) => Operand<string>)
    | Lambda<readonly [string], Operation<string>>,
): Operation<Partial<Record<string, T>>> {
  const { as, body } = select(key)
  return fromEntries<T>(choose('map', source, as, fields({ key: body, value: read(as) })))
}

/** The lists given by each row, joined in order. */
export function flatMap<T, const S extends Selector<T>>(
  source: Source<T>,
  selector: S,
): Operation<Selected<S> extends readonly (infer U)[] ? U[] : unknown[]> {
  const { as, body } = select(selector as Selector<T>)
  return choose('flatMap', source, as, body)
}
/** Whether any row passes a test. Evaluation stops at the first one. */
export function some<T>(source: Source<T>, predicate: Selector<T>): Operation<boolean> {
  const { as, body } = select(predicate)
  return choose('some', source, as, body)
}
type Predicate<T> =
  | Operand<boolean>
  | ((row: Operation<T>) => Operand<boolean>)
  | Lambda<readonly [string], Operation<boolean> | import('../composition/schema.js').Condition>

/** Test whether all rows pass, stopping at the first failure. An empty input passes. */
export function every<T>(source: Source<T>, predicate: Predicate<T>): Operation<boolean> {
  const { as, body } = select(predicate)
  return op('not', choose('some', source, as, op('not', body)))
}
/** Split rows in input order, testing each row once and preserving duplicates. */
export function partition<T>(
  source: Source<T>,
  predicate: Predicate<T>,
): Operation<{ passed: T[]; failed: T[] }> {
  const { as, body } = select(predicate)
  const tagged = choose('map', source, as, fields({ item: read(as), pass: body }))
  const passes = rows.field('pass')
  const items: rows.Step = (from) => choose('map', from, 'row', rows.field('item'))
  return rows.facet({
    passed: [rows.where(passes), items],
    failed: [rows.where(op('not', passes)), items],
  })(tagged) as Operation<{ passed: T[]; failed: T[] }>
}

// Both expressions are outside the new binding, so neither can capture
// a free name in the other. A subsequent loop reads each bound list by index.
function withLists<A, B>(
  left: Source<A>,
  right: Source<B>,
  use: (a: Operation<A[]>, b: Operation<B[]>) => Value,
) {
  const pair = read('lists')
  return letIn('lists', op('array', left, right), use(op('lookup', pair, 0), op('lookup', pair, 1)))
}

/** Pair elements by position, stopping at the shorter list without padding. */
export function zip<A, B>(left: Source<A>, right: Source<B>): Operation<[A, B][]> {
  return withLists(left, right, (a, b) => {
    const size = op<number>('min', op('length', a), op('length', b))
    return map(range(0, size), (i) => op('array', rows.lookup(a, i), rows.lookup(b, i)))
  })
}

/** Split adjacent rows into groups, keeping a short final group. Size must be a positive safe integer. */
export function chunk<T>(source: Source<T>, size: number): Operation<T[][]> {
  if (!Number.isSafeInteger(size) || size < 1)
    throw new EngineFault(
      issue('operation.chunk', {
        phase: 'validation',
        path: ['size'],
        message: 'Expected a positive safe integer',
      }),
    )
  const xs = read('items')
  const length = op('length', xs)
  const count = op<number>('add', 1, op('floor', op('div', op('sub', length, 1), size)))
  return letIn(
    'items',
    source,
    map(range(0, count), (group) => {
      const start = op<number>('mul', group, size)
      const end = op<number>('add', start, op('min', size, op('sub', length, start)))
      return map(range(start, end), (i) => rows.lookup(xs, i))
    }),
  )
}
/** Whole numbers from the first bound up to, but not including, the second. */
export const range = (from: Operand<number>, to: Operand<number>): Operation<number[]> =>
  op('range', lower(from), lower(to))

const metric =
  (kind: 'sum' | 'avg' | 'min' | 'max' | 'distinct') =>
  (source: Source<any>, selector?: Selector<any>): Operation<any> => {
    const { as, body } = select(selector)
    return rows.reduce({ kind, value: body }, as)(source) as Operation
  }
/** An aggregate of the rows themselves, or of what a selector gives for each. */
type Aggregate<Empty> = {
  <T>(source: Source<T>): Operation<T | Empty>
  <T, const S extends Selector<T>>(source: Source<T>, selector: S): Operation<Selected<S> | Empty>
}
/** The total of a value over all rows, or zero without rows. */
export const sum: {
  <T>(source: Source<T>): Operation<Total<T>>
  <T, const S extends Selector<T>>(source: Source<T>, selector: S): Operation<Total<Selected<S>>>
} = metric('sum')
/** The mean of a value, or null without rows. */
export const avg: Aggregate<null> = metric('avg')
/** The smallest value, or null without rows. */
export const min: Aggregate<null> = metric('min')
/** The largest value, or null without rows. */
export const max: Aggregate<null> = metric('max')
/** The different values in the order they first appear. */
export const distinct: {
  <T>(source: Source<T>): Operation<T[]>
  <T, const S extends Selector<T>>(source: Source<T>, selector: S): Operation<Selected<S>[]>
} = metric('distinct')
// Materialize both key sets before any short-circuit test. Even a difference
// from an empty list must validate every element of the right operand.
function setQuery<A extends Scalar, B extends Scalar>(
  left: Source<A>,
  right: Source<B>,
  kind: 'union' | 'intersection' | 'difference',
) {
  return withLists(left, right, (a, b) => {
    const first = read<A[]>('keys.left')
    const second = read<B[]>('keys.right')
    const keys = fields({ left: distinct(a), right: distinct(b) })
    const result =
      kind === 'union'
        ? distinct(flatMap(op<(A[] | B[])[]>('array', first, second), (xs) => xs))
        : filter(kind === 'difference' ? a : first, (x) => {
            const found = some(second, (y) => op('eq', x, y))
            return kind === 'difference' ? op('not', found) : found
          })
    return letIn('keys', keys, result)
  })
}

/** Keep the first occurrence of each scalar, reading the left list before the right. */
export function union<A extends Scalar, B extends Scalar>(
  left: Source<A>,
  right: Source<B>,
): Operation<(A | B)[]> {
  return setQuery(left, right, 'union')
}

/** Keep common scalar values once, in order of first occurrence on the left. */
export function intersection<A extends Scalar, B extends Scalar>(
  left: Source<A>,
  right: Source<B>,
): Operation<A[]> {
  return setQuery(left, right, 'intersection')
}

/** Keep all left elements absent from the right, including duplicates in their original order. */
export function difference<A extends Scalar, B extends Scalar>(
  left: Source<A>,
  right: Source<B>,
): Operation<A[]> {
  return setQuery(left, right, 'difference')
}
/** The number of rows. */
export const count = (source: Source<unknown>): Operation<number> =>
  rows.reduce(rows.count())(source) as Operation<number>

/** Carry a value over the rows in order. The step combines the value so far with one row. */
export function reduce<T, const A extends Operand>(
  source: Source<T>,
  initial: A,
  step:
    | Operand
    | ((total: Operation<OutputOf<A>>, row: Operation<T>) => Operand)
    | Lambda<readonly [string, string], any>,
): Operation<OutputOf<A>> {
  const written = typeof step === 'function' || isLambda(step)
  const names = written ? [fresh('acc'), fresh('it')] : ['acc', 'row']
  const body = !written
    ? (step as Operand)
    : build(names, (total, row) =>
        typeof step === 'function'
          ? step(total, row)
          : (invoke(step as Lambda<readonly [string, string], Operation>, total, row) as Operand),
      )
  return rows.reduce(rows.fold(lower(initial), lower(body), names[0]), names[1])(source) as Operation<
    OutputOf<A>
  >
}
type Keys<T> = Record<string, Selector<T>>
/** A named result for each group, written as an operation over its rows. */
export type Measures<T> = Record<string, Metric | ((group: Operation<T[]>) => Operation)>
type Measured<M> = {
  [K in keyof M]: M[K] extends (...args: never[]) => infer R ? OutputOf<R> : any
}
type Grouped<K> = { [N in keyof K]: Selected<K[N]> }

function measured(name: string): never {
  throw new EngineFault(
    issue('operation.measure', {
      phase: 'validation',
      path: ['measures', name],
      message:
        'A measure is one aggregate over its group, such as (group) => sum(group, value). ' +
        'Combine several with map after grouping.',
    }),
  )
}
// All keys and measures of an aggregate name the row alike.
const rowAs = (body: Value, from: string, to: string) =>
  from === to ? body : fill(body, () => undefined, new Set([to]), new Map([[from, to]]))
function metrics(measures: Measures<any>, as: string) {
  const group = { read: fresh('group') }
  return Object.fromEntries(
    Object.entries(measures).map(([name, measure]): [string, Metric] => {
      let spec: Metric,
        row = 'row'
      if (typeof measure === 'function') {
        const node = measure(group)
        const whole = 'op' in node && node.op === 'get' && node.args[1] === 'result' && node.args[0]
        if (!whole || typeof whole !== 'object' || !('metrics' in whole) || whole.from !== group)
          return measured(name)
        spec = whole.metrics.result
        row = whole.as
      } else spec = measure
      if (!spec || typeof spec !== 'object') return measured(name)
      if (spec.kind === 'count') return [name, spec]
      return [name, { ...spec, value: rowAs(spec.value, row, as) }]
    }),
  )
}

/** One record for each combination of keys, in the order the groups first appear. */
export function groupBy<T, const K extends Keys<T>, const M extends Measures<T>>(
  source: Source<T>,
  keys: K,
  measures: M,
): Operation<(Grouped<K> & Measured<M>)[]> {
  const as = fresh('it')
  const group = Object.fromEntries(
    Object.entries(keys).map(([name, key]) => {
      const { as: row, body } = select(key)
      return [name, rowAs(body, row, as)]
    }),
  )
  return rows.groupBy(group, metrics(measures, as), as)(source) as Operation<any>
}
/** One record of measures over all rows. */
export function summarize<T, const M extends Measures<T>>(
  source: Source<T>,
  measures: M,
): Operation<Measured<M>> {
  const as = fresh('it')
  return rows.summarize(metrics(measures, as), as)(source) as Operation<any>
}

/** A sort key and its direction. */
export type Order<T = any> = Readonly<{ direction: 'asc' | 'desc'; by: Selector<T> }>
const order =
  (direction: Order['direction']) =>
  <T = any>(by: string | Selector<T>): Order<T> => ({
    direction,
    by: typeof by === 'string' ? rows.field(by) : by,
  })
/** Sort from the smallest value, by a field name or a selector. */
export const asc = order('asc')
/** Sort from the largest value, by a field name or a selector. */
export const desc = order('desc')
/** The rows in sorted order. Rows with equal keys keep their order. */
export function sortBy<T>(source: Source<T>, ...orders: Order<T>[]): Operation<T[]> {
  const as = fresh('it')
  const keys = orders.map(({ direction, by }): SortKey => {
    const { as: row, body } = select(by)
    return { direction, value: rowAs(body, row, as) }
  })
  return { select: 'order', from: source, as, order: keys }
}
/** The first rows, up to a number. */
export const limit = <T>(source: Source<T>, size: Operand<number>): Operation<T[]> =>
  op('limit', source, lower(size))
/** The first row, or null without rows. */
export const first = <T>(source: Source<T>): Operation<T | null> => op('first', source)
