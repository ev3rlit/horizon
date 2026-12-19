import { z } from 'zod'
import { errorCode, errorKind, errorPhase, type Diagnostic } from './core.js'

const path = z.array(z.union([z.string(), z.int().nonnegative()]))
const position = z.strictObject({
  line: z.int().positive(),
  column: z.int().positive(),
  offset: z.int().nonnegative(),
})
/** Portable shape for reading a saved response, checked against the public authoring API. */
export const locationSchema = z.strictObject({
  kind: errorKind,
  phase: errorPhase,
  code: errorCode,
  message: z.string().optional(),
  path,
  source: path,
  origin: path.optional(),
  match: z.enum(['exact', 'ancestor', 'generated', 'syntax']),
  start: position,
  end: position,
  parent: z.int().nonnegative().optional(),
  branch: z.int().nonnegative().optional(),
  validator: z.string().optional(),
  file: z.string().optional(),
}) satisfies z.ZodType<Diagnostic>
