import type { Id, Module, Pass, Read, Resource, Write } from '../ir/types'
import { fail, type FaultPath } from '../ir/fault'
import { similar } from '../shader/closure'

/** One write of a pass, with the depth attachment treated like any other. */
export type WriteNode = {
  readonly pass: PassNode
  write: Write
  readonly path: FaultPath
  readonly resource: Resource
  /** Index into the stages of the resource, 0 when it has none. */
  readonly stage: number
  /** Null for all mips, and for a buffer. */
  readonly mip: number | null
  /** Null for all layers. */
  readonly layer: number | null
  mode: 'replace' | 'modify'
  readonly commutes: boolean
  readonly depth: boolean
  /** An image pass that reads what it replaces gets a second copy to write to. */
  swap: boolean
  /** Overlapping writes that come earlier, nearest stage last. Filled once order is known. */
  prior: WriteNode[]
}
export type ReadNode = {
  readonly read: Read
  readonly path: FaultPath
  /** Module that brought the read, or null for the pass itself. */
  readonly module: Id | null
  /** Null when an optional resource is absent. */
  resource: Resource | null
  /** Every overlapping write whose effect may be visible, whether or not it is hidden later. */
  upTo: WriteNode[]
  /** Writes whose content really reaches the reader. */
  from: WriteNode[]
  /** Content from before the frame may still show. */
  initial: boolean
}
export type PassNode = {
  readonly pass: Pass
  readonly feature: Id
  readonly path: FaultPath
  readonly index: number
  readonly modules: readonly Module[]
  readonly reads: ReadNode[]
  /** Vertex, index and indirect buffers. */
  readonly sources: ReadNode[]
  /** A depth attachment that is only tested. */
  depthRead: ReadNode | null
  readonly writes: WriteNode[]
}
/** Null as the resource means that the document itself put the passes in this order. */
export type Edge = Readonly<{ from: PassNode; to: PassNode; resource: Id | null; reason: string }>

/** Content that outlives the frame, so a frame may start by reading or changing it. */
export const carried = (resource: Resource): boolean =>
  resource.lifetime.kind === 'persistent' || resource.lifetime.kind === 'external'

/** The part of a resource that an access touches. Null stands for all mips or layers. */
export type Part = Readonly<{ mip: number | null; layer: number | null }>
const meets = (a: number | null, b: number | null) => a === null || b === null || a === b
/** Whether two parts of one resource have something in common. */
export const overlaps = (a: Part, b: Part): boolean => meets(a.mip, b.mip) && meets(a.layer, b.layer)
/** The part that a read can see. */
export const partRead = (read: Read): Part => ({ mip: read.mip ?? null, layer: read.layer ?? null })

const singleMip = (resource: Resource) =>
  resource.kind === 'buffer' || resource.mips === undefined || resource.mips === 1
/** The part that a write changes. A copy that names no mip on either side takes the whole chain. */
export function partWritten(pass: Pass, write: Write, resource: Resource): Part {
  const layer = write.layer ?? null
  if (resource.kind === 'buffer') return { mip: null, layer }
  const named = pass.type !== 'copy' || write.mip !== undefined || pass.reads?.[0]?.mip !== undefined
  return { mip: named || singleMip(resource) ? (write.mip ?? 0) : null, layer }
}
/** Whether nothing has to be cleared for a pass that replaces a target. Image and copy passes write
 * every texel. Compute and host passes may leave some out, and say with `clear` what these hold. */
export const isWhole = (pass: Pass, write: Write): boolean => {
  if (pass.type === 'raster' || write.blend || write.commutes) return false
  return pass.type === 'image' || pass.type === 'copy' || write.clear === undefined
}
/** Whether nothing written before `write` can show through it for this reader. */
function covers(write: WriteNode, { mip, layer }: Part): boolean {
  // A frame may skip a pass with a condition, and then the content before it stays visible.
  if (write.mode === 'modify' || write.pass.pass.when) return false
  if (write.resource.kind === 'buffer') return true
  return (
    (write.layer === null || write.layer === layer) &&
    (write.mip === null || write.mip === mip || singleMip(write.resource))
  )
}

