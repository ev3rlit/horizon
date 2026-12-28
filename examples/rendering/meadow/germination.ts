import { farSurface } from '@everlight/rendering/features'
import { extent, type Land } from './land'
import { toSurvey } from './watershed'
import { area, batch } from './ribbons'

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
const fraction = (x: number) => x - Math.floor(x)

// Both tests bound the actual decision for *all* noise values in [0, 1].
// A wrapped product is retained on either side of the floating point cut.
// The shader still decides whether this is a flower, undergrowth or empty.
export function potential(a: number, b: number, light: number, dry: number, cover: number) {
  const young = fraction(a * 21.157)
  const vitality = fraction(b * 342.51)
  const wet = (1 - smoothstep(0.13, 0.43, dry - 0.14)) * (0.26 + 0.74 * light)
  return (
    vitality > 0.9999 ||
    young > 0.9999 ||
    vitality <= wet * 0.78 + 0.0061 ||
    young <= 0.51 * smoothstep(0.095, 0.76, cover) + 0.0001
  )
}

export function seedbed(land: Land, step: number) {
  const survey = new Float16Array(land.data.buffer, land.data.byteOffset, land.data.length)
  const reliable = survey.length === extent * extent * 4
  const index = (i: number, j: number) =>
    (((i + extent / 2) & (extent - 1)) + ((j + extent / 2) & (extent - 1)) * extent) * 4
  const tile = new Map<string, Float32Array>()

  function sow(i: number, j: number) {
    const key = i + ',' + j
    const prior = tile.get(key)
    if (prior) return prior
    const batchRoots: number[] = []
    for (let k = 0; k < area; k++) {
      const x = i + (k % batch),
        z = j + Math.floor(k / batch)
      const a = farSurface.white(x, z, 419),
        b = farSurface.white(x, z, 1897)
      const p = (x + a) * step,
        q = (z + b) * step
      // Outside the validated filter footprint keep the whole candidate.
      if (reliable && Math.max(Math.abs(p), Math.abs(q)) < 32768) {
        const chart = toSurvey(p, q)
        const x0 = Math.floor(chart.u),
          z0 = Math.floor(chart.v),
          u = chart.u - x0,
          v = chart.v - z0
        const aa = index(x0, z0),
          ab = index(x0 + 1, z0),
          ba = index(x0, z0 + 1),
          bb = index(x0 + 1, z0 + 1)
        const sample = (c: number) =>
          (survey[aa + c] * (1 - u) + survey[ab + c] * u) * (1 - v) +
          (survey[ba + c] * (1 - u) + survey[bb + c] * u) * v
        // Survey channels are in [0,1]. Include filtering, coordinate and
        // half precision error in both directions, even at wrapped borders.
        const margin = 0.036
        if (!potential(a, b, sample(1) + margin, sample(2) - margin, sample(3) + margin)) continue
      }
      batchRoots.push(x, z, a, b)
    }
    const rows = new Float32Array(batchRoots)
    if (tile.size >= 256) tile.delete(tile.keys().next().value!)
    tile.set(key, rows)
    return rows
  }

  return (cells: Float32Array, casters: number) => {
    const groups: Float32Array[] = []
    let count = 0,
      cast = 0
    for (let i = 0; i < cells.length; i += 4) {
      const roots = sow(cells[i], cells[i + 1])
      groups.push(roots)
      count += roots.length
      if (i * area < 4 * casters) cast += roots.length / 4
    }
    const data = new Float32Array(count)
    let start = 0
    for (const g of groups) {
      data.set(g, start)
      start += g.length
    }
    return { data, cast }
  }
}
