import { attempt, type Result } from '../engine'
import { formatInfo } from '../device/shared/formats'
import { canonical, freeze, same } from '../ir/data'
import { fail } from '../ir/fault'
import type {
  Cycle,
  DebugView,
  Id,
  Lever,
  Plan,
  PlannedPass,
  PlannedResource,
  Read,
  Resource,
} from '../ir/types'
import { elementLayout } from '../shader/layout'
import { similar } from '../shader/closure'
import { cycleParts } from './cycles'
import { declaredResources, modulesOf } from './facts'
import { inputUses } from './inputs'
import { select, type Selection } from './select'
import { isVolume, mipExtent, resourceSizes, type Inputs } from './size'
import type { ResourceSize, SurfaceSizes } from './types'

export type PlanPassReport = Readonly<{
  id: Id
  order: number
  feature: Id
  type: string
  method: string
  description?: string
  cycle?: Id
  after: readonly Id[]
  reads: readonly Readonly<{
    resource: Id
    as: string
    version: number | null
    stage?: string
    previous?: number
    /** Module that reads it on behalf of the pass. */
    module?: Id
  }>[]
  writes: readonly Readonly<{ resource: Id; version: number; load: string; stage?: string }>[]
  materials: readonly Id[]
  modules: readonly Id[]
}>
export type PlanResourceReport = Readonly<{
  id: Id
  type: string
  feature: Id
  format?: string
  width?: number
  height?: number
  depth?: number
  mips?: number
  /** Elements of a buffer, or null when only the host knows. */
  count?: number | null
  lifetime: string
  meaning?: string
  copies: number
  /** Computed from the description for the given sizes. Drivers may use more. */
  estimatedBytes: number | null
  producer: Id | null
  producers: readonly Id[]
  consumers: readonly Id[]
  sharedWith: readonly Id[]
}>
export type PlanReport = Readonly<{
  document: Id
  hash: string
  backend: string
  sizes: SurfaceSizes
  graph: Readonly<{
    nodes: readonly Readonly<{ id: Id; feature: Id; type: string }>[]
    edges: readonly Readonly<{ from: Id; to: Id; resources: readonly Id[] }>[]
  }>
  passes: readonly PlanPassReport[]
  resources: readonly PlanResourceReport[]
  memory: Readonly<{
    estimatedBytes: number
    /** What the same resources would take if none of them shared storage. */
    withoutSharing: number
    /** Resources whose size only the host knows. They are not part of the sums. */
    unknown: readonly Id[]
  }>
  capabilities: Readonly<{
    supports: readonly string[]
    selected: Plan['selected']
  }>
  culled: Plan['culled']
  cycles: readonly (Cycle & Readonly<{ passes: readonly Id[]; split: number }>)[]
  levers: readonly Lever[]
  views: readonly DebugView[]
  notes: readonly string[]
}>
export type InspectOptions = Readonly<{ sizes?: SurfaceSizes; inputs?: Inputs }>

const full: SurfaceSizes = { render: [1920, 1080], output: [1920, 1080] }

/** Reports a plan as plain data for people, the CLI and AI tools: graph, passes, resources with
 * their estimated memory, choices and what was left out. Nothing has to run for it. */
export function inspectPlan(plan: Plan, options: InspectOptions = {}): PlanReport {
  const sizes = options.sizes ?? full
  const measured = measure(plan, sizes, options.inputs ?? {})
  const resources = plan.resources.map((item) => reportResource(plan, item, measured))
  const slots = new Map<string, number>()
  let withoutSharing = 0
  for (const [i, { slot, resource }] of plan.resources.entries()) {
    const bytes = resources[i].estimatedBytes ?? 0
    withoutSharing += bytes
    slots.set(slot ?? resource.id, bytes)
  }
  return freeze({
    document: plan.document.id,
    hash: plan.hash,
    backend: plan.capabilities.backend,
    sizes,
    graph: {
      nodes: plan.passes.map(({ pass, feature }) => ({ id: pass.id, feature, type: pass.type })),
      edges: edgesOf(plan),
    },
    passes: plan.passes.map((item, order) => reportPass(plan, item, order)),
    resources,
    memory: {
      estimatedBytes: [...slots.values()].reduce((sum, bytes) => sum + bytes, 0),
      withoutSharing,
      unknown: resources.filter((item) => item.estimatedBytes === null).map((item) => item.id),
    },
    capabilities: { supports: [...plan.capabilities.supports].sort(), selected: plan.selected },
    culled: plan.culled,
    cycles: plan.cycles.map((cycle) => ({
      ...cycle,
      passes: plan.passes.filter(({ pass }) => pass.cycle === cycle.id).map(({ pass }) => pass.id),
      split: cycleParts(cycle, plan.passes).length,
    })),
    levers: plan.levers,
    views: plan.views,
    notes: plan.notes,
  })
}