/** Decides which write each read sees and which pass has to wait for which. */
export class Accesses {
  readonly edges = new Map<PassNode, Map<PassNode, Edge>>()
  private readonly writers = new Map<Id, WriteNode[]>()
  /** Pairs in one stage whose order other resources determine. */
  private readonly ordered = new Map<WriteNode, Set<WriteNode>>()
  private readonly ranks = new Map<WriteNode, number>()

  constructor(
    readonly nodes: readonly PassNode[],
    readonly resources: ReadonlyMap<Id, Resource>,
    /** Writers that this device cannot run, by resource. They explain a missing producer. */
    readonly missing: ReadonlyMap<Id, readonly Id[]>,
    /** Cycles whose work takes more than one frame. */
    readonly split: ReadonlySet<Id>,
    /** Passes that the document puts one after another. */
    readonly orders: readonly (readonly PassNode[])[],
  ) {
    for (const node of nodes) {
      this.edges.set(node, new Map())
      for (const write of node.writes) {
        const list = this.writers.get(write.resource.id) ?? []
        list.push(write)
        this.writers.set(write.resource.id, list)
      }
    }
    const pairs = this.conflicts()
    for (const node of nodes)
      for (const read of this.readsOf(node)) this.resolve(node, read, !pairs.length)
    this.connect()
    if (pairs.length) {
      this.order(pairs)
      for (const node of nodes) for (const read of this.readsOf(node)) this.resolve(node, read, true)
      for (const edges of this.edges.values()) edges.clear()
      this.connect()
    }
    for (const node of nodes)
      for (const write of node.writes)
        write.prior = this.prune(
          this.all(write).filter((other) => this.before(other, write)),
          write,
        ).kept
  }

  readsOf(node: PassNode): ReadNode[] {
    return [...node.reads, ...node.sources, ...(node.depthRead ? [node.depthRead] : [])]
  }
  writersOf(resource: Id): readonly WriteNode[] {
    return this.writers.get(resource) ?? []
  }
  /** The writes that make up what a resource holds when the frame is over. */
  final(resource: Id): WriteNode[] {
    return this.prune([...this.writersOf(resource)], { mip: null, layer: null }).kept
  }

  private all(write: WriteNode): WriteNode[] {
    return this.writersOf(write.resource.id).filter((other) => other !== write && overlaps(other, write))
  }
  private before(a: WriteNode, b: WriteNode): boolean {
    return a.stage < b.stage || (a.stage === b.stage && !!this.ordered.get(a)?.has(b))
  }

  /** Steps from the first write of the stage, along the order that other resources gave. */
  private rank(write: WriteNode): number {
    const known = this.ranks.get(write)
    if (known !== undefined) return known
    let rank = 0
    for (const [other, after] of this.ordered)
      if (after.has(write)) rank = Math.max(rank, this.rank(other) + 1)
    this.ranks.set(write, rank)
    return rank
  }

  /** Overlapping writes in one stage that do not both commute. */
  private conflicts(): [WriteNode, WriteNode][] {
    const pairs: [WriteNode, WriteNode][] = []
    for (const list of this.writers.values())
      list.forEach((a, i) => {
        for (const b of list.slice(i + 1)) {
          if (a.stage !== b.stage || !overlaps(a, b)) continue
          if (a.pass === b.pass)
            fail(
              'writesTwice',
              b.path,
              `Pass ${a.pass.pass.id} writes ${a.resource.id} twice at the same place`,
              { pass: a.pass.pass.id, resource: a.resource.id },
            )
          if (!a.commutes || !b.commutes) pairs.push([a, b])
          else if (a.mode !== b.mode)
            fail(
              'mixedModes',
              b.path,
              `Passes ${a.pass.pass.id} and ${b.pass.pass.id} commute on ${a.resource.id}, but one replaces it and the other modifies it, so their order does matter`,
              { resource: a.resource.id, passes: [a.pass.pass.id, b.pass.pass.id] },
            )
        }
      })
    return pairs
  }

