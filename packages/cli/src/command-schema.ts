import { z } from 'zod'
import { errorSchema } from './core.js'
import { locationSchema } from './locations.js'
import { commandSchema, contextSchema, identifier, name, type Response } from './protocol.js'
import type { Registry } from './registry.js'

const { protocolVersion, requestId } = commandSchema.shape

function envelope(value: z.ZodType) {
  return z.discriminatedUnion('ok', [
    z.strictObject({ protocolVersion, requestId, ok: z.literal(true), value }),
    z.strictObject({
      protocolVersion,
      requestId: requestId.nullable(),
      ok: z.literal(false),
      error: errorSchema,
      observed: z.json().optional(),
      locations: z.array(locationSchema).optional(),
    }),
  ])
}
export const responseSchema: z.ZodType<Response> = envelope(z.json())

/** Project the live registry into a complete wire document. Build the Zod
 * graph first, so references to recursive engine schemas stay local to it.
 * Execution still checks host permissions, project and document semantics. */
export function operationSchema(
  registry: Registry,
  verb: string,
  kind: string,
  side: 'command' | 'response' = 'command',
) {
  const { resource, op } = registry.resolve(verb, kind)
  if (side === 'response') return z.toJSONSchema(envelope(op.result), { io: 'output' })
  const shape = op.identifier ?? resource.identifier
  const id = shape ? z.intersection(identifier, shape) : identifier
  const { project, mode, expectedRevision } = contextSchema.shape
  const request = commandSchema.extend({
    verb: z.literal(op.verb),
    resource: z.strictObject({
      kind: z.enum([resource.kind, ...(resource.aliases ?? [])]),
      ...(op.id && { id: op.id === 'required' ? id : id.optional() }),
    }),
    arguments: op.args,
    context: z.strictObject({
      project,
      mode,
      ...(op.session && { session: op.session === 'required' ? name : contextSchema.shape.session }),
      ...(op.revision && { expectedRevision }),
    }),
  })
  return z.toJSONSchema(request, { io: 'input' })
}
