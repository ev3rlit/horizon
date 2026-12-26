/**
 * Declare calculations over collections, numbers and domain data as reusable operations, then
 * compile one plan and run it separately for each world.
 * @module
 */
import type { Inputs, Plan } from './plan.js'
import type { Context } from './session.js'
import { ok, type Result } from '../result.js'
import { field as readField, lookup as readKey } from '../composition/aggregation.js'
import {
  op,
  fields as record,
  type Operand,
  type Operation,
  type OutputOf,
} from '../composition/record-language.js'
import { lower } from '../composition/record-tree.js'

export * as collection from './collection.js'
export * as compare from './compare.js'
export * as logic from './logic.js'
export * as math from './math.js'
export {
  compile,
  inputs,
  type CompileOptions,
  type Eligibility,
  type Explanation,
  type Inputs,
  type Plan,
  type References,
} from './plan.js'
export { type Declaration, type Document } from './normal.js'
export type { Binding, Context, Session } from './session.js'
export type { Operand, Operation, OutputOf }
export type { Selector } from './authoring.js'
export { profile, type Profile } from './profile.js'
export { curry, invoke, lambda, partial, type Lambda } from '../composition/functional.js'
export { pipe } from '../result.js'

/** Evaluate a plan once in a context and release everything it used. */
export function execute<T, I extends Inputs>(plan: Plan<T, I>, context: Context<I>): Result<T> {
  const opened = plan.open(context)
  if (!opened.ok) return opened
  try {
    return ok(opened.value.read())
  } finally {
    opened.value.dispose()
  }
}

/** Read a column of the current row by its dotted path. A missing column is an error. */
export const field = <T = any>(path: string): Operation<T> => readField(path) as Operation<T>
/** Read a column of a record. A missing column is an error. */
export const lookup = <T, const K extends keyof T & string>(
  source: Operation<T>,
  key: K,
): Operation<T[K]> => readKey(source, key) as Operation<T[K]>
/** Build a record from named operations. */
export const fields = <const C extends Record<string, Operand>>(
  columns: C,
): Operation<{ [K in keyof C]: OutputOf<C[K]> }> =>
  record(Object.fromEntries(Object.entries(columns).map(([name, value]) => [name, lower(value)])))
/** Build a list from operations, such as the parts of a position. */
export const list = <const L extends readonly Operand[]>(
  ...items: L
): Operation<{ -readonly [K in keyof L]: OutputOf<L[K]> }> =>
  op('array', ...items.map((item) => lower(item)))
