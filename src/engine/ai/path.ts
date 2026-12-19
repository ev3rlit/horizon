/** Dense vertex indices are private. The application may use sparse 32-bit
 * waypoint IDs. Earlier discoveries win equal-cost ties, including zero cycles. */
type Candidate = { index: number; cost: number; order: number }
const earlier = (a: Candidate, b: Candidate) =>
  a.cost < b.cost || (a.cost === b.cost && a.order < b.order)
class Frontier {
  private readonly heap: Candidate[] = []
  private order = 0
  push(index: number, cost: number) {
    const entry = { index, cost, order: this.order++ }
    let i = this.heap.length
    while (i) {
      const parent = (i - 1) >>> 1
      if (earlier(this.heap[parent], entry)) break
      this.heap[i] = this.heap[parent]
      i = parent
    }
    this.heap[i] = entry
  }
  take() {
    const top = this.heap[0],
      last = this.heap.pop()
    if (last && this.heap.length) {
      let i = 0
      while (i * 2 + 1 < this.heap.length) {
        let child = i * 2 + 1
        if (child + 1 < this.heap.length && earlier(this.heap[child + 1], this.heap[child])) child++
        if (earlier(last, this.heap[child])) break
        this.heap[i] = this.heap[child]
        i = child
      }
      this.heap[i] = last
    }
    return top
  }
}

export type Topology = {
  from: Uint32Array
  to: Uint32Array
  outgoing: number[][]
}
export function shortestPath(graph: Topology, weights: Float64Array, start: number, goal: number) {
  const { from, to, outgoing } = graph
  const best = new Float64Array(outgoing.length).fill(Infinity)
  const previous = new Int32Array(outgoing.length).fill(-1)
  const queue = new Frontier()
  best[start] = 0
  queue.push(start, 0)
  for (let node = queue.take(); node; node = queue.take()) {
    if (node.cost !== best[node.index]) continue
    if (node.index === goal) {
      const passages: number[] = []
      for (let i = goal; i !== start; i = from[previous[i]]) passages.push(previous[i])
      return { passages: passages.reverse(), cost: node.cost }
    }
    for (const edge of outgoing[node.index]) {
      if (weights[edge] === Infinity) continue
      const target = to[edge],
        cost = node.cost + weights[edge]
      if (!Number.isFinite(cost)) return { overflow: edge }
      if (cost >= best[target]) continue
      best[target] = cost
      previous[target] = edge
      queue.push(target, cost)
    }
  }
}
