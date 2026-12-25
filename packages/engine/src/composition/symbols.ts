import { z } from 'zod'
import { id } from '../identifier.js'
import type { Part } from './dsl.js'

// A symbol belongs to the surrounding compose list. Option names are data:
// editors can join references to declarations without evaluating a feature.
const space = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-zA-Z][a-zA-Z0-9_.-]*$/)
export const symbolSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('declare'), space, requires: z.array(id).max(32) }),
  z.strictObject({ kind: z.literal('refer'), space }),
])
export type OptionSymbol = z.infer<typeof symbolSchema>

/** Offer this identifier only if every listed sibling option is present. */
export const declares = (space: string, ...requires: string[]) => ({
  kind: 'declare' as const,
  space,
  requires,
})
/** Mark an option as a reference to an identifier declared elsewhere. */
export const refersTo = (space: string) => ({ kind: 'refer' as const, space })

/** Attach to an identifier field with z.string().meta(symbols(...)). */
export const symbols = (...roles: Part<OptionSymbol>[]) => ({
  'x-everlight-symbols': roles.flat(),
})
