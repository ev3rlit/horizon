import { z } from 'zod'
import { documentSchema, registrySchema, requestSchema, scopeSchema } from './schema.js'
import { stateSchema } from './snapshot.js'

/** Identify installed CPU work without accepting an implementation in input data. */
export const executionRegistrationSchema = z.strictObject({
  id: z.string().min(1),
  version: z.int().positive(),
  schema: z.string().min(1),
})
const owner = z.strictObject({ scope: scopeSchema, config: z.json() })

/** Validate a closed batch declaration before linking jobs and authorizing writes. */
export const executionBatchSchema = z.strictObject({
  adapter: executionRegistrationSchema,
  document: documentSchema,
  registry: registrySchema,
  sessions: z.array(owner).min(1).max(64),
})

export const batchRequestRowSchema = requestSchema.omit({ channel: true }).extend({
  seq: z.int().positive(),
  // Empty tuples emit prefixItems: [] which is invalid under JSON Schema 2020-12.
  inputs: z.array(z.never()).length(0),
  cuts: z.strictObject({}),
  maxTurns: z.literal(1).optional(),
})
/** Validate the shape of one publication request. Each scope must fund its exact next deadline. */
export const executionBatchRequestSchema = z.array(batchRequestRowSchema).min(1).max(64)

/** Validate portable owner state. Opening the next generation also checks identity and clock history. */
export const executionBatchSnapshotSchema = z.strictObject({
  version: z.literal(1),
  adapter: executionRegistrationSchema,
  sessions: z
    .array(
      owner.extend({
        lastSeq: z.int().nonnegative(),
        snapshot: z.strictObject({
          version: z.literal(1),
          scope: scopeSchema,
          document: documentSchema,
          registry: registrySchema,
          state: stateSchema,
        }),
      }),
    )
    .min(1)
    .max(64),
})
