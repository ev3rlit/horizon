import * as z from 'zod'
import { checkTree } from '../declarations.js'

export const optimizationSchema = z.strictObject({
  foldConstants: z.boolean().default(true),
  prunePredicates: z.boolean().default(true),
  reuseOperands: z.boolean().default(false),
  /** Allow checked, whole-route batching for independent numeric broadcasts. */
  batchBroadcast: z.boolean().default(false),
  fuseArithmetic: z.boolean().default(false),
})
export type Optimizations = z.input<typeof optimizationSchema>
export type OptimizationSettings = z.output<typeof optimizationSchema>
export type OptimizationCounts = { pruned: number; reused: number; fused: number }
const defaults = Object.freeze(optimizationSchema.parse({}))

export function optimizationSettings(input?: Optimizations) {
  if (input === undefined) return defaults
  checkTree(input)
  return Object.freeze(optimizationSchema.parse(input))
}