function measure(plan: Plan, sizes: SurfaceSizes, inputs: Inputs): Record<Id, ResourceSize | null> {
  const declared = declaredResources(plan)
  const found: Record<Id, ResourceSize | null> = {}
  for (const { resource } of plan.resources) {
    const open = resource.kind === 'buffer' && typeof resource.count !== 'number'
    const known = !open || Object.hasOwn(inputs, (resource.count as { id: Id }).id)
    found[resource.id] = known ? resourceSizes(declared, sizes, inputs, [resource])[resource.id] : null
  }
  return found
}

/** Bytes of one copy of a resource, from its description. */
export function estimatedBytes(resource: Resource, size: ResourceSize): number {
  if (resource.kind === 'buffer')
    return size.kind === 'buffer' ? size.count * elementLayout(resource.fields).size : 0
  if (size.kind !== 'texture') return 0
  let texels = 0
  for (let mip = 0; mip < size.mips; mip++) {
    const [width, height, depth] = mipExtent(resource, size, mip)
    texels += width * height * depth
  }
  return texels * formatInfo[resource.format].bytes
}

/** Names the kind of a resource as reports do, e.g. `texture2dArray`. */
export const typeName = (resource: Resource): string => {
  if (resource.kind === 'buffer') return 'buffer'
  if (isVolume(resource)) return 'texture3d'
  return { '2d': 'texture2d', '2d-array': 'texture2dArray', cube: 'textureCube', '3d': 'texture3d' }[
    resource.shape ?? '2d'
  ]
}
function reportResource(
  plan: Plan,
  planned: PlannedResource,
  sizes: Readonly<Record<Id, ResourceSize | null>>,
): PlanResourceReport {
  const { resource, slot } = planned
  const size = sizes[resource.id]
  return {
    id: resource.id,
    type: typeName(resource),
    feature: planned.feature,
    ...(resource.kind === 'texture' && { format: resource.format }),
    ...(size?.kind === 'texture' && {
      width: size.width,
      height: size.height,
      depth: size.depth,
      mips: size.mips,
    }),
    ...(resource.kind === 'buffer' && { count: size?.kind === 'buffer' ? size.count : null }),
    lifetime: resource.lifetime.kind,
    ...(resource.meaning !== undefined && { meaning: resource.meaning }),
    copies: planned.copies,
    estimatedBytes: size && estimatedBytes(resource, size) * planned.copies,
    producer: planned.writers[0] ?? null,
    producers: planned.writers,
    consumers: planned.readers.filter((id) => !planned.writers.includes(id)),
    sharedWith: plan.resources
      .filter((other) => slot !== null && other.slot === slot && other !== planned)
      .map((other) => other.resource.id),
  }
}

function reportPass(plan: Plan, planned: PlannedPass, order: number): PlanPassReport {
  const { pass } = planned
  const modules = modulesOf(plan, planned)
  const owner = (read: Read): Id | undefined => {
    if (pass.reads?.some((own) => same(own, read))) return undefined
    return modules.find((module) => module.reads?.some((own) => same(own, read)))?.id
  }
  const target = pass.type === 'raster' ? pass.depth : undefined
  return {
    id: pass.id,
    order,
    feature: planned.feature,
    type: pass.type,
    method: planned.method,
    ...(pass.description !== undefined && { description: pass.description }),
    ...(pass.cycle !== undefined && { cycle: pass.cycle }),
    after: planned.after,
    reads: [
      ...planned.reads.map(({ read, from }) => {
        const module = owner(read)
        return {
          resource: read.resource,
          as: read.as,
          version: from?.version ?? null,
          ...(read.stage !== undefined && { stage: read.stage }),
          ...(read.previous !== undefined && { previous: read.previous }),
          ...(module !== undefined && { module }),
        }
      }),
      ...(planned.sources ?? []).map(({ resource, version }) => ({ resource, as: 'source', version })),
      ...(target && planned.depth && !planned.depth.to
        ? [{ resource: target.resource, as: 'depth', version: planned.depth.from?.version ?? null }]
        : []),
    ],
    writes: [
      ...planned.writes.map(({ write, to, load }) => ({
        resource: write.resource,
        version: to.version,
        load,
        ...(write.stage !== undefined && { stage: write.stage }),
      })),
      ...(target && planned.depth?.to
        ? [
            {
              resource: target.resource,
              version: planned.depth.to.version,
              load: planned.depth.load,
              ...(target.stage !== undefined && { stage: target.stage }),
            },
          ]
        : []),
    ],
    materials: planned.programs.flatMap(({ material }) => material ?? []),
    modules: modules.map((module) => module.id),
  }
}

