import { walkData } from '../declarations.js'
import type { SourcePath } from '../result.js'
import type { Game } from './schema.js'

/** The number of rows is data, not a limit on a game. Keep a finite bound
 * on expansion (systems x matches, joins and reactive cascades) per row,
 * with the original fixed allowance for small and sparse programs. */
export function gameWorkBudget(game: Game) {
  return Math.max(250_000, game.entities.length * 128)
}

export function gameTable(path: Readonly<SourcePath>) {
  return (
    path.at(-1) === 'entities' &&
    (path.length === 1 ||
      (path.length === 2 && (path[0] === 'game' || path[0] === 'value')) ||
      (path.length === 4 &&
        path[0] === 'chunks' &&
        typeof path[1] === 'number' &&
        path[2] === 'source') ||
      (path.length === 3 && path[0] === 'simulation' && path[1] === 'game'))
  )
}

// Fragment groups accept a flat list, a list of groups, and an outer
// Result envelope. A nested array inside an effect never becomes a table.
export function gamePartsTable(path: Readonly<SourcePath>) {
  let i = path[0] === 'parts' ? 1 : 0
  if (typeof path[i] === 'number') i++
  if (typeof path[i] === 'number') i++
  if (path[i] === 'value') {
    i++
    if (typeof path[i] === 'number') i++
  }
  return i === path.length || gameTable(path.slice(i))
}

export function checkGameParts(input: unknown) {
  walkData(input, { table: gamePartsTable })
}

export function checkGameTree(input: unknown) {
  walkData(input, { table: gameTable })
}

const columns = new Set(['generations', 'base', 'births', 'causes', 'data', 'streams', 'timers'])
/** Validate rows before a schema can allocate from an untrusted length.
 * The linker checks each column's cardinality against the real layout. */
export function checkSnapshotTree(
  input: unknown,
  document: 'snapshot' | 'save' | 'room' | 'conversion' = 'snapshot',
) {
  const room = document === 'room'
  const wrapper = document === 'snapshot' ? undefined : document === 'conversion' ? 'value' : 'snapshot'
  const start = wrapper ? 1 : 0
  walkData(input, {
    nodes: room ? 7_000_000 : 4_000_000 + 16 * start,
    depth: room ? 82 : 80 + start,
    table(path) {
      if (wrapper && path[0] !== wrapper) return false
      return (
        (path.length === start + 1 && columns.has(String(path[start]))) ||
        (path.length === start + 2 && path[start] === 'game' && path[start + 1] === 'entities')
      )
    },
  })
}
