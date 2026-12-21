import { z } from 'zod'
import { checkGameTree } from '../composition/game-tree.js'
import { freeze } from '../declarations.js'
import { sphereSchema, type Body } from '../domains/schema.js'
import type { Part } from '../composition/dsl.js'
import { gameSchema, id } from '../composition/schema.js'
import { meterSchema, type Meters } from '../units/meters.js'
export { meters, type Meters } from '../units/meters.js'

const gridSchema = z.strictObject({
  kind: z.literal('grid'),
  size: meterSchema,
  radius: z.int().min(0).max(8),
})
const assetSchema = z.strictObject({ kind: z.literal('asset'), id })
const chunkSchema = z.strictObject({
  kind: z.literal('chunk'),
  id,
  x: z.int32(),
  z: z.int32(),
  source: z.union([gameSchema, assetSchema]),
  bodies: z.array(sphereSchema).min(1).max(8192).optional(),
})
export const streamingSchema = z.strictObject({
  kind: z.literal('streaming'),
  version: z.literal(1),
  id,
  grid: gridSchema,
  chunks: z.array(chunkSchema).min(1).max(16384),
})
export type Streaming = z.infer<typeof streamingSchema>
export type Chunk = z.infer<typeof chunkSchema>
export type Grid = z.infer<typeof gridSchema>

/** Size is measured in metres. Radius counts neighbouring cells in each axis. */
export const grid = (size: Meters, radius = 0): Grid => ({ kind: 'grid', size, radius })
export const asset = (id: string): z.infer<typeof assetSchema> => ({ kind: 'asset', id })
export function chunk(
  id: string,
  x: number,
  z: number,
  source: Chunk['source'],
  ...parts: Part<Body>[]
): Chunk {
  const bodies = parts.flat()
  return { kind: 'chunk', id, x, z, source, ...(bodies.length && { bodies }) }
}
export function streaming(id: string, grid: Grid, ...parts: Part<Chunk>[]): Streaming {
  const ir = { kind: 'streaming', version: 1, id, grid, chunks: parts.flat() }
  checkGameTree(ir)
  return freeze(streamingSchema.parse(ir))
}