function touched(planned: PlannedPass): Set<Id> {
  const { pass } = planned
  return new Set([
    ...planned.reads.flatMap(({ read, from }) => (from ? [read.resource] : [])),
    ...planned.writes.map(({ write }) => write.resource),
    ...(planned.sources ?? []).map((item) => item.resource),
    ...(pass.type === 'raster' && pass.depth ? [pass.depth.resource] : []),
  ])
}
function edgesOf(plan: Plan): { from: Id; to: Id; resources: Id[] }[] {
  const byId = new Map(plan.passes.map((item) => [item.pass.id, touched(item)]))
  return plan.passes.flatMap((item) =>
    item.after.map((from) => {
      const before = byId.get(from)!
      const shared = [...byId.get(item.pass.id)!].filter((id) => before.has(id))
      return { from, to: item.pass.id, resources: shared }
    }),
  )
}

// ---------------------------------------------------------------- one thing at a time

export type Explanation = Readonly<{
  id: Id
  kind:
    | 'pass'
    | 'resource'
    | 'feature'
    | 'module'
    | 'slot'
    | 'material'
    | 'cycle'
    | 'lever'
    | 'view'
    | 'input'
  /** Short sentences, the most important one first. */
  because: readonly string[]
  /** Ids worth asking about next. */
  related: readonly Id[]
}>

/** Explains what an id of the document is, and why the plan has it or not. It knows passes,
 * resources, features, modules, slots, materials, cycles, levers, debug views and inputs. */
export function explainPlan(plan: Plan, id: Id): readonly Explanation[] {
  const selection = select(plan.document, plan.capabilities)
  const found = [
    explainPass(plan, id),
    explainResource(plan, id),
    explainFeature(plan, id),
    explainShader(plan, id),
    explainMaterial(plan, id),
    explainCycle(plan, selection, id),
    explainLever(plan, selection, id),
    explainView(plan, selection, id),
    explainInput(plan, id),
  ].filter((item) => item !== null)
  if (!found.length) {
    const names = [
      ...plan.passes.map((item) => item.pass.id),
      ...plan.culled.map((item) => item.pass),
      ...declaredResources(plan).keys(),
      ...plan.document.features.map((item) => item.id),
      ...plan.modules.map((item) => item.id),
      ...plan.slots.map((item) => item.id),
      ...plan.document.materials.map((item) => item.id),
      ...selection.cycles.keys(),
      ...selection.levers.keys(),
      ...selection.views.keys(),
      ...inputUses(plan).map((item) => item.id),
    ]
    fail(
      'unknownPart',
      [id],
      `The document has nothing called ${id}`,
      { id, similar: similar(id, [...new Set(names)]) },
      'validation',
    )
  }
  return freeze(found)
}

/** Explains like `explainPlan` and returns a Result, with similar names when the id is unknown. */
export const explainPlanResult = (plan: Plan, id: Id): Result<readonly Explanation[]> =>
  attempt(() => explainPlan(plan, id), 'validation', 'render.explain')

