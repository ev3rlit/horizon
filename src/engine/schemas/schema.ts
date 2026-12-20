import { z } from 'zod'
import { id } from '../identifier.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import type { Part } from '../composition/dsl.js'

const entry = z.strictObject({
  kind: z.literal('useSchema'),
  id,
  key: id,
  tags: z.array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/)).max(256),
})
const replace = z.strictObject({ kind: z.literal('replaceSchema'), entry })
const remove = z.strictObject({ kind: z.literal('removeSchema'), id })
export type SchemaRef = z.infer<typeof entry>
export type SchemaPart = SchemaSet | SchemaRef | z.infer<typeof replace> | z.infer<typeof remove>
export type SchemaSet = { kind: 'schemaSet'; version: 1; id: string; parts: SchemaPart[] }
export const schemaSetSchema = z.strictObject({
  kind: z.literal('schemaSet'),
  version: z.literal(1),
  id,
  get parts(): z.ZodType<SchemaPart[]> {
    return parts
  },
})
const parts = z.array(z.discriminatedUnion('kind', [entry, replace, remove, schemaSetSchema])).max(4096)

/** A declaration only names the validator. Implementations are installed
 * separately by the host and are never resolved from a path or a URL. */
export const useSchema = (key: string, ...tags: string[]): SchemaRef => ({
  kind: 'useSchema',
  id: key,
  key,
  tags,
})
export const schemaAlias = (id: string, ref: SchemaRef): SchemaRef => ({ ...ref, id })
export const replaceSchema = (entry: SchemaRef): z.infer<typeof replace> => ({
  kind: 'replaceSchema',
  entry,
})
export const removeSchema = (id: string): z.infer<typeof remove> => ({ kind: 'removeSchema', id })
export const schemaSet = (id: string, ...parts: Part<SchemaPart>[]): SchemaSet => ({
  kind: 'schemaSet',
  version: 1,
  id,
  parts: parts.flat(),
})
export const schemaSetResult = (id: string, ...parts: ResultPart<SchemaPart>[]) =>
  withParts<SchemaPart, SchemaSet>(parts, (items) => schemaSetSchema.parse(schemaSet(id, items)))
