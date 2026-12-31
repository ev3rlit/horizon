import { attempt, type Result } from '../engine'
import { canonical, freeze, same } from '../ir/data'
import { documentKey, parseDocument } from '../ir/document'
import { fail, type FaultPath } from '../ir/fault'
import { capabilitiesSchema } from '../ir/schema'
import { hashText } from '../shader/hash'
import type {
  Buffer,
  Capabilities,
  Capability,
  ExecutionPolicy,
  WorkOp,
  Cycle,
  Document,
  Id,
  Lever,
  Material,
  Pass,
  Plan,
  PlannedPass,
  PlannedResource,
  Read,
  Resource,
  Texture,
  Version,
  Write,
} from '../ir/types'
import { closure, similar, withMaterial, type Closure, type Library } from '../shader/closure'
import {
  Accesses,
  carried,
  isWhole,
  overlaps,
  partWritten,
  type PassNode,
  type ReadNode,
  type WriteNode,
} from './access'
import { libraryOf } from './closure'
import { cycleParts, isPlain, storageOf } from './cycles'
import { select, routedOutput, type Selection } from './select'
import {
  attachmentProblem,
  checkLimits,
  checkMips,
  checkPass,
  checkRead,
  checkResources,
  checkTargets,
  checkView,
  checkWrite,
  fitsCompute,
  missingNeeds,
} from './validate'

import { linkFar, hasFar } from '../far/link'
import { validateLayers } from '../lighting/layers'
import { validateLightingPolicy } from '../lighting/roles'
import { validateFramePlan } from '../features/frame/check'

const plans = new Map<string, Plan>()
const keys = new WeakMap<Capabilities, string>()
const cacheSize = 32

/** Turns a rendering document into the plan for one set of capabilities. The same document and
 * capabilities return the same plan. Throws an `EngineFault` that names what is wrong. */
export function compilePlan(
  document: Document,
  capabilities: Capabilities,
  execution?: ExecutionPolicy,
): Plan {
  const checked = parseDocument(document)
  const distant = hasFar(checked)
  if (distant) execution ??= { resolution: 'native', mode: 'auto', trace: 'counters' }
  let device = keys.get(capabilities)
  if (device === undefined) {
    const parsed = capabilitiesSchema.safeParse(capabilities)
    if (!parsed.success) {
      const [issue] = parsed.error.issues
      const path = issue.path.map((key) => (typeof key === 'number' ? key : String(key)))
      fail('schema', path, `Not valid capabilities: ${issue.message}`, {}, 'validation')
    }
    device = canonical(capabilities)
    if (Object.isFrozen(capabilities)) keys.set(capabilities, device)
  }
  // The whole text is the key. A hash could give two documents the same plan.
  const sourceKey = `${device}\n${documentKey(checked)}`
  const key = execution ? sourceKey + '\n' + canonical(execution) : sourceKey
  const known = plans.get(key)
  if (known) {
    plans.delete(key)
    plans.set(key, known)
    return known
  }
  // A standalone v1 volume may be fed by an analytical, non-scene source.
  // Only a linked producer or virtual receiver opts into the policy contract.
  if (
    checked.features.some(
      (f) =>
        f.id === 'lighting.receivers' ||
        f.id === 'lighting.history' ||
        f.id === 'lighting.capture' ||
        (f.version === 2 &&
          ['lighting.volume', 'lighting.refresh', 'lighting.irradiance'].includes(f.id)),
    )
  )
    validateLightingPolicy(checked, true)
  validateLayers(checked)
  let plan = build(
    checked,
    freeze(structuredClone(capabilities)),
    hashText(sourceKey),
    execution && structuredClone(execution),
  )
  if (distant) {
    plan = freeze({ ...plan, far: linkFar(plan) })
    validateFramePlan(plan)
  }
  plans.set(key, plan)
  if (plans.size > cacheSize) plans.delete(plans.keys().next().value!)
  return plan
}
/** Turns a document into a plan like `compilePlan` and returns a Result. */
export const compilePlanResult = (
  document: Document,
  capabilities: Capabilities,
  execution?: ExecutionPolicy,
): Result<Plan> =>
  attempt(() => compilePlan(document, capabilities, execution), 'compile', 'render.compile')

type Program = Readonly<{ material: Material | null; closure: Closure }>