  /** Two writers in a stage are fine when other resources already put them in an order. */
  private order(pairs: readonly [WriteNode, WriteNode][]) {
    const reach = new Map<PassNode, Set<PassNode>>()
    const reachable = (from: PassNode): Set<PassNode> => {
      const known = reach.get(from)
      if (known) return known
      const found = new Set<PassNode>()
      const stack = [from]
      while (stack.length)
        for (const next of this.edges.get(stack.pop()!)!.keys())
          if (!found.has(next)) {
            found.add(next)
            stack.push(next)
          }
      reach.set(from, found)
      return found
    }
    for (const [a, b] of pairs) {
      const forward = reachable(a.pass).has(b.pass)
      const backward = reachable(b.pass).has(a.pass)
      if (forward === backward) this.ambiguous(a, b, forward)
      const [first, second] = forward ? [a, b] : [b, a]
      const after = this.ordered.get(first) ?? new Set()
      after.add(second)
      this.ordered.set(first, after)
    }
    this.ranks.clear()
  }
  private ambiguous(a: WriteNode, b: WriteNode, ring: boolean): never {
    const { resource } = a
    const stages = resource.kind === 'texture' ? resource.stages : undefined
    const names = `${a.pass.pass.id} (${a.pass.feature}) and ${b.pass.pass.id} (${b.pass.feature})`
    const where = stages ? ` in the stage ${stages[a.stage]}` : ''
    const free = stages?.filter((_, i) => !this.writersOf(resource.id).some((w) => w.stage === i)) ?? []
    const advice = free.length
      ? `Move one of them to a free stage: ${free.join(', ')}.`
      : stages
        ? `Add a stage to ${resource.id} beside ${stages.join(', ')} for one of them.`
        : resource.kind === 'texture'
          ? `Give ${resource.id} stages, for example ['${a.write.as}', '${b.write.as === a.write.as ? 'final' : b.write.as}'], and let each pass name its own.`
          : 'Let one of them read what the other makes, or write to a buffer of its own.'
    const say = ring
      ? ''
      : ` Whoever combines the features can also say it: order('${a.pass.pass.id}', '${b.pass.pass.id}').`
    fail(
      'ambiguousOrder',
      b.path,
      `Passes ${names} both write ${resource.id}${where}, and ${ring ? 'each depends on the other' : 'nothing says which comes first'}. ${advice}${say} If the order cannot change the result, set commutes on both`,
      {
        resource: resource.id,
        passes: [a.pass.pass.id, b.pass.pass.id],
        features: [a.pass.feature, b.pass.feature],
        stage: stages?.[a.stage] ?? null,
        freeStages: free,
        other: a.path,
      },
    )
  }

