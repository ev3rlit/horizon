import { z } from 'zod'
import { checkTree } from '../declarations.js'
import { err, issue, ok, type Result, type SourcePath } from '../result.js'
import {
  commandInputSchema as scalar,
  acceptsArgument as acceptsScalar,
} from '../composition/argument.js'
import { indexFields, invalidValue, type Fields } from '../composition/fields.js'
import { fieldSchema, type EventField, type EventValue } from '../composition/schema.js'
import type { Part } from '../composition/dsl.js'

const record = z.strictObject({ kind: z.literal('record'), fields: z.array(fieldSchema).min(1).max(32) })
export const commandInputSchema = z.union([scalar, record])
export type CommandInput = z.infer<typeof commandInputSchema>
export const recordInput = (...fields: Part<EventField>[]): z.infer<typeof record> => ({
  kind: 'record',
  fields: fields.flat(),
})
type Parameters = { value: EventValue; input?: CommandInput }
type Fault = { code: string; path: SourcePath }

/** Public contract only. A replica can check it without the defaults or game. */
export function parameterFault(input?: CommandInput): Fault | undefined {
  if (!input) return
  if (input.kind === 'record') {
    const result = indexFields(input.fields)
    if (result.key)
      return {
        code: result.key === 'id' ? 'domain.duplicateField' : 'domain.inputRange',
        path: ['input', 'fields', result.index, result.key],
      }
  } else if (input.min > input.max) return { code: 'domain.inputRange', path: ['input'] }
}

/** The entire public argument may be omitted, selecting the complete default.
 * Partial records and additional keys never change the default. */
export function invalidArgument(
  input: CommandInput | undefined,
  value: EventValue | undefined,
): SourcePath | undefined {
  if (value === undefined) return
  if (input?.kind !== 'record')
    return typeof value === 'number' && acceptsScalar(input, value) ? undefined : []
  try {
    checkTree(value, 33, 1)
  } catch {
    return []
  }
  return invalidValue(input.fields, value)
}
export const acceptsArgument = (input: CommandInput | undefined, value: EventValue | undefined) =>
  invalidArgument(input, value) === undefined

/** Check the complete default and the public projection before resolving
 * a contact. Every supplied public key must have a usable fallback. */
export function defaultFault({ value, input }: Parameters): Fault | undefined {
  const fault = parameterFault(input)
  if (fault || !input) return fault
  if (input.kind !== 'record') {
    if (typeof value !== 'number') return { code: 'domain.payload', path: ['input'] }
    if (!acceptsScalar(input, value)) return { code: 'domain.argument', path: ['value'] }
    return
  }
  if (typeof value === 'number') return { code: 'domain.payload', path: ['value'] }
  for (const [i, field] of input.fields.entries()) {
    if (!Object.hasOwn(value, field.id))
      return { code: 'domain.inputField', path: ['input', 'fields', i, 'id'] }
    if (!acceptsScalar(field.input, value[field.id]))
      return { code: 'domain.argument', path: ['value', field.id] }
  }
}

/** A grant can narrow an event contract, including integer-only choices
 * inside a real interval. It cannot widen the set of values the game sees. */
export function bindingFault({ value, input }: Parameters, fields: Fields): Fault | undefined {
  const bad = invalidValue(fields, value)
  if (bad) return { code: 'domain.payload', path: bad.length ? ['value', ...bad] : ['event'] }
  if (input?.kind !== 'record') return
  for (const [i, { id, input: range }] of input.fields.entries()) {
    const accepted = fields?.find((field) => field.id === id)?.input
    if (!accepted) return { code: 'domain.inputField', path: ['input', 'fields', i, 'id'] }
    if (
      (accepted.kind === 'integer' && range.kind !== 'integer') ||
      range.min < accepted.min ||
      range.max > accepted.max
    )
      return { code: 'domain.inputRange', path: ['input', 'fields', i, 'input'] }
  }
}

/** Only copy known public fields into the host-owned message. Never forward a
 * caller's object or let a spatial query read it after another callback. */
export function commandValue(
  { id, value, input }: Parameters & { id: string },
  argument: EventValue | undefined,
): Result<EventValue> {
  if (argument === undefined) return ok(value)
  const bad = invalidArgument(input, argument)
  if (!bad) {
    if (typeof argument === 'number') return ok(argument)
    if (input?.kind === 'record' && typeof value === 'object') {
      const result = { ...value }
      for (const field of input.fields) result[field.id] = argument[field.id]
      return ok(result)
    }
  }
  return err(
    issue('domain.argument', {
      kind: 'rejection',
      path: ['value', ...(bad ?? [])],
      context: { id, committed: false },
    }),
  )
}
