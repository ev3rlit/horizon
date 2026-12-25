export class DependencyCycle extends Error {
  constructor(readonly cycle: string[]) {
    super('순환 의존성 · ' + cycle.join(' → '))
  }
}

/** Stable topological order. Both geometry jobs and reactive values use this
 * planner. Independent nodes retain declaration order in each ready set. */
export function executionOrder<K extends string>(nodes: ReadonlyMap<K, readonly K[]>): K[] {
  const pending = new Map<K, number>()
  const users = new Map<K, K[]>()
  const ready: K[] = []
  for (const [id, inputs] of nodes) {
    const dependencies = new Set(inputs)
    pending.set(id, dependencies.size)
    if (!dependencies.size) ready.push(id)
    for (const input of dependencies) {
      if (!nodes.has(input)) throw new Error(`${id} → ${input} · 알 수 없는 의존성입니다.`)
      const list = users.get(input) ?? []
      list.push(id)
      users.set(input, list)
    }
  }
  for (const input of ready) {
    for (const id of users.get(input) ?? []) {
      const count = pending.get(id)! - 1
      pending.set(id, count)
      if (!count) ready.push(id)
    }
  }
  if (ready.length !== nodes.size) {
    const path = new Map<K, number>()
    let id = [...pending].find(([, n]) => n > 0)![0]
    while (!path.has(id)) {
      path.set(id, path.size)
      id = nodes.get(id)!.find((other) => pending.get(other)! > 0)!
    }
    const cycle = [...path.keys()].slice(path.get(id)).concat(id)
    throw new DependencyCycle(cycle)
  }
  return ready
}
