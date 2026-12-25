/**
 * Set the random seed of a world instance.
 * @module
 */
import { z } from 'zod'
const unsigned = z.uint32()
export const seed = (value: number) =>
  Object.freeze({ kind: 'seed' as const, value: unsigned.parse(value) })
