import type { CycleFacts, PlanFacts } from '../compile/facts'
import { isPlain } from '../compile/cycles'
import type { CycleState, ResourceState, ScheduleState } from '../compile/types'
import { same } from '../ir/data'
import type { Id, Resource } from '../ir/types'
import type { CameraFrame } from '../scene/camera'
import { fault } from '../ir/fault'

/** What a cycle saw when it began. Its later parts go on seeing the same. */
export type Capture = Readonly<{ block: Uint8Array; camera: CameraFrame }>
/** Views of a cycle: the one it is working with, and the one its complete result came from. */
export type CycleViews = Readonly<{ current: Capture | null; completed: CameraFrame | null }>

/** A plan of one view that takes part in shared things. */
export type Member = Readonly<{ view: object }>
type Entry<State> = { users: Map<Member, unknown>; state: State | null }
type SharedResource = Readonly<{ state: ResourceState; generation: number }>
export type SharedCycle = Readonly<{ state: CycleState; views: CycleViews }>

/** Progress of the resources and cycles that belong to a world or to all views. */
export type SharedStates = Readonly<{
  join(member: Member, facts: PlanFacts, keys: SharedKeys): void
  leave(member: Member): void
  /** Replaces what a view remembers about shared resources by what is true now. */
  bring(state: ScheduleState, keys: SharedKeys, frame: number): ScheduleState
  views(key: string): CycleViews | null
  /** Generation of the storage that the state of a resource is about. */
  generation(key: string): number | null
  keep(
    state: ScheduleState,
    keys: SharedKeys,
    generationOf: (resource: Id) => number,
    viewsOf: (cycle: Id) => CycleViews,
  ): void
}>
/** Registry keys of the shared resources and cycles of a plan, by id. */
export type SharedKeys = Readonly<{
  resources: ReadonlyMap<Id, string>
  cycles: ReadonlyMap<Id, string>
}>

const scopeOf = ({ lifetime }: Resource) => ('scope' in lifetime ? lifetime.scope : 'view')

/** Finds out which resources and cycles of a plan are shared, and under which name. */
export function sharedKeys(facts: PlanFacts, world: string): SharedKeys {
  const prefix = (scope: 'world' | 'shared') => (scope === 'world' ? `world:${world}:` : 'shared:')
  const resources = new Map<Id, string>()
  for (const [id, { resource }] of facts.resources) {
    const scope = scopeOf(resource)
    if (scope !== 'view') resources.set(id, prefix(scope) + id)
  }
  const cycles = new Map<Id, string>()
  for (const [id, { cycle, makes }] of facts.cycles) {
    const shared = makes.filter((made) => resources.has(made))
    if (!shared.length) continue
    if (shared.length === makes.length) {
      const scope = makes.some((made) => scopeOf(facts.resources.get(made)!.resource) === 'world')
      cycles.set(id, `${prefix(scope ? 'world' : 'shared')}cycle:${id}`)
    } else if ((cycle.parts ?? 1) > 1 || cycle.interpolate)
      throw fault(
        'mixedScope',
        ['cycles', id],
        `Cycle ${id} is spread over frames and writes resources of the view and of the world. Split it in two.`,
        { cycle: id, resources: makes },
      )
  }
  return { resources, cycles }
}

/** Creates the registry of shared progress. */
export function createSharedStates(): SharedStates {
  const resources = new Map<string, Entry<SharedResource>>()
  const cycles = new Map<string, Entry<SharedCycle>>()
  function enter<T>(
    all: Map<string, Entry<T>>,
    key: string,
    member: Member,
    definition: unknown,
    path: [string, Id],
  ) {
    const entry = all.get(key) ?? { users: new Map<Member, unknown>(), state: null }
    for (const [other, known] of entry.users) {
      if (same(known, definition)) continue
      if (other.view !== member.view)
        throw fault(
          'resourceConflict',
          path,
          `Another view shares ${path[1]} but declares it differently.`,
          {
            id: path[1],
            key,
          },
        )
      entry.state = null
    }
    entry.users.set(member, definition)
    all.set(key, entry)
  }
  const leave = (member: Member) => {
    for (const all of [resources, cycles])
      for (const [key, entry] of all)
        if (entry.users.delete(member) && !entry.users.size) all.delete(key)
  }
  return {
    join(member, facts, keys) {
      try {
        for (const [id, key] of keys.resources) {
          const { resource, storage } = facts.resources.get(id)!
          const declared = resource.kind === 'buffer' ? { ...resource, usage: null } : resource
          enter(resources, key, member, { ...declared, description: null, storage }, ['resources', id])
        }
        for (const [id, key] of keys.cycles)
          enter(cycles, key, member, cycleDefinition(facts, facts.cycles.get(id)!), ['cycles', id])
      } catch (error) {
        leave(member)
        throw error
      }
    },
    leave,
    bring(state, keys, frame) {
      const own = state.frame ?? frame - 1
      const all: Record<Id, ResourceState> = { ...state.resources }
      for (const [id, key] of keys.resources) {
        const shared = resources.get(key)?.state?.state
        // Views count their own frames, and a result that is there now is as good as a new one.
        if (shared)
          all[id] = {
            ...shared,
            results: shared.results.map((item) => (item.frame < 0 ? item : { ...item, frame: own })),
          }
        else delete all[id]
      }
      const progress = { ...state.cycles }
      for (const [id, key] of keys.cycles) {
        const shared = cycles.get(key)?.state
        if (shared) progress[id] = shared.state
      }
      return { ...state, resources: all, cycles: progress }
    },
    views: (key) => cycles.get(key)?.state?.views ?? null,
    generation: (key) => resources.get(key)?.state?.generation ?? null,
    keep(state, keys, generationOf, viewsOf) {
      for (const [id, key] of keys.resources)
        resources.get(key)!.state = { state: state.resources[id], generation: generationOf(id) }
      for (const [id, key] of keys.cycles)
        cycles.get(key)!.state = { state: state.cycles[id], views: viewsOf(id) }
    },
  }
}
const cycleDefinition = (facts: PlanFacts, { cycle, members }: CycleFacts) => ({
  cycle,
  plain: isPlain(cycle),
  passes: members.map((i) => facts.passes[i].planned.pass),
})
