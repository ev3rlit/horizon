import type {
  Cycle,
  Id,
  Lever,
  Module,
  Pass,
  Plan,
  PlannedPass,
  Read,
  Resource,
  Write,
} from '../ir/types'
import { inputsOf } from '../ir/feature'
import { closure, withMaterial, type Library } from '../shader/closure'
import { carried, isWhole, overlaps, partRead, partWritten } from './access'
import { libraryOf } from './closure'
import { cycleParts, isPlain, storageOf, type Storage, type Tile } from './cycles'

export type WriteFacts = Readonly<{
  resource: ResourceFacts
  pass: number
  version: number
  /** Null for all mips, and for a buffer. */
  mip: number | null
  layer: number | null
  modify: boolean
  whole: boolean
  swap: boolean
  carried: boolean
  /** Channels of a clear, taken from a commuting pass when this one names none. */
  clear: readonly number[]
  /** Earlier passes of the plan that write at the same place. */
  earlier: readonly number[]
  /** Those among them that commute with this one. */
  siblings: readonly number[]
  depthPrior?: readonly number[]
}>
export type ReadFacts = Readonly<{
  read: Read
  resource: ResourceFacts
  /** Passes whose writes the read sees, unless they are skipped. */
  writes: readonly WriteFacts[]
}>
export type PassFacts = {
  readonly planned: PlannedPass
  readonly index: number
  readonly cycle: CycleFacts | null
  readonly reads: readonly (ReadFacts | null)[]
  readonly sources: readonly ReadFacts[]
  readonly depthRead: ReadFacts | null
  readonly depthLayer: number | null
  readonly depthWrite: WriteFacts | null
  readonly writes: readonly WriteFacts[]
  readonly inputs: readonly Id[]
  readonly uniforms: readonly Lever[]
}
export type ResourceFacts = {
  readonly id: Id
  readonly resource: Resource
  readonly carried: boolean
  /** Its storage belongs to others outside its lifetime, so nothing in it lasts. */
  readonly shared: boolean
  storage: Storage
  /** The cycle that makes it, or null when it is made in every frame or by several cycles. */
  cycle: CycleFacts | null
  writers: number[]
  scale: Lever | null
}
export type CycleFacts = {
  readonly cycle: Cycle
  members: number[]
  parts: readonly (readonly Tile[])[]
  /** Resources that it reads and does not make. */
  outside: Id[]
  makes: Id[]
  inputs: Id[]
  levers: Lever[]
  rate: Lever | null
}
/** Everything the scheduler needs to know about a plan, worked out once. */
export type PlanFacts = Readonly<{
  plan: Plan
  passes: readonly PassFacts[]
  resources: ReadonlyMap<Id, ResourceFacts>
  cycles: ReadonlyMap<Id, CycleFacts>
  /** Also the resources that no pass touches, because sizes may refer to them. */
  declared: ReadonlyMap<Id, Resource>
}>

/** Input that gives the draw records of one material in a set. */
export const rangeInput = (set: Id, material: Id, what: 'first' | 'count'): Id =>
  `${set}.${material}.${what}`

const known = new WeakMap<Plan, PlanFacts>()
/** Reads the facts of a plan, which are derived from it and can be thrown away. */
export function factsOf(plan: Plan): PlanFacts {
  const found = known.get(plan) ?? derive(plan)
  known.set(plan, found)
  return found
}

/** Modules that the programs of a planned pass can reach. */
export function modulesOf(plan: Plan, planned: PlannedPass): readonly Module[] {
  const { pass } = planned
  if (!('program' in pass)) return []
  const library = planLibrary(plan)
  const found = new Map<Id, Module>()
  for (const { material } of planned.programs) {
    const chosen = plan.document.materials.find((item) => item.id === material) ?? null
    const reached = closure(withMaterial(library, chosen), pass.program.uses ?? [], [], pass.id)
    for (const module of reached.modules) found.set(module.id, module)
  }
  return [...found.values()]
}
const libraries = new WeakMap<Plan, Library>()
function planLibrary(plan: Plan): Library {
  const ready = libraries.get(plan)
  if (ready) return ready
  const made = libraryOf(
    plan.modules.map((item) => ({ item, path: ['modules', item.id] })),
    plan.slots,
  )
  libraries.set(plan, made)
  return made
}

/** Every resource that the chosen implementations declare. */
export function declaredResources(plan: Plan): Map<Id, Resource> {
  const chosen = new Map(plan.selected.map((item) => [item.feature, item.implementation]))
  const found = new Map<Id, Resource>()
  for (const feature of plan.document.features)
    for (const implementation of feature.implementations)
      if (implementation.id === chosen.get(feature.id))
        for (const resource of implementation.resources ?? [])
          if (!found.has(resource.id)) found.set(resource.id, resource)
  return found
}

