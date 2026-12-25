import { checkTree, freeze } from '../declarations.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import type { Game, DataValue } from './schema.js'
import type { Processor } from './processor.js'

/** Store game data that does not fit in numeric components. Variable-length, game-owned records
 * (paths, projectiles, hands, etc.). This is a convenience registration, not a second world. The
 * schema is supplied explicitly by the host; the declaration and save contain data. A failed
 * decode never replaces a running instance on rollback. */
export function records<T extends object>(
  id: string,
  version: number,
  schema: { parse(value: unknown): T },
) {
  function parse(value: unknown, phase: 'compile' | 'validation', path: SourcePath) {
    try {
      const checked = schema.parse(value)
      checkTree(checked, 4_000_000, 76)
      return structuredClone(checked)
    } catch (error) {
      throw new EngineFault(
        issue('processor.records', {
          phase,
          path,
          context: { id },
          message: String(error).slice(0, 500),
        }),
      )
    }
  }
  const registration: Processor<T> = {
    id,
    version,
    link(parameters, path) {
      const initial = parse(parameters, 'compile', path)
      const keys = Object.keys(initial).map((key) => id + '.' + key)
      return {
        dependencies: { reads: keys, writes: keys, emits: [] },
        open(_host, saved) {
          const state =
            saved === undefined
              ? structuredClone(initial)
              : parse(saved, 'validation', ['processors', id])
          return {
            api: state,
            save: () => parse(state, 'validation', ['processors', id]) as DataValue,
            dispose() {
              /* Holds data only. External resources live on the host. */
            },
          }
        },
      }
    },
  }
  return Object.freeze({
    ...registration,
    declare(initial: T): Game {
      checkTree(initial)
      return freeze({
        version: 1 as const,
        entities: [],
        systems: [],
        processors: [{ id, version, parameters: structuredClone(initial) as DataValue }],
      })
    },
  })
}
