import { same } from '../ir/data'
import type { Id, Material, Module, Slot } from '../ir/types'
import { fail, type Path } from './fault'

/** Modules, slots and slot fillers that one program can call. */
export type Library = Readonly<{
  modules: ReadonlyMap<Id, Module>
  slots: ReadonlyMap<Id, Slot>
  /** Module that supplies each slot. A slot without one uses its fallback. */
  fillers: ReadonlyMap<Id, Module>
}>
export type Closure = Readonly<{
  /** Reached modules, in the order in which a depth-first walk first meets them. */
  modules: readonly Module[]
  slots: readonly Slot[]
}>

const surfaceSlot = 'material.surface'

/** Finds the module that supplies each slot. Two modules for one slot are an error. */
export function fillers(modules: Iterable<Readonly<{ item: Module; path: Path }>>): Map<Id, Module> {
  const found = new Map<Id, Module>()
  for (const { item, path } of modules) {
    if (!item.fills) continue
    const other = found.get(item.fills)
    if (other)
      fail(
        'slotConflict',
        [...path, 'fills'],
        `Modules ${other.id} and ${item.id} both fill the slot ${item.fills}`,
        { slot: item.fills, modules: [other.id, item.id] },
      )
    found.set(item.fills, item)
  }
  return found
}

/** Adds the modules of a material. They win over the modules of features, but only in the
 * programs of this material. A module that a feature also brings must be the same module. */
export function withMaterial(
  library: Library,
  material: Material | null,
  path: Path = material ? ['materials', material.id] : [],
): Library {
  if (!material) return library
  const modules = new Map(library.modules)
  const place = (index: number) => [...path, 'modules', index]
  material.modules.forEach((item, i) => {
    const known = modules.get(item.id)
    if (known && !sameModule(known, item))
      fail('duplicateModule', place(i), `${item.id} has two definitions`, { module: item.id })
    if (!known) modules.set(item.id, item)
  })
  const surface = modules.get(material.surface)
  if (!surface)
    fail('unknownModule', [...path, 'surface'], `There is no module ${material.surface}`, {
      id: material.surface,
      user: material.id,
      similar: similar(material.surface, [...modules.keys()]),
    })
  // A material names its surface, so any other surface among its modules is not used.
  const own = material.modules
    .map((item, i) => ({ item, path: place(i) }))
    .filter(({ item }) => item.fills !== surfaceSlot)
  const supplied = new Map([...library.fillers, ...fillers(own), [surfaceSlot, surface] as const])
  return { modules, slots: library.slots, fillers: supplied }
}
const sameModule = (a: Module, b: Module) =>
  a === b || same({ ...a, description: undefined }, { ...b, description: undefined })

/** Follows `uses` from a program through modules and slots. `path` is the place of `roots`.
 * Modules may use each other in a ring; only functions must not, and the linker checks that. */
export function closure(library: Library, roots: readonly Id[], path: Path, user: string): Closure {
  const modules = new Map<Id, Module>()
  const slots = new Map<Id, Slot>()
  const visit = (id: Id, by: string, from: Path) => {
    if (slots.has(id) || modules.has(id)) return
    const slot = library.slots.get(id)
    const module = library.modules.get(id)
    if (slot && module) fail('nameConflict', from, `${id} is a module and a slot`, { name: id })
    if (slot) {
      slots.set(id, slot)
      const filler = library.fillers.get(id)
      // What only the fallback needs must not tie the pass to resources it never reads.
      if (filler) visit(filler.id, id, from)
      else for (const used of slot.uses ?? []) visit(used, id, from)
    } else if (module) {
      modules.set(id, module)
      for (const used of module.uses ?? []) visit(used, id, from)
    } else
      fail('unknownModule', from, `${by} uses ${id}, but no feature declares such a module or slot`, {
        id,
        user: by,
        similar: similar(id, [...library.modules.keys(), ...library.slots.keys()]),
      })
  }
  roots.forEach((id, i) => visit(id, user, [...path, i]))
  return { modules: [...modules.values()], slots: [...slots.values()] }
}

/** Names that look like a misspelt one, best first. */
export function similar(id: string, known: readonly string[]): string[] {
  const distance = (other: string) => {
    let row = Array.from({ length: other.length + 1 }, (_, i) => i)
    for (let i = 1; i <= id.length; i++) {
      const next = [i]
      for (let j = 1; j <= other.length; j++)
        next[j] = Math.min(
          next[j - 1] + 1,
          row[j] + 1,
          row[j - 1] + (id[i - 1] === other[j - 1] ? 0 : 1),
        )
      row = next
    }
    return row[other.length]
  }
  return known
    .map((name) => [name, distance(name)] as const)
    .filter(([, cost]) => cost <= Math.max(2, id.length / 3))
    .sort((a, b) => a[1] - b[1])
    .slice(0, 4)
    .map(([name]) => name)
}
