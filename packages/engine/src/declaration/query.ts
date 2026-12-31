/**
 * Select entities by components, and ask a runtime session for its state, declaration or
 * statistics.
 * @module
 */
import { z } from 'zod'
import * as dsl from '../composition/dsl.js'
import type { Operation } from '../composition/record-language.js'
import { id, qualifiedId } from '../identifier.js'
import { builder, check, data } from './data.js'
export const select = builder(dsl.query)
export const refine = builder(dsl.refine)

const column = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/)
  .refine((name) => !['id', 'relations', 'generation'].includes(name))
const columnSchema = z.record(column, qualifiedId(0))
/** Project named components or fields from the visible entities of a declared query. */
export function rows<const C extends Readonly<Record<string, string>>>(
  queryId: string,
  columns: C,
): Operation<({ id: string; generation: number } & Record<keyof C, unknown>)[]> {
  check(columns)
  return data({
    op: 'queryRows',
    args: [id.parse(queryId), { fields: columnSchema.parse(columns) }],
  } satisfies Operation)
}

export const observe = () => Object.freeze({ kind: 'query', op: 'runtime.observe' } as const)
export const declaration = () => Object.freeze({ kind: 'query', op: 'runtime.declaration' } as const)
export const stats = () => Object.freeze({ kind: 'query', op: 'runtime.stats' } as const)
