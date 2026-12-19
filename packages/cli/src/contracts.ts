import { z } from 'zod'
export const readFile = { effect: 'read', permissions: ['read', 'filesystem'] } as const
export const runFile = { effect: 'execute', permissions: ['read', 'filesystem', 'execute'] } as const
export const passThrough = z.boolean().describe('On success, forward the declaration alone').optional()
export const state = z.strictObject({
  time: z.number(),
  waiting: z.int(),
  next: z.number().nullable(),
  values: z.record(z.string(), z.number()),
  causes: z.record(z.string(), z.string()),
  boosts: z.array(z.json()),
})

export const verification = z.strictObject({
  frames: z.int(),
  outputs: z.int(),
  errors: z.int(),
  decisions: z.int(),
  interruptions: z.int(),
})
