// Public declaration and reader exposed by everlight-engine/inspection.
import { z } from 'zod'
import {
  inspectorSchema,
  readout,
  valueAt,
  type InspectorPart,
  type ValueAt,
} from '../../../src/engine/inspection/index.js'

export { inspectorSchema, readout, valueAt }
export {
  compileInspectorResult,
  fieldInspector,
  inspectorResult,
  labels,
  removeReadout,
  replaceReadout,
  surfaceInspector,
  type Inspector,
  type InspectorPart,
  type InspectorPlan,
} from '../../../src/engine/inspection/index.js'

// The public recursive schema erases the array's element type. Recover the
// actual variants by parsing engine-built examples, independent of union order.
function memberFor(union: z.ZodType, example: unknown): z.ZodType {
  if (union instanceof z.ZodUnion) {
    for (const member of union.options) {
      if (member instanceof z.ZodType && member.safeParse(example).success) return member
    }
  }
  throw new Error('Unsupported inspector schema')
}

function variant<T extends object>(union: z.ZodType, example: T) {
  const member = memberFor(union, example)
  if (!(member instanceof z.ZodObject)) throw new Error('Expected an inspector object')
  return member as z.ZodObject<{ [K in keyof T]-?: z.ZodType<T[K]> }>
}

export const inspectorParts = inspectorSchema.shape.parts as z.ZodArray<z.ZodType<InspectorPart>>
export const readoutSchema = variant(inspectorParts.element, readout('Example', 'Name', 'text'))
const content = readoutSchema.shape.content as z.ZodArray<z.ZodType<string | ValueAt>>
export const readoutText = memberFor(content.element, '') as z.ZodType<string>
export const selectionSchema = variant(content.element, valueAt('name'))
