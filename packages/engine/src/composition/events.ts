import * as z from 'zod'
import { id } from './schema.js'

const time = z.number().nonnegative()
const rule = z.string()
export const outputSchema = z.strictObject({ time, rule, entity: id, name: id, value: z.number() })
export type Output = z.infer<typeof outputSchema>
const decision = { time, rule, accepted: z.boolean() }
export const decisionSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...decision, kind: z.literal('guard') }),
  z.strictObject({
    ...decision,
    kind: z.literal('chance'),
    probability: z.number().min(0).max(1),
    sample: z.number().min(0).lt(1),
  }),
])
export type Decision = z.infer<typeof decisionSchema>
export const effectChangeSchema = z.strictObject({
  kind: z.enum([
    'apply',
    'evict',
    'refresh',
    'replace',
    'expire',
    'cancel',
    'dispel',
    'ownerRemoved',
    'targetRemoved',
  ]),
  time,
  target: z.string(),
  amount: z.number(),
  rule,
  owner: id,
  source: id,
  id: id.optional(),
})
export type EffectChange = Readonly<z.infer<typeof effectChangeSchema>>
