import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { sourceSchema, type Scenario, type Moment } from '../scenario.js'
import { instantSchema } from '../chrono/index.js'
import { id, referenceSchema, timeUnit, type Ref } from '../composition/schema.js'
import type { Part } from '../composition/dsl.js'
import { errorCode, errorKind, type ErrorKind } from '../result.js'

const at = z.union([timeUnit, z.string().min(1).max(128), instantSchema])
const count = z.int().min(0).max(1000000).default(1)
const goal = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('value'),
    at,
    signal: referenceSchema,
    expected: z.number(),
    tolerance: z.number().nonnegative().default(0),
  }),
  z.strictObject({
    kind: z.literal('output'),
    at,
    name: id,
    entity: id.optional(),
    value: z.number().optional(),
    count,
  }),
  z.strictObject({ kind: z.literal('issue'), at, code: errorCode, error: errorKind, count }),
])
const scalar = z.union([z.number(), z.string().max(512), z.boolean(), z.null()])
export type Scalar = z.infer<typeof scalar>
const option = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/)
  .refine((key) => key !== 'constructor' && key !== 'prototype', '예약된 옵션입니다.')
const call = z.int().min(0).max(1023)
const choice = z.strictObject({
  kind: z.literal('vary'),
  call,
  option,
  values: z.array(scalar).min(1).max(32),
})
export const intentSchema = z.strictObject({
  version: z.literal(1),
  kind: z.literal('intent'),
  source: sourceSchema,
  goals: z.array(goal).min(1).max(128),
  choices: z.array(choice).max(16).default([]),
})
export type Intent = z.infer<typeof intentSchema>
export type Goal = Intent['goals'][number]
export type Choice = Intent['choices'][number]
export const vary = (call: number, option: string, values: readonly Scalar[]): Choice => ({
  kind: 'vary',
  call,
  option,
  values: [...values],
})
export const expectValue = (at: Moment, signal: Ref, expected: number, tolerance = 0): Goal => ({
  kind: 'value',
  at,
  signal,
  expected,
  tolerance,
})
export const expectOutput = (
  at: Moment,
  name: string,
  options: { count?: number; entity?: string; value?: number } = {},
): Goal => ({ count: 1, ...options, kind: 'output', at, name })
export const expectIssue = (at: Moment, code: string, error: ErrorKind, count = 1): Goal => ({
  kind: 'issue',
  at,
  code,
  error,
  count,
})

export function intent(base: Scenario | Intent, ...parts: Part<Goal | Choice>[]): Intent {
  const previous = base.kind === 'intent' ? base : undefined
  const goals = [...(previous?.goals ?? [])],
    choices = [...(previous?.choices ?? [])]
  for (const part of parts.flat()) {
    if (part.kind === 'vary') choices.push(part)
    else goals.push(part)
  }
  const doc = { version: 1, kind: 'intent', source: previous?.source ?? base, goals, choices }
  checkTree(doc)
  return freeze(intentSchema.parse(doc))
}

const slot = z.discriminatedUnion('exists', [
  z.strictObject({ exists: z.literal(true), value: scalar }),
  z.strictObject({ exists: z.literal(false) }),
])
export const editSchema = z.strictObject({
  kind: z.literal('scenario.edit'),
  version: z.literal(1),
  edits: z
    .array(z.strictObject({ call, use: z.string().min(1).max(128), option, from: slot, to: slot }))
    .max(16),
})
export type Edit = z.infer<typeof editSchema>
export type Slot = Edit['edits'][number]['from']
