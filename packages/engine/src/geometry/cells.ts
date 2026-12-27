import { cross, dot, reject, sub, vector, type Vectors } from './affine.js'
export type Cell = readonly [number, number, number, number]
/** Signed tetrahedron in a right handed frame. Inversions are not repaired by reordering. */
export function cellVolume(cell: Cell, positions: Vectors): number {
  if (
    cell.length !== 4 ||
    new Set(cell).size !== 4 ||
    cell.some((i) => !Number.isInteger(i) || i < 0 || i >= positions.length)
  )
    reject('geometry.cell')
  const [a, b, c, d] = cell.map((i) => vector(positions[i]))
  const volume = dot(cross(sub(b, a), sub(c, a)), sub(d, a)) / 6
  if (!Number.isFinite(volume) || volume <= 0) reject('geometry.invertedCell')
  return volume
}
