import type { PartSyntax } from '../composition/overrides.js'
import type { SchemaPart, SchemaRef } from './schema.js'

export const schemaForms = {
  schemaSet: { kind: 'group' },
  useSchema: { kind: 'add' },
  replaceSchema: { kind: 'replace', field: 'entry' },
  removeSchema: { kind: 'remove' },
} satisfies PartSyntax<SchemaPart, SchemaRef>