/** Follows consumers to a pass that is needed for its own sake. */
function reason(plan: Plan, start: PlannedPass): string[] {
  const last = (item: PlannedPass): string | null => {
    const { pass } = item
    if (pass.type === 'present') return `${pass.id} shows ${pass.from}`
    if (pass.type === 'readback') return `${pass.id} delivers ${pass.from} to the host as ${pass.to}`
    if (pass.effect) return `${pass.id} has an effect outside the graph`
    const seen = plan.resources.find(
      ({ resource, writers }) =>
        writers.includes(pass.id) &&
        (resource.lifetime.kind === 'external' ||
          (resource.lifetime.kind === 'persistent' && resource.lifetime.scope !== 'view')),
    )
    return seen ? `${pass.id} changes ${seen.resource.id}, which others can see` : null
  }
  const queue: { item: PlannedPass; trail: string[] }[] = [{ item: start, trail: [] }]
  const visited = new Set([start])
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { item, trail } = next
    const end = last(item)
    if (end) return [...trail, end]
    const made = new Set([
      ...item.writes.map(({ write }) => write.resource),
      ...(item.depth?.to ? [item.depth.to.resource] : []),
    ])
    for (const other of plan.passes) {
      if (visited.has(other)) continue
      const used = [...touched(other)].find((resource) => made.has(resource))
      if (!used) continue
      visited.add(other)
      queue.push({ item: other, trail: [...trail, `${other.pass.id} uses ${used}`] })
    }
  }
  return []
}

function explainPass(plan: Plan, id: Id): Explanation | null {
  const culled = plan.culled.find((item) => item.pass === id)
  if (culled) {
    const note = plan.notes.find((text) => text.startsWith(`Pass ${id} `))
    return {
      id,
      kind: 'pass',
      because: [
        culled.reason === 'unused'
          ? `${id} does not run: nothing that is shown, read back or kept depends on what it writes`
          : (note ?? `${id} does not run: the device lacks a capability it needs`),
        `It belongs to ${culled.feature}`,
      ],
      related: [culled.feature],
    }
  }
  const order = plan.passes.findIndex((item) => item.pass.id === id)
  if (order < 0) return null
  const planned = plan.passes[order]
  return {
    id,
    kind: 'pass',
    because: [
      ...reason(plan, planned),
      `${planned.feature} declares it, and it runs as ${planned.method}, number ${order + 1} of ${plan.passes.length}`,
      ...(planned.after.length ? [`It waits for ${planned.after.join(', ')}`] : []),
    ],
    related: [planned.feature, ...planned.after, ...touched(planned)],
  }
}

function explainResource(plan: Plan, id: Id): Explanation | null {
  const planned = plan.resources.find((item) => item.resource.id === id)
  if (!planned) {
    if (!declaredResources(plan).has(id)) return null
    return {
      id,
      kind: 'resource',
      because: [`${id} is declared, but no pass that runs uses it`],
      related: [],
    }
  }
  const { writers, readers, resource, copies, slot } = planned
  const shared = plan.resources.filter((item) => slot && item.slot === slot && item !== planned)
  return {
    id,
    kind: 'resource',
    because: [
      `${planned.feature} declares it as ${resource.lifetime.kind}${resource.meaning ? `: ${resource.meaning}` : ''}`,
      writers.length
        ? `${writers.join(', ')} make it`
        : 'No pass of this document fills it, so its content comes from the document of another view',
      readers.length ? `${readers.join(', ')} read it` : 'No pass reads it',
      ...(copies > 1
        ? [
            `It has ${copies} copies, so that older results or unfinished work never mix with what is read`,
          ]
        : []),
      ...(shared.length
        ? [
            `It shares storage with ${shared.map((item) => item.resource.id).join(', ')}, which live at other times`,
          ]
        : []),
    ],
    related: [...new Set([planned.feature, ...writers, ...readers])],
  }
}

function explainFeature(plan: Plan, id: Id): Explanation | null {
  const chosen = plan.selected.find((item) => item.feature === id)
  if (!chosen) return null
  const passes = plan.passes.filter((item) => item.feature === id).map((item) => item.pass.id)
  const culled = plan.culled.filter((item) => item.feature === id).map((item) => item.pass)
  return {
    id,
    kind: 'feature',
    because: [
      `${id} uses its implementation ${chosen.implementation}`,
      ...chosen.rejected.map(
        (item) => `${item.implementation} was rejected: the device lacks ${item.missing.join(', ')}`,
      ),
      passes.length ? `It contributes ${passes.join(', ')}` : 'None of its passes run',
      ...(culled.length ? [`Left out: ${culled.join(', ')}`] : []),
    ],
    related: [...passes, ...culled],
  }
}