  /** Until the order inside each stage is known, a missing producer may still turn up. */
  private resolve(node: PassNode, target: ReadNode, final: boolean): void {
    const { read, path } = target
    const id = read.resource
    const resource = this.resources.get(id)
    if (!resource) {
      if (read.optional) return
      const origin = target.module
        ? `module ${target.module} of pass ${node.pass.id}`
        : `pass ${node.pass.id}`
      fail(
        'unknownResource',
        path,
        `The ${origin} reads ${id}, but no feature in the document declares it. Add the feature that provides it, or mark the read as optional`,
        {
          resource: id,
          pass: node.pass.id,
          feature: node.feature,
          module: target.module,
          similar: similar(id, [...this.resources.keys()]),
        },
      )
    }
    if (read.previous !== undefined) {
      if (resource.lifetime.kind !== 'history' || read.previous > resource.lifetime.frames)
        fail(
          'history',
          path,
          resource.lifetime.kind === 'history'
            ? `${id} keeps ${resource.lifetime.frames} older results, but ${node.pass.id} reads the one ${read.previous} before`
            : `${node.pass.id} reads an earlier result of ${id}, whose lifetime is ${resource.lifetime.kind}. Declare it as history`,
          { resource: id, pass: node.pass.id, previous: read.previous, lifetime: resource.lifetime },
        )
      const writers = this.writersOf(id)
      if (!writers.length) return this.absent(node, target, resource, final)
      target.resource = resource
      target.upTo = []
      target.from = []
      target.initial = true
      return
    }
    const wanted = partRead(read)
    const seen = this.writersOf(id).filter((write) => overlaps(wanted, write))
    const own = seen.filter((write) => write.pass === node)
    let upTo: WriteNode[]
    if (read.stage !== undefined) {
      const stages = resource.kind === 'texture' ? resource.stages : undefined
      const limit = stages?.indexOf(read.stage) ?? -1
      if (limit < 0) this.badStage(resource, read.stage, path)
      upTo = seen.filter((write) => write.stage <= limit)
      if (own.some((write) => write.stage <= limit))
        fail(
          'readsOwnWrite',
          path,
          `Pass ${node.pass.id} reads ${id} after the stage ${read.stage}, which includes what it writes itself. Leave the stage out to read what was there before`,
          { pass: node.pass.id, resource: id, stage: read.stage },
        )
    } else if (own.length)
      // Without a stage, a pass that changes a resource reads what was there before it.
      upTo = seen.filter(
        (write) =>
          write.pass !== node &&
          own.some((mine) => write.stage < mine.stage || (final && this.before(write, mine))),
      )
    else upTo = seen
    // Content from before the frame must have come from somewhere: from a writer of this document
    // or, when others share the resource, from one of theirs.
    const elsewhere = resource.lifetime.kind === 'external' && resource.lifetime.scope !== 'view'
    if (!upTo.length && !(carried(resource) && (elsewhere || this.writersOf(id).length)))
      return this.absent(node, target, resource, final)
    const { kept, open } = this.prune(upTo, wanted)
    target.resource = resource
    target.upTo = upTo
    target.from = kept
    target.initial = open && carried(resource)
  }
  private absent(node: PassNode, target: ReadNode, resource: Resource, final: boolean): void {
    target.resource = null
    if (target.read.optional || !final) return
    const removed = this.missing.get(resource.id)
    const later = this.writersOf(resource.id)
      .filter((write) => write.pass !== node)
      .map((write) => write.pass.pass.id)
    const reason = removed
      ? `its writers ${removed.join(', ')} need capabilities that this device lacks`
      : later.length
        ? `only ${later.join(', ')} write it, and not before this pass`
        : resource.lifetime.kind === 'external'
          ? 'no host pass fills it. An external resource needs one that writes it, whose operation a host module offers'
          : 'no other pass writes it'
    fail(
      'missingProducer',
      target.path,
      `Pass ${node.pass.id} reads ${resource.id}${target.read.stage ? ` after the stage ${target.read.stage}` : ''}, but ${reason}`,
      {
        resource: resource.id,
        pass: node.pass.id,
        module: target.module,
        stage: target.read.stage ?? null,
        writers: later,
        unsupported: removed ?? [],
      },
    )
  }
  badStage(resource: Resource, stage: string, path: FaultPath): never {
    const stages = resource.kind === 'texture' ? (resource.stages ?? []) : []
    fail(
      'unknownStage',
      [...path, 'stage'],
      stages.length
        ? `${resource.id} has no stage ${stage}. Its stages are ${stages.join(', ')}`
        : `${resource.id} declares no stages, so an access must not name one`,
      { resource: resource.id, stage, stages },
    )
  }

