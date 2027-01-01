import { fail } from '../ir/fault'
import { vec } from './domains/codec'
import type { Grid } from './voxel'

export function count({ origin, size, cellM }: Grid) {
  vec(origin)
  vec(size)
  const n = size[0] * size[1] * size[2]
  if (!(
    Number.isFinite(cellM) &&
    cellM > 0 &&
    Number.isSafeInteger(n) &&
    size.every(
      (v, i) =>
        Number.isSafeInteger(v) &&
        v > 0 &&
        Number.isFinite(origin[i] + v * cellM) &&
        origin[i] + cellM > origin[i],
    )
  ))
    fail('voxelGrid', [], 'Invalid block dimensions, origin or resolution.')
  return n
}
