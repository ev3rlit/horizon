import type { EventValue, Ref } from '../composition/schema.js'
import { recordingSimulations } from '../composition/broadcast.js'
import { id } from '../identifier.js'
import { asIssue, EngineFault, type EngineIssue } from '../result.js'
import type { ContextRuntime, ContextScope, ContextChange } from '../context/index.js'
import { openContext, inspectContext } from './contexts.js'
import { registerCapture, releaseScope } from './capture.js'
import { readWorldSnapshot, validateRestore, type WorldSnapshot } from './snapshot.js'
import { Journal, play, type ReplayResult, type WorldRecording } from './replay.js'
import { groupCursors, schedule, type FrameBudget } from './scheduler.js'
import type { ClockPolicy, LinkedProject, LinkedWorld } from './definition.js'
import { sameData } from '../declarations.js'
import { Router, type Connection } from './routes.js'
import type { Placement } from './placements.js'
import { worldMetrics } from './processors.js'
import type { MetricReader } from '../metrics/runtime.js'
import { Views, type MountView, type ViewSpec, type WorldHost, type WorldView } from './views.js'
import { Instance, reject, type WorldHandle, type WorldEntity, type WorldOutput } from './instance.js'
export type { WorldHandle, WorldEntity, WorldOutput, WorldStatus } from './instance.js'

