/**
 * Load and unload map chunks as the player moves, each with its own game state.
 * @module
 */
import { checkGameTree } from '../composition/game-tree.js'
import { freeze } from '../declarations.js'
import { compileGame } from '../composition/game-compiler.js'
import type { CompileOptions } from '../composition/algebra.js'
import type { SaveStore } from '../persistence/store.js'
import { asIssue, attempt, EngineFault, issue } from '../result.js'
import { streamingSchema } from './schema.js'
import { session, type Cell, type StreamOptions } from './session.js'
import { bindBodies, contacts } from './contacts.js'
import { inspectCells } from './inspection.js'
export type { StreamSummary } from './inspection.js'
export type { StreamHit } from './contacts.js'
export * from './schema.js'
export type { ChunkView, StreamEvent, StreamOptions, Transition, StreamSession } from './session.js'

/** Link inline games here. External declarations only consume runtime memory
 * while selected. Every cell has a separate ECS namespace and a local clock. */
export function compileStreaming(source: unknown, options: CompileOptions = {}) {
  checkGameTree(source)
  const ir = freeze(streamingSchema.parse(source))
  const { size, radius } = ir.grid
  const rows = new Map<number, Map<number, Cell>>()
  const cells: Cell[] = []
  const ids = new Set<string>()
  for (const [index, chunk] of ir.chunks.entries()) {
    if (ids.has(chunk.id))
      throw new EngineFault(
        issue('stream.duplicate', {
          phase: 'compile',
          path: ['chunks', index, 'id'],
          context: { chunk: chunk.id },
        }),
      )
    ids.add(chunk.id)
    const row = rows.get(chunk.z) ?? new Map<number, Cell>()
    if (row.has(chunk.x))
      throw new EngineFault(
        issue('stream.occupied', {
          phase: 'compile',
          path: ['chunks', index],
          context: { x: chunk.x, z: chunk.z },
        }),
      )
    const cell: Cell = { index, chunk, size }
    if (!('kind' in chunk.source)) {
      try {
        cell.plan = compileGame(chunk.source, options)
      } catch (error) {
        const cause = asIssue(error, 'compile', 'stream.game')
        throw new EngineFault({
          ...cause,
          path: ['chunks', index, 'source', ...cause.path],
          context: { ...cause.context, chunk: chunk.id },
        })
      }
    }
    if (cell.plan) {
      try {
        bindBodies(chunk, size, cell.plan)
      } catch (error) {
        const cause = asIssue(error, 'compile', 'stream.body')
        throw new EngineFault({ ...cause, path: ['chunks', index, ...cause.path] })
      }
    }
    row.set(chunk.x, cell)
    cells.push(cell)
    rows.set(chunk.z, row)
  }
  const collide = contacts(ir)
  function select(xMeters: number, zMeters: number) {
    const x = Math.floor(xMeters / size),
      z = Math.floor(zMeters / size)
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z))
      throw new EngineFault(issue('stream.position', { kind: 'rejection' }))
    const cells: Cell[] = []
    for (let dz = -radius; dz <= radius; dz++) {
      const row = rows.get(z + dz)
      if (!row) continue
      for (let dx = -radius; dx <= radius; dx++) {
        const cell = row.get(x + dx)
        if (cell) cells.push(cell)
      }
    }
    return cells.sort((a, b) => a.index - b.index)
  }
  return Object.freeze({
    ir,
    inspect: (through?: number) => inspectCells(cells, through),
    select: (xMeters: number, zMeters: number) =>
      attempt(() => select(xMeters, zMeters).map((c) => c.chunk.id)),
    open: (store: SaveStore, settings: StreamOptions = {}) =>
      session(ir.id, select, store, settings, options, collide),
  })
}
export const compileStreamingResult = (source: unknown, options?: CompileOptions) =>
  attempt(() => compileStreaming(source, options), 'compile', 'stream.invalid')
