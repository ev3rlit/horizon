import type { Id, Module, Slot } from '../ir/types'
import type { FaultPath } from '../ir/fault'
import { fillers, type Library } from '../shader/closure'

type Placed<T> = Readonly<{ item: T; path: FaultPath }>
/** Joins the modules and slots that every program of a plan can call. The planner builds it from
 * the chosen implementations, and whoever only has the plan builds the same one from there. */
export function libraryOf(modules: readonly Placed<Module>[], slots: readonly Slot[]): Library {
  return {
    modules: new Map(modules.map(({ item }): [Id, Module] => [item.id, item])),
    slots: new Map(slots.map((slot) => [slot.id, slot])),
    fillers: fillers(modules),
  }
}
