import type {
  Capabilities,
  ExecutionPolicy,
  Feature,
  Cycle,
  DebugView,
  Document,
  Id,
  Lever,
  Material,
  Module,
  Pass,
  Plan,
  Resource,
  Slot,
} from '../ir/types'
import { same } from '../ir/data'
import { fail, type FaultPath } from '../ir/fault'
import { needsOf } from '../ir/feature'

export type Owned<T> = Readonly<{ item: T; feature: Id; path: FaultPath }>
/** Everything that the chosen implementations contribute, in document order. */
export type Selection = Readonly<{
  resources: ReadonlyMap<Id, Owned<Resource>>
  passes: ReadonlyMap<Id, Owned<Pass>>
  modules: ReadonlyMap<Id, Owned<Module>>
  slots: ReadonlyMap<Id, Owned<Slot>>
  cycles: ReadonlyMap<Id, Owned<Cycle>>
  views: ReadonlyMap<Id, Owned<DebugView>>
  levers: ReadonlyMap<Id, Owned<Lever>>
  materials: readonly Material[]
  selected: Plan['selected']
}>

const meaning = (item: object) => ({ ...item, description: undefined, meaning: undefined })

/** Chooses one implementation of every feature and merges what they declare. Features may
 * repeat a resource, module, slot or cycle word for word, because they do not know of each
 * other; two different declarations with one id are an error. */
/** A forced key must be one of the declared outputs of its original implementation.
 * Re-select an equivalent implementation as a unit, including its preparation passes. */
export function routedOutput(feature: Feature, work: string) {
  for (const item of feature.implementations) {
    if (!item.route) continue
    for (const p of item.passes ?? []) {
      for (const output of p.writes?.length ? p.writes.map((w) => w.resource) : [p.id])
        if (JSON.stringify([feature.id, item.id, p.id, output]) === work) return { pass: p.id, output }
    }
  }
}
export function select(
  document: Document,
  capabilities: Capabilities,
  execution?: ExecutionPolicy,
): Selection {
  const supported = new Set<string>(capabilities.supports)
  const selected: Plan['selected'][number][] = []
  const table = <T extends Readonly<{ id: Id }>>(what: string, repeats: boolean) => {
    const items = new Map<Id, Owned<T>>()
    return {
      items,
      add(item: T, feature: Id, path: FaultPath) {
        const previous = items.get(item.id)
        if (!previous) items.set(item.id, { item, feature, path })
        else if (!repeats || !same(meaning(previous.item), meaning(item)))
          fail(
            'duplicate',
            path,
            repeats
              ? `Features ${previous.feature} and ${feature} declare the ${what} ${item.id} differently`
              : `The ${what} ${item.id} is declared twice, by ${previous.feature} and ${feature}`,
            { id: item.id, features: [previous.feature, feature], previous: previous.path },
          )
      },
    }
  }
  const resources = table<Resource>('resource', true)
  const passes = table<Pass>('pass', false)
  const modules = table<Module>('module', true)
  const slots = table<Slot>('slot', true)
  const cycles = table<Cycle>('cycle', true)
  const views = table<DebugView>('debug view', false)
  const levers = table<Lever>('lever', false)

  const features = new Set<Id>()
  document.features.forEach((feature, i) => {
    if (features.has(feature.id))
      fail('duplicate', ['features', i, 'id'], `Feature ${feature.id} appears twice`, { id: feature.id })
    features.add(feature.id)
    const rejected: { implementation: string; missing: string[] }[] = []
    const forced = execution?.force
    const route =
      forced &&
      (forced.route === 'tiles' || forced.route === 'direct') &&
      routedOutput(feature, forced.work)
        ? forced.route
        : (execution?.mode === 'reference' || execution?.limits) &&
            feature.implementations.some((i) => i.route === 'direct')
          ? 'direct'
          : undefined
    const index = feature.implementations.findIndex((item) => {
      if (route && route !== item.route) return false
      const missing = [...new Set([...(feature.commonNeeds ?? []), ...needsOf(item)])].filter(
        (need) => !supported.has(need),
      )
      if (missing.length) rejected.push({ implementation: item.id, missing })
      return !missing.length
    })
    if (index < 0)
      fail(
        'unsupported',
        ['features', i, 'implementations'],
        `No implementation of ${feature.id} runs on ${capabilities.backend}`,
        { feature: feature.id, rejected },
      )
    const item = feature.implementations[index]
    selected.push({ feature: feature.id, implementation: item.id, rejected })
    const path = ['features', i, 'implementations', index]
    const each = <T>(field: string, list: readonly T[] | undefined, add: (t: T, p: FaultPath) => void) =>
      list?.forEach((part, k) => add(part, [...path, field, k]))
    each('resources', item.resources, (part, at) => resources.add(part, feature.id, at))
    each('passes', item.passes, (part, at) => passes.add(part, feature.id, at))
    each('modules', item.modules, (part, at) => modules.add(part, feature.id, at))
    each('slots', item.slots, (part, at) => slots.add(part, feature.id, at))
    each('cycles', item.cycles, (part, at) => cycles.add(part, feature.id, at))
    each('views', item.views, (part, at) => views.add(part, feature.id, at))
    each('levers', item.levers, (part, at) => levers.add(part, feature.id, at))
  })
  const materials = new Set<Id>()
  document.materials.forEach((material, i) => {
    if (materials.has(material.id) || features.has(material.id))
      fail('duplicate', ['materials', i, 'id'], `Material ${material.id} appears twice`, {
        id: material.id,
      })
    materials.add(material.id)
    const surface = material.modules.find((item) => item.id === material.surface)
    const fills = surface?.fills ?? modules.items.get(material.surface)?.item.fills
    if (fills !== 'material.surface')
      fail(
        'material',
        ['materials', i, 'surface'],
        `Material ${material.id} names ${material.surface} as its surface, but no module with this id fills material.surface`,
        { material: material.id, surface: material.surface, fills: fills ?? null },
      )
  })
  return {
    resources: resources.items,
    passes: passes.items,
    modules: modules.items,
    slots: slots.items,
    cycles: cycles.items,
    views: views.items,
    levers: levers.items,
    materials: document.materials,
    selected,
  }
}