function build(
  document: Document,
  capabilities: Capabilities,
  hash: string,
  execution?: ExecutionPolicy,
): Plan {
  const notes: string[] = []
  const selection = select(document, capabilities, execution)
  checkResources(selection, capabilities)
  const supported = new Set<Capability>(capabilities.supports)
  const library = usable(selection, supported, notes)
  const programs = new Map<PassNode, readonly Program[]>()
  const resources = new Map([...selection.resources].map(([id, { item }]) => [id, item]))

  const culled: Plan['culled'][number][] = []
  const missing = new Map<Id, Id[]>()
  const nodes: PassNode[] = []
  for (const { item, feature, path } of selection.passes.values()) {
    const found = programsOf(item, library, selection.materials, document, path)
    const node = nodeOf(item, feature, path, nodes.length, found, resources)
    const lacks = missingNeeds(node, supported)
    if (lacks.length) {
      culled.push({ pass: item.id, feature, reason: 'capability' })
      notes.push(`Pass ${item.id} is left out: ${capabilities.backend} lacks ${lacks.join(', ')}`)
      for (const { resource } of node.writes)
        missing.set(resource.id, [...(missing.get(resource.id) ?? []), item.id])
      continue
    }
    nodes.push(node)
    programs.set(node, found)
  }
  for (const node of nodes) {
    // `id.z` of a kernel is the layer, so all outputs have to agree on it.
    const layers = new Set(node.writes.map((write) => write.layer))
    if (node.pass.type === 'image' && layers.size > 1)
      fail('layer', node.path, `The outputs of the image pass ${node.pass.id} name different layers`, {
        pass: node.pass.id,
        layers: [...layers],
      })
  }
  const presents = nodes.filter((node) => node.pass.type === 'present')
  if (presents.length > 1)
    fail('duplicate', presents[1].path, 'A view shows one texture, but two passes present one', {
      passes: presents.map((node) => node.pass.id),
    })

  // Everything is checked before anything is removed. A branch that a parameter or a debug
  // view could switch on later must not turn out to be malformed then.
  const split = new Set(
    [...selection.cycles.values()].flatMap(({ item }) => ((item.parts ?? 1) > 1 ? [item.id] : [])),
  )
  for (const { item, path } of selection.resources.values()) {
    if (item.kind !== 'texture' || !item.depthChain) continue
    const { stages, initial } = item.depthChain
    const start = item.stages?.indexOf(stages[0]) ?? -1
    if (
      !item.format.startsWith('depth') ||
      !Number.isFinite(initial) ||
      initial < 0 ||
      initial > 1 ||
      start < 0 ||
      !stages.length ||
      stages.some((s, i) => item.stages?.[start + i] !== s)
    )
      fail(
        'depthClear',
        [...path, 'depthChain'],
        'A depth chain requires consecutive depth stages and an initial value in [0,1].',
      )
  }
  alignDepth(nodes)
  for (const node of nodes) {
    checkPass(node, selection)
    checkMips(node, selection)
    for (const write of node.writes) checkStage(write)
  }
  const accesses = new Accesses(nodes, resources, missing, split, ordersOf(document, nodes))
  for (const node of nodes) {
    for (const target of accesses.readsOf(node)) checkRead(node, target)
    for (const write of node.writes) checkWrite(write)
  }
  accesses.checkRings()
  checkIndirect(nodes, accesses, supported)
  checkCycles(nodes, accesses, selection, resources, notes)
  checkTargets(nodes, selection)
  const live = findLive(nodes, accesses, resources)
  const methods = new Map(nodes.map((node) => [node, methodOf(node, capabilities)] as const))
  const owners = new Map(selection.selected.map((s) => [s.feature, s.implementation]))
  const outputs = (n: PassNode) => (n.writes.length ? n.writes.map((t) => t.resource.id) : [n.pass.id])
  const operation = (n: PassNode, output: Id): WorkOp => {
    const implementation = owners.get(n.feature) ?? n.feature
    return {
      key: JSON.stringify([n.feature, implementation, n.pass.id, output]),
      feature: n.feature,
      implementation,
      pass: n.pass.id,
      output,
      method: methods.get(n)!,
      path: n.path,
      ...(n.pass.evaluation && { evaluation: n.pass.evaluation }),
      needs: [
        ...new Set(
          [...n.reads, ...n.sources, ...(n.depthRead ? [n.depthRead] : [])].map((r) => r.read.resource),
        ),
      ],
    }
  }
  if (execution) {
    if (
      execution.resolution !== 'native' ||
      !['reference', 'auto', 'forced'].includes(execution.mode) ||
      !['off', 'detail', 'counters'].includes(execution.trace) ||
      (execution.limits &&
        ['totalBytes', 'workBytes', 'cacheBytes'].some((k) => {
          const v = execution.limits![k as keyof typeof execution.limits]
          return !Number.isSafeInteger(v) || v < 0
        }))
    )
      fail('executionPolicy', ['execution'], 'Invalid execution policy')
    const force = execution.force
    if ((execution.mode === 'forced') !== !!force)
      fail('executionPolicy', ['execution', 'force'], 'Supply exactly one target in forced mode')
    if (force) {
      const matches = document.features.flatMap((feature) => {
        const target = routedOutput(feature, force.work)
        return target ? [{ feature: feature.id, ...target }] : []
      })
      const target = nodes.find((n) =>
        outputs(n).some(
          (o) =>
            operation(n, o).key === force.work ||
            matches.some((m) => m.feature === n.feature && m.pass === n.pass.id && m.output === o),
        ),
      )
      // Removing a tile classifier removes its output as well. Resolve the
      // forced route against a live raster in that same feature.
      const n =
        target ??
        (force.route === 'hardware'
          ? nodes.find(
              (n) =>
                live.has(n) && n.pass.type === 'raster' && matches.some((m) => m.feature === n.feature),
            )
          : undefined)
      if (!n || !live.has(n)) fail('executionRoute', ['execution', 'force'], 'The target is not live')
      if (n.pass.type === 'image' && force.route === 'compute' && fitsCompute(n, capabilities))
        methods.set(n, 'compute')
      else if (
        n.pass.type === 'image' &&
        force.route === 'direct' &&
        !attachmentProblem(n, capabilities)
      )
        methods.set(n, 'fragment')
      else if (!(
        ['hardware', 'tiles'].includes(force.route) && matches.some((m) => m.feature === n.feature)
      ))
        fail('executionRoute', ['execution', 'force'], 'Unsupported route for this operation')
    }
  }
  for (const node of nodes) checkLimits(node, methods.get(node)!, capabilities, notes)
  checkLevers(selection, nodes)

  for (const node of nodes)
    if (!live.has(node)) culled.push({ pass: node.pass.id, feature: node.feature, reason: 'unused' })
  const order = sort(
    nodes.filter((node) => live.has(node)),
    accesses,
  )
  if (!order.length) notes.push('Nothing is shown, read back or kept, so no pass is left to run')

  const cycles = new Map([...selection.cycles].map(([id, { item }]) => [id, item]))
  const versions = number(order)
  const passes = order.map((node): PlannedPass => {
    const reads = node.reads.map((target) => ({ read: target.read, from: seen(target, versions) }))
    const depth = depthOf(node, versions, order)
    const color = node.writes.filter((write) => !write.depth)
    return {
      pass: node.pass,
      feature: node.feature,
      method: methods.get(node)!,
      after: order.filter((other) => accesses.edges.get(other)!.has(node)).map((other) => other.pass.id),
      reads,
      writes: color.map((write) => ({
        write: write.write,
        to: versions.get(write)!,
        load: loadOf(write, order),
      })),
      ...(depth && { depth }),
      ...(node.sources.length && {
        sources: node.sources.map((target) => seen(target, versions)!),
      }),
      programs: programs.get(node)!.map(({ material, closure: reached }) => ({
        material: material?.id ?? null,
        key: programKey(node, methods.get(node)!, material, reached, library, resources),
      })),
    }
  })
  noteGaps(order, accesses, notes)
  noteForeign(order, accesses, notes)
  const planned = plannedResources(selection, order, passes, cycles, accesses)
  for (const cycle of cycles.values()) {
    const count = cycleParts(cycle, passes).length
    const used = passes.some((item) => item.pass.cycle === cycle.id)
    if (used && count < (cycle.parts ?? 1))
      notes.push(
        `Cycle ${cycle.id} asks for ${cycle.parts} parts, but its passes can only be split into ${count}`,
      )
  }
  const kept = new Set(passes.map((item) => item.pass.id))
  const usedCycles = new Set(passes.flatMap((item) => item.pass.cycle ?? []))
  const levers = [...selection.levers.values()]
    .map(({ item }) => item)
    .filter((lever) => leverIsUsed(lever, kept, planned, usedCycles))
  const sets = new Set(
    [...selection.passes.values()].flatMap(({ item }) =>
      item.type === 'raster' && item.materials ? [item.materials] : [],
    ),
  )
  for (const material of document.materials)
    for (const set of material.sets)
      if (!sets.has(set)) notes.push(`Material ${material.id} joins the set ${set}, which no pass draws`)
  const views = [...selection.views.values()].flatMap(({ item, path }) => {
    const resource = resources.get(item.resource)
    if (!resource) {
      notes.push(`Debug view ${item.id} is left out: no feature declares ${item.resource}`)
      return []
    }
    checkView(item, resource, path)
    closure(library, item.uses ?? [], [...path, 'uses'], `debug view ${item.id}`)
    return [item]
  })
  const ops = execution ? order.flatMap((n) => outputs(n).map((o) => operation(n, o))) : []
  return freeze({
    document,
    capabilities,
    hash,
    ...(execution && {
      work: { hash: hashText(canonical([2, hash, execution, ops])), policy: execution, ops },
    }),
    passes,
    resources: planned,
    cycles: [...cycles.values()].filter((cycle) => usedCycles.has(cycle.id)),
    levers,
    views,
    modules: [...library.modules.values()],
    slots: [...library.slots.values()],
    selected: selection.selected,
    culled,
    notes,
  })
}