function explainShader(plan: Plan, id: Id): Explanation | null {
  const slot = plan.slots.find((item) => item.id === id)
  const module = plan.modules.find((item) => item.id === id)
  if (!slot && !module) return null
  const users = plan.passes.filter(
    (item) =>
      modulesOf(plan, item).some((used) => used.id === id || used.uses?.includes(id)) ||
      ('program' in item.pass && item.pass.program.uses?.includes(id)),
  )
  const names = users.map((item) => item.pass.id)
  const filler = plan.modules.find((item) => item.fills === id)
  return {
    id,
    kind: slot ? 'slot' : 'module',
    because: [
      (slot ?? module)!.description,
      ...(slot ? [filler ? `${filler.id} fills it` : 'Nothing fills it, so its fallback is used'] : []),
      ...(module?.fills ? [`It fills the slot ${module.fills}`] : []),
      names.length ? `${names.join(', ')} can call it` : 'No pass that runs can call it',
    ],
    related: [...names, ...(filler ? [filler.id] : [])],
  }
}

function explainMaterial(plan: Plan, id: Id): Explanation | null {
  const material = plan.document.materials.find((item) => item.id === id)
  if (!material) return null
  const passes = plan.passes
    .filter((item) => item.programs.some((program) => program.material === id))
    .map((item) => item.pass.id)
  return {
    id,
    kind: 'material',
    because: [
      ...(material.description ? [material.description] : []),
      `Its surface comes from ${material.surface}`,
      `It joins ${material.sets.join(', ') || 'no set'}, and ${passes.length ? `${passes.join(', ')} draw it` : 'no pass that runs draws it'}`,
    ],
    related: [...passes, ...material.modules.map((module) => module.id)],
  }
}

function explainCycle(plan: Plan, { cycles, passes }: Selection, id: Id): Explanation | null {
  const owned = cycles.get(id)
  if (!owned) return null
  const { item: cycle, feature } = owned
  const { update } = cycle
  const when = {
    everyFrame: 'in every frame',
    onDemand: 'when a pass reads a result that is out of date',
    once: 'once',
    frequency: update.kind === 'frequency' ? `${update.hertz} times per second` : '',
    onChange: update.kind === 'onChange' ? `when ${update.inputs.join(' or ')} changes` : '',
  }[update.kind]
  const members = [...passes.values()].filter(({ item }) => item.cycle === id).map(({ item }) => item.id)
  const running = plan.passes.filter(({ pass }) => pass.cycle === id).map(({ pass }) => pass.id)
  const split = running.length ? cycleParts(cycle, plan.passes).length : 1
  return {
    id,
    kind: 'cycle',
    because: [
      `${feature} declares it, and its passes run together ${when}`,
      running.length ? `${running.join(', ')} belong to it` : 'None of its passes run',
      ...(split > 1 ? [`Its work is spread over up to ${split} frames`] : []),
      ...(cycle.interpolate ? ['Readers may blend from its previous result to the newest one'] : []),
    ],
    related: [feature, ...members],
  }
}

function explainLever(plan: Plan, { levers }: Selection, id: Id): Explanation | null {
  const owned = levers.get(id)
  if (!owned) return null
  const { item: lever, feature } = owned
  const { controls, levels } = lever
  const [what, related] =
    controls.kind === 'uniform'
      ? [`sets the uniform ${controls.name} of ${controls.pass}`, [controls.pass]]
      : controls.kind === 'rate'
        ? [`sets how often per second the cycle ${controls.cycle} runs`, [controls.cycle]]
        : [`sets the part of ${controls.resources.join(', ')} that is rendered`, [...controls.resources]]
  const used = plan.levers.some((item) => item.id === id)
  return {
    id,
    kind: 'lever',
    because: [
      `${lever.description}: it ${what}`,
      `It goes from ${Math.min(...levels)} to ${Math.max(...levels)} and starts at ${lever.initial}`,
      used ? `${feature} declares it` : 'It has no effect, because nothing that it controls runs',
    ],
    related: [feature, ...related],
  }
}

