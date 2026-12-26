import { invoke, type Lambda } from '../composition/functional.js'
import {
  read,
  fields as record,
  type Operand,
  type Operation,
  type OutputOf,
  type Value,
} from '../composition/record-language.js'
import { lower } from '../composition/record-tree.js'

/** What is calculated for each row: an operation that reads the row by
 * field, a builder that receives the row, or a function of one argument. */
export type Selector<T> = Operand | ((row: Operation<T>) => Operand) | Lambda<readonly [string], any>
/** The type a selector gives for each row. */
export type Selected<S> = S extends (...args: never[]) => infer R
  ? OutputOf<R>
  : S extends Lambda<readonly string[], infer B>
    ? OutputOf<B>
    : OutputOf<S>

// A builder runs once while the operation is written. Nested builders get
// different names, so an inner one can still use the row of an outer one.
// compile renames all of them to one canonical form.
let depth = 0
export function build<R>(names: string[], body: (...rows: Operation<any>[]) => R): R {
  depth++
  try {
    return body(...names.map((name) => read(name)))
  } finally {
    depth--
  }
}
export const fresh = (name: string) => name + '_' + depth

export const isLambda = (value: unknown): value is Lambda =>
  !!value && typeof value === 'object' && 'kind' in value && value.kind === 'function'
/** Resolve a selector to the name of its row and its body. */
export function select<T>(selector: Selector<T> | undefined): { as: string; body: Value } {
  if (typeof selector !== 'function' && selector !== undefined && !isLambda(selector))
    return { as: 'row', body: lower(selector as Operand) }
  const as = fresh('it')
  const body = build([as], (row) =>
    selector === undefined
      ? row
      : isLambda(selector)
        ? invoke(selector as Lambda<readonly [string], Operation>, row)
        : selector(row),
  )
  return { as, body: lower(body as Operand) }
}

/** Build a record from named operations. */
export const fields = <const C extends Record<string, Operand>>(
  columns: C,
): Operation<{ [K in keyof C]: OutputOf<C[K]> }> =>
  record(Object.fromEntries(Object.entries(columns).map(([name, value]) => [name, lower(value)])))