/** Reading a mip or layer that nobody writes is allowed, but it is rarely meant. Transient
 * storage is shared, so such a place shows whatever another resource left there. */
function noteGaps(order: readonly PassNode[], accesses: Accesses, notes: string[]) {
  const known = new Set<Id>()
  for (const node of order)
    for (const { resource, read } of node.reads) {
      if (resource?.kind !== 'texture' || carried(resource) || known.has(resource.id)) continue
      if (node.pass.type !== 'raster' && node.pass.type !== 'image' && node.pass.type !== 'compute')
        continue
      known.add(resource.id)
      const { mips = 1, size, shape } = resource
      const writes = accesses.writersOf(resource.id)
      // How long a full chain is depends on the view, so only a missing second mip is certain.
      const levels = read.mip !== undefined ? [read.mip] : range(mips === 'full' ? 2 : mips)
      const layers =
        shape === 'cube' ? 6 : size.kind === 'fixed' && shape === '2d-array' ? (size.depth ?? 1) : 1
      const gaps = levels.flatMap((mip) => {
        const here = writes.filter((write) => write.mip === mip || write.mip === null)
        if (!here.length) return [`mip ${mip}`]
        if (here.some((write) => write.layer === null)) return []
        return range(layers)
          .filter((layer) => !here.some((write) => write.layer === layer))
          .map((layer) => (mip ? `layer ${layer} of mip ${mip}` : `layer ${layer}`))
      })
      if (gaps.length)
        notes.push(`${node.pass.id} reads ${resource.id}, but nothing writes its ${gaps.join(', ')}`)
    }
}
const range = (length: number) => Array.from({ length }, (_, i) => i)

/** What others share may be filled by the document of another view, which only the host can see. */
function noteForeign(order: readonly PassNode[], accesses: Accesses, notes: string[]) {
  const known = new Set<Id>()
  for (const node of order)
    for (const { resource } of accesses.readsOf(node)) {
      if (resource?.lifetime.kind !== 'external' || known.has(resource.id)) continue
      known.add(resource.id)
      if (!accesses.writersOf(resource.id).length)
        notes.push(
          `${node.pass.id} reads ${resource.id}, which no pass of this document fills. It stays empty until a view with a host pass for it has been drawn`,
        )
    }
}

/** Finds the passes that the document puts in order. A pass that does not run on this device is
 * skipped over, but an id that nobody declares is a mistake. */
function ordersOf(document: Document, nodes: readonly PassNode[]): PassNode[][] {
  if (!document.orders?.length) return []
  const running = new Map(nodes.map((node) => [node.pass.id, node]))
  const declared = new Set(
    document.features.flatMap((feature) =>
      feature.implementations.flatMap((item) => item.passes?.map((pass) => pass.id) ?? []),
    ),
  )
  return document.orders.map(({ passes }, i) =>
    passes.flatMap((id, k) => {
      if (!declared.has(id))
        fail('unknownPass', ['orders', i, 'passes', k], `An order names ${id}, which is not a pass`, {
          pass: id,
          similar: similar(id, [...declared]),
        })
      return running.get(id) ?? []
    }),
  )
}

// ---------------------------------------------------------------- programs

/** The modules and slots that this device can use. */
function usable(selection: Selection, supported: ReadonlySet<string>, notes: string[]): Library {
  const modules = [...selection.modules.values()].filter(({ item }) => {
    const lacks = item.fills ? (item.needs ?? []).filter((need) => !supported.has(need)) : []
    if (lacks.length)
      notes.push(`Module ${item.id} does not fill ${item.fills}: the device lacks ${lacks.join(', ')}`)
    return !lacks.length
  })
  const library = libraryOf(
    modules,
    [...selection.slots.values()].map(({ item }) => item),
  )
  for (const [slot, module] of library.fillers)
    if (!selection.slots.has(slot) && slot !== 'material.surface')
      notes.push(`Module ${module.id} fills ${slot}, which no feature declares as a slot`)
  return library
}

