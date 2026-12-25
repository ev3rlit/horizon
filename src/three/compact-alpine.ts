// These are prefiltered assets, not CSS limits or post-process downsampling.
// Explicit URLs let the desktop build keep the unused full maps on disk.
import slabs from '../../examples/studio/assets/alpine/compact/lava.jpg?url'
import stone from '../../examples/studio/assets/alpine/compact/stone.jpg?url'
import moss from '../../examples/studio/assets/alpine/compact/lichen.jpg?url'
import shingle from '../../examples/studio/assets/alpine/compact/shingle.jpg?url'
import scan from '../../examples/studio/assets/alpine/compact/crag-relief.jpg?url'
import patina from '../../examples/studio/assets/alpine/compact/crag-patina.jpg?url'
import hummocks from '../../examples/studio/assets/alpine/compact/hummocks.png?url'
import heath from '../../examples/studio/assets/alpine/compact/heath.png?url'
import buds from '../../examples/studio/assets/alpine/compact/moss.jpg?url'
import shoots from '../../examples/studio/assets/alpine/compact/shoots.jpg?url'
import albedo from '../../examples/studio/assets/alpine/compact/gravel-diff.jpg?url'
import normal from '../../examples/studio/assets/alpine/compact/gravel-nor_gl.jpg?url'
import surface from '../../examples/studio/assets/alpine/compact/gravel-surface.png?url'

const slices = import.meta.glob<string>('../../examples/studio/assets/alpine/compact/bank-*.jpg', {
  query: '?url',
  eager: true,
  import: 'default',
})

export const compact = {
  slabs,
  land: { stone, moss, shingle, scan, patina },
  turf: { hummocks, heath, moss: buds, shoots },
  gravel: { albedo, normal, surface },
  bank: Array.from({ length: 4 }, (_, row) =>
    ['color', 'normal', 'properties'].map(
      (plane) => slices[`../../examples/studio/assets/alpine/compact/bank-${plane}-${row}.jpg`],
    ),
  ),
}
