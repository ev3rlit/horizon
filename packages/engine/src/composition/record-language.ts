import * as z from 'zod'
import { qualifiedId } from '../identifier.js'
import { errorCode } from '../result.js'
import { id, operationOptions, type Condition, type DataValue, type Expression } from './schema.js'

// A lexical row is borrowed for a single iteration. Only explicit effects
// can write a table or dispatch a command through a registered port.
export type Scalar = string | number | boolean | null
export type Metric =
  | { kind: 'count' }
  | { kind: 'sum' | 'avg' | 'min' | 'max' | 'distinct'; value: Value }
  | { kind: 'fold'; initial: Value; accumulator: string; value: Value }
export type Order = { value: Value; direction: 'asc' | 'desc' }
export type Aggregate = {
  select: 'aggregate'
  from: Value
  as: string
  group: Record<string, Value> | null
  metrics: Record<string, Metric>
}
type Selection = 'map' | 'filter' | 'find' | 'some' | 'sort' | 'flatMap'
export type Value =
  | Scalar
  | { read: string }
  | { op: string; args: Value[] }
  | { fields: Record<string, Value> }
  | { fromEntries: Value }
  | { from: Value; as: string; select: Selection; by: Value }
  | { select: 'order'; from: Value; as: string; order: Order[] }
  | Aggregate
  | { let: string; value: Value; in: Value }
  | { view: string; input: Value }
  | { kind: 'call'; id: string; version: number; options: DataValue; args: Value[] }

/** A calculation that has not run. It is an ordinary node of the record
 * language, so it can be saved, compared and nested in another one. The type
 * of its result exists only for the author, never in the data. */
export type Operation<T = unknown> = Exclude<Value, Scalar> & { readonly '~output'?: T }

/** What an operation accepts where a value of this type belongs: the value,
 * another operation, or an expression of the game language. */
export type Operand<T = any> = 0 extends 1 & T
  ? Scalar | Operation<any> | Expression | Condition
  : | (T extends Scalar ? T : never)
    | Operation<T>
    | (T extends number ? Expression : T extends boolean ? Condition : never)
/** The type an operand has once it runs. */
export type OutputOf<O> = O extends Scalar
  ? O extends number
    ? number
    : O extends string
      ? string
      : O extends boolean
        ? boolean
        : O
  : O extends { readonly '~output'?: infer T }
    ? unknown extends T
      ? O extends Condition
        ? boolean
        : O extends Expression
          ? number
          : T
      : T
    : never

export type Effect =
  | { when: Value; then: Effect[]; otherwise: Effect[] }
  | { each: Value; as: string; do: Effect[] }
  | { bind: string; value: Value }
  | { set: string; value: Value }
  | { table: string; row: Value; patch: Record<string, Value> }
  | { insert: string; row: Value }
  | { remove: string; row: Value }
  | { invoke: string; args: Value[]; as?: string }
  | { emit: string; value: Value }
  | { stage: string; do: Effect[] }

