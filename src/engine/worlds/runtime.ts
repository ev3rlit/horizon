import { captureValue } from '../composition/fields.js'
import { unknownEvent } from '../composition/input.js'
import type { EventValue, Ref } from '../composition/schema.js'
import type { Output, Simulation } from '../composition/simulation.js'
import { freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { asIssue, EngineFault, issue, type EngineIssue } from '../result.js'
import { receivers } from '../subscription.js'
import type { ContextRuntime, ContextScope, ContextChange } from '../context/index.js'
import { openContext, inspectContext, overrides } from './contexts.js'
import { Profile } from './profile.js'
import { WorldClock } from './clock.js'
import { schedule, type FrameBudget } from './scheduler.js'
import type { LinkedProject, LinkedWorld } from './definition.js'

import { Router, type Connection } from './routes.js'
import { Placements, type Placement } from './placements.js'
import { Views, type MountView, type ViewSpec, type WorldHost, type WorldView } from './views.js'

export type WorldHandle = Readonly<{ id: string; generation: number }>
export type WorldEntity = Readonly<{ world: WorldHandle; id: string; generation: number }>
export type WorldOutput = Readonly<{ world: WorldHandle; scene?: Placement; output: Output }>
export type WorldStatus = 'ready' | 'running' | 'paused' | 'stopped' | 'failed'
type Input = {
  scene?: string
  event: string
  value: EventValue
  target?: { id: string; generation: number }
}

function reject(code: string, handle?: WorldHandle, operation?: string): never {
  throw new EngineFault(
    issue('world.' + code, {
      kind: 'rejection',
      context: {
        committed: false,
        ...(handle && { id: handle.id, generation: handle.generation }),
        ...(operation && { operation }),
      },
    }),
  )
}

class Instance {
  readonly profile: Profile
  readonly placements: Placements
  readonly outputs = receivers<[WorldOutput]>()
  readonly clock: WorldClock
  readonly simulation: Simulation
  readonly inbox: Input[] = []
  status: WorldStatus = 'ready'
  constructor(
    readonly def: LinkedWorld,
    readonly handle: WorldHandle,
    seed: number,
    readonly project: LinkedProject,
    readonly context: ContextScope,
    router: Router,
    private report: (problem: EngineIssue) => void,
  ) {
    this.profile = new Profile(handle)
    this.clock = new WorldClock(def.spec.clock)
    const onEmit = (output: Output, scene?: Placement) => {
      this.profile.record(this.simulation.tick, 'output', output.name, scene?.id)
      if (!scene) router.publish(handle, output)
      try {
        this.outputs.deliver(
          Object.freeze({
            world: handle,
            ...(scene && { scene }),
            output: Object.freeze({ ...output }),
          }),
        )
      } catch (error) {
        this.report(
          issue('world.observer', {
            phase: 'effect',
            context: { id: handle.id, committed: true },
            cause: asIssue(error, 'effect'),
          }),
        )
      }
    }
    this.simulation = def.plan.prepare({ seed, onEmit })
    this.placements = new Placements(handle, seed, project.scene, onEmit, (simulation) =>
      this.release(simulation),
    )
    try {
      this.placements.install(def)
      this.profile.record(0, 'lifecycle', 'ready')
    } catch (error) {
      this.dispose()
      throw error
    }
  }
  transition(status: WorldStatus) {
    this.status = status
    this.profile.record(this.simulation.tick, 'lifecycle', status)
  }
  require(operation: string, ...allowed: WorldStatus[]) {
    if (!allowed.includes(this.status)) reject('transition', this.handle, operation)
  }
  post(event: string, value: EventValue, target?: WorldEntity, scene?: Placement) {
    if (scene) this.placements.get(scene)
    const plan = scene ? this.project.scene(scene.scene) : this.def.plan
    this.require('post', 'ready', 'running', 'paused')
    if (target && (target.world !== this.handle || !this.simulation.alive(target)))
      reject('stale', this.handle, 'post')
    if (this.inbox.length >= this.def.spec.capacity) reject('capacity', this.handle, 'post')
    if (!plan.accepts(event, target?.id)) unknownEvent(plan, event, target?.id)
    const data = captureValue(plan.fieldsFor(event), value, event, target?.id)
    this.profile.record(this.simulation.tick, 'input', event, scene?.id)
    this.inbox.push({
      event,
      ...(scene && { scene: scene.id }),
      value: data,
      ...(target && { target: { id: target.id, generation: target.generation } }),
    })
  }
  cancelScene(name: string) {
    for (let i = this.inbox.length - 1; i >= 0; i--)
      if (this.inbox[i].scene === name) this.inbox.splice(i, 1)
  }
  execute(operation: string, callback: () => void) {
    try {
      callback()
    } catch (error) {
      this.transition('failed')
      const reason = asIssue(error)
      this.profile.record(this.simulation.tick, 'error', reason.code)
      throw new EngineFault({
        ...reason,
        path: [...this.def.source, 'game', ...reason.path],
        context: { ...reason.context, id: this.handle.id, operation, tick: this.simulation.tick },
      })
    }
  }
  tick(manual: boolean) {
    const start = performance.now()
    this.execute('step', () => {
      // The router publishes new mail only after this dispatch boundary.
      // Consume once, keeping any unprocessed suffix after an execution fault.
      let consumed = 0
      try {
        for (const input of this.inbox) {
          consumed++
          const simulation = input.scene ? this.placements.find(input.scene).simulation : this.simulation
          const sent = simulation.trySend(input.event, input.value, input.target)
          if (sent.ok) continue
          const problem = sent.error
          if (problem.kind !== 'rejection' || problem.context.committed === true)
            throw new EngineFault(problem)
          this.report(
            issue(problem.code, {
              ...problem,
              context: { ...problem.context, id: this.handle.id, event: input.event, consumed: true },
            }),
          )
        }
      } finally {
        if (consumed) this.inbox.splice(0, consumed)
      }
      this.simulation.advanceToTick(this.clock.target(manual))
      this.placements.advance(this.simulation.tick)
      this.clock.commit(manual)
      this.profile.ticks.record(start)
    })
  }
  snapshot() {
    return freeze({
      kind: 'everlight.world' as const,
      version: 1 as const,
      definition: this.def.spec.id,
      context: overrides(this.context, this.project.ir.contexts.inputs),
      simulation: this.simulation.snapshot(),
      scenes: this.placements.state(),
      clock: this.clock.save(),
      inbox: this.inbox.map((input) => ({ ...input })),
      status: this.status,
    })
  }
  dispose() {
    this.context.dispose()
    this.inbox.length = 0
    this.outputs.clear()
    this.placements.clear()
    this.release(this.simulation)
  }
  private release(simulation: Simulation) {
    try {
      simulation.dispose()
    } catch (error) {
      this.report(
        issue('world.cleanup', {
          phase: 'effect',
          context: { id: this.handle.id, committed: true },
          cause: asIssue(error, 'effect'),
        }),
      )
    }
  }
}

export class WorldRuntime<T = unknown> {
  readonly #contexts: ContextRuntime
  readonly #root: ContextScope
  readonly #now: () => number
  readonly #router = new Router((problem) => this.#report(problem))
  readonly #views: Views<T>
  readonly #instances = new Map<string, Instance>()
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
    const world = typeof id === 'string' ? this.#instances.get(id) : undefined
    if (world && world.status !== 'failed')
      world.profile.record(world.simulation.tick, 'error', problem.code)
    if (this.#issues.length === 128) this.#issues.shift()
    this.#issues.push(problem)
  }
  diagnostics() {
    return this.#issues.slice()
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
  #prepare(def: LinkedWorld, name: string, seed: number) {
    const handle = Object.freeze({ id: name, generation: ++this.#generation })
    let context: ContextScope | undefined
    try {
      context = openContext(this.#contexts, handle.generation, def.spec.context, ['context'])
      return new Instance(def, handle, seed, this.project, context, this.#router, (problem) =>
        this.#report(problem),
      )
    } catch (error) {
      context?.dispose()
      const reason = asIssue(error)
      throw new EngineFault({
        ...reason,
        path: [...def.source, ...reason.path],
        context: { ...reason.context, id: name, operation: 'prepare', committed: false },
      })
    }
  }
  reset(handle: WorldHandle) {
    return this.#mutate(() => {
      const old = this.#get(handle)
      const next = this.#prepare(old.def, handle.id, old.simulation.initialSeed)
      this.#instances.set(handle.id, next)
      this.#router.detach(handle)
      this.#views.detach(handle)
      old.dispose()
      return next.handle
    })
  }
  instantiate(definition: string, name: string, seed = 0) {
    return this.#mutate(() => {
      if (!id.safeParse(name).success) reject('name')
      if (this.#instances.has(name)) reject('duplicate')
      const def = this.project.definition(definition)
      const instance = this.#prepare(def, name, seed)
      this.#instances.set(name, instance)
      return instance.handle
    })
  }
  inspect(handle: WorldHandle) {
    const world = this.#get(handle)
    return {
      handle,
      definition: world.def.spec.id,
      status: world.status,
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
    return this.#get(handle).snapshot()
  }
  subscribe(handle: WorldHandle, listener: (message: WorldOutput) => void) {
    return this.#get(handle).outputs.subscribe(listener)
  }
  post(handle: WorldHandle, event: string, value: EventValue = 1, target?: WorldEntity) {
    this.#idle()
    this.#get(handle).post(event, value, target)
  }
  connect(route: string, from: WorldHandle, to: WorldHandle) {
    this.#idle()
    return this.#router.connect(this.project.route(route), this.#get(from), this.#get(to))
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
    world.require('resume', 'paused')
    world.transition('running')
  }
  stop(handle: WorldHandle) {
    this.#idle()
    const world = this.#get(handle)
    world.require('stop', 'running', 'paused')
    world.transition('stopped')
  }
  step(handle: WorldHandle, count = 1) {
    this.#mutate(() => {
      const world = this.#get(handle)
      if (world.clock.policy.source === 'manual') world.require('step', 'running', 'paused')
      else world.require('step', 'paused')
      if (!Number.isSafeInteger(count) || count < 1 || count > 1_000_000) reject('steps', handle)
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
      const failures = schedule(this.#instances.values(), seconds, source, limits, this.#now)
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
      world.require('place', 'ready', 'running', 'paused')
      const next = world.placements.place(
        scene,
        name,
        world.simulation.tick,
        world.status !== 'ready',
        replace,
      )
      if (replace) world.cancelScene(name)
      return next
    })
  }
  unload(scene: Placement) {
    this.#mutate(() => {
      const world = this.#get(scene.world)
      world.placements.unload(scene)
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
    return this.#views.open(handle, this.#get(handle).def.spec.assets, spec, mount)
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
export type WorldSnapshot = ReturnType<WorldRuntime['snapshot']>
export type WorldInspection = ReturnType<WorldRuntime['inspect']>
