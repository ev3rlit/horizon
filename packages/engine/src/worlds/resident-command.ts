import { branch, prepare } from '../declaration/operations.js'
import { planChanges } from '../declaration/reconcile.js'
import type { IR, Plan } from '../declaration/compiler.js'
import { invalid } from '../declaration/data.js'
import type { Action, Operation, Query, Request } from '../declaration/schema.js'
import { freeze } from '../declarations.js'
import { asIssue, EngineFault, type EngineIssue, type SourcePath } from '../result.js'
import { WorldClock } from './clock.js'
import type { WorldPlan } from './plan.js'
import { scheduleRounds } from './scheduler.js'
import type { Placement } from './placements.js'
import type { Connection } from './routes.js'
import type { WorldSnapshot } from './snapshot.js'
import { Replica } from '../declaration/state.js'
import type { WorldHandle, WorldRuntime, WorldOutput } from './runtime.js'
import { fail, type Method, type WorldData, type WorldDrive } from './resident.js'
import type { Owners, Work } from './resident-transport.js'
import type { Command, Reply } from './resident-worker.js'

type Meta = Reply['changed'][number]
export function groups(ids: string[], links: readonly (readonly string[])[]) {
  const components = new Map<string, Set<string>>()
  for (const id of [...ids, ...links.flat()]) components.set(id, new Set([id]))
  for (const row of links) {
    const first = components.get(row[0])!
    for (const id of row) {
      const next = components.get(id)!
      if (next === first) continue
      for (const member of next) {
        first.add(member)
        components.set(member, first)
      }
    }
  }
  return [...new Set(components.values())].map((group) => [...group])
}

/** Metadata is privately projected for the active request. The previously
 * published map remains available to execution() until all owners confirm. */