const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/)
const path = z.string().regex(/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)*$/)
export const valueSchema: z.ZodType<Value> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.strictObject({ read: path }),
    z.strictObject({ op: id, args: z.array(valueSchema) }),
    z.strictObject({ fields: z.record(qualifiedId(0), valueSchema) }),
    z.strictObject({ fromEntries: valueSchema }),
    z.discriminatedUnion('select', [
      z.strictObject({
        from: valueSchema,
        as: name,
        select: z.enum(['map', 'filter', 'find', 'some', 'sort', 'flatMap']),
        by: valueSchema,
      }),
      z.strictObject({
        from: valueSchema,
        as: name,
        select: z.literal('order'),
        order: z
          .array(z.strictObject({ value: valueSchema, direction: z.enum(['asc', 'desc']) }))
          .min(1),
      }),
      z.strictObject({
        from: valueSchema,
        as: name,
        select: z.literal('aggregate'),
        group: z.record(name, valueSchema).nullable(),
        metrics: z.record(name, metricSchema),
      }),
    ]),
    z.strictObject({ let: name, value: valueSchema, in: valueSchema }),
    z.strictObject({ view: id, input: valueSchema }),
    z.strictObject({
      kind: z.literal('call'),
      id: errorCode,
      version: z.int().positive(),
      options: operationOptions,
      args: z.array(valueSchema).max(32),
    }),
  ]),
)
export const metricSchema: z.ZodType<Metric> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('count') }),
    z.strictObject({ kind: z.enum(['sum', 'avg', 'min', 'max', 'distinct']), value: valueSchema }),
    z.strictObject({
      kind: z.literal('fold'),
      initial: valueSchema,
      accumulator: name,
      value: valueSchema,
    }),
  ]),
)
export const effectSchema: z.ZodType<Effect> = z.lazy(() =>
  z.union([
    z.strictObject({ when: valueSchema, then: effectSchema.array(), otherwise: effectSchema.array() }),
    z.strictObject({ each: valueSchema, as: name, do: effectSchema.array() }),
    z.strictObject({ bind: name, value: valueSchema }),
    z.strictObject({ set: name, value: valueSchema }),
    z.strictObject({ table: name, row: valueSchema, patch: z.record(name, valueSchema) }),
    z.strictObject({ insert: name, row: valueSchema }),
    z.strictObject({ remove: name, row: valueSchema }),
    z.strictObject({ invoke: id, args: valueSchema.array(), as: name.optional() }),
    z.strictObject({ emit: id, value: valueSchema }),
    z.strictObject({ stage: id, do: effectSchema.array() }),
  ]),
)
export const programSchema = z.strictObject({
  data: z.record(name, z.json()),
  views: z.record(id, valueSchema),
  signals: z.array(id).optional(),
  commands: z.record(id, effectSchema.array()),
  guards: z.record(id, valueSchema).optional(),
  initialize: effectSchema.array().optional(),
  invariant: valueSchema.optional(),
  clock: z
    .strictObject({
      interval: z.int().positive(),
      active: valueSchema,
      before: effectSchema.array(),
      after: effectSchema.array(),
    })
    .optional(),
})
export type Program = z.infer<typeof programSchema>
/** Read a local name or a state path. */
export const read = <T = any>(path: string): Operation<T> => ({ read: path })
/** Call a built-in operation of the record language by name. */
export const op = <T = any>(op: string, ...args: Value[]): Operation<T> => ({ op, args })
/** Build a record from named values. */
export const fields = (fields: Record<string, Value>): Operation<any> => ({ fields })
/** Evaluate a named view of the program. */
export const view = (view: string, input: Value = null): Operation<any> => ({ view, input })
/** Name a value for use inside the body. */
export const letIn = (name: string, value: Value, body: Value): Operation<any> => ({
  let: name,
  value,
  in: body,
})
/** Low-level form of filter, map, find and the other selections. Prefer where and project. */
export const select = (select: Selection, from: Value, as: string, by: Value): Operation<any> => ({
  select,
  from,
  as,
  by,
})
/** One of two values by a condition. */
export const choose = (condition: Value, yes: Value, no: Value) => op('choose', condition, yes, no)
/** Read nested keys of a value. A missing key gives undefined, unlike lookup. */
export const get = (value: Value, ...keys: Value[]) =>
  keys.reduce<Value>((v, k) => op('get', v, k), value)
/** True when two values are identical. */
export const eq = (a: Value, b: Value) => op('eq', a, b)
/** Logical negation. */
export const not = (condition: Value) => op('not', condition)
/** True when every value holds. */
export const all = (...args: Value[]) => op('all', ...args)
/** True when any value holds. */
export const any = (...args: Value[]) => op('any', ...args)
/** Run effects by a condition, with an optional else branch. */
export const when = (when: Value, then: Effect[], otherwise: Effect[] = []): Effect => ({
  when,
  then,
  otherwise,
})
/** Run effects for every item of a list. */
export const each = (each: Value, as: string, ...body: Effect[]): Effect => ({ each, as, do: body })
/** Name a value for the effects that follow. */
export const bind = (bind: string, value: Value): Effect => ({ bind, value })
/** Replace a state column. */
export const set = (set: string, value: Value): Effect => ({ set, value })
/** Change some columns of a row in a table. */
export const patch = (table: string, row: Value, patch: Record<string, Value>): Effect => ({
  table,
  row,
  patch,
})
/** Append a row to a table. */
export const insert = (insert: string, row: Value): Effect => ({ insert, row })
/** Remove a row from a table. */
export const remove = (remove: string, row: Value): Effect => ({ remove, row })
/** Call a host command declared with port. */
export const invoke = (invoke: string, ...args: Value[]): Effect => ({ invoke, args })
/** Call a host command and name its result. */
export const capture = (as: string, invoke: string, ...args: Value[]): Effect => ({ invoke, args, as })
/** Send an output to the host. */
export const emit = (emit: string, value: Value): Effect => ({ emit, value })
/** Name a group of effects so that replaceStage can change it. */
export const stage = (stage: string, ...effects: Effect[]): Effect => ({ stage, do: effects })

/** Replace the effects of a named stage in a list. Replace exactly one sibling stage. The
 * resulting list can be edited again or nested in any block. Refuse silent no-ops and ambiguous
 * edits. */
export function replaceStage(source: readonly Effect[], name: string, ...body: Effect[]): Effect[] {
  const matches = source.filter((item) => 'stage' in item && item.stage === name)
  if (matches.length !== 1) throw Error('Expected one stage ' + name)
  return source.map((item) => (item === matches[0] ? stage(name, ...body) : item))
}
