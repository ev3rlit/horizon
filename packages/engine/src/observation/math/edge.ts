import { validate, weightAt, type Grid } from './grid.js'

/** Signed response to the strongest fraction of first differences in a registered guide.
 * No row wrap. The stable row-major tie break matches the reference diagnostic. Expose
 * both ties and zero gradients so a sparse edge population cannot masquerade as full support. */
export function edgeResponse(guide: Grid, signal: Grid, axis: 0 | 1, fraction = 0.1) {
  const n = validate(guide)
  validate(signal)
  if ((axis !== 0 && axis !== 1) || !(fraction > 0 && fraction <= 1)) throw RangeError('edge.selection')
  if (
    guide.width !== signal.width ||
    guide.height !== signal.height ||
    [0, 1].some((i) => (guide.spacing?.[i] ?? 1) !== (signal.spacing?.[i] ?? 1))
  )
    throw RangeError('edge.grid')
  const stride = axis === 0 ? 1 : guide.width
  const g = guide.values,
    s = signal.values
  const indices: number[] = []
  const magnitude = (i: number) => Math.abs(g[i + stride] - g[i])
  for (let i = 0; i < n; i++) {
    if (!weightAt(guide, i) || !weightAt(signal, i))
      return { state: 'need', reason: 'incompleteCoverage' } as const
    if (weightAt(guide, i) !== weightAt(guide, 0) || weightAt(signal, i) !== weightAt(signal, 0))
      return { state: 'need', reason: 'uniformWeight' } as const
    if (i + stride < n && (axis === 1 || i % guide.width !== guide.width - 1)) indices.push(i)
  }
  const count = Math.floor(indices.length * fraction)
  if (!count) return { state: 'need', reason: 'neighbors' } as const
  indices.sort((a, b) => magnitude(b) - magnitude(a))
  const cut = magnitude(indices[count - 1])
  const tied = count < indices.length && magnitude(indices[count]) === cut
  let nonzero = 0,
    sum = 0
  for (let k = 0; k < count; k++) {
    const i = indices[k],
      sign = Math.sign(g[i + stride] - g[i])
    if (sign) nonzero++
    sum += sign * (s[i + stride] - s[i])
  }
  if (!nonzero) return { state: 'need', reason: 'flatGuide' } as const
  if (!Number.isFinite(sum) || !Number.isFinite(cut))
    return { state: 'need', reason: 'nonfinite' } as const
  return { state: 'ok', value: sum / count, nonzero, count, cut, tied } as const
}