function programsOf(
  pass: Pass,
  library: Library,
  materials: readonly Material[],
  document: Document,
  path: FaultPath,
): Program[] {
  if (!('program' in pass)) return []
  const roots = pass.program.uses ?? []
  const at = [...path, 'program', 'uses']
  const own = pass.type === 'raster' && pass.materials ? materials : []
  const joined = own.filter(
    (material) => pass.type === 'raster' && material.sets.includes(pass.materials!),
  )
  // A set that no material joins draws nothing. Only a document without any materials draws
  // everything, with whatever `material.surface` falls back to.
  if (own.length && !joined.length) return []
  return (joined.length ? joined : [null]).map((material) => ({
    material,
    closure: closure(
      withMaterial(
        library,
        material,
        material ? ['materials', document.materials.indexOf(material)] : [],
      ),
      roots,
      at,
      `pass ${pass.id}`,
    ),
  }))
}

/** Identifies a program by everything that can change its text, so equal ones are shared. */
function programKey(
  node: PassNode,
  method: string,
  material: Material | null,
  reached: Closure,
  library: Library,
  resources: ReadonlyMap<Id, Resource>,
): string {
  const { pass } = node
  const shape = (resource: Resource | null | undefined) =>
    resource?.kind === 'texture'
      ? [resource.format, resource.shape, resource.lifetime.kind === 'history']
      : (resource?.fields ?? null)
  const supplied = withMaterial(library, material).fillers
  const text = canonical({
    method,
    program: 'program' in pass ? pass.program : null,
    uniforms: pass.uniforms,
    samplers: pass.samplers,
    writes: pass.writes?.map((write) => [write, shape(resources.get(write.resource))]),
    reads: node.reads.map((target) => [target.read, target.module, shape(target.resource)]),
    raster: pass.type === 'raster' ? { ...pass, id: null, description: null } : null,
    material: material && [material.id, material.doubleSided],
    modules: reached.modules,
    slots: reached.slots.map((slot) => [slot, supplied.get(slot.id)?.id ?? null]),
  })
  return `${pass.id}${material ? `:${material.id}` : ''}#${hashText(text)}`
}

// ---------------------------------------------------------------- nodes

function nodeOf(
  pass: Pass,
  feature: Id,
  path: FaultPath,
  index: number,
  programs: readonly Program[],
  resources: ReadonlyMap<Id, Resource>,
): PassNode {
  const modules = new Map(
    programs.flatMap((program) => program.closure.modules.map((item) => [item.id, item] as const)),
  )
  const node: PassNode = {
    pass,
    feature,
    path,
    index,
    modules: [...modules.values()],
    reads: [],
    sources: [],
    depthRead: null,
    writes: [],
  }
  const target = (read: Read, at: FaultPath, module: Id | null = null): ReadNode => ({
    read,
    path: at,
    module,
    resource: null,
    upTo: [],
    from: [],
    initial: false,
  })
  const write = (item: Write, at: FaultPath, depth = false) => {
    const resource = resources.get(item.resource)
    if (!resource)
      fail(
        'unknownResource',
        at,
        `Pass ${pass.id} writes ${item.resource}, but no feature in the document declares it`,
        {
          pass: pass.id,
          resource: item.resource,
          similar: similar(item.resource, [...resources.keys()]),
        },
      )
    const stages = resource.kind === 'texture' ? resource.stages : undefined
    node.writes.push({
      pass: node,
      write: item,
      path: at,
      resource,
      stage: Math.max(0, stages?.indexOf(item.stage ?? '') ?? 0),
      ...partWritten(pass, item, resource),
      mode: item.mode ?? 'replace',
      commutes: item.commutes ?? false,
      depth,
      swap: false,
      prior: [],
    })
  }
  if (pass.type === 'copy' || pass.type === 'readback' || pass.type === 'present') {
    // `from` and `to` name the resources. A read or write beside them says which part is meant.
    const only = <T extends Read | Write>(list: readonly T[] | undefined, id: Id, field: string) => {
      if (list && (list.length !== 1 || list[0].resource !== id))
        fail(
          'usage',
          [...path, field],
          `The ${pass.type} pass ${pass.id} can only have ${id} in ${field}`,
          {
            pass: pass.id,
            resource: id,
          },
        )
      return list?.[0]
    }
    const from = only(pass.reads, pass.from, 'reads')
    const single =
      (pass.type === 'readback' && resources.get(pass.from)?.kind === 'texture') ||
      (pass.type === 'copy' && pass.writes?.[0]?.mip !== undefined)
    node.reads.push(
      target({ resource: pass.from, as: 'from', ...(single && { mip: 0 }), ...from }, [...path, 'from']),
    )
    if (pass.type === 'copy') {
      const to = only(pass.writes, pass.to, 'writes')
      write(to ?? { resource: pass.to, as: 'to' }, [...path, 'to'])
    } else if (pass.writes?.length)
      fail('usage', [...path, 'writes'], `The ${pass.type} pass ${pass.id} cannot write a resource`, {
        pass: pass.id,
      })
    return node
  }
  pass.reads?.forEach((read, i) => node.reads.push(target(read, [...path, 'reads', i])))
  for (const module of node.modules)
    for (const read of module.reads ?? [])
      if (!node.reads.some((other) => same(other.read, read)))
        node.reads.push(target(read, [...path, 'program', 'uses', module.id], module.id))
  pass.writes?.forEach((item, i) => write(item, [...path, 'writes', i]))
  if (pass.type === 'raster' && pass.depth) {
    const { resource, stage, layer, clear } = pass.depth
    const at = [...path, 'depth']
    if (pass.depth.write === false) {
      if (clear !== undefined)
        fail(
          'usage',
          [...at, 'clear'],
          `Pass ${pass.id} clears a depth texture that it does not write`,
          {
            pass: pass.id,
            resource,
          },
        )
      node.depthRead = target({ resource, as: 'depth', stage }, at)
    } else
      write(
        {
          resource,
          as: 'depth',
          stage,
          layer,
          clear,
          mode: clear === undefined ? 'modify' : 'replace',
          // A depth test keeps the nearest value whatever the order of the draws.
          ...(pass.depth.compare !== 'always' && pass.depth.compare !== 'equal' && { commutes: true }),
        },
        at,
        true,
      )
  }
  const source = (resource: Id, at: FaultPath) =>
    node.sources.push(target({ resource, as: 'source' }, at))
  if (pass.type === 'raster') {
    pass.vertices?.forEach((item, i) => source(item.buffer, [...path, 'vertices', i, 'buffer']))
    if (pass.indices) source(pass.indices, [...path, 'indices'])
    if ('args' in pass.draw) source(pass.draw.args, [...path, 'draw', 'args'])
  }
  if (pass.type === 'compute' && 'indirect' in pass.workgroups)
    source(pass.workgroups.indirect, [...path, 'workgroups', 'indirect'])
  return node
}

