import {
  EngineFault,
  expandGame,
  type Entity,
  type GameLibrary,
  type GamePart,
  type gameResult,
  type SourcePath,
} from './core.js'
import { relocateProjection, type SourceDocument, type Diagnose } from './input.js'
import { mapSources } from './locations.js'

type Expansion = Parameters<NonNullable<Parameters<GameLibrary['expand']>[1]>>
export type Fragment = {
  input: SourceDocument
  value: GamePart
  path: SourcePath
  feature?: { call: number; project: Expansion[2]; offset: Expansion[3]; options: Expansion[4] }
  wrapped?: boolean
}

type Site = { diagnose: Diagnose; path: SourcePath; entity?: Entity }
const child = (site: Site, ...keys: SourcePath): Site => ({
  diagnose: site.diagnose,
  path: [...site.path, ...keys],
})

// Only project source addresses after a failure. No user feature, file read,
// query or simulation runs here. The engine tracer decides replacement slots.
export function linkingOrigin(
  parts: Fragment[],
  values: GamePart[],
  assembled: ReturnType<typeof gameResult>,
  path: SourcePath,
) {
  const slots: Record<'entities' | 'systems' | 'queries' | 'relationTypes', Site[]> = {
    entities: [],
    systems: [],
    queries: [],
    relationTypes: [],
  }
  const named = {
    types: new Map<string, Site>(),
    functions: new Map<string, Site>(),
    templates: new Map<string, Site>(),
  }
  if (typeof path[0] !== 'string' || (!Object.hasOwn(slots, path[0]) && !Object.hasOwn(named, path[0])))
    return
  // One call can emit several different parts. Pair its entity outputs in
  // emission order with the final slots assigned by the assembly observer.
  const generated: Entity[] = []
  let emitted = 0
  function definitions(site: Site, key: keyof typeof named, table?: object) {
    for (const id of Object.keys(table ?? {}))
      if (!named[key].has(id)) named[key].set(id, child(site, key, id))
  }
  // Queries and relation types are append-only. Shared definitions in an
  // explicit game already have names, including when nested in a fragment list.
  for (const { value, input, path, feature } of parts) {
    const site = { diagnose: feature ? input.diagnoseWith(() => path) : input.diagnose, path }
    if (feature) {
      if ('version' in value) {
        for (const item of value.entities) generated.push(item)
      } else {
        const member = value.kind === 'override' ? value.item : value
        if (member.kind === 'entity') generated.push(member)
      }
    }
    if ('version' in value) {
      for (const key of ['queries', 'relationTypes'] as const)
        value[key]?.forEach((_, i) => slots[key].push(child(site, key, i)))
      definitions(site, 'types', value.types)
      definitions(site, 'functions', value.functions)
      definitions(site, 'templates', value.templates)
    } else if (value.kind === 'query') slots.queries.push(site)
    else if (value.kind === 'relationType') slots.relationTypes.push(site)
  }
  const counts = parts.map(() => ({ entities: 0, systems: 0 }))
  try {
    expandGame(
      {
        expand(_source, record) {
          for (let i = 0; i < values.length; i++) {
            const feature = parts[i].feature
            // The engine snapshots options once per call and preserves offsets.
            record?.(i - (feature?.offset ?? 0), i, feature?.project, feature?.offset, feature?.options)
          }
          return values
        },
      },
      values,
      (group, index, origin, project) => {
        const part = origin[1]
        if (typeof part !== 'number') return
        const { input, value, path, feature, wrapped } = parts[part]
        const site: Site = { diagnose: input.diagnose, path }
        if (feature) {
          input.trace(group, index, path, relocateProjection(project, origin, path))
          site.path = [group, index]
          if (group === 'entities') site.entity = generated[emitted++]
        } else if ('version' in value) {
          const local = counts[part][group]++
          site.path = [...path, group, local]
          if (group === 'entities') site.entity = value.entities[local]
        } else {
          const member = value.kind === 'override' ? value.item : value
          if (value.kind === 'override' && !wrapped) site.path = [...path, 'item']
          if (member.kind === 'entity') site.entity = member
        }
        slots[group][index] = site
      },
    )
  } catch (error) {
    // A conflicting inline definition fails after all slots were reported.
    // Only use that partial trace for the very same assembly rejection.
    if (
      assembled.ok ||
      !(error instanceof EngineFault) ||
      error.data.code !== assembled.error.code ||
      error.data.path.length !== path.length ||
      !error.data.path.every((key, i) => key === path[i])
    )
      throw error
  }

  for (const site of slots.entities) {
    if (!site.entity) continue
    definitions(site, 'templates', site.entity.templates)
    site.entity.components.forEach((item, i) => {
      if (item.kind === 'data' && item.schema && !named.types.has(item.id))
        named.types.set(item.id, child(site, 'components', i, 'schema'))
    })
  }

  function locate([group, index, ...rest]: SourcePath) {
    if ((group === 'types' || group === 'templates') && typeof index === 'string') {
      const site = named[group].get(index)
      return site && child(site, ...rest)
    }
    if (
      (group !== 'entities' &&
        group !== 'systems' &&
        group !== 'queries' &&
        group !== 'relationTypes') ||
      typeof index !== 'number'
    )
      return
    const site = slots[group][index]
    if (!site) return
    const [key, position, name] = rest
    if (site.entity && key === 'components' && typeof position === 'number') {
      if (!assembled.ok) {
        const item = site.entity.components[position]
        if (item?.kind === 'data' && item.schema && item.id === name)
          return child(site, key, position, 'schema')
      } else {
        // Interning can remove inherited data declarations. Look up the
        // assembled member by id instead of repeating the inheritance rules.
        const members = site.entity.components
        const linked = assembled.value.entities[index]?.components
        if (linked && members.length !== linked.length && linked[position]) {
          const original = members.findIndex((item) => item.id === linked[position].id)
          if (original >= 0) rest[1] = original
        }
      }
    }
    return child(site, ...rest)
  }
  if (locate(path)) return mapSources(parts[0].input.diagnose, locate)
}
