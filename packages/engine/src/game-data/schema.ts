import * as z from 'zod'

const name = z.string().min(1).max(256)
const fields = z.array(name).min(1)
const rowId = z.int().nonnegative()
const index = z.strictObject({
  name,
  fields,
  each: z.boolean().optional(),
  unique: z.boolean().optional(),
})
const table = z.strictObject({
  rows: z.array(rowId),
  key: fields,
  indexes: z.array(index),
})
const link = z.strictObject({
  from: rowId,
  path: z.array(z.string()).max(64).optional(),
  property: name,
  kind: z.enum(['ManyToOne', 'OneToMany', 'ManyToMany']),
  target: name,
  to: z.array(rowId),
})
export const bundleSchema = z.strictObject({
  format: z.literal('everlight.game-data/1'),
  schemaVersion: z.int().positive(),
  rows: z.array(z.record(z.string(), z.json())),
  collections: z.record(name, table),
  links: z.array(link),
})
export type Bundle = z.infer<typeof bundleSchema>
export type Row = Readonly<Record<string, unknown>>

const keyPart = z.union([z.string(), z.number(), z.boolean()])
const key = z.array(keyPart).min(1).readonly()
export type KeyPart = z.infer<typeof keyPart>
const select = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('all'), collection: name }),
    z.strictObject({ kind: z.literal('key'), collection: name, key }),
    z.strictObject({ kind: z.literal('index'), collection: name, index: name, key }),
  ])
  .readonly()

/** Only data crosses the authoring boundary. Indexing and traversal stay in the SDK. */
export const querySchema = z
  .strictObject({
    select,
    follow: z.array(name).max(64).readonly(),
  })
  .readonly()
export type Query = z.infer<typeof querySchema>

export const rows = (collection: string): Query =>
  querySchema.parse({ select: { kind: 'all', collection }, follow: [] })
export const byKey = (collection: string, ...key: KeyPart[]): Query =>
  querySchema.parse({ select: { kind: 'key', collection, key }, follow: [] })
export const byIndex = (collection: string, index: string, ...key: KeyPart[]): Query =>
  querySchema.parse({ select: { kind: 'index', collection, index, key }, follow: [] })
export const follow = (source: Query, ...properties: string[]): Query =>
  querySchema.parse({ select: source.select, follow: [...source.follow, ...properties] })
