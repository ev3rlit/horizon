import { checkTree, freeze, sameData } from '../declarations.js'
import { err, issue, ok, type Result } from '../result.js'
import type { Binding, Part, Run, Report } from './types.js'

type Accumulated<V> = Readonly<{ revision: number; value: V }>
/** Carry the last accepted value across batches of a pure calculation. */
export function bindFold<T extends Part, V>(
  initial: V,
  reduce: (value: V, items: readonly T[]) => Result<V>,
): Binding<T, Accumulated<V>, Accumulated<V>> {
  checkTree(initial)
  const prepared = new WeakSet<Accumulated<V>>()
  let current = freeze({ revision: 0, value: structuredClone(initial) })
  return {
    read: () => current,
    async prepare(base, batch) {
      if (base !== current) return err(issue('progressive.stale'))
      if (batch.revisions.length) return err(issue('progressive.boundary'))
      const result = reduce(
        base.value,
        batch.initial.map((e) => e.item),
      )
      if (!result.ok) return result
      checkTree(result.value)
      const token = freeze({ revision: base.revision, value: structuredClone(result.value) })
      prepared.add(token)
      return ok(token)
    },
    commit(token) {
      if (!prepared.delete(token)) return err(issue('progressive.stale'))
      const { revision, value } = token
      if (revision !== current.revision) return err(issue('progressive.stale'))
      const changed = !sameData(value, current.value)
      if (changed) current = freeze({ revision: revision + 1, value })
      return ok({
        revision: current.revision,
        kind: changed ? 'committed' : 'unchanged',
        historyAdded: 0,
      })
    },
    discard(token) {
      prepared.delete(token)
    },
  }
}

/** Host convenience for headless runs. Yield each commit and stop at the first input boundary. */
export async function* advance<T extends Part, P>(run: Run<T, P>): AsyncGenerator<Result<Report>> {
  while (run.read().state === 'ready') {
    const result = await run.send({ kind: 'next' })
    yield result
    if (!result.ok) return
  }
}