/** Passes that share a stage of a depth texture clear it together: whichever runs first clears,
 * to the value that any of them names. */
function alignDepth(nodes: readonly PassNode[]): void {
  const groups = new Map<string, WriteNode[]>()
  for (const node of nodes)
    for (const write of node.writes) {
      if (!write.depth || !write.commutes) continue
      const key = JSON.stringify([write.resource.id, write.stage, write.layer])
      groups.set(key, [...(groups.get(key) ?? []), write])
    }
  for (const group of groups.values()) {
    const first = group[0]
    const chain = first.resource.kind === 'texture' ? first.resource.depthChain : undefined
    if (chain && chain.stages.includes(first.write.stage!)) {
      // Preserve the previous stage as an input. A later stage can still be
      // the first live writer when the earlier feature was culled or disabled.
      const previous = [...groups.values()].some(
        ([other]) =>
          other.resource.id === first.resource.id &&
          other.stage < first.stage &&
          other.layer === first.layer &&
          chain.stages.includes(other.write.stage!),
      )
      for (const write of group) {
        if (write.write.clear !== undefined && write.write.clear !== chain.initial)
          fail('depthClear', [...write.path, 'clear'], 'Depth clear differs from the attachment chain.')
        write.mode = previous ? 'modify' : 'replace'
        write.write = { ...write.write, mode: write.mode, clear: chain.initial }
      }
      continue
    }
    const named = group.filter((write) => write.write.clear !== undefined)
    if (!named.length) continue
    const other = named.find((write) => write.write.clear !== named[0].write.clear)
    if (other)
      fail(
        'depthClear',
        [...other.path, 'clear'],
        `Passes ${named[0].pass.pass.id} and ${other.pass.pass.id} clear ${other.resource.id} to different depths in one stage`,
        { resource: other.resource.id, passes: [named[0].pass.pass.id, other.pass.pass.id] },
      )
    for (const write of group) {
      write.mode = 'replace'
      write.write = { ...write.write, mode: 'replace', clear: named[0].write.clear }
    }
  }
}

function checkStage(write: WriteNode): void {
  const { resource, path } = write
  const stages = resource.kind === 'texture' ? resource.stages : undefined
  const { stage } = write.write
  if (stages ? stage !== undefined && stages.includes(stage) : stage === undefined) return
  if (stages && stage === undefined)
    fail(
      'missingStage',
      path,
      `${write.pass.pass.id} writes ${resource.id} without naming one of its stages: ${stages.join(', ')}`,
      { pass: write.pass.pass.id, resource: resource.id, stages },
    )
  fail(
    'unknownStage',
    [...path, 'stage'],
    stages
      ? `${resource.id} has no stage ${stage}. Its stages are ${stages.join(', ')}`
      : `${resource.id} declares no stages, so a write must not name one`,
    { resource: resource.id, stage: stage ?? null, stages: stages ?? [] },
  )
}

// ---------------------------------------------------------------- rules across passes

/** A device without indirect draws takes the counts from the copy that the host keeps. */
function checkIndirect(
  nodes: readonly PassNode[],
  accesses: Accesses,
  supported: ReadonlySet<Capability>,
): void {
  for (const node of nodes)
    for (const { resource, path, read } of node.sources) {
      if (resource?.kind !== 'buffer')
        fail('usage', path, `${read.resource} is a texture, but ${node.pass.id} uses it as a buffer`, {
          pass: node.pass.id,
          resource: read.resource,
        })
      if (path.at(-1) !== 'args' && path.at(-1) !== 'indirect') continue
      if (supported.has('indirect')) continue
      const writer = accesses.writersOf(resource.id).find((write) => write.pass.pass.type !== 'host')
      if (writer)
        fail(
          'indirect',
          path,
          `Pass ${node.pass.id} draws with records that ${writer.pass.pass.id} makes on the GPU, and this device has no indirect draws. Fill ${resource.id} in a host pass, or give the feature an implementation that needs indirect`,
          { pass: node.pass.id, resource: resource.id, writer: writer.pass.pass.id },
        )
    }
}