export class WorldRuntime<T = unknown> {
  readonly #contexts: ContextRuntime
  readonly #root: ContextScope
  readonly #now: () => number
  readonly #router = new Router((problem) => this.#report(problem))
  readonly #views: Views<T>
  readonly #instances = new Map<string, Instance>()
  readonly #metricReaders = new WeakMap<MetricReader, MetricReader>()
  readonly #issues: EngineIssue[] = []
  #generation = 0
  #busy = false
  #closed = false
  constructor(
    private readonly project: LinkedProject,
    host: WorldHost<T>,
  ) {
    this.#contexts = project.contextPlan.create()
    this.#root = this.#contexts.open({ id: 'runtime', kind: 'runtime' })
    this.#now = host.now ?? (() => performance.now())
    this.#views = new Views(host, (problem) => this.#report(problem))
    registerCapture(this, (handle) => {
      this.#idle()
      return this.#get(handle)
    })
  }
  #idle() {
    if (this.#closed) reject('closed')
    if (this.#busy) reject('busy')
  }
  #mutate<T>(fn: () => T) {
    this.#idle()
    this.#busy = true
    try {
      return fn()
    } finally {
      try {
        this.#router.flush()
      } finally {
        this.#busy = false
      }
    }
  }
  #get(handle: WorldHandle) {
    const instance = this.#instances.get(handle.id)
    // Handles are capabilities local to this runtime. A copied name and
    // generation, even from a second runtime with the same IR, are insufficient.
    if (!instance || instance.handle !== handle) reject('stale', handle)
    return instance
  }
  #report(problem: EngineIssue) {
    const id = problem.context.to ?? problem.context.id
    const generation = problem.context.toGeneration ?? problem.context.generation
    const world = typeof id === 'string' ? this.#instances.get(id) : undefined
    if (
      world &&
      world.status !== 'failed' &&
      (generation === undefined || generation === world.handle.generation)
    )
      world.profile.record(world.simulation.tick, 'error', problem.code)
    if (this.#issues.length === 128) this.#issues.shift()
    this.#issues.push(problem)
  }
  diagnostics() {
    return this.#issues.slice()
  }
  catalog() {
    const { definitions, routes } = this.project.ir
    return {
      definitions: definitions.map(({ id, clock, execution, origin }) => ({
        id,
        clock,
        execution,
        ...(origin && { origin }),
      })),
      routes,
    }
  }
  graph(handle: WorldHandle) {
    const { def } = this.#get(handle)
    return { source: def.source, game: def.plan.graph, processors: def.plan.processors }
  }
  metrics(handle: WorldHandle | Placement, name = 'Metrics'): MetricReader {
    const world = this.#get('world' in handle ? handle.world : handle).live('metrics')
    const source = 'world' in handle ? world.placements.get(handle) : world
    return worldMetrics(
      source.simulation,
      name,
      world.handle,
      (problem) => this.#report(problem),
      this.#metricReaders,
    )
  }
  list() {
    return [...this.#instances.values()].map(({ handle }) => handle)
  }
  stats() {
    const stats = {
      ...this.#views.stats(),
      connections: this.#router.size,
      scenes: 0,
      worlds: this.#instances.size,
      subscriptions: this.#closed ? 0 : this.#contexts.stats().subscriptions,
      timers: 0,
      inputs: 0,
    }
    for (const world of this.#instances.values()) {
      stats.subscriptions += world.outputs.size
      const placements = world.placements.list()
      stats.scenes += placements.length
      for (const simulation of [
        world.simulation,
        ...placements.map((p) => world.placements.get(p).simulation),
      ]) {
        const timers = simulation.timerQueue()
        if (!timers.ok) throw new EngineFault(timers.error)
        stats.timers += timers.value.length
      }
      stats.inputs += world.inbox.length
    }
    return stats
  }
  #prepare(def: LinkedWorld, name: string, seed: number, saved?: WorldSnapshot) {
    const handle = Object.freeze({ id: name, generation: ++this.#generation })
    let context: ContextScope | undefined
    try {
      context = openContext(this.#contexts, handle.generation, saved?.context ?? def.spec.context, [
        'context',
      ])
      return new Instance(
        def,
        handle,
        seed,
        this.project,
        context,
        this.#router,
        (problem) => this.#report(problem),
        saved,
      )
    } catch (error) {
      context?.dispose()
      const reason = asIssue(error)
      throw new EngineFault({
        ...reason,
        path: saved || reason.path[0] === 'scenes' ? reason.path : [...def.source, ...reason.path],
        context: {
          ...reason.context,
          id: name,
          operation: saved ? 'restore' : 'prepare',
          committed: false,
        },
      })
    }
  }
  #install(next: Instance, old?: Instance) {
    this.#instances.set(next.handle.id, next)
    releaseScope(this)
    if (old) {
      this.#router.detach(old.handle)
      this.#views.detach(old.handle)
      old.dispose()
    }
    return next.handle
  }
  // Keep legacy hosts on definition clocks. Declaration sessions specialize
  // only the instance policy and continue sharing the linked game and scenes.
  protected definitionFor(definition: string, _name: string, _saved?: ClockPolicy) {
    return this.project.definition(definition)
  }
  // The coordinator assigns generations across all owners. Only an isolated
  // owner can advance this counter or run a scheduled attempt before flush.
  protected get contextRevision() {
    return this.#contexts.version
  }
  protected get generation() {
    return this.#generation
  }
  protected set generation(value: number) {
    if (!Number.isSafeInteger(value) || value < this.#generation) reject('workerProtocol')
    this.#generation = value
  }
  protected owned(handle: WorldHandle) {
    return this.#get(handle)
  }
  protected finishFrame(failures: EngineIssue[]) {
    for (const failure of failures) this.#report(failure)
    this.#router.flush()
  }
  protected describeInstance(handle: WorldHandle) {
    const world = this.#get(handle)
    return {
      handle,
      definition: world.def.spec.id,
      status: world.status,
      clock: world.clock.copy(),
      pending: world.inbox.map((input) => input.scene),
      prediction: !!world.requests,
    }
  }
  /** All checks precede the first write. No callbacks, simulation steps or
   * registry changes may occur between checking generations and committing. */
  protected reconcile(
    changes: readonly {
      handle: WorldHandle
      state: 'running' | 'paused'
      clock: ClockPolicy
    }[],
  ) {
    this.#idle()
    const prepared = changes.map(({ handle, state, clock }) => {
      const world = this.#get(handle).live('configure')
      world.require('configure', 'running', 'paused')
      const old = world.clock
      const changed = !sameData(old.policy, clock)
      if (changed && world.recording) reject('recording', handle, 'configure')
      if (
        old.policy.source !== clock.source &&
        (old.policy.source === 'manual' || clock.source === 'manual') &&
        (old.steps || old.elapsed || old.submicro || old.fraction || old.discarded || old.deferred)
      )
        reject('clockSource', handle, 'configure')
      const def = changed
        ? Object.freeze({ ...world.def, spec: Object.freeze({ ...world.def.spec, clock }) })
        : undefined
      return { world, def, state }
    })
    const updated: string[] = []
    for (const { world, def, state } of prepared) {
      if (!def && world.status === state) continue
      if (def) {
        world.clock.configure(def.spec.clock)
        world.def = def
      }
      if (world.status !== state) world.transition(state)
      updated.push(world.handle.id)
    }
    // Notify observers only after the whole policy change has committed.
    for (const { world, def } of prepared) {
      if (!def) continue
      releaseScope(this)
      world.capture?.invalidate()
    }
    return updated
  }
  /** Validate an unpublished candidate before releasing any current owner.
   * A replacement must present the exact handle it expects to supersede. */
  restore(data: unknown, name: string, replace?: WorldHandle) {
    return this.#recover(data, name, replace, false)
  }
  fork(data: unknown, name: string) {
    return this.#recover(data, name, undefined, true)
  }
  #recover(data: unknown, name: string, replace: WorldHandle | undefined, prediction: boolean) {
    return this.#mutate(() => {
      if (!id.safeParse(name).success) reject('name')
      const old = replace ? this.#get(replace) : undefined
      if (replace && replace.id !== name) reject('stale', replace)
      if (!old && this.#instances.has(name)) reject('duplicate')
      let next: Instance
      try {
        const saved = readWorldSnapshot(data)
        const def = this.definitionFor(saved.definition, name, saved.policy.clock)
        validateRestore(this.project, def, saved)
        if (prediction) {
          if (saved.status !== 'paused' && saved.status !== 'running')
            reject('transition', undefined, 'fork')
          saved.status = 'paused'
          saved.mode = 'prediction'
        }
        next = this.#prepare(def, name, saved.simulation.seed, saved)
      } catch (error) {
        const reason = asIssue(error, 'validation', 'world.snapshot')
        throw new EngineFault({
          ...reason,
          context: { ...reason.context, id: name, operation: 'restore', committed: false },
        })
      }
      return this.#install(next, old)
    })
  }
  reset(handle: WorldHandle) {
    return this.#mutate(() => {
      const old = this.#get(handle).live('reset')
      const next = this.#prepare(old.def, handle.id, old.simulation.initialSeed)
      return this.#install(next, old)
    })
  }
  instantiate(definition: string, name: string, seed = 0) {
    return this.#mutate(() => {
      if (!id.safeParse(name).success) reject('name')
      if (this.#instances.has(name)) reject('duplicate')
      const def = this.definitionFor(definition, name)
      return this.#install(this.#prepare(def, name, seed))
    })
  }
  inspect(handle: WorldHandle) {
    const world = this.#get(handle)
    return {
      handle,
      definition: world.def.spec.id,
      mode: world.requests ? ('prediction' as const) : ('live' as const),
      status: world.status,
      clock: world.clock.policy,
      ...world.clock.save(),
      lag: world.clock.due ? world.clock.elapsed - world.clock.position : 0,
      pending: world.inbox.length,
      scenes: world.placements.inspect(),
      ...world.simulation.inspect(),
    }
  }
  inspectContext(key: string, handle?: WorldHandle) {
    return inspectContext(handle ? this.#get(handle).context : this.#root, key, handle)
  }
  contextKeys() {
    const { inputs, derived = [] } = this.project.ir.contexts
    return [...inputs, ...derived].map((item) => item.id)
  }
  applyContext(changes: readonly ContextChange[], handle?: WorldHandle) {
    return this.#mutate(() => (handle ? this.#get(handle).context : this.#root).apply(changes).version)
  }
  subscribeContext(
    handle: WorldHandle,
    key: string,
    listener: Parameters<ContextScope['subscribe']>[1],
  ) {
    return this.#get(handle).context.subscribe(key, listener)
  }
  trace(handle: WorldHandle) {
    return this.#get(handle).profile.trace()
  }
  profile(handle: WorldHandle) {
    const { simulation, placements, clock, profile, inbox } = this.#get(handle)
    const storage = simulation.storage()
    for (const scene of placements.list()) {
      const item = placements.get(scene).simulation.storage()
      storage.entities += item.entities
      storage.fields += item.fields
      storage.bytes += item.bytes
    }
    return {
      broadcasts: simulation.broadcastStats(),
      ticks: profile.ticks.inspect(),
      frames: profile.frames.inspect(),
      lagUs: clock.due ? clock.elapsed - clock.position : 0,
      discardedUs: clock.discarded,
      queued: inbox.length,
      accepted: profile.accepted,
      outputs: profile.outputs,
      errors: profile.errors,
      ownedStateBytes: storage.bytes,
      entities: storage.entities,
      fields: storage.fields,
    }
  }
  read(handle: WorldHandle, field: Ref) {
    return this.#get(handle).simulation.read(field)
  }
  entity(handle: WorldHandle, name: string): WorldEntity {
    return Object.freeze({ world: handle, ...this.#get(handle).simulation.handle(name) })
  }
  snapshot(handle: WorldHandle) {
    this.#idle()
    return this.#get(handle).snapshot()
  }
  requests(handle: WorldHandle) {
    const requests = this.#get(handle).requests
    if (!requests) reject('transition', handle, 'requests')
    return requests.read()
  }
  protected isolated(): WorldRuntime {
    return new WorldRuntime(this.project, {})
  }
  replay(data: unknown, source: unknown): ReplayResult {
    this.#idle()
    const isolated = this.isolated()
    try {
      return play(isolated, data, source)
    } finally {
      isolated.close()
    }
  }
  record(handle: WorldHandle) {
    this.#idle()
    const world = this.#get(handle)
    world.require('record', 'paused', 'running')
    if (world.recording || world.clock.policy.mode !== 'fixed') reject('recording', handle)
    const journal = (world.recording = new Journal(world.snapshot()))
    const observed = [
      world.simulation,
      ...world.placements.list().map((scene) => world.placements.get(scene).simulation),
    ]
    for (const simulation of observed) recordingSimulations.add(simulation)
    const release = () => {
      if (world.recording !== journal) return
      world.recording = undefined
      for (const simulation of observed) recordingSimulations.delete(simulation)
    }
    return Object.freeze({
      finish: (): WorldRecording => {
        this.#idle()
        if (world.recording !== journal) reject('recording', handle)
        release()
        if (world.status === 'failed') reject('recording', handle)
        return journal.finish(world.clock.steps)
      },
      cancel: release,
    })
  }
  subscribe(handle: WorldHandle, listener: (message: WorldOutput) => void) {
    return this.#get(handle).live('subscribe').outputs.subscribe(listener)
  }
  post(handle: WorldHandle, event: string, value: EventValue = 1, target?: WorldEntity) {
    this.#idle()
    this.#get(handle).post(event, value, target)
  }
  connect(route: string, from: WorldHandle, to: WorldHandle) {
    this.#idle()
    return this.#router.connect(
      this.project.route(route),
      this.#get(from).live('connect'),
      this.#get(to).live('connect'),
    )
  }
  connections() {
    return this.#router.list()
  }
  disconnect(connection: Connection) {
    this.#idle()
    this.#router.disconnect(connection)
  }
  start(handle: WorldHandle) {
    this.#mutate(() => {
      const world = this.#get(handle)
      world.require('start', 'ready')
      world.execute('start', () => {
        world.simulation.advanceToTick(0)
        world.placements.advance(0)
      })
      world.transition('running')
    })
  }
  pause(handle: WorldHandle) {
    this.#idle()
    const world = this.#get(handle)
    world.require('pause', 'running')
    world.transition('paused')
  }
  resume(handle: WorldHandle) {
    this.#idle()
    const world = this.#get(handle)
    world.live('resume').require('resume', 'paused')
    world.transition('running')
  }
  stop(handle: WorldHandle) {
    this.#idle()
    const world = this.#get(handle)
    world.require('stop', 'running', 'paused')
    world.transition('stopped')
  }
  protected validateStep(handle: WorldHandle, count: number) {
    const world = this.#get(handle)
    if (world.clock.policy.source === 'manual') world.require('step', 'running', 'paused')
    else world.require('step', 'paused')
    if (!Number.isSafeInteger(count) || count < 1 || count > 1_000_000) reject('steps', handle)
    if (!world.clock.canStep(count)) reject('time', handle, 'step')
    return world
  }
  step(handle: WorldHandle, count = 1) {
    this.#mutate(() => {
      const world = this.validateStep(handle, count)
      for (let i = 0; i < count; i++) world.tick(true)
    })
  }
  setVisible(handle: WorldHandle, visible: boolean) {
    this.#idle()
    if (typeof visible !== 'boolean') reject('visibility', handle)
    this.#get(handle).clock.visible = visible
  }
  advance(seconds: number, source: 'virtual' | 'realtime' = 'virtual', limits: FrameBudget = {}) {
    return this.#mutate(() => {
      const failures = schedule(
        this.#instances.values(),
        seconds,
        source,
        limits,
        this.#now,
        groupCursors.get(this),
      )
      for (const failure of failures) this.#report(failure)
      return failures
    })
  }
  scenes(handle: WorldHandle) {
    return this.#get(handle).placements.list()
  }
  place(handle: WorldHandle, scene: string, name: string, replace?: Placement) {
    return this.#mutate(() => {
      const world = this.#get(handle)
      world.live('place').require('place', 'ready', 'running', 'paused')
      const next = world.placements.place(
        scene,
        name,
        world.simulation.tick,
        world.status !== 'ready',
        replace,
      )
      if (world.recording) world.recording.invalidated = true
      if (replace) world.cancelScene(name)
      return next
    })
  }
  unload(scene: Placement) {
    this.#mutate(() => {
      const world = this.#get(scene.world)
      world.live('unload').placements.unload(scene)
      if (world.recording) world.recording.invalidated = true
      world.cancelScene(scene.id)
    })
  }
  readScene(scene: Placement, field: Ref) {
    return this.#get(scene.world).placements.get(scene).simulation.read(field)
  }
  postScene(scene: Placement, event: string, value: EventValue = 1) {
    this.#idle()
    this.#get(scene.world).post(event, value, undefined, scene)
  }
  async openView(handle: WorldHandle, spec: ViewSpec, mount: MountView<T>) {
    this.#idle()
    return this.#views.open(handle, this.#get(handle).live('view').def.spec.assets, spec, mount)
  }
  render(view: WorldView) {
    this.#mutate(() => {
      const start = performance.now()
      const world = this.#get(view.world)
      this.#views.draw(view, this.inspect(view.world))
      world.profile.frames.record(start)
    })
  }
  closeView(view: WorldView) {
    this.#mutate(() => this.#views.close(view))
  }
  dispose(handle: WorldHandle) {
    this.#mutate(() => {
      const world = this.#get(handle)
      this.#instances.delete(handle.id)
      this.#router.detach(handle)
      this.#views.detach(handle)
      world.dispose()
    })
  }
  close() {
    if (this.#closed) return
    this.#mutate(() => {
      this.#closed = true
      releaseScope(this)
      for (const world of this.#instances.values()) {
        this.#router.detach(world.handle)
        this.#views.detach(world.handle)
        world.dispose()
      }
      this.#instances.clear()
      this.#contexts.dispose()
    })
  }
}
export type WorldInspection = ReturnType<WorldRuntime['inspect']>
