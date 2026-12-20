import { z } from 'zod'
import type { SourcePath } from './core.js'
import type { SourceDocument } from './input.js'
import { locationSchema } from './locations.js'
import { unwrap } from './protocol.js'

const path = locationSchema.shape.source
export const sourceSpan = locationSchema.pick({ source: true, start: true, end: true, file: true })

// Resolve addresses supplied by the compiler. The same ID can occur in
// multiple nested groups and the surviving declaration can be a replacement.
export function activeMember<T extends z.ZodType>(
  schema: T,
  ir: object,
  source: SourcePath,
): z.output<T> {
  let cursor: unknown = ir
  for (const key of source) cursor = Reflect.get(cursor as object, key)
  return schema.parse(cursor)
}

export function editSchemas(id: z.ZodString) {
  const step = z.strictObject({
    id,
    kind: z.enum(['add', 'replace', 'remove']),
    source: path,
    previous: path.optional(),
  })
  return {
    steps: z.array(step),
    locatedSteps: z.array(step.extend({ source: sourceSpan, previous: sourceSpan.optional() })),
  }
}
export function locateEdits<T extends { source: SourcePath; previous?: SourcePath }>(
  doc: SourceDocument,
  steps: readonly T[],
) {
  return steps.map(({ source, previous, ...rest }) => ({
    ...rest,
    source: unwrap(doc.span(source)),
    ...(previous && { previous: unwrap(doc.span(previous)) }),
  }))
}
