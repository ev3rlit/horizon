import { z } from 'zod'
import { qualifiedId, id } from '../identifier.js'
import { EngineFault, issue, type ErrorContext, type SourcePath } from '../result.js'
import { unitSchema } from '../units/catalog.js'
import { checkedValue } from '../units/range.js'

export const contextKey = qualifiedId(0)
const unit = z.union([unitSchema, z.literal('px')])
const value = z.json()
export type ContextValue = z.infer<typeof value>
export type ContextUnit = z.infer<typeof unit>
export type Expression =
  | { read: string }
  | { literal: ContextValue; unit?: ContextUnit }
  | { call: string; version: number; args: Expression[] }
  | { select: Expression; cases: Record<string, Expression>; otherwise: Expression }

export const read = (key: string): Expression => ({ read: key })
export const literal = (value: ContextValue, unit?: ContextUnit): Expression => ({
  literal: value,
  ...(unit && { unit }),
})
export const call = (name: string, ...args: Expression[]): Expression => ({
  call: name,
  version: 1,
  args,
})
export const select = (
  key: Expression,
  cases: Record<string, Expression>,
  otherwise: Expression,
): Expression => ({ select: key, cases, otherwise })

const expression: z.ZodType<Expression> = z.lazy(() =>
  z.union([
    z.strictObject({ read: contextKey }),
    z.strictObject({ literal: value, unit: unit.optional() }),
    z.strictObject({ call: contextKey, version: z.int().positive(), args: z.array(expression) }),
    z.strictObject({
      select: expression,
      cases: z.record(z.string(), expression),
      otherwise: expression,
    }),
  ]),
)
export const valueTypeSchema = z.strictObject({
  type: z.enum(['string', 'number', 'boolean', 'json']),
  unit: unit.optional(),
})
const field = valueTypeSchema.extend({
  id: contextKey,
  min: z.number().optional(),
  max: z.number().optional(),
  integer: z.boolean().optional(),
  choices: z.array(z.string()).min(1).optional(),
  boundary: z.enum(['frame', 'tick']).optional(),
  source: z.string().min(1).optional(),
  description: z.string().optional(),
})
const input = field.extend({
  default: value,
  scopes: z.array(id).min(1).optional(),
  authority: z.array(id).min(1).optional(),
  mutable: z.boolean().optional(),
  persistence: z.enum(['transient', 'profile', 'simulation']).optional(),
})
const derived = field.extend({ value: expression })
export const contextSchema = z.strictObject({
  version: z.literal(1),
  inputs: z.array(input),
  derived: z.array(derived).default([]),
})
export const scopeSchema = z.strictObject({
  id,
  kind: id.optional(),
  parent: id.optional(),
  values: z.record(contextKey, value).optional(),
})
export const contextProfileSchema = z.strictObject({
  kind: z.literal('everlight.contextProfile'),
  version: z.literal(1),
  values: z.record(contextKey, value),
})
export type ContextProfile = z.infer<typeof contextProfileSchema>
export const changesSchema = z.array(
  z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('set'), key: contextKey, value }),
    z.strictObject({ kind: z.literal('inherit'), key: contextKey }),
  ]),
)
export type ContextChange = z.infer<typeof changesSchema>[number]
export type ContextInput = z.infer<typeof input>
export type DerivedContext = z.infer<typeof derived>
export type ValueType = z.infer<typeof valueTypeSchema>
export type ContextProgram = { version: 1; inputs: ContextInput[]; derived?: DerivedContext[] }
export type ScopeDefinition = z.infer<typeof scopeSchema>
export const set = (key: string, value: ContextValue): ContextChange => ({ kind: 'set', key, value })
export const inherit = (key: string): ContextChange => ({ kind: 'inherit', key })

export function invalid(
  code: string,
  path: SourcePath,
  context: ErrorContext = {},
  phase: 'compile' | 'runtime' | 'validation' = 'compile',
): never {
  throw new EngineFault(issue('context.' + code, { phase, kind: 'rejection', path, context }))
}

export function validateValue(spec: z.infer<typeof field>, value: ContextValue, path: SourcePath) {
  if (spec.type !== 'json' && typeof value !== spec.type)
    invalid('type', path, { expected: spec.type }, 'validation')
  if (typeof value === 'number') {
    if (
      !Number.isFinite(value) ||
      (spec.integer && !Number.isSafeInteger(value)) ||
      (spec.min !== undefined && value < spec.min) ||
      (spec.max !== undefined && value > spec.max)
    )
      invalid('range', path, { id: spec.id }, 'validation')
    if (spec.unit && spec.unit !== 'px') checkedValue(spec.unit, value, path)
  }
  if (spec.choices && (typeof value !== 'string' || !spec.choices.includes(value)))
    invalid('choice', path, { id: spec.id, choices: spec.choices }, 'validation')
}
