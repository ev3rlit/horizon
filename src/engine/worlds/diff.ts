import { freeze } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import { readWorldSnapshot } from './snapshot.js'

export type WorldChange = Readonly<{ path: SourcePath; before?: unknown; after?: unknown }>
export function diffWorlds(a: unknown, b: unknown, limit = 128) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 65536)
    throw new EngineFault(issue('world.limit', { path: ['limit'] }))
  return compareData(readWorldSnapshot(a), readWorldSnapshot(b), limit)
}

/** Both inputs are detached, validated data. Never follow inherited keys. */
export function compareData(left: unknown, right: unknown, limit: number) {
  const changes: WorldChange[] = []
  let truncated = false
  function compare(before: unknown, after: unknown, path: SourcePath) {
    if (before === after || truncated) return
    if (
      before &&
      after &&
      typeof before === 'object' &&
      typeof after === 'object' &&
      Array.isArray(before) === Array.isArray(after)
    ) {
      const keys = new Set([...Object.keys(before), ...Object.keys(after)])
      for (const key of keys) {
        compare(
          Object.hasOwn(before, key) ? Reflect.get(before, key) : undefined,
          Object.hasOwn(after, key) ? Reflect.get(after, key) : undefined,
          [...path, Array.isArray(before) ? Number(key) : key],
        )
        if (truncated) break
      }
    } else if (changes.length === limit) truncated = true
    else
      changes.push({
        path,
        ...(before !== undefined && { before }),
        ...(after !== undefined && { after }),
      })
  }
  compare(left, right, [])
  return freeze({ changes, truncated })
}