/** Checks what a cycle that skips frames or is spread over them must not do. */
function checkCycles(
  nodes: readonly PassNode[],
  accesses: Accesses,
  selection: Selection,
  resources: ReadonlyMap<Id, Resource>,
  notes: string[],
): void {
  const unit = (node: PassNode) => {
    const cycle = node.pass.cycle === undefined ? undefined : selection.cycles.get(node.pass.cycle)?.item
    return cycle && !isPlain(cycle) ? cycle : null
  }
  for (const [id, resource] of resources) {
    const writers = accesses.writersOf(id)
    const units = new Set(writers.map((write) => unit(write.pass)))
    const split = [...units].find((cycle) => (cycle?.parts ?? 1) > 1 || cycle?.interpolate)
    if (split && resource.lifetime.kind === 'external')
      fail(
        'cycleTarget',
        writers.find((write) => unit(write.pass) === split)!.path,
        `Cycle ${split.id} is spread over frames, but ${id} is ${resource.lifetime.kind} and cannot be hidden until the work is complete`,
        { cycle: split.id, resource: id, lifetime: resource.lifetime.kind },
      )
    if (units.size < 2) continue
    const passes = writers.map((write) => write.pass.pass.id)
    if (split || !carried(resource))
      fail(
        'mixedCycles',
        writers[1].path,
        split
          ? `${passes.join(', ')} write ${id} at different rates, so the cycle ${split.id} can neither be split nor interpolated`
          : `${passes.join(', ')} write ${id} at different rates, so it has to be persistent instead of ${resource.lifetime.kind}`,
        { resource: id, passes, cycles: [...units].map((cycle) => cycle?.id ?? null) },
      )
  }
  const seen = new Set<string>()
  for (const node of nodes) {
    const cycle = unit(node)
    if ((cycle?.parts ?? 1) < 2) continue
    for (const target of node.reads)
      for (const write of target.upTo) {
        const key = `${cycle!.id} ${write.resource.id}`
        if (unit(write.pass) !== null || seen.has(key)) continue
        seen.add(key)
        notes.push(
          `Cycle ${cycle!.id} reads ${write.resource.id}, which ${write.pass.pass.id} makes again in every frame, so its parts may see different content`,
        )
      }
  }
}

function checkLevers(selection: Selection, nodes: readonly PassNode[]): void {
  const scaled = new Map<Id, Id>()
  for (const { item: lever, path } of selection.levers.values()) {
    const { controls, levels } = lever
    const [low, high] = [Math.min(...levels), Math.max(...levels)]
    const at = [...path, 'controls']
    if (lever.initial < low || lever.initial > high)
      fail('lever', [...path, 'initial'], `Lever ${lever.id} starts outside its levels`, {
        lever: lever.id,
        initial: lever.initial,
        levels,
      })
    if (controls.kind === 'uniform') {
      const owner = selection.passes.get(controls.pass)
      const node = nodes.find((item) => item.pass.id === controls.pass)
      if (!owner)
        fail('lever', [...at, 'pass'], `Lever ${lever.id} controls the unknown pass ${controls.pass}`, {
          lever: lever.id,
          pass: controls.pass,
        })
      const groups = [owner.item.uniforms, ...(node?.modules.map((module) => module.uniforms) ?? [])]
      const uniform = groups.map((group) => group?.[controls.name]).find(Boolean)
      if (node && (!uniform || !/^[fiu]32$/.test(uniform.type)))
        fail('lever', [...at, 'name'], `Pass ${controls.pass} has no scalar uniform ${controls.name}`, {
          lever: lever.id,
          pass: controls.pass,
          uniform: controls.name,
          known: groups.flatMap((group) => Object.keys(group ?? {})),
        })
    } else if (controls.kind === 'rate') {
      const cycle = selection.cycles.get(controls.cycle)?.item
      if (cycle?.update.kind !== 'frequency' || low <= 0)
        fail(
          'lever',
          [...at, 'cycle'],
          `Lever ${lever.id} sets hertz, so it needs positive levels and a cycle with a frequency`,
          { lever: lever.id, cycle: controls.cycle, update: cycle?.update.kind ?? null, levels },
        )
    } else {
      if (low <= 0 || high > 1)
        fail(
          'lever',
          [...path, 'levels'],
          `Lever ${lever.id} scales textures, so its levels lie in (0, 1]`,
          {
            lever: lever.id,
            levels,
          },
        )
      for (const id of controls.resources) {
        const resource = selection.resources.get(id)?.item
        const kind = resource?.lifetime.kind
        if (resource?.kind !== 'texture' || kind === 'persistent' || kind === 'external')
          fail(
            'lever',
            [...at, 'resources'],
            `Lever ${lever.id} can scale textures that are made again, but not ${id}`,
            { lever: lever.id, resource: id, lifetime: kind ?? null },
          )
        if (scaled.has(id))
          fail('lever', [...at, 'resources'], `Two levers scale ${id}`, {
            resource: id,
            levers: [scaled.get(id), lever.id],
          })
        scaled.set(id, lever.id)
      }
    }
  }
  for (const node of nodes) {
    if (node.pass.type !== 'image' && node.pass.type !== 'raster' && node.pass.type !== 'copy') continue
    const targets = [
      ...node.writes.map((write) => write.resource.id),
      ...(node.depthRead?.resource ? [node.depthRead.resource.id] : []),
      ...(node.pass.type === 'copy' ? [node.pass.from] : []),
    ]
    const used = new Set(targets.map((id) => scaled.get(id) ?? null))
    if (used.size > 1)
      fail(
        'lever',
        node.path,
        `Pass ${node.pass.id} writes ${targets.join(', ')} together, so one lever has to scale all of them`,
        { pass: node.pass.id, resources: targets, levers: [...used] },
      )
  }
}
const leverIsUsed = (
  { controls }: Lever,
  passes: ReadonlySet<Id>,
  resources: readonly PlannedResource[],
  cycles: ReadonlySet<Id>,
) =>
  controls.kind === 'uniform'
    ? passes.has(controls.pass)
    : controls.kind === 'rate'
      ? cycles.has(controls.cycle)
      : resources.some((item) => controls.resources.includes(item.resource.id))

/** A pass that fills one layer or a cube is drawn: colour targets stay compressed on GPUs that decompress
 * storage textures (Apple, Arm and AMD before RDNA 2), and Metal compiles a fragment shader in half
 * of the time, because every kind of texture that a shader names costs it about 60 ms. A pass
 * that fills many layers runs as one dispatch, because a draw reaches one layer only. */
