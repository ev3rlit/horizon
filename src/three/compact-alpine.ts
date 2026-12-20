// These are prefiltered assets, not CSS limits or post-process downsampling.
// Explicit URLs let the desktop build keep the unused full maps on disk.
import slabs from '../../assets/alpine/compact/lava.jpg?url'
import stone from '../../assets/alpine/compact/stone.jpg?url'
import moss from '../../assets/alpine/compact/lichen.jpg?url'
import shingle from '../../assets/alpine/compact/shingle.jpg?url'
import scan from '../../assets/alpine/compact/crag-relief.jpg?url'
import patina from '../../assets/alpine/compact/crag-patina.jpg?url'
import hummocks from '../../assets/alpine/compact/hummocks.png?url'
import heath from '../../assets/alpine/compact/heath.png?url'
import buds from '../../assets/alpine/compact/moss.jpg?url'
import shoots from '../../assets/alpine/compact/shoots.jpg?url'
import albedo from '../../assets/alpine/compact/gravel-diff.jpg?url'
import normal from '../../assets/alpine/compact/gravel-nor_gl.jpg?url'
import surface from '../../assets/alpine/compact/gravel-surface.png?url'

const slices = import.meta.glob<string>('../../assets/alpine/compact/bank-*.jpg', {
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
      (plane) => slices[`../../assets/alpine/compact/bank-${plane}-${row}.jpg`],
    ),
  ),
}
