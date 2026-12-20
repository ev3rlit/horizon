import { z } from 'zod'
import * as composition from '../../../src/engine/composition/index.js'
import { diagnosticLimit, sourceSpanSchema } from '../../../src/engine/authoring.js'

// The public reader handles grouped and single-site engine issues. Detached
// transport schemas describe its data without resolving any game references.
const id = composition.gameSchema.shape.entities.element.shape.id
const sample = z.strictObject({
  entity: id,
  subject: z.union([id, z.templateLiteral([id, '.', id])]),
  reason: z.enum(['missing', 'readOnly']),
  count: z.int().positive(),
})
const site = z.strictObject({
  path: sourceSpanSchema.shape.source.min(1),
  access: z.enum(['read', 'write', 'relation']),
  affected: z.int().positive(),
  examples: z.array(sample).min(1).max(2),
}) satisfies z.ZodType<composition.ReferenceSite>
const report = z.strictObject({
  sites: z.array(site).min(1).max(diagnosticLimit),
  total: z.int().positive(),
  omitted: z.int().nonnegative(),
  complete: z.boolean(),
}) satisfies z.ZodType<composition.ReferenceReport>
export const references =
  typeof composition.referenceReport === 'function'
    ? { read: composition.referenceReport, site, report }
    : undefined
