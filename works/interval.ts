import { z } from 'zod'
import { duration } from '../packages/engine/src/composition/dsl'

export const interval = z.string().transform((text, ctx) => {
  try {
    const value = duration(text)
    if (value >= 0.001) return value
  } catch {
    // Report this at the original property rather than losing the schema path.
  }
  ctx.addIssue({ code: 'custom', message: 'Expected a duration of 1ms to 24h in whole microseconds' })
  return z.NEVER
})
