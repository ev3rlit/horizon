import { z } from 'zod'
import { optimizationSchema } from '../composition/optimization.js'
import { telemetryOptionsSchema } from '../composition/telemetry.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { asIssue, type EngineIssue, type SourcePath } from '../result.js'
import type { CpuHandler } from '../cpu/worker.js'
import { linkWorlds, type ClockPolicy, type LinkedProject } from './definition.js'
import type { Desired } from '../declaration/compiler.js'
import type { Placement } from './placements.js'
import type { WorldSnapshot } from './snapshot.js'
import { WorldRuntime, type WorldHandle, type WorldOutput } from './runtime.js'
import {
  driverFor,
  fail,
  methods,
  worldBuild,
  worldDriverSchema,
  type WorldData,
  type WorldDriver,
  type WorldSessionOptions,
} from './resident.js'
import { WorldClock } from './clock.js'

export type Installation = Pick<LinkedProject, 'ir' | 'executionOptions'> & {
  driver?: WorldSessionOptions['driver']
  managed: boolean
  batchBytes: number
  build: string
}
const operations = [
  ...methods,
  'manualSlice',
  'configure',
  'drive',
  'project',
  'frameTick',
  'frameEnd',
  'capture',
  'stats',
  'trace',
  'metrics',
  'profile',
  'graph',
] as const
const row = z.strictObject({
  ordinal: z.int().nonnegative(),
  path: z.array(z.union([z.string(), z.int().nonnegative()])),
  op: z.enum(operations),
  args: z.array(z.unknown()),
  worldId: z.string().optional(),
  generation: z.int().nonnegative().optional(),
  expectedStep: z.int().nonnegative().optional(),
  allocate: z.int().positive().optional(),
  saved: z.int().nonnegative().optional(),
})
export type Command = z.output<typeof row>
export type Rows = { rows: Command[]; saved: WorldSnapshot[] }
export type Reply = {
  ordinal: number
  path: SourcePath
  worldId?: string
  generation?: number
  expectedStep?: number
  contextDelta: number
  allocated?: number
  value?: unknown
  error?: EngineIssue
  outputs: WorldOutput[]
  changed: ReturnType<Owner['describe']>[]
  issues: EngineIssue[]
}
const base = { baseCommit: z.int().nonnegative() }
const installation = z.strictObject({
  ir: z.custom<Installation['ir']>((v) => !!v && typeof v === 'object'),
  executionOptions: z.strictObject({
    optimizations: z
      .custom<Installation['executionOptions']['optimizations']>(
        (v) => optimizationSchema.safeParse(v).success,
      )
      .optional(),
    telemetry: z
      .custom<Installation['executionOptions']['telemetry']>(
        (v) => telemetryOptionsSchema.safeParse(v).success,
      )
      .optional(),
  }),
  managed: z.boolean(),
  batchBytes: z
    .int()
    .positive()
    .max(1024 ** 2),
  build: z.string(),
  driver: worldDriverSchema.optional(),
})
const packet = z.discriminatedUnion('phase', [
  z.strictObject({ phase: z.literal('install'), ...base, source: installation }),
  z.strictObject({
    phase: z.literal('attach'),
    ...base,
    image: z.custom<Image>((v) => !!v && typeof v === 'object'),
  }),
  z.strictObject({
    phase: z.literal('run'),
    ...base,
    rows: z.array(row).max(4096),
    saved: z.array(z.custom<WorldSnapshot>()),
  }),
  z.strictObject({ phase: z.literal('finish'), ...base, commit: z.int().nonnegative() }),
  z.strictObject({ phase: z.literal('checkpoint'), ...base }),
  z.strictObject({ phase: z.literal('release'), ...base }),
])
export type Packet = z.output<typeof packet>
export type Image = ReturnType<Owner['snapshotAll']>
type Caller = (...args: unknown[]) => unknown
type Changes = Parameters<WorldRuntime['applyContext']>[0]
type ContextHistory = {
  at: number
  initial: WorldSnapshot['context']
  local: { at: number; changes: Changes }[]
}
type Config = { handle: WorldHandle; state: Desired['state']; clock: ClockPolicy }
const readOnly = new Set([
  'read',
  'inspect',
  'inspectContext',
  'capture',
  'snapshot',
  'entity',
  'list',
  'connections',
  'readScene',
  'scenes',
  'stats',
  'trace',
  'metrics',
  'profile',
  'graph',
  'project',
])