export class State {
  ir: IR
  contextVersion = 1
  generation = 0
  revision = 0
  location = new Map<string, number>()
  // Frozen for the lifetime of a policy session. Missing IDs are unplanned
  // singletons. A connected component charges its weight exactly once.
  private policy?: {
    peers: ReadonlyMap<string, string[]>
    weights: ReadonlyMap<string, number>
  }
  worlds = new Map<string, Meta>()
  slots = new Map<string, WorldSnapshot>()
  drivers = new Map<string, WorldData>()
  initial = new Map<string, WorldHandle>()
  edges: Connection[] = []
  diagnostics: EngineIssue[] = []
  constructor(
    readonly library: WorldPlan,
    readonly width: number,
    plan?: Plan,
  ) {
    this.ir = plan?.ir as IR
  }
  copy() {
    return Object.assign(new State(this.library, this.width), this, {
      location: new Map(this.location),
      worlds: new Map(this.worlds),
      slots: new Map(this.slots),
      drivers: new Map(this.drivers),
      initial: new Map(this.initial),
      edges: this.edges.slice(),
      diagnostics: this.diagnostics.slice(),
    })
  }
  place(
    components: string[][],
    order: string[][],
    placement: readonly number[],
    weights?: readonly number[],
  ) {
    const peers = new Map<string, string[]>()
    const units = new Map<string, number>()
    for (const group of components) {
      for (const key of group) {
        peers.set(key, group)
        units.set(key, 0)
      }
      units.set(group[0], 1)
    }
    for (const [i, group] of order.entries()) {
      units.set(group[0], weights?.[i] ?? 1)
      for (const key of group) this.location.set(key, placement[i])
    }
    this.policy = { peers, weights: units }
  }
  assign(group: string[]) {
    const weights = Array<number>(this.width).fill(0)
    for (const [key, n] of this.location) weights[n] += this.policy?.weights.get(key) ?? 1
    const slot = weights.indexOf(Math.min(...weights))
    for (const id of group) this.location.set(id, slot)
    return slot
  }
  slot(id: string) {
    return this.location.get(id) ?? this.assign(this.policy?.peers.get(id) ?? [id])
  }
  forget(id: string) {
    if (this.policy && !this.policy.peers.has(id)) this.location.delete(id)
  }
  list() {
    return [...this.worlds.values()].map((m) => m.handle)
  }
  connections() {
    return this.edges
  }
  metadata(h: WorldHandle) {
    // Declaration preflight deliberately projects into a mutable scratch clock.
    const value = this.worlds.get(h.id) ?? fail('stale')
    return { ...value, clock: value.clock.copy(), pending: value.pending.slice() }
  }
  verify(saved: WorldSnapshot) {
    const probe = this.ir ? new Replica(this.library, {}) : this.library.create()
    try {
      probe.restore(saved, 'probe')
    } finally {
      probe.close()
    }
  }
  resolve(id: string, generation?: number) {
    const h = this.worlds.get(id)?.handle ?? invalid('instance', ['target', 'id'], id)
    if (generation !== undefined && generation !== h.generation)
      invalid('stale', ['target', 'generation'], id)
    return h
  }
  require(h: WorldHandle) {
    if (!h || this.worlds.get(h.id)?.handle !== h) fail('stale')
  }
  requireScene(p: Placement) {
    this.require(p.world)
    if (!this.metadata(p.world).placements.includes(p)) fail('stale')
  }
  accept(meta: Meta) {
    const { id, generation } = meta.handle
    const previous = this.worlds.get(id)
    const old = previous?.handle.generation === generation ? previous : undefined
    if (previous && !old) this.detach(previous.handle)
    const handle = old?.handle ?? Object.freeze({ id, generation })
    const placements = meta.placements.map(
      (p) =>
        old?.placements.find((q) => q.id === p.id && q.generation === p.generation) ??
        Object.freeze({ ...p, world: handle }),
    )
    this.worlds.set(id, {
      ...meta,
      clock: Object.assign(new WorldClock(meta.clock.policy), meta.clock),
      handle,
      placements,
    })
  }
  detach(h: WorldHandle) {
    this.edges = this.edges.filter((e) => e.from !== h && e.to !== h)
  }
  bind(h: WorldHandle) {
    const known = this.worlds.get(h.id)?.handle
    return known?.generation === h.generation ? known : Object.freeze(h)
  }
  scene(p: Placement) {
    const h = this.bind(p.world)
    return (
      this.worlds
        .get(h.id)
        ?.placements.find(
          (item) => item.world === h && item.generation === p.generation && item.id === p.id,
        ) ?? Object.freeze({ ...p, world: h })
    )
  }
  output(record: WorldOutput) {
    return freeze({
      ...record,
      world: this.bind(record.world),
      ...(record.scene && { scene: this.scene(record.scene) }),
    })
  }
  issue(problem: EngineIssue) {
    if (this.diagnostics.length === 128) this.diagnostics.shift()
    this.diagnostics.push(problem)
  }
}