const channels = (value: Write['clear']): readonly number[] =>
  typeof value === 'number' ? [value, value, value, value] : (value ?? [0, 0, 0, 0])
/** Whichever commuting pass comes first clears for all of them, so it may need a value that
 * another one names. */
const sharedClear = (plan: Plan, write: Write): Write['clear'] =>
  !write.commutes
    ? undefined
    : plan.passes
        .flatMap((item) => item.writes)
        .map((item) => item.write)
        .find(
          (other) =>
            other.commutes &&
            other.clear !== undefined &&
            other.resource === write.resource &&
            other.stage === write.stage &&
            (other.mip ?? 0) === (write.mip ?? 0) &&
            (other.layer === undefined || write.layer === undefined || other.layer === write.layer),
        )?.clear

function derive(plan: Plan): PlanFacts {
  const cycles = new Map<Id, CycleFacts>()
  const definitions = new Map(plan.cycles.map((cycle) => [cycle.id, cycle]))
  // Plain view cycles need no persistent state. A shared writer still needs an
  // identity so a display group can run it once, even for an every-frame policy.
  const sharedWriters = new Set(
    plan.resources.flatMap(({ resource, writers }) =>
      'scope' in resource.lifetime && resource.lifetime.scope !== 'view' ? writers : [],
    ),
  )
  const sharedCycles = new Set(
    plan.passes.filter((p) => sharedWriters.has(p.pass.id)).map((p) => p.pass.cycle),
  )
  for (const cycle of plan.cycles)
    if (!isPlain(cycle) || sharedCycles.has(cycle.id))
      cycles.set(cycle.id, {
        cycle,
        members: plan.passes.flatMap((item, i) => (item.pass.cycle === cycle.id ? [i] : [])),
        parts: cycleParts(cycle, plan.passes),
        outside: [],
        makes: [],
        inputs: cycle.update.kind === 'onChange' ? [...cycle.update.inputs] : [],
        levers: [],
        rate:
          plan.levers.find(
            (lever) => lever.controls.kind === 'rate' && lever.controls.cycle === cycle.id,
          ) ?? null,
      })
  const resources = new Map<Id, ResourceFacts>()
  for (const { resource, slot } of plan.resources)
    resources.set(resource.id, {
      id: resource.id,
      resource,
      carried: carried(resource),
      shared: slot !== null,
      storage: { copies: 1, keep: 0, hidden: null, internal: false, inPlace: false },
      cycle: null,
      writers: [],
      scale:
        plan.levers.find(
          (lever) => lever.controls.kind === 'scale' && lever.controls.resources.includes(resource.id),
        ) ?? null,
    })

  const written = new Map<Id, WriteFacts[]>()
  const passes: PassFacts[] = []
  const readers = new Map<Id, { planned: PlannedPass; blend: boolean }[]>()
  plan.passes.forEach((planned, index) => {
    const { pass } = planned
    const cycle = (pass.cycle !== undefined && cycles.get(pass.cycle)) || null
    const reading = (read: Read, version: number): ReadFacts => {
      const resource = resources.get(read.resource)!
      const list = readers.get(resource.id) ?? []
      list.push({ planned, blend: read.blend === true })
      readers.set(resource.id, list)
      const visible = (written.get(resource.id) ?? []).filter(
        (item) => item.version <= version && overlaps(partRead(read), item),
      )
      return { read, resource, writes: read.previous === undefined ? visible : [] }
    }
    const reads = planned.reads.map(({ read, from }) => (from ? reading(read, from.version) : null))
    const sources = (planned.sources ?? []).map((from) =>
      reading({ resource: from.resource, as: 'source' }, from.version),
    )
    const target = pass.type === 'raster' ? pass.depth : undefined
    const depth = planned.depth
    const depthRead =
      target && depth && !depth.to
        ? reading({ resource: target.resource, as: 'depth' }, depth.from?.version ?? 0)
        : null
    const writing = (write: Write, version: number, isDepth: boolean): WriteFacts => {
      const resource = resources.get(write.resource)!
      const part = partWritten(pass, write, resource.resource)
      const before = (written.get(resource.id) ?? []).filter((item) => overlaps(item, part))
      const stageOf = (item: WriteFacts) => stages.get(item)
      const siblings = write.commutes
        ? before.filter((item) => stageOf(item)?.commutes && stageOf(item)?.stage === write.stage)
        : []
      const chain =
        isDepth && resource.resource.kind === 'texture' ? resource.resource.depthChain : undefined
      const facts: WriteFacts = {
        ...(chain?.stages.includes(write.stage!) && {
          depthPrior: before
            .filter((item) => chain.stages.includes(stageOf(item)?.stage!))
            .map((item) => item.pass),
        }),
        resource,
        pass: index,
        version,
        ...part,
        modify: write.mode === 'modify',
        whole: isWhole(pass, write),
        swap:
          resource.resource.kind === 'texture' &&
          (pass.type === 'image' || pass.type === 'compute') &&
          planned.reads.some(
            ({ read, from }) =>
              from &&
              read.resource === resource.id &&
              read.previous === undefined &&
              (read.mip === undefined || read.mip === part.mip),
          ),
        carried: resource.carried,
        clear: isDepth ? [depth!.clear] : channels(write.clear ?? sharedClear(plan, write)),
        earlier: before.map((item) => item.pass),
        siblings: siblings.map((item) => item.pass),
      }
      stages.set(facts, write)
      return facts
    }
    const writes = planned.writes.map(({ write, to }) => writing(write, to.version, false))
    const depthWrite =
      target && depth?.to
        ? writing(
            {
              resource: target.resource,
              as: 'depth',
              stage: target.stage,
              layer: target.layer,
              mode: depthMode(plan, target),
              ...(target.compare !== 'always' && target.compare !== 'equal' && { commutes: true }),
            },
            depth.to.version,
            true,
          )
        : null
    for (const item of [...writes, ...(depthWrite ? [depthWrite] : [])]) {
      written.set(item.resource.id, [...(written.get(item.resource.id) ?? []), item])
      if (item.resource.writers.at(-1) !== index) item.resource.writers.push(index)
    }
    const modules = modulesOf(plan, planned)
    const inputs = inputsOf([
      modules.map((module) => module.uniforms),
      pass.uniforms,
      pass.when,
      'draw' in pass ? pass.draw : null,
      'workgroups' in pass ? pass.workgroups : null,
      'viewport' in pass ? pass.viewport : null,
    ])
    // The range of an indirect draw comes from the material when the pass draws a set.
    if (pass.type === 'raster' && pass.materials)
      for (const { material } of planned.programs)
        if (material)
          for (const what of ['first', 'count'] as const)
            inputs.add(rangeInput(pass.materials, material, what))
    passes.push({
      planned,
      index,
      cycle,
      reads,
      sources,
      depthRead,
      depthLayer: target?.layer ?? null,
      depthWrite,
      writes,
      inputs: [...inputs],
      uniforms: plan.levers.filter(
        (lever) => lever.controls.kind === 'uniform' && lever.controls.pass === pass.id,
      ),
    })
  })

  for (const facts of resources.values()) {
    const writers = facts.writers.map((i) => plan.passes[i])
    const units = new Set(facts.writers.map((i) => passes[i].cycle))
    if (units.size === 1) facts.cycle = [...units][0]
    facts.storage = storageOf(
      {
        id: facts.id,
        carried: facts.carried,
        frames: facts.resource.lifetime.kind === 'history' ? facts.resource.lifetime.frames : 0,
        writers,
        readers: readers.get(facts.id) ?? [],
        swaps: (written.get(facts.id) ?? []).some((item) => item.swap),
      },
      definitions,
    )
  }
  for (const facts of cycles.values()) {
    const makes = new Set<Id>()
    const reads = new Set<Id>()
    const inputs = new Set(facts.inputs)
    const levers = new Set<Lever>()
    for (const i of facts.members) {
      const pass = passes[i]
      for (const item of [...pass.writes, ...(pass.depthWrite ? [pass.depthWrite] : [])]) {
        makes.add(item.resource.id)
        if (item.resource.scale) levers.add(item.resource.scale)
      }
      for (const item of [...pass.reads, ...pass.sources, pass.depthRead])
        if (item) reads.add(item.resource.id)
      for (const id of pass.inputs) inputs.add(id)
      for (const lever of pass.uniforms) levers.add(lever)
    }
    facts.makes = [...makes]
    facts.outside = [...reads].filter((id) => !makes.has(id))
    facts.inputs = [...inputs]
    facts.levers = [...levers]
  }
  return { plan, passes, resources, cycles, declared: declaredResources(plan) }
}
const stages = new WeakMap<WriteFacts, Write>()

/** Whether the depth writers of a stage start from a cleared texture. */
function depthMode(
  plan: Plan,
  target: NonNullable<Extract<Pass, { type: 'raster' }>['depth']>,
): 'replace' | 'modify' {
  const clears = plan.passes.some(
    ({ pass }) =>
      pass.type === 'raster' &&
      pass.depth?.resource === target.resource &&
      pass.depth.stage === target.stage &&
      pass.depth.layer === target.layer &&
      pass.depth.clear !== undefined,
  )
  return clears ? 'replace' : 'modify'
}
