import type { DepthPoint } from './masks'
import { eyeZ, route } from './route'

/** Reconstruct both the moving host input and the independent GPU checks. */
const first = route.warm + route.still
const after = first + route.moving
export function checkWindow(frame: { seq: number; center: number; revision: number; patches: number }) {
  const { seq, center, revision, patches } = frame
  const expected = seq < first ? 1 : Math.min(seq + 1, after)
  if (revision !== expected || center !== Math.floor(eyeZ(seq) * 4) / 4 || !(patches > 0))
    throw Error('Unexpected terrain window at ' + seq)
}

/** Keep different surface populations separate. In particular a level bed cannot
 * mask the disappearance of the raised detail at the edge of the moving window. */
export function visibility() {
  const bucket = () => ({ count: 0, maxRelative: 0, maxHeightMm: 0 })
  const surfaces = { mesh: bucket(), sphere: bucket(), bed: bucket(), raised: bucket() }
  const detail = [0, 0, 0]
  function frame(seq: number, points: DepthPoint[], layers: readonly number[]) {
    if (layers.length !== points.length) throw Error('Depth count differs')
    let seen = false
    for (const [i, [, id, ref, slope]] of points.entries()) {
      const family =
        id === 'bed' || id === 'raised'
          ? id
          : /^(post|block)\d+$/.test(id)
            ? 'mesh'
            : /^sphere\d+$/.test(id)
              ? 'sphere'
              : null
      if (!family) throw Error('Unknown depth source ' + id)
      const x = surfaces[family],
        depth = layers[i]
      if (!(depth > 0 && Number.isFinite(depth))) throw Error('Invalid reversed depth')
      x.maxRelative = Math.max(x.maxRelative, Math.abs(depth / ref - 1))
      x.count++
      if (family === 'raised') seen = true
      if (family === 'bed' || family === 'raised') {
        const y = route.eye - (slope * route.near) / depth
        x.maxHeightMm = Math.max(x.maxHeightMm, 1000 * Math.abs(y - (family === 'raised' ? 1 / 16 : 0)))
      }
    }
    if (seen) detail[seq < first ? 0 : seq < after ? 1 : 2]++
  }
  return { surfaces, detail, frame }
}