const reads = new Set<string>([
  'inspect',
  'entity',
  'snapshot',
  'read',
  'readScene',
  'inspectContext',
  'scenes',
  'list',
  'connections',
  'trace',
  'metrics',
  'profile',
  'graph',
  'stats',
  'project',
])
export class Commands {
  readonly outputs: WorldOutput[] = []
  changed = false
  steps = 0
  private ordinal = 0
  private allocation: number
  constructor(
    readonly state: State,
    private readonly owners: Owners,
    private readonly signal?: AbortSignal,
    private readonly stepLimit?: number,
  ) {
    this.allocation = state.generation
  }
  private work(
    slot: number,
    op: Command['op'],
    args: unknown[],
    h?: WorldHandle,
    name?: string,
    path: SourcePath = [],
  ): Work {
    const allocate = ['restore', 'instantiate', 'reset'].includes(op) ? ++this.allocation : undefined
    return {
      slot,
      command: {
        op,
        args,
        path,
        ordinal: this.ordinal++,
        worldId: name ?? h?.id,
        generation: h?.generation,
        expectedStep: h ? this.state.metadata(h).clock.steps : undefined,
        allocate,
      },
    }
  }
  private async send(work: Work[], stop = false) {
    const write = work.some(({ command }) => !reads.has(command.op))
    const replies = await this.owners.run(work, write, stop, this.signal)
    this.changed ||= write
    for (const [i, reply] of replies.entries()) {
      const {
        slot,
        command: { op, args },
      } = work[i]
      let target: Meta | undefined
      for (const meta of reply.changed) {
        const { id, generation } = meta.handle
        if (this.state.location.get(id) !== slot) fail('workerProtocol')
        if (id === reply.worldId) {
          if (target) fail('workerProtocol')
          target = meta
        } else if (
          this.state.worlds.get(id)?.handle.generation !== generation ||
          (op !== 'configure' &&
            op !== 'frameEnd' &&
            !this.state.edges.some((edge) => edge.from.id === reply.worldId && edge.to.id === id))
        )
          fail('workerProtocol')
      }
      if (
        !reply.error &&
        reply.worldId &&
        !reads.has(op) &&
        op !== 'capture' &&
        op !== 'dispose' &&
        !target
      )
        fail('workerProtocol')
      if (op === 'step' || op === 'drive' || op === 'frameTick') {
        if (!target) fail('workerProtocol')
        const count = target.clock.steps - work[i].command.expectedStep!
        const expected =
          op === 'step' ? (args[1] ?? 1) : op === 'drive' && target.status === 'paused' ? 0 : 1
        if (!reply.error && count !== expected) fail('workerProtocol')
        this.steps += op === 'frameTick' ? 1 : count + Number(!!reply.error)
      }
      if (op !== 'applyContext' || i === 0) this.state.contextVersion += reply.contextDelta
      if (op === 'applyContext' && !reply.error) reply.value = this.state.contextVersion
      if (reply.allocated !== undefined) this.state.generation = reply.allocated
      for (const meta of reply.changed) this.state.accept(meta)
      for (const output of reply.outputs) this.outputs.push(this.state.output(output))
      for (const issue of reply.issues) this.state.issue(issue)
      if (reply.error) continue
      const value = reply.value
      switch (op) {
        case 'dispose': {
          const h = this.state.resolve(reply.worldId!)
          this.state.detach(h)
          this.state.worlds.delete(h.id)
          this.state.forget(h.id)
          break
        }
        case 'instantiate':
        case 'restore':
        case 'reset':
          reply.value = this.state.resolve(reply.worldId!)
          break
        case 'inspect': {
          const data = value as ReturnType<WorldRuntime['inspect']>
          reply.value = {
            ...data,
            handle: this.state.bind(data.handle),
            scenes: data.scenes.map((scene) => ({ ...scene, handle: this.state.scene(scene.handle) })),
          }
          break
        }
        case 'place':
          reply.value = this.state.scene(value as Placement)
          break
        case 'entity':
          reply.value = { ...(value as object), world: this.state.resolve(reply.worldId!) }
          break
        case 'trace':
          reply.value = (value as ReturnType<WorldRuntime['trace']>).map((row) => ({
            ...row,
            world: this.state.bind(row.world),
          }))
          break
        case 'metrics':
          reply.value = { ...(value as object), owner: this.state.resolve(reply.worldId!) }
          break
        case 'inspectContext': {
          const info = value as ReturnType<WorldRuntime['inspectContext']>
          const bind = (v: WorldHandle | string) => (typeof v === 'string' ? v : this.state.bind(v))
          reply.value = {
            ...info,
            scope: bind(info.scope),
            provider: info.provider && bind(info.provider),
            path: info.path.map(bind),
          }
          break
        }
        case 'connect': {
          const edge = value as Connection
          const connected = Object.freeze({
            ...edge,
            from: this.state.bind(edge.from),
            to: this.state.bind(edge.to),
          })
          this.state.edges.push(connected)
          reply.value = connected
          break
        }
        case 'disconnect':
          this.state.edges = this.state.edges.filter((e) => e !== args[0])
          break
      }
    }
    return replies
  }
  private get(reply: Reply) {
    if (reply.error) throw new EngineFault(reply.error)
    return reply.value
  }
  private target(op: Command['op'], args: unknown[], h: WorldHandle, path?: SourcePath) {
    return this.work(this.state.slot(h.id), op, args, h, undefined, path)
  }
  async start(plan: Plan) {
    const instances = Object.values(plan.ir.instances)
    const attached = await this.send(
      instances.map(({ definition, id, seed, clock }) =>
        this.work(this.state.slot(id), 'instantiate', [definition, id, seed, clock], undefined, id),
      ),
    )
    for (const [i, { id }] of instances.entries())
      this.state.initial.set(id, this.get(attached[i]) as WorldHandle)
    for (const edge of plan.ir.routes)
      await this.low('connect', [
        edge.id,
        this.state.resolve(edge.from.world.id),
        this.state.resolve(edge.to.world.id),
      ])
    for (const { id, state } of instances) {
      const h = this.state.resolve(id)
      await this.low('start', [h])
      if (state === 'paused') await this.low('pause', [h])
    }
  }
  async low(op: Method, args: unknown[]) {
    const s = this.state
    if (op === 'list') return s.list()
    if (op === 'connections') return s.connections().slice()
    if (op === 'scenes') return s.metadata(args[0] as WorldHandle).placements.slice()
    if (op === 'advance') return this.advance(...(args as Parameters<WorldRuntime['advance']>))
    let job: Work
    if (op === 'instantiate' || op === 'restore') {
      const name = args[1] as string
      job = this.work(s.slot(name), op, args, undefined, name)
    } else if (op === 'connect') {
      const from = args[1] as WorldHandle,
        to = args[2] as WorldHandle
      if (s.slot(from.id) !== s.slot(to.id)) fail('unsupported', ['to'])
      job = this.target(op, args, from)
    } else if (op === 'disconnect') job = this.target(op, args, (args[0] as Connection).from)
    else if (op === 'inspectContext' || op === 'applyContext') {
      if (!args[1]) {
        const slots = op === 'inspectContext' ? [0] : this.owners.slots
        const results = await this.send(slots.map((slot) => this.work(slot, op, args)))
        return results.map((row) => this.get(row))[0]
      }
      job = this.target(op, args, args[1] as WorldHandle)
    } else {
      const h =
        op === 'readScene' || op === 'postScene' || op === 'unload'
          ? (args[0] as Placement).world
          : (args[0] as WorldHandle)
      job = this.target(op, args, h)
    }
    return this.get((await this.send([job]))[0])
  }
  private async advance(
    seconds: number,
    source: 'virtual' | 'realtime' = 'virtual',
    limits: Parameters<WorldRuntime['advance']>[2] = {},
  ) {
    if (this.owners.lease && limits.budgetMs !== undefined) fail('unsupported', ['budgetMs'])
    const s = this.state
    const jobs = [...s.worlds.values()].map((meta) => ({
      handle: meta.handle,
      clock: meta.clock.copy(),
      status: meta.status,
      def: s.library.definition(meta.definition),
      tick() {
        fail('workerProtocol')
      },
    }))
    const rounds = scheduleRounds(jobs, seconds, source, limits, () => performance.now())
    let next = rounds.next()
    while (!next.done) {
      const attempts = next.value
      if (this.stepLimit !== undefined && this.steps + attempts.length > this.stepLimit) {
        this.changed = false
        fail('capacity', [], { limit: this.stepLimit, actual: this.steps + attempts.length })
      }
      const replies = await this.send(
        attempts.map(({ world }) =>
          this.target('frameTick', [world.handle, { ...world.clock }], world.handle),
        ),
      )
      for (const [i, reply] of replies.entries()) {
        const { world, failed } = attempts[i]
        const job = jobs.find((j) => j.handle === world.handle)!
        if (reply.error) {
          failed(new EngineFault(reply.error))
          job.status = 'failed'
        } else world.clock.commit(false)
      }
      next = rounds.next()
    }
    const failures = next.value
    const end = this.owners.slots.map((slot) =>
      this.work(slot, 'frameEnd', [
        jobs.filter((j) => s.slot(j.handle.id) === slot).map((j) => [j.handle, { ...j.clock }]),
        failures.filter((f) => s.location.get(String(f.context.id)) === slot),
      ]),
    )
    for (const reply of await this.send(end)) this.get(reply)
    return failures
  }
  async drive(input: WorldDrive) {
    const replies = await this.send(
      input.targets.map((h) => this.target('drive', [h, input.inputs[h.id] ?? null], h)),
      true,
    )
    const records = replies.flatMap((reply) => this.get(reply) as WorldData[])
    const rows = input.targets.map((world) => {
      const { clock, status } = this.state.metadata(world)
      return { world: this.state.bind(world), steps: clock.steps, status }
    })
    const projections = await this.send(
      input.projection.targets.map((h) => this.target('project', [h, input.projection.name], h)),
    )
    return {
      commit: this.owners.commit + Number(this.changed),
      rows,
      shown: projections.map((reply) => this.get(reply) as WorldData),
      records,
    }
  }
  private async query(input: Query): Promise<unknown> {
    const s = this.state
    if (input.op === 'runtime.declaration') return { revision: s.revision, ir: s.ir }
    if (input.op === 'snapshot.read')
      return s.slots.get(input.source.id) ?? invalid('snapshot', ['source', 'id'], input.source.id)
    if ('target' in input) {
      const h = s.resolve(input.target.id, input.target.generation)
      const op = input.op.slice(6) as 'inspect' | 'metrics' | 'profile' | 'trace' | 'graph'
      const args = input.op === 'world.metrics' ? [h, input.processor] : [h]
      return this.get((await this.send([this.target(op, args, h)]))[0])
    }
    const reports = await this.send(this.owners.slots.map((slot) => this.work(slot, 'stats', [])))
    const stats: Record<string, number> = {}
    for (const report of reports)
      for (const [name, value] of Object.entries(this.get(report) as Record<string, number>))
        stats[name] = (stats[name] ?? 0) + value
    if (input.op === 'runtime.stats') return stats
    const worlds = (await this.send(s.list().map((h) => this.target('inspect', [h], h)))).map((row) =>
      this.get(row),
    )
    return {
      revision: s.revision,
      worlds,
      connections: s.connections(),
      stats,
      diagnostics: s.diagnostics,
    }
  }
  private action(action: Action, path: SourcePath): Work {
    const s = this.state
    if (action.op === 'snapshot.restore') {
      const { id, seed, state } = action.instance
      const slot = action.source.kind === 'ref' ? action.source.id : undefined
      const saved = action.source.kind === 'ref' ? s.slots.get(action.source.id)! : action.source
      return this.work(
        s.slot(id),
        'restore',
        [branch(saved, seed), id, undefined, state, slot ? s.drivers.get(slot) : null],
        undefined,
        id,
        path,
      )
    }
    if (!('target' in action)) fail('workerProtocol')
    const h = s.resolve(action.target.id)
    const job = (op: Command['op'], args: unknown[]) => this.target(op, args, h, path)
    switch (action.op) {
      case 'world.start':
      case 'world.pause':
      case 'world.resume':
      case 'world.dispose':
      case 'world.stop':
        return job(action.op.slice(6) as Method, [h])
      case 'world.step':
        return job('step', [h, action.count])
      case 'scene.load':
        return job('place', [h, action.placement.scene, action.placement.id])
      case 'scene.unload':
      case 'scene.post': {
        const p = s.metadata(h).placements.find((item) => item.id === action.placement)!
        return action.op === 'scene.unload'
          ? job('unload', [p])
          : job('postScene', [p, action.event, action.value])
      }
      case 'event.post':
        return job('post', [h, action.event, action.value])
      case 'snapshot.capture':
        return job('capture', [h])
    }
  }
  private async execute(op: Operation) {
    const s = this.state,
      results: unknown[] = []
    const { schedule } = prepare(s, op)
    const leaf = async (count: number) => {
      const steps = schedule.slice(results.length, results.length + count)
      let path = steps[0].path
      try {
        const first = steps[0].action
        if (first.op === 'runtime.advance') {
          results.push(await this.advance(first.seconds, first.source))
          return
        }
        if (first.op === 'snapshot.forget') {
          s.drivers.delete(first.source.id)
          results.push(s.slots.delete(first.source.id))
          this.changed = true
          return
        }
        const work = steps.map(({ action, path }) => this.action(action, path))
        if (first.op === 'event.post' && first.entity) {
          work[0].command.args.push(await this.low('entity', [s.resolve(first.target.id), first.entity]))
        }
        const replies = await this.send(work, true)
        for (const [i, reply] of replies.entries()) {
          path = steps[i].path
          const action = steps[i].action
          const value = this.get(reply)
          if (action.op === 'snapshot.capture') {
            const { saved, state } = value as { saved: WorldSnapshot; state: WorldData }
            if (action.slot) {
              s.slots.set(action.slot, saved)
              s.drivers.set(action.slot, state)
              this.changed = true
            }
            results.push(saved)
          } else results.push(value ?? work[i].command.args[0])
        }
      } catch (e) {
        const cause = asIssue(e)
        throw new EngineFault({
          ...cause,
          path: [...path, ...cause.path],
          context: { ...cause.context, completed: results.length },
        })
      }
    }
    const visit = async (group: Operation): Promise<void> => {
      if (!('operations' in group)) return leaf(1)
      if (group.op === 'parallel' && group.operations.length) {
        const first = group.operations[0]
        if (
          group.operations.every((child) => child.op === 'world.step') ||
          (first.op === 'snapshot.restore' &&
            first.source.kind === 'ref' &&
            group.operations.every(
              (child) =>
                child.op === 'snapshot.restore' &&
                child.source.kind === 'ref' &&
                child.source.id === (first.source as { id: string }).id,
            ))
        )
          return leaf(group.operations.length)
      }
      for (const child of group.operations) await visit(child)
    }
    await visit(op)
    return 'operations' in op ? results : results[0]
  }
  async dispatch(request: Request) {
    const s = this.state
    if (request.verb === 'observe') return this.query({ kind: 'query', op: 'runtime.observe' })
    try {
      if (request.verb === 'query') return await this.query(request.query)
      if (request.verb === 'execute') return await this.execute(request.operation)
      const { next, edits } = planChanges(s, request.change)
      const changes = edits.map(({ id, state, clock }) => {
        const handle = s.initial.get(id) ?? invalid('instance', ['instances', id], id)
        s.require(handle)
        return { handle, state, clock }
      })
      const work = this.owners.slots.map((slot) =>
        this.work(slot, 'configure', [changes.filter((e) => s.slot(e.handle.id) === slot)]),
      )
      const replies = edits.length ? await this.send(work) : []
      if (replies.some((reply) => reply.error)) this.changed = false
      const updated = new Set(replies.flatMap((row) => this.get(row) as string[]))
      if (next !== s.ir.instances) {
        s.ir = freeze({ ...s.ir, instances: next })
        s.revision++
      }
      return { revision: s.revision, updated: edits.filter((e) => updated.has(e.id)).map((e) => e.id) }
    } catch (e) {
      const problem = asIssue(e)
      const field = { execute: 'operation', query: 'query', apply: 'change' }[request.verb]
      throw new EngineFault({ ...problem, path: [field, ...problem.path] })
    }
  }
}
