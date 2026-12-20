import { z } from 'zod'
import { snapshotSchema } from './core.js'
export const readFile = { effect: 'read', permissions: ['read', 'filesystem'] } as const
export const runFile = { effect: 'execute', permissions: ['read', 'filesystem', 'execute'] } as const
export const passThrough = z.boolean().describe('On success, forward the declaration alone').optional()
// Inspection exposes seconds and a target name. Snapshots use integer ticks
// and component slots, but share the same layer identity, owner and amount.
const layer = snapshotSchema.shape.modifiers.element.shape.layers.element
export const activeBoost = layer
  .pick({
    id: true,
    source: true,
    owner: true,
    rule: true,
    amount: true,
    pulse: true,
  })
  .extend({
    target: z.templateLiteral([layer.shape.source, '.', layer.shape.source]),
    start: z.number().nonnegative().describe('Start time in seconds'),
    end: z.number().positive().describe('Exclusive expiry in seconds'),
  })
export const state = z.strictObject({
  time: z.number(),
  waiting: z.int(),
  next: z.number().nullable(),
  values: z.record(z.string(), z.number()),
  causes: z.record(z.string(), z.string()),
  boosts: z.array(activeBoost),
})

// Older installed engine archives omit the compiler counts. Preserve their
// absence instead of inventing totals or dropping the new graph field.
export const folded = z
  .strictObject({ expressions: z.int().nonnegative(), predicates: z.int().nonnegative() })
  .optional()
const entries = z.array(z.json())
export const graph = z.strictObject({
  folded,
  archetypes: entries,
  operations: entries,
  columns: entries,
  stored: z.array(z.strictObject({ component: z.string(), entities: z.array(z.string()) })).optional(),
  relations: entries,
  order: z.array(z.string()),
  nodes: entries,
  rules: entries,
})

export const verification = z.strictObject({
  frames: z.int(),
  outputs: z.int(),
  errors: z.int(),
  decisions: z.int(),
  interruptions: z.int(),
})
