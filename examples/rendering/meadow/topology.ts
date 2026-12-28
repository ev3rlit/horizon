import { sectionSize } from './boughs'
import { perClump, tillerIntervals } from './tillers'
import { shoots } from './canopy'
import { shootTopology } from './shoots'

// Preserve the two triangles and the diagonal of each original cell. The
// vertices along a bark seam intentionally keep their distinct texture UV.
export function gridIndices(width: number, height: number, copies = 1, base = 0) {
  const row = width + 1
  const indices = new Uint32Array(6 * width * height * copies)
  let k = 0
  for (let i = 0; i < copies; i++) {
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const a = base + y * row + x
        indices[k++] = a
        indices[k++] = a + 1
        indices[k++] = a + row
        indices[k++] = a + 1
        indices[k++] = a + row + 1
        indices[k++] = a + row
      }
    base += row * (height + 1)
  }
  return indices
}
function tubes() {
  const trunks = gridIndices(12, 1, 64)
  const branches = gridIndices(5, 1, 320, 64 * 26)
  const indices = new Uint32Array(trunks.length + branches.length)
  indices.set(trunks)
  indices.set(branches, trunks.length)
  return indices
}

export const topology = {
  jointIndices: gridIndices(6, 1, sectionSize),
  tillerIndices: gridIndices(1, tillerIntervals, perClump),
  reliefIndices: gridIndices(384, 384),
  shadowIndices: gridIndices(72, 72),
  trunksIndices: tubes(),
  leafageIndices: gridIndices(1, 1, shoots),
  shootIndices: shootTopology,
  forbsIndices: gridIndices(1, 1, 50),
}