/** One owner links its project once and holds only its assigned instances. */
class Owner extends WorldRuntime {
  private readonly output: WorldOutput[] = []
  private readonly drivers = new Map<string, WorldData>()
  private readonly rootChanges: Changes[] = []
  private readonly history = new Map<string, ContextHistory>()
  private policy?: ClockPolicy
  constructor(
    private readonly source: Installation,
    project: LinkedProject,
    private readonly driver?: WorldDriver,
  ) {
    super({ ...project, broadcastBytes: source.batchBytes }, {})
  }
  protected override definitionFor(definition: string, name: string, saved?: ClockPolicy) {
    const base = super.definitionFor(definition, name)
    const clock = this.source.managed ? (this.policy ?? saved) : undefined
    return clock
      ? Object.freeze({ ...base, spec: Object.freeze({ ...base.spec, clock: freeze(clock) }) })
      : base
  }
  describe(h: WorldHandle) {
    const world = this.owned(h)
    const placements = this.scenes(h)
    const allocated = (game: typeof world.simulation) => game.broadcastStats().peakBytes
    const scratch = placements.reduce(
      (n, p) => n + allocated(world.placements.get(p).simulation),
      allocated(world.simulation),
    )
    return { ...this.describeInstance(h), placements, scratch }
  }
  private follow(h: WorldHandle, initial?: WorldSnapshot['context']) {
    this.history.set(h.id, {
      at: this.rootChanges.length,
      initial: initial ?? this.owned(h).def.spec.context,
      local: [],
    })
    if (!this.owned(h).requests) this.subscribe(h, (message) => this.output.push(message))
  }
  // Compiled game declarations are already present in the installation.
  // Dynamic game edits keep their full declaration in the image.
  private compact(handle: WorldHandle) {
    const snapshot = this.snapshot(handle)
    const shrink = ({ game, ...state }: WorldSnapshot['simulation'], base: unknown) =>
      sameData(game, base) ? state : { game, ...state }
    return {
      ...snapshot,
      simulation: shrink(snapshot.simulation, this.owned(handle).def.plan.ir),
      scenes: snapshot.scenes.map(({ simulation, ...p }) => ({
        ...p,
        simulation: shrink(simulation, this.owned(handle).project.scene(p.scene).ir),
      })),
    }
  }
  snapshotAll() {
    return {
      roots: this.rootChanges.slice(),
      worlds: this.list().map((handle) => {
        const world = this.owned(handle)
        return {
          handle,
          saved: this.compact(handle),
          history: structuredClone(this.history.get(handle.id)!),
          driver: this.drivers.get(handle.id) ?? null,
          profile: world.profile.save(),
          placements: world.placements.checkpoint(),
        }
      }),
      connections: this.connections(),
    }
  }
  attach(image: Image) {
    const worlds = new Map<string, WorldHandle>()
    const edits = new Map<number, { id: string; changes: Changes }[]>()
    for (const { handle, history } of image.worlds) {
      for (const edit of history.local) {
        if (!edits.has(edit.at)) edits.set(edit.at, [])
        edits.get(edit.at)!.push({ id: handle.id, changes: edit.changes })
      }
    }
    const order = [...image.worlds].sort((a, b) => a.handle.generation - b.handle.generation)
    let next = 0
    for (let at = 0; at <= image.roots.length; at++) {
      if (at) {
        this.applyContext(image.roots[at - 1])
        this.rootChanges.push(image.roots[at - 1])
      }
      while (next < order.length && order[next].history.at === at) {
        const { handle, saved, driver, profile, placements, history } = order[next++]
        this.generation = handle.generation - 1
        const simulation = {
          game: this.source.ir.definitions.find((d) => d.id === saved.definition)?.game,
          ...saved.simulation,
        }
        const scenes = saved.scenes.map(({ simulation, ...p }) => ({
          ...p,
          simulation: { game: this.source.ir.scenes.find((s) => s.id === p.scene)?.game, ...simulation },
        }))
        const h = this.restore({ ...saved, simulation, scenes, context: history.initial }, handle.id)
        this.owned(h).placements.restoreGenerations(placements)
        this.owned(h).profile.restore(profile)
        this.follow(h)
        this.history.set(h.id, structuredClone(history))
        this.drivers.set(h.id, driver)
        worlds.set(h.id, h)
      }
      for (const { id, changes } of edits.get(at) ?? [])
        this.applyContext(changes, worlds.get(id) ?? fail('snapshot'))
    }
    if (next !== order.length) fail('snapshot')
    for (const edge of image.connections)
      this.connect(edge.route, worlds.get(edge.from.id)!, worlds.get(edge.to.id)!)
    return this.list().map((h) => this.describe(h))
  }
  private address(raw: unknown) {
    const { id, generation } = raw as WorldHandle
    return this.list().find((h) => h.id === id && h.generation === generation) ?? fail('stale')
  }
  private placement(raw: unknown) {
    const p = raw as Placement
    return (
      this.scenes(this.address(p.world)).find(
        (h) => h.id === p.id && h.generation === p.generation && h.scene === p.scene,
      ) ?? fail('stale')
    )
  }
  private drive(h: WorldHandle, input: WorldData, projection?: string) {
    const driver = this.driver ?? fail('unsupported', ['driver'])
    const view = { world: h, read: (field: Parameters<WorldRuntime['read']>[1]) => this.read(h, field) }
    const previous = this.drivers.get(h.id) ?? null
    if (projection !== undefined) {
      const shown = driver.project({ ...view, name: projection, state: previous })
      checkTree(shown)
      return shown
    }
    const { clock, status } = this.owned(h)
    if (status === 'paused') return []
    if (status !== 'running' || clock.policy.source !== 'manual') fail('transition')
    const next = driver.step({
      ...view,
      previous: freeze(previous),
      input: freeze(input),
      tick: clock.steps + 1,
    })
    checkTree(next.state)
    checkTree(next.records ?? [])
    for (const post of next.posts) this.post(h, ...post)
    this.step(h)
    this.drivers.set(h.id, freeze(next.state))
    return next.records ?? []
  }
  private run(command: Command, saved: WorldSnapshot[]) {
    const { op, allocate } = command
    const args = command.args.slice()
    if (allocate !== undefined) this.generation = allocate - 1
    if (op === 'instantiate') {
      this.policy = args[3] as ClockPolicy | undefined
      try {
        return this.instantiate(...(args as Parameters<WorldRuntime['instantiate']>))
      } finally {
        this.policy = undefined
      }
    }
    if (op === 'restore') {
      const snapshot = command.saved === undefined ? args[0] : saved[command.saved]
      const h = this.restore(snapshot, args[1] as string, args[2] ? this.address(args[2]) : undefined)
      const state = args[3]
      if (state !== undefined && state !== (snapshot as WorldSnapshot).status) {
        if (state === 'paused') this.pause(h)
        else this.resume(h)
      }
      this.drivers.set(h.id, (args[4] as WorldData) ?? null)
      return h
    }
    if (op === 'connect')
      return this.connect(args[0] as string, this.address(args[1]), this.address(args[2]))
    if (op === 'disconnect')
      return this.disconnect(this.connections().find((edge) => sameData(edge, args[0])) ?? fail('stale'))
    if (op === 'configure')
      return this.reconcile(
        (args[0] as Config[]).map((edit) => ({ ...edit, handle: this.address(edit.handle) })),
      )
    if (op === 'frameEnd') {
      for (const [handle, clock] of args[0] as [WorldHandle, WorldClock][]) {
        const world = this.owned(this.address(handle))
        if (world.clock.steps !== clock.steps || world.clock.position !== clock.position)
          fail('workerProtocol')
        Object.assign(world.clock, clock)
      }
      return this.finishFrame(args[1] as EngineIssue[])
    }
    if (op === 'applyContext') {
      const changes = args[0] as Parameters<WorldRuntime['applyContext']>[0]
      this.applyContext(changes, args[1] ? this.address(args[1]) : undefined)
      if (!args[1]) this.rootChanges.push(changes)
      else
        this.history
          .get((args[1] as WorldHandle).id)!
          .local.push({ at: this.rootChanges.length, changes })
      return
    }
    if (op === 'inspectContext')
      return this.inspectContext(args[0] as string, args[1] ? this.address(args[1]) : undefined)
    if (op === 'stats') {
      const stats = this.stats()
      stats.subscriptions -= this.list().filter((h) => !this.owned(h).requests).length
      return stats
    }
    if (op === 'postScene' || op === 'unload' || op === 'readScene') args[0] = this.placement(args[0])
    else {
      const h = this.address(args[0])
      args[0] = h
      if (op === 'drive') return this.drive(h, args[1] as WorldData)
      if (op === 'project') return this.drive(h, null, args[1] as string)
      if (op === 'capture') return { saved: this.snapshot(h), state: this.drivers.get(h.id) ?? null }
      if (op === 'manualSlice') {
        const world = this.owned(h)
        const [, total, offset, count] = args as [WorldHandle, number, number, number]
        if (
          !Number.isSafeInteger(total) ||
          !Number.isSafeInteger(offset) ||
          !Number.isSafeInteger(count) ||
          offset < 0 ||
          count < 1 ||
          total > 1000000 ||
          offset + count > total
        )
          fail('workerProtocol')
        if (!offset) this.validateStep(h, total)
        try {
          for (let i = 0; i < count; i++) world.tick(true)
        } catch (error) {
          this.finishFrame([])
          throw error
        }
        if (offset + count === total) this.finishFrame([])
        return
      }
      if (op === 'frameTick') {
        const world = this.owned(h)
        const clock = Object.assign(new WorldClock(world.clock.policy), args[1])
        if (world.clock.steps !== clock.steps || world.clock.position !== clock.position || !clock.due)
          fail('workerProtocol')
        Object.assign(world.clock, clock)
        return world.tick(false)
      }
      if (op === 'metrics') {
        const { owner, tick, nextTick, values } = this.metrics(h, args[1] as string | undefined)
        return { owner, tick, nextTick, values }
      }
      if (op === 'place' && args[3]) args[3] = this.placement(args[3])
      if (op === 'post' && args[3]) {
        const target = args[3] as { world: WorldHandle }
        args[3] = { ...target, world: this.address(target.world) }
      }
    }
    return (this[op] as Caller).apply(this, args)
  }
  perform(command: Command, saved: WorldSnapshot[]): Reply {
    const { ordinal, path, worldId, generation, expectedStep, allocate, op } = command
    if (generation !== undefined) {
      const h = this.address({ id: worldId, generation })
      if (this.owned(h).clock.steps !== expectedStep) fail('workerProtocol')
    }
    const revision = this.contextRevision
    const before = this.diagnostics().at(-1)
    const reply: Reply = {
      ordinal,
      path,
      worldId,
      generation,
      expectedStep,
      contextDelta: 0,
      outputs: [],
      changed: [],
      issues: [],
    }
    try {
      reply.value = this.run(command, saved)
      if (allocate !== undefined) {
        const restored =
          op === 'restore'
            ? command.saved === undefined
              ? (command.args[0] as WorldSnapshot)
              : saved[command.saved]
            : undefined
        this.follow(reply.value as WorldHandle, restored?.context)
      }
      if (op === 'dispose' && worldId) this.history.delete(worldId)
      if ((op === 'reset' || op === 'dispose') && worldId) this.drivers.delete(worldId)
    } catch (error) {
      reply.error = asIssue(error)
    }
    if (allocate !== undefined && this.generation === allocate) reply.allocated = allocate
    if (!readOnly.has(op)) {
      const ids = new Set([worldId])
      if (op === 'step' || op === 'manualSlice' || op === 'drive' || op === 'start' || op === 'place') {
        for (const edge of this.connections()) if (edge.from.id === worldId) ids.add(edge.to.id)
      }
      for (const h of this.list())
        if (ids.has(h.id) || op === 'frameEnd' || op === 'configure')
          reply.changed.push(this.describe(h))
    }
    reply.contextDelta = this.contextRevision - revision
    reply.outputs = this.output.splice(0)
    const issues = this.diagnostics()
    reply.issues = before ? issues.slice(issues.indexOf(before) + 1) : issues
    return reply
  }
}