function methodOf(node: PassNode, capabilities: Capabilities): PlannedPass['method'] {
  const { pass } = node
  if (pass.type !== 'image') return pass.type
  const problem = attachmentProblem(node, capabilities)
  const flat = node.writes.every(
    ({ write, resource }) =>
      write.layer !== undefined ||
      (resource.kind === 'texture' && ['2d', 'cube'].includes(resource.shape ?? '2d')),
  )
  if ((!flat || problem) && fitsCompute(node, capabilities)) return 'compute'
  if (problem)
    fail('attachments', [...node.path, 'writes'], `Pass ${pass.id} cannot run: ${problem}`, {
      pass: pass.id,
      outputs: node.writes.map(({ resource }) => [resource.id, (resource as Texture).format]),
    })
  return 'fragment'
}

// ---------------------------------------------------------------- what is needed, and when

function findLive(
  nodes: readonly PassNode[],
  accesses: Accesses,
  resources: ReadonlyMap<Id, Resource>,
): Set<PassNode> {
  const live = new Set<PassNode>()
  const queue: PassNode[] = []
  const need = (node: PassNode) => {
    if (live.has(node)) return
    live.add(node)
    queue.push(node)
  }
  const observed = ({ lifetime }: Resource) =>
    lifetime.kind === 'external' || (lifetime.kind === 'persistent' && lifetime.scope !== 'view')
  for (const node of nodes)
    if (node.pass.effect || node.pass.type === 'present' || node.pass.type === 'readback') need(node)
  // Other views and the host can see these, whether or not this view reads them again.
  for (const [id, resource] of resources)
    if (observed(resource)) for (const write of accesses.final(id)) need(write.pass)
  while (queue.length) {
    const node = queue.pop()!
    for (const { resource, from, initial } of accesses.readsOf(node)) {
      if (!resource) continue
      for (const write of from) need(write.pass)
      // What is there before the frame is what the previous frame left behind.
      if (initial) for (const write of accesses.final(resource.id)) need(write.pass)
    }
    for (const write of node.writes)
      if (write.mode === 'modify') {
        for (const other of write.prior) need(other.pass)
        if (carried(write.resource))
          for (const other of accesses.final(write.resource.id)) need(other.pass)
      }
  }
  return live
}

/** Orders passes so that each follows what it waits for. Among passes that could run next it
 * prefers one with the attachments of the last draw, then the order of the document. */
function sort(nodes: readonly PassNode[], accesses: Accesses): PassNode[] {
  const waiting = new Map(nodes.map((node) => [node, 0]))
  for (const node of nodes)
    for (const next of accesses.edges.get(node)!.keys())
      if (waiting.has(next)) waiting.set(next, waiting.get(next)! + 1)
  const ready = nodes.filter((node) => !waiting.get(node))
  const order: PassNode[] = []
  let last: string | null = null
  while (ready.length) {
    ready.sort((a, b) => a.index - b.index)
    const matching = last === null ? -1 : ready.findIndex((node) => attachments(node) === last)
    const [node] = ready.splice(Math.max(0, matching), 1)
    order.push(node)
    last = attachments(node)
    for (const next of accesses.edges.get(node)!.keys())
      if (waiting.has(next)) {
        const left = waiting.get(next)! - 1
        waiting.set(next, left)
        if (!left) ready.push(next)
      }
  }
  return order
}
const attachments = (node: PassNode): string | null =>
  node.pass.type === 'raster'
    ? JSON.stringify([
        node.writes.map((write) => [write.resource.id, write.mip, write.layer]),
        node.depthRead?.read.resource ?? null,
      ])
    : null

function number(order: readonly PassNode[]): Map<WriteNode, Version> {
  const versions = new Map<WriteNode, Version>()
  const counts = new Map<Id, number>()
  for (const node of order)
    for (const write of node.writes) {
      const version = (counts.get(write.resource.id) ?? 0) + 1
      counts.set(write.resource.id, version)
      versions.set(write, { resource: write.resource.id, version })
    }
  return versions
}
function seen(target: ReadNode, versions: ReadonlyMap<WriteNode, Version>): Version | null {
  if (!target.resource) return null
  const resource = target.resource.id
  if (target.read.previous !== undefined) return { resource, version: -target.read.previous }
  const found = target.from.map((write) => versions.get(write)?.version ?? 0)
  return { resource, version: Math.max(0, ...found) }
}

/** Load operation when every pass runs. The scheduler repeats this when some are skipped. */
function loadOf(write: WriteNode, order: readonly PassNode[]): 'clear' | 'load' | 'discard' {
  const { pass } = write.pass
  const at = order.indexOf(write.pass)
  const earlier = order
    .slice(0, at)
    .flatMap((node) => node.writes)
    .filter((other) => other.resource.id === write.resource.id && overlaps(other, write))
  return loadRule({
    whole: isWhole(pass, write.write),
    swap: write.swap,
    modify: write.mode === 'modify',
    carried: carried(write.resource),
    earlier: earlier.length > 0,
    sibling: earlier.some((other) => other.stage === write.stage && other.commutes && write.commutes),
    ...(write.depth &&
      write.resource.kind === 'texture' &&
      write.resource.depthChain?.stages.includes(write.write.stage!) && {
        chain: earlier.some(
          (other) =>
            other.depth &&
            other.resource.kind === 'texture' &&
            other.resource.depthChain?.stages.includes(other.write.stage!),
        ),
      }),
  })
}
/** The one rule for what a target holds before a pass changes it. */
export function loadRule(
  facts: Readonly<{
    /** Nothing has to be cleared for the pass, see `isWhole`. */
    whole: boolean
    swap: boolean
    chain?: boolean
    modify: boolean
    carried: boolean
    /** An overlapping write came before it in this frame. */
    earlier: boolean
    /** One of those commutes with it, so they replace the content together. */
    sibling: boolean
  }>,
): 'clear' | 'load' | 'discard' {
  if (facts.chain !== undefined) return facts.chain ? 'load' : 'clear'
  if (facts.swap) return facts.whole ? 'discard' : 'clear'
  if (facts.modify) return facts.earlier || facts.carried ? 'load' : 'clear'
  if (facts.whole) return 'discard'
  return facts.sibling ? 'load' : 'clear'
}

