import { z } from 'zod'
import { checkGameTree, checkSnapshotTree } from '../composition/game-tree.js'
import { checkTree, freeze } from '../declarations.js'
import { id, referenceSchema, type Ref } from '../composition/schema.js'
import { snapshotSchema } from '../composition/snapshot.js'
import type { Part } from '../composition/dsl.js'
import { errorCode } from '../result.js'

const generation = z.uint32().positive()
const migration = z.strictObject({ kind: z.literal('migrate'), from: generation, operation: errorCode })
const trigger = z.strictObject({
  kind: z.literal('saveOnChange'),
  refs: z
    .array(referenceSchema.required({ entity: true }))
    .min(1)
    .max(128),
})
export const persistenceSchema = z.strictObject({
  kind: z.literal('persistence'),
  version: z.literal(1),
  id: errorCode,
  gameVersion: generation,
  policies: z.array(z.discriminatedUnion('kind', [migration, trigger])).max(128),
})
export type Persistence = z.infer<typeof persistenceSchema>
export type SavePolicy = Persistence['policies'][number]
export const saveOnChange = (...refs: Part<Ref>[]): SavePolicy =>
  trigger.parse({ kind: 'saveOnChange', refs: refs.flat() })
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
  checkSnapshotTree(doc, 'save')
  const saved = saveSchema.parse(doc)
  checkGameTree(saved.snapshot.game)
  return freeze(saved)
}
