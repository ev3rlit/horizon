import { z } from 'zod'

export const inputs = {
  x: z.number(),
  z: z.number(),
  t: z.number(),
  phase: z.number(),
  span: z.number(),
}
