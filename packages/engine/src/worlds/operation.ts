import { sameData } from '../declarations.js'
import type { Inputs, Plan, Session, Context } from '../operation/index.js'
import { attempt, EngineFault, issue } from '../result.js'
import type { WorldCommit } from './execution.js'
import type { WorldHandle } from './instance.js'

/** Bind one operation to one world generation. Accessors in context read the current commit.
 * A tracked table must identify the revision corresponding to each commit. */
export function bindWorldOperation<S, T, I extends Inputs>(
  owner: WorldHandle,
  plan: Plan<T, I>,
  context: (current: () => WorldCommit<S>) => Context<I>,
  tableRevision?: (commit: WorldCommit<S>) => number,
) {
  const scope = { ...owner }
  let latest: WorldCommit<S> | undefined
  let current: WorldCommit<S> | undefined
  let session: Session<T> | undefined
  let table: { readonly revision: number } | undefined
  let closed = false
  let busy = false
  let value: T | undefined
  const read = () => {
    if (!current) throw new EngineFault(issue('world.closed'))
    return current
  }
  return Object.freeze({
    /** Evaluate once per committed world tick, independent of the number of consumers. */
    read(commit: WorldCommit<S>) {
      return attempt(
        () => {
          if (closed || !sameData(scope, commit.scope)) throw new EngineFault(issue('world.generation'))
          if (busy) throw new EngineFault(issue('world.busy'))
          if (latest && (commit.tick < latest.tick || commit.at < latest.at))
            throw new EngineFault(issue('world.stale'))
          if (latest && commit.tick === latest.tick) {
            if (commit !== latest && !sameData(latest, commit))
              throw new EngineFault(issue('world.conflict'))
            return value!
          }
          busy = true
          current = commit
          try {
            let init: Context<I> | undefined
            if (!session) {
              init = context(read)
              table = Object.values(init.inputs ?? {}).find(
                (x) => x && typeof x === 'object' && 'subscribe' in x && 'revision' in x,
              ) as typeof table
            }
            if (table && table.revision !== tableRevision?.(commit))
              throw new EngineFault(issue('world.revision'))
            if (!session) {
              const opened = plan.open(init!)
              if (!opened.ok) throw new EngineFault(opened.error)
              session = opened.value
            } else if (!table) {
              const refreshed = session.refresh()
              if (!refreshed.ok) throw new EngineFault(refreshed.error)
            }
            value = session.read()
            latest = commit
            return value
          } finally {
            current = latest
            busy = false
          }
        },
        'runtime',
        'world.operation',
      )
    },
    /** Inspect the chosen evaluation path and counters without running the operation. */
    inspect: () => session && { mode: session.mode, ...session.statistics() },
    /** Release the operation's subscriptions without disposing the caller's table. */
    dispose() {
      if (busy) throw new EngineFault(issue('world.busy'))
      closed = true
      session?.dispose()
      session = undefined
      current = latest = undefined
      value = undefined
      table = undefined
    },
  })
}
