import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { id } from '../composition/schema.js'
import { snapshotSchema } from '../composition/snapshot.js'
import type { Part } from '../composition/dsl.js'
import { errorCode } from '../result.js'

const generation = z.uint32().positive()
const migration = z.strictObject({ kind: z.literal('migrate'), from: generation, operation: errorCode })
export const persistenceSchema = z.strictObject({
  kind: z.literal('persistence'),
  version: z.literal(1),
  id: errorCode,
  gameVersion: generation,
  policies: z.array(migration).max(128),
})
export type Persistence = z.infer<typeof persistenceSchema>
export type SavePolicy = Persistence['policies'][number]
export const migrate = (from: number, operation: string): SavePolicy => ({
  kind: 'migrate',
  from,
  operation,
})
export function persistence(
  id: string,
  gameVersion: number,
  ...policies: Part<SavePolicy>[]
): Persistence {
  const doc = { kind: 'persistence', version: 1, id, gameVersion, policies: policies.flat() }
  checkTree(doc)
  return freeze(persistenceSchema.parse(doc))
}

export const saveSchema = z.strictObject({
  kind: z.literal('everlight.save'),
  version: z.literal(1),
  id: errorCode,
  slot: id,
  gameVersion: generation,
  revision: z.int().positive(),
  snapshot: snapshotSchema,
})
export type Save = z.infer<typeof saveSchema>
export function readSave(doc: unknown): Save {
  checkTree(doc, 4_000_016, 81)
  const saved = saveSchema.parse(doc)
  checkTree(saved.snapshot.game)
  return freeze(saved)
}
