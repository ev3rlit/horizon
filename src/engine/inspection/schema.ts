import { z } from 'zod'
import { id } from '../identifier.js'
import type { SourcePath } from '../result.js'
import type { Part } from '../composition/dsl.js'
import { withParts, type ResultPart } from '../composition/parts.js'

const text = z.string().max(4096)
const selector = z.strictObject({
  kind: z.literal('valueAt'),
  path: z
    .array(z.union([z.string().max(256), z.int().nonnegative()]))
    .min(1)
    .max(64),
  labels: z.record(z.string(), text).optional(),
})
const row = z.strictObject({
  kind: z.literal('readout'),
  id,
  label: z.string().min(1).max(256),
  content: z
    .array(z.union([text, selector]))
    .min(1)
    .max(128),
})
const replace = z.strictObject({ kind: z.literal('replaceReadout'), row })
const remove = z.strictObject({ kind: z.literal('removeReadout'), id })
export type ValueAt = z.infer<typeof selector>
export type Readout = z.infer<typeof row>
export type InspectorPart = Readout | Inspector | z.infer<typeof replace> | z.infer<typeof remove>
export type Inspector = { kind: 'inspector'; version: 1; id: string; parts: InspectorPart[] }
export const inspectorSchema = z.strictObject({
  kind: z.literal('inspector'),
  version: z.literal(1),
  id,
  get parts(): z.ZodType<InspectorPart[]> {
    return instructions
  },
})
const instructions = z
  .array(z.discriminatedUnion('kind', [row, replace, remove, inspectorSchema]))
  .max(4096)

export const valueAt = (...path: SourcePath): ValueAt => ({ kind: 'valueAt', path })
// Check the selected path only. Enumerating all paths would exclude recursive
// declarations and explode on unions of nested objects.
type PathFits<T, P extends SourcePath> = P extends [infer K, ...infer Rest extends SourcePath]
  ? T extends readonly (infer V)[]
    ? K extends number
      ? PathFits<V, Rest>
      : never
    : K extends keyof T
      ? PathFits<T[K], Rest>
      : never
  : T extends string | boolean | number | null
    ? unknown
    : never
export const valuesOf =
  <T>() =>
  <const P extends [string | number, ...(string | number)[]]>(...path: P & PathFits<T, P>) =>
    valueAt(...path)
export const labels = (selection: ValueAt, names: Record<string, string>): ValueAt => ({
  ...selection,
  labels: { ...selection.labels, ...names },
})
export const readout = (id: string, label: string, ...content: Part<string | ValueAt>[]): Readout => ({
  kind: 'readout',
  id,
  label,
  content: content.flat(),
})
export const replaceReadout = (row: Readout): z.infer<typeof replace> => ({
  kind: 'replaceReadout',
  row,
})
export const removeReadout = (id: string): z.infer<typeof remove> => ({ kind: 'removeReadout', id })
export const inspector = (id: string, ...parts: Part<InspectorPart>[]): Inspector => ({
  kind: 'inspector',
  version: 1,
  id,
  parts: parts.flat(),
})
export const inspectorResult = (id: string, ...parts: ResultPart<InspectorPart>[]) =>
  withParts<InspectorPart, Inspector>(parts, (items) => inspectorSchema.parse(inspector(id, items)))
