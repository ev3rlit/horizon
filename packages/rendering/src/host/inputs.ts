import { fault } from '../ir/fault'
import type { Id } from '../ir/types'
import type { HostContext, HostModule, InputValue } from './types'

/** Host modules that were checked together: every id has one owner. */
export type HostModules = Readonly<{
  far?: HostModule
  /** Asks the module that owns an input, then those that answer inputs they do not list. */
  input(id: Id, contextOf: (module: HostModule) => HostContext): InputValue | undefined
  /** The module that lists an input as its own. */
  owner(id: Id): HostModule | undefined
  operation(id: Id): Readonly<{ module: HostModule; run: (context: HostContext) => void }>
  size(id: Id): Readonly<{ module: HostModule; run: NonNullable<HostModule['sizes']>[Id] }> | undefined
}>

/** Joins host modules and throws when two of them offer the same thing. */
export function joinModules(modules: readonly HostModule[]): HostModules {
  const collect = <T>(
    what: string,
    pick: (module: HostModule) => Readonly<Record<Id, T>> | undefined,
  ) => {
    const found = new Map<Id, { module: HostModule; run: T }>()
    modules.forEach((module, i) => {
      for (const [id, run] of Object.entries(pick(module) ?? {})) {
        const other = found.get(id)
        if (other)
          throw fault('duplicateId', ['modules', i, what, id], 'Two host modules offer the same id.', {
            id,
            modules: [other.module.id, module.id],
          })
        found.set(id, { module, run })
      }
    })
    return found
  }
  const sessions = modules.filter((module) => module.far)
  if (sessions.length > 1) throw fault('farOwnership', ['modules'], 'Bind one far session per renderer.')
  const ids = new Set<Id>()
  modules.forEach(({ id }, i) => {
    if (ids.has(id))
      throw fault('duplicateId', ['modules', i, 'id'], 'Two host modules have the same id.', { id })
    ids.add(id)
  })
  const inputs = collect('inputs', (module) => module.inputs)
  const operations = collect('operations', (module) => module.operations)
  const sizes = collect('sizes', (module) => module.sizes)
  return {
    ...(sessions.length && { far: sessions[0] }),
    input(id, contextOf) {
      const owner = inputs.get(id)
      if (owner) return owner.run(contextOf(owner.module))
      for (const module of modules) {
        const value = module.input?.(id, contextOf(module))
        if (value !== undefined) return value
      }
      return undefined
    },
    owner: (id) => inputs.get(id)?.module,
    operation(id) {
      const found = operations.get(id)
      if (!found)
        throw fault(
          'unknownOperation',
          ['operations', id],
          `No host module offers the operation ${id}.`,
          {
            operation: id,
            known: [...operations.keys()],
          },
        )
      return found
    },
    size: (id) => sizes.get(id),
  }
}
