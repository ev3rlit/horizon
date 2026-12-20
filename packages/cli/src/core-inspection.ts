// Public declaration and reader exposed by everlight-engine/inspection.
import { z } from 'zod'
import { memberFor, variant } from './schema-variants.js'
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

export const inspectorParts = inspectorSchema.shape.parts as z.ZodArray<z.ZodType<InspectorPart>>
export const readoutSchema = variant(inspectorParts.element, readout('Example', 'Name', 'text'))
const content = readoutSchema.shape.content as z.ZodArray<z.ZodType<string | ValueAt>>
export const readoutText = memberFor(content.element, '') as z.ZodType<string>
export const selectionSchema = variant(content.element, valueAt('name'))