function depthOf(
  node: PassNode,
  versions: ReadonlyMap<WriteNode, Version>,
  order: readonly PassNode[],
): PlannedPass['depth'] {
  if (node.depthRead) return { from: seen(node.depthRead, versions), to: null, load: 'load', clear: 0 }
  const write = node.writes.find((item) => item.depth)
  if (!write) return undefined
  const to = versions.get(write)!
  const load = loadOf(write, order) === 'load' ? 'load' : 'clear'
  // Depth is reversed, so 0 is the far plane.
  const clear = typeof write.write.clear === 'number' ? write.write.clear : 0
  return { from: load === 'load' ? { ...to, version: to.version - 1 } : null, to, load, clear }
}

// ---------------------------------------------------------------- storage

function plannedResources(
  selection: Selection,
  order: readonly PassNode[],
  passes: readonly PlannedPass[],
  cycles: ReadonlyMap<Id, Cycle>,
  accesses: Accesses,
): PlannedResource[] {
  const found: PlannedResource[] = []
  for (const { item, feature } of selection.resources.values()) {
    const touches = order.map((node) => ({
      writes: node.writes.filter((write) => write.resource.id === item.id),
      reads: accesses.readsOf(node).filter((target) => target.resource?.id === item.id),
    }))
    const at = touches.flatMap(({ writes, reads }, i) => (writes.length || reads.length ? [i] : []))
    if (!at.length) continue
    const writers = at.filter((i) => touches[i].writes.length)
    const readers = at.filter((i) => touches[i].reads.length)
    const storage = storageOf(
      {
        id: item.id,
        carried: carried(item),
        frames: item.lifetime.kind === 'history' ? item.lifetime.frames : 0,
        writers: writers.map((i) => passes[i]),
        readers: readers.map((i) => ({
          planned: passes[i],
          blend: touches[i].reads.some((target) => target.read.blend),
        })),
        swaps: touches.some(({ writes }) => writes.some((write) => write.swap)),
      },
      cycles,
    )
    found.push({
      resource: item.kind === 'buffer' ? withUsage(item, order) : item,
      feature,
      writers: writers.map((i) => passes[i].pass.id),
      readers: readers.map((i) => passes[i].pass.id),
      first: at[0],
      last: at.at(-1)!,
      slot: null,
      copies: storage.copies,
    })
  }
  return share(found, passes, cycles)
}

/** Fills in how a buffer is used, which a document only has to say about buffers that the
 * host makes. */
function withUsage(buffer: Buffer, order: readonly PassNode[]): Buffer {
  const usage = new Set(buffer.usage)
  for (const { pass, reads, writes } of order) {
    if ('program' in pass) {
      if (reads.some((target) => target.resource?.id === buffer.id)) usage.add('storage')
      if (writes.some((write) => write.resource.id === buffer.id)) usage.add('storage')
    }
    if (pass.type === 'raster') {
      if (pass.vertices?.some((item) => item.buffer === buffer.id)) usage.add('vertex')
      if (pass.indices === buffer.id) usage.add('index')
      if ('args' in pass.draw && pass.draw.args === buffer.id) usage.add('indirect')
    }
    if (
      pass.type === 'compute' &&
      'indirect' in pass.workgroups &&
      pass.workgroups.indirect === buffer.id
    )
      usage.add('indirect')
  }
  // A buffer that is only filled, copied or read back still has to be made as something.
  if (!usage.size) usage.add('storage')
  return {
    ...buffer,
    usage: (['vertex', 'index', 'indirect', 'storage'] as const).filter((u) => usage.has(u)),
  }
}

/** Lets transient resources share storage when their descriptions are identical and one is
 * finished before the other begins. WebGPU cannot place two textures in the same memory, so
 * a merely similar description does not help. */
function share(
  resources: readonly PlannedResource[],
  passes: readonly PlannedPass[],
  cycles: ReadonlyMap<Id, Cycle>,
): PlannedResource[] {
  const slots = new Map<string, number[]>()
  const byId = new Map(resources.map((item) => [item.resource.id, item.resource]))
  const assigned = new Map<Id, string>()
  const single = (item: PlannedResource) => {
    // The result of a cycle that skips frames has to survive the frames it skips.
    const rate = (name: Id) => {
      const cycle = cycles.get(passes.find((entry) => entry.pass.id === name)?.pass.cycle ?? '')
      return cycle && !isPlain(cycle) ? cycle : null
    }
    const units = new Set([...item.writers, ...item.readers].map(rate))
    const [unit] = units
    return units.size === 1 && (!unit || (unit.parts ?? 1) === 1)
  }
  for (const item of [...resources].sort((a, b) => a.first - b.first)) {
    const { resource } = item
    if (resource.lifetime.kind !== 'transient' || item.copies !== 1 || !item.writers.length) continue
    if (!single(item)) continue
    const kind = hashText(canonical(shapeOf(resource, byId)))
    const ends = slots.get(kind) ?? []
    let index = ends.findIndex((end) => end < item.first)
    if (index < 0) index = ends.length
    ends[index] = item.last
    slots.set(kind, ends)
    const label = resource.kind === 'texture' ? resource.format : resource.struct
    assigned.set(resource.id, `${label}.${kind.slice(0, 8)}.${index}`)
  }
  return resources.map((item) => ({ ...item, slot: assigned.get(item.resource.id) ?? null }))
}
function shapeOf(resource: Resource, resources: ReadonlyMap<Id, Resource>): unknown {
  if (resource.kind === 'buffer')
    return [resource.fields.map((field) => field.type), resource.count, resource.usage]
  const size = (texture: Texture): unknown => {
    const { size: extent } = texture
    if (extent.kind === 'fixed') return [extent.width, extent.height]
    const base = resources.get(extent.to)
    // A size that follows a texture outside the plan can only equal itself.
    return [base?.kind === 'texture' ? size(base) : extent.to, extent.scale[0] / extent.scale[1]]
  }
  return [
    resource.format,
    resource.shape ?? '2d',
    resource.mips ?? 1,
    resource.size.depth ?? 1,
    size(resource),
  ]
}
