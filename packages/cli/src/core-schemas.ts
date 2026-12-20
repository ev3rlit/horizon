// Public everlight-engine/schemas entry. A file may name a validator installed
// by the host. It never resolves a module, script or URL from user input.
import { z } from 'zod'
import { schemaSetSchema, useSchema, type SchemaPart } from '../../../src/engine/schemas/index.js'
import { variant } from './schema-variants.js'

export { schemaSetSchema, useSchema, type SchemaPart }
export {
  compileSchemasResult,
  inspectSchemas,
  replaceSchema,
  removeSchema,
  schemaAlias,
  schemaSetResult,
  standardBindings,
  standardSchemas,
  type SchemaPlan,
} from '../../../src/engine/schemas/index.js'

export const schemaParts = schemaSetSchema.shape.parts as z.ZodArray<z.ZodType<SchemaPart>>
export const schemaRef = variant(schemaParts.element, useSchema('game'))