/** Install the resident/1 handler in a trusted Node or browser worker entry. */
export function residentWorker(): CpuHandler {
  return ownerHandler()
}

export function ownerHandler(local?: LinkedProject): CpuHandler {
  let owner: Owner | undefined
  let committed = 0
  return (raw) => {
    const data = packet.parse(raw)
    const { phase, baseCommit } = data
    const response = (value: unknown) => ({ phase, baseCommit, value })
    if (phase === 'install') {
      const { source } = data
      if (source.build !== worldBuild(source, source.driver)) fail('workerProtocol')
      const library = local ?? linkWorlds(source.ir, source.executionOptions)
      owner?.close()
      owner = new Owner(source, library, source.driver ? driverFor(source.driver) : undefined)
      committed = baseCommit
      return response(source.build)
    }
    if (!owner) fail('workerProtocol')
    if (phase === 'finish' && committed === data.commit && baseCommit + 1 === committed)
      return response(committed)
    if (committed !== baseCommit) fail('workerProtocol')
    switch (phase) {
      case 'attach':
        return response(owner.attach(data.image))
      case 'run':
        return response(data.rows.map((row) => owner!.perform(row, data.saved)))
      case 'finish':
        if (data.commit !== committed + 1) fail('workerProtocol')
        return response(++committed)
      case 'checkpoint':
        return response(owner.snapshotAll())
      case 'release':
        owner.close()
        owner = undefined
        return response(true)
    }
  }
}
