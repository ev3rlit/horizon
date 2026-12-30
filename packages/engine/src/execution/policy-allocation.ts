import { EngineFault, issue, type SourcePath } from '../result.js'

type Width = 'fixed' | 'parallel' | 'available' | 'adaptive' | 'algorithm' | 'serial'
export type Quota = {
  mode: Width
  count?: number
  limit: number
  path: readonly object[]
  cost: readonly number[]
  // Only strict jobs need diagnostics. Never expose the identity keys in path.
  origin?: { reason: string; path: SourcePath; scopes: ReadonlyMap<object, SourcePath> }
}
export type Budget = { slots: number; bytes: number; scopes: ReadonlyMap<object, number> }

// One private copy per pass. A candidate must fit every shared ancestor as
// well as the root. The eligible widths are contiguous with monotone costs.
export function allocate(budget: Budget, work: readonly Quota[], ceiling?: readonly number[]) {
  const free = new Map(budget.scopes)
  let { slots, bytes } = budget
  const result = work.map(() => 0)
  function add(i: number, n: number) {
    const item = work[i]
    const before = result[i],
      after = before + n
    if (
      after > item.limit ||
      (ceiling && after > ceiling[i]) ||
      n > slots ||
      item.path.some((k) => free.get(k)! < n)
    )
      return false
    const charge = item.cost[after] - item.cost[before]
    if (charge > bytes) return false
    bytes -= charge
    slots -= n
    result[i] = after
    for (const k of item.path) free.set(k, free.get(k)! - n)
    return true
  }
  work.forEach(({ mode, count, limit, origin, path, cost }, i) => {
    const hard = mode === 'fixed' ? count! : mode === 'parallel' ? 2 : 0
    if (hard && !add(i, hard)) {
      // add() never debits a failed request. Attribute the remaining width
      // to the tightest constraint, including earlier jobs in this group.
      let available = limit
      let reason = origin?.reason ?? 'limit'
      let sourcePath = origin?.path ?? ['limit']
      function restrict(width: number, cause: string, source: SourcePath) {
        if (width >= available) return
        available = width
        reason = cause
        sourcePath = source
      }
      if (ceiling) restrict(ceiling[i], 'ceiling', ['maximum'])
      restrict(slots, 'slots', ['root', 'slots'])
      path.forEach((k) => restrict(free.get(k)!, 'scope', origin?.scopes.get(k) ?? ['root', 'slots']))
      let affordable = available
      while (affordable && cost[affordable] > bytes) affordable--
      restrict(affordable, 'bytes', ['root', 'bytes'])
      throw new EngineFault(
        issue('policy.capacity', {
          kind: 'rejection',
          path: ['requests', i],
          context: { required: hard, limit, slots, bytes, available, reason, sourcePath },
        }),
      )
    }
  })
  work.forEach(({ mode }, i) => {
    if (mode === 'algorithm') add(i, 1)
    else if (mode === 'adaptive' || mode === 'available') add(i, 2)
  })
  const order = work.flatMap((item, i) => (result[i] && item.mode !== 'fixed' ? [i] : []))
  while (slots && order.sort((i, j) => result[i] - result[j] || i - j).some((i) => add(i, 1))) {
    /* consume one slot */
  }
  return result
}

export function placement(
  weights: readonly number[],
  width: number,
  balanced: boolean,
): readonly number[] {
  if (!width) return Object.freeze([])
  if (!balanced) return Object.freeze(weights.map((_, i) => i % width))
  const loads: number[] = Array(width).fill(0)
  const map: number[] = []
  const indices = weights.map((_, i) => i).sort((i, j) => weights[j] - weights[i] || i - j)
  for (const i of indices) {
    let lane = 0
    for (let j = 1; j < width; j++) if (loads[j] < loads[lane]) lane = j
    loads[lane] += weights[i]
    map[i] = lane
  }
  return Object.freeze(map)
}
