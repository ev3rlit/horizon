/** Integrate a prepared directional response over the same ordered panel IDs.
 * No centre-quadrature approximation is made for walls. */
import { mergeDraws, type Selected } from '../tracing/reservoir'

type Node = {
  from: number
  to: number
  energy: number
  lower: number
  upper: number
  children?: readonly [Node, Node]
}
/** Conservative binary cut. Inside a node each nonnegative source sees a
 * response between lower and upper. Subdivision partitions the error budget. */
export function angularCut(values: readonly number[], weights: readonly number[]) {
  function build(from: number, to: number): Node {
    if (to === from + 1)
      return { from, to, energy: values[from], lower: weights[from], upper: weights[from] }
    const mid = from + Math.floor((to - from) / 2)
    const a = build(from, mid),
      b = build(mid, to)
    return {
      from,
      to,
      energy: a.energy + b.energy,
      lower: Math.min(a.lower, b.lower),
      upper: Math.max(a.upper, b.upper),
      children: [a, b],
    }
  }
  const root = build(0, values.length)
  return (max: number) => {
    let value = 0,
      bound = 0,
      visited = 0,
      individual = 0
    function integrate(node: Node, budget: number) {
      visited++
      const { lower, upper, energy, children } = node
      const delta = (upper - lower) * 0.5
      const error = delta * energy
      if (children && error > budget) {
        integrate(children[0], budget / 2)
        integrate(children[1], budget / 2)
      } else {
        if (!children) individual++
        value += energy * (lower + delta)
        bound += error
      }
    }
    integrate(root, max)
    return { value, bound, visited, individual }
  }
}

/** Same-snapshot scalar RIS. A new angular response always gets a new history.
 * Keep a uniform tail so every panel, including small dark ones, has support. */
export function bandDraws(
  values: readonly number[],
  weights: readonly number[],
  areas: readonly number[],
) {
  const count = values.length
  let total = 0
  const cdf = values.map((x, i) => (total += x * areas[i]))
  if (!Number.isFinite(total)) throw RangeError('Invalid source energy')
  for (let i = 0; i < count; i++)
    cdf[i] = total === 0 ? (i + 1) / count : 0.95 * (cdf[i] / total) + 0.05 * ((i + 1) / count)
  cdf[count - 1] = 1
  function draw(address: number) {
    const proposal = cdf[address] - (cdf[address - 1] ?? 0)
    return { address, proposal, estimate: (values[address] * weights[address]) / proposal }
  }
  let previous: Selected | undefined
  return (u: number, v: number, reuse: boolean) => {
    if (!(u >= 0 && u < 1 && v >= 0 && v < 1)) throw RangeError('Invalid random coordinate')
    let lo = 0,
      hi = count - 1
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (u < cdf[mid]) hi = mid
      else lo = mid + 1
    }
    const history = reuse ? previous : undefined
    const sample = mergeDraws(
      draw(lo),
      history,
      history && history.sum > 0 ? draw(history.address) : undefined,
      v,
    )
    if (!sample?.record.count) throw RangeError('Unsupported sampling density')
    if (reuse) previous = sample.record
    return { value: sample.record.sum / sample.record.count, count: sample.record.count }
  }
}
