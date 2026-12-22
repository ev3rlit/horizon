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
export const pipe = (source: Value, ...steps: Step[]) => steps.reduce((v, step) => step(v), source)
export const field = (path: string, as = 'row') =>
  path.split('.').reduce<Value>((v, k) => op('lookup', v, k), read(as))
export const lookup = (source: Value, key: Value, ...rest: Value[]): Value =>
  rest.reduce<Value>((v, k) => op('lookup', v, k), op('lookup', source, key))
export const convert = (value: Value, unit: Unit) => op('convertQuantity', value, unit)
export const where =
  (test: Value, as = 'row'): Step =>
  (from) =>
    select('filter', from, as, test)
export const project =
  (columns: Record<string, Value>, as = 'row'): Step =>
  (from) =>
    select('map', from, as, fields(columns))
export const flatMap =
  (items: Value, as = 'row'): Step =>
  (from) =>
    select('flatMap', from, as, items)

export const count = (): Metric => ({ kind: 'count' })
export const sum = (value: Value): Metric => ({ kind: 'sum', value })
export const avg = (value: Value): Metric => ({ kind: 'avg', value })
export const min = (value: Value): Metric => ({ kind: 'min', value })
export const max = (value: Value): Metric => ({ kind: 'max', value })
export const distinct = (value: Value): Metric => ({ kind: 'distinct', value })
export const fold = (initial: Value, value: Value, accumulator = 'acc'): Metric => ({
  kind: 'fold',
  initial,
  value,
  accumulator,
})
export const groupBy =
  (group: Record<string, Value>, metrics: Record<string, Metric>, as = 'row'): Step =>
  (from) => ({ select: 'aggregate', from, as, group, metrics })
export const summarize =
  (metrics: Record<string, Metric>, as = 'row'): Step =>
  (from) => ({ select: 'aggregate', from, as, group: null, metrics })
export const reduce =
  (metric: Metric, as = 'row'): Step =>
  (from) =>
    get(summarize({ result: metric }, as)(from), 'result')

const order = (direction: Order['direction'], path: string | Value): Order => ({
  direction,
  value: typeof path === 'string' ? field(path) : path,
})
export const asc = (key: string | Value) => order('asc', key)
export const desc = (key: string | Value) => order('desc', key)
export const sortBy =
  (...order: Order[]): Step =>
  (from) => ({ select: 'order', from, as: 'row', order })
export const limit =
  (size: Value): Step =>
  (from) =>
    op('limit', from, size)
export const first = (): Step => (from) => op('first', from)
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
export const crossesAbove = (previous: Value, current: Value, threshold: Value) =>
  op('all', op('lte', previous, threshold), op('lt', threshold, current))

/** Each branch borrows the same input. Only the expanded let and fields are serialized. */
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