  /** Walks back from the last write until one hides everything before it. */
  private prune(writes: readonly WriteNode[], part: Part) {
    const kept: WriteNode[] = []
    const rest = [...writes].sort((a, b) => b.stage - a.stage || this.rank(b) - this.rank(a))
    let hidden = false
    let i = 0
    while (i < rest.length && !hidden) {
      // Writes without an order between them count together: any of them may be visible.
      let end = i + 1
      const [stage, rank] = [rest[i].stage, this.rank(rest[i])]
      while (end < rest.length && rest[end].stage === stage && this.rank(rest[end]) === rank) end++
      const group = rest.slice(i, end)
      kept.push(...group)
      hidden = group.some((write) => covers(write, part))
      i = end
    }
    return { kept, open: !hidden }
  }

  private connect() {
    for (const node of this.nodes) {
      for (const target of this.readsOf(node)) {
        if (!target.resource || target.read.previous !== undefined) continue
        const id = target.resource.id
        const included = new Set(target.upTo)
        for (const write of target.upTo) this.edge(write.pass, node, id, 'makes what it reads')
        // Storage is reused in place, so a later writer must wait for everyone who still
        // needs the content it is going to change.
        for (const write of this.writersOf(id))
          if (!included.has(write) && write.pass !== node && overlaps(partRead(target.read), write))
            this.edge(node, write.pass, id, 'has to read before it changes')
      }
      for (const write of node.writes)
        for (const other of this.all(write))
          if (this.before(other, write)) this.edge(other.pass, node, write.resource.id, 'writes before')
    }
    // Every pair gets an edge, because a pass in between may turn out to be unused.
    for (const passes of this.orders)
      passes.forEach((from, i) => {
        for (const to of passes.slice(i + 1)) this.edge(from, to, null, 'is put first by the document')
      })
    this.connectCycles()
  }
  /** A cycle that is spread over frames publishes all at once, so its consumers follow its
   * last pass and not just the one that makes what they read. */
  private connectCycles() {
    const members = new Map<Id, PassNode[]>()
    for (const node of this.nodes)
      if (node.pass.cycle && this.split.has(node.pass.cycle))
        members.set(node.pass.cycle, [...(members.get(node.pass.cycle) ?? []), node])
    if (!members.size) return
    for (const node of this.nodes)
      for (const target of this.readsOf(node))
        for (const write of target.upTo) {
          const cycle = write.pass.pass.cycle
          if (!cycle || cycle === node.pass.cycle) continue
          for (const member of members.get(cycle) ?? [])
            this.edge(member, node, write.resource.id, `belongs to the cycle ${cycle} that makes`)
        }
  }
  private edge(from: PassNode, to: PassNode, resource: Id | null, reason: string) {
    if (from === to) return
    const list = this.edges.get(from)!
    if (!list.has(to)) list.set(to, { from, to, resource, reason })
  }

  /** Throws with the path of a ring when passes wait for each other. */
  checkRings(): void {
    const state = new Map<PassNode, 1 | 2>()
    const trail: Edge[] = []
    const visit = (node: PassNode) => {
      state.set(node, 1)
      for (const [next, edge] of this.edges.get(node)!) {
        const known = state.get(next)
        if (known === 2) continue
        trail.push(edge)
        if (known === 1) {
          const ring = trail.slice(trail.findIndex((item) => item.from === next))
          const text = ring
            .map((item) => `${item.from.pass.id} -[${item.resource ?? 'order'}]-> `)
            .join('')
          fail(
            'cycle',
            next.path,
            `These passes wait for each other: ${text}${next.pass.id}. Read an earlier stage, or read the previous result of a history resource`,
            {
              cycle: ring.map((item) => item.from.pass.id),
              through: ring.map((item) => ({
                from: item.from.pass.id,
                to: item.to.pass.id,
                resource: item.resource,
                reason: [item.from.pass.id, item.reason, item.resource].filter(Boolean).join(' '),
              })),
            },
          )
        }
        visit(next)
        trail.pop()
      }
      state.set(node, 2)
    }
    for (const node of this.nodes) if (!state.has(node)) visit(node)
  }
}