function explainView(plan: Plan, { views }: Selection, id: Id): Explanation | null {
  const owned = views.get(id)
  if (!owned) return null
  const { item: view, feature } = owned
  const offered = plan.views.some((item) => item.id === id)
  return {
    id,
    kind: 'view',
    because: [
      view.description,
      offered
        ? `It shows ${view.resource}${view.stage === undefined ? '' : ` after the stage ${view.stage}`}, and costs nothing until it is selected`
        : `It cannot be shown: no feature declares ${view.resource}`,
    ],
    related: [feature, view.resource, ...(view.uses ?? [])],
  }
}

function explainInput(plan: Plan, id: Id): Explanation | null {
  const uses = inputUses(plan).filter((item) => item.id === id)
  if (!uses.length) return null
  const owners = uses.flatMap(({ owner }) => owner.module ?? owner.pass ?? owner.cycle ?? owner.resource)
  return {
    id,
    kind: 'input',
    because: [
      'The host supplies it for every frame, from a host module or the environment of the world',
      `It is read by ${[...new Set(uses.map((use) => use.by.replace(/,$/, '')))].join('; ')}`,
    ],
    related: [...new Set(owners.filter((owner) => owner !== undefined))],
  }
}

// ---------------------------------------------------------------- two plans

export type TableDiff = Readonly<{
  added: readonly Id[]
  removed: readonly Id[]
  /** Fields that differ, for ids that both plans have. */
  changed: readonly Readonly<{ id: Id; fields: readonly string[] }>[]
}>
export type PlanDiff = Readonly<{
  equal: boolean
  passes: TableDiff
  resources: TableDiff
  modules: TableDiff
  selected: readonly Readonly<{ feature: Id; before: string | null; after: string | null }>[]
  /** Whether passes that both plans have run in another order. */
  reordered: boolean
}>

/** Compares two plans, for example before and after a change of a document or a device. */
export function diffPlans(before: Plan, after: Plan): PlanDiff {
  // Versions, positions and slots follow from the rest and would repeat every change.
  const pass = ({ pass: item, method, feature, reads, writes, programs }: PlannedPass) => ({
    ...item,
    method,
    feature,
    reads: reads.map(({ read, from }) => [read, from !== null]),
    writes: writes.map(({ write, load }) => [write, load]),
    programs: programs.map((program) => program.key),
  })
  const resource = ({ resource: item, copies, writers, readers }: PlannedResource) => ({
    ...item,
    copies,
    writers: [...writers].sort(),
    readers: [...readers].sort(),
  })
  const passes = table(before.passes.map(pass), after.passes.map(pass))
  const resources = table(before.resources.map(resource), after.resources.map(resource))
  const modules = table(before.modules, after.modules)
  const features = new Set([...before.selected, ...after.selected].map((item) => item.feature))
  const choice = (plan: Plan, id: Id) =>
    plan.selected.find((item) => item.feature === id)?.implementation ?? null
  const selected = [...features]
    .map((feature) => ({ feature, before: choice(before, feature), after: choice(after, feature) }))
    .filter((item) => item.before !== item.after)
  const common = (plan: Plan, other: Plan) => {
    const ids = new Set(other.passes.map((item) => item.pass.id))
    return plan.passes.map((item) => item.pass.id).filter((id) => ids.has(id))
  }
  const reordered = common(before, after).join() !== common(after, before).join()
  const quiet = ({ added, removed, changed }: TableDiff) =>
    !added.length && !removed.length && !changed.length
  return freeze({
    equal: !reordered && !selected.length && [passes, resources, modules].every(quiet),
    passes,
    resources,
    modules,
    selected,
    reordered,
  })
}
function table(before: readonly { id: Id }[], after: readonly { id: Id }[]): TableDiff {
  const old = new Map(before.map((item) => [item.id, item as Record<string, unknown> & { id: Id }]))
  const now = new Map(after.map((item) => [item.id, item as Record<string, unknown> & { id: Id }]))
  const changed = [...now.values()].flatMap((item) => {
    const previous = old.get(item.id)
    if (!previous) return []
    const keys = new Set([...Object.keys(previous), ...Object.keys(item)])
    const fields = [...keys].filter((key) => canonical(previous[key]) !== canonical(item[key])).sort()
    return fields.length ? [{ id: item.id, fields }] : []
  })
  return {
    added: [...now.keys()].filter((id) => !old.has(id)),
    removed: [...old.keys()].filter((id) => !now.has(id)),
    changed,
  }
}
