import type { Unit } from '../units/catalog.js'
import {
  fields,
  get,
  letIn,
  op,
  read,
  select,
  type Metric,
  type Order,
  type Value,
} from './record-language.js'

// Steps only exist at authoring time. Every composition lowers to a row Value.
export type Step = (source: Value) => Value
/** Pass a row collection through steps from left to right. */
export const pipe = (source: Value, ...steps: Step[]) => steps.reduce((v, step) => step(v), source)
/** Read a field of the current row by its dotted path. A missing field is an error. */
export const field = (path: string, as = 'row') =>
  path.split('.').reduce<Value>((v, k) => op('lookup', v, k), read(as))
/** Read nested keys of a value. A missing key is an error, unlike get. */
export const lookup = (source: Value, key: Value, ...rest: Value[]): Value =>
  rest.reduce<Value>((v, k) => op('lookup', v, k), op('lookup', source, key))
/** Convert a quantity to another unit. */
export const convert = (value: Value, unit: Unit) => op('convertQuantity', value, unit)
/** Step that keeps the rows that pass the test. */
export const where =
  (test: Value, as = 'row'): Step =>
  (from) =>
    select('filter', from, as, test)
/** Step that turns each row into the given columns. */
export const project =
  (columns: Record<string, Value>, as = 'row'): Step =>
  (from) =>
    select('map', from, as, fields(columns))
/** Step that replaces each row with a list of items and joins the lists. */
export const flatMap =
  (items: Value, as = 'row'): Step =>
  (from) =>
    select('flatMap', from, as, items)

/** Metric that counts rows. */
export const count = (): Metric => ({ kind: 'count' })
/** Metric that adds up a value. */
export const sum = (value: Value): Metric => ({ kind: 'sum', value })
/** Metric for the mean of a value. */
export const avg = (value: Value): Metric => ({ kind: 'avg', value })
/** Metric for the smallest value. */
export const min = (value: Value): Metric => ({ kind: 'min', value })
/** Metric for the largest value. */
export const max = (value: Value): Metric => ({ kind: 'max', value })
/** Metric that lists the different values. */
export const distinct = (value: Value): Metric => ({ kind: 'distinct', value })
/** Metric that carries a custom accumulator over the rows. */
export const fold = (initial: Value, value: Value, accumulator = 'acc'): Metric => ({
  kind: 'fold',
  initial,
  value,
  accumulator,
})
/** Step that groups rows by keys and computes metrics for each group. */
export const groupBy =
  (group: Record<string, Value>, metrics: Record<string, Metric>, as = 'row'): Step =>
  (from) => ({ select: 'aggregate', from, as, group, metrics })
/** Step that computes metrics over all rows as one record. */
export const summarize =
  (metrics: Record<string, Metric>, as = 'row'): Step =>
  (from) => ({ select: 'aggregate', from, as, group: null, metrics })
/** Step that computes one metric over all rows as a single value. */
export const reduce =
  (metric: Metric, as = 'row'): Step =>
  (from) =>
    get(summarize({ result: metric }, as)(from), 'result')

const order = (direction: Order['direction'], path: string | Value): Order => ({
  direction,
  value: typeof path === 'string' ? field(path) : path,
})
/** Ascending order for sortBy. */
export const asc = (key: string | Value) => order('asc', key)
/** Descending order for sortBy. */
export const desc = (key: string | Value) => order('desc', key)
/** Step that sorts rows by one or more orders. */
export const sortBy =
  (...order: Order[]): Step =>
  (from) => ({ select: 'order', from, as: 'row', order })
/** Step that keeps the first rows up to a size. */
export const limit =
  (size: Value): Step =>
  (from) =>
    op('limit', from, size)
/** Step that takes the first row, or null when there is none. */
export const first = (): Step => (from) => op('first', from)
/** Read one column of the first row that matches the keys, or the fallback. */
export const valueFor = (source: Value, keys: Record<string, Value>, name: string, fallback: Value) =>
  letIn(
    'matchedGroup',
    select(
      'find',
      source,
      'row',
      op('all', ...Object.entries(keys).map(([k, v]) => op('eq', field(k), v))),
    ),
    op('choose', read('matchedGroup'), field(name, 'matchedGroup'), fallback),
  )
/** True when a value moved from at most the threshold to above it. */
export const crossesAbove = (previous: Value, current: Value, threshold: Value) =>
  op('all', op('lte', previous, threshold), op('lt', threshold, current))

/** Step that runs several pipelines over the same rows and returns their results by name. Each
 * branch borrows the same input. Only the expanded let and fields are serialized. */
export const facet =
  (branches: Record<string, Step[]>, as = 'facetInput'): Step =>
  (from) =>
    letIn(
      as,
      from,
      fields(
        Object.fromEntries(
          Object.entries(branches).map(([key, steps]) => [key, pipe(read(as), ...steps)]),
        ),
      ),
    )
