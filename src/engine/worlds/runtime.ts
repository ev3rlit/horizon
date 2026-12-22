import { captureValue } from '../composition/fields.js'
import { unknownEvent } from '../composition/input.js'
import type { EventValue, Ref } from '../composition/schema.js'
import type { Output, Simulation } from '../composition/simulation.js'
import { freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { asIssue, EngineFault, issue, type EngineIssue } from '../result.js'
import { receivers } from '../subscription.js'
import { WorldClock, interval } from './clock.js'
import type { LinkedProject, LinkedWorld } from './definition.js'

export type WorldHandle = Readonly<{ id: string; generation: number }>
export type WorldEntity = Readonly<{ world: WorldHandle; id: string; generation: number }>
export type WorldOutput = Readonly<{ world: WorldHandle; output: Output }>
export type WorldStatus = 'ready' | 'running' | 'paused' | 'stopped' | 'failed'
type Input = { event: string; value: EventValue; target?: { id: string; generation: number } }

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
  readonly outputs = receivers<[WorldOutput]>()
  readonly clock: WorldClock
  readonly simulation: Simulation
  readonly inbox: Input[] = []
  status: WorldStatus = 'ready'
  constructor(
    readonly def: LinkedWorld,
    readonly handle: WorldHandle,
    seed: number,
    private report: (problem: EngineIssue) => void,
  ) {
    this.clock = new WorldClock(def.spec.clock)
    this.simulation = def.plan.prepare({
      seed,
      onEmit: (output) => {
        try {
          this.outputs.deliver(Object.freeze({ world: handle, output: Object.freeze({ ...output }) }))
        } catch (error) {
          this.report(
            issue('world.observer', {
              phase: 'effect',
              context: { id: handle.id, committed: true },
              cause: asIssue(error, 'effect'),
            }),
          )
        }
      },
    })
  }
  require(operation: string, ...allowed: WorldStatus[]) {
    if (!allowed.includes(this.status)) reject('transition', this.handle, operation)
  }
  post(event: string, value: EventValue, target?: WorldEntity) {
    this.require('post', 'ready', 'running', 'paused')
    if (target && (target.world !== this.handle || !this.simulation.alive(target)))
      reject('stale', this.handle, 'post')
    if (this.inbox.length >= this.def.spec.capacity) reject('capacity', this.handle, 'post')
    if (!this.def.plan.accepts(event, target?.id)) unknownEvent(this.def.plan, event, target?.id)
    const data = captureValue(this.def.plan.fieldsFor(event), value, event, target?.id)
    this.inbox.push({
      event,
      value: data,
      ...(target && { target: { id: target.id, generation: target.generation } }),
    })
  }
  execute(operation: string, callback: () => void) {
    try {
      callback()
    } catch (error) {
      this.status = 'failed'
      const reason = asIssue(error)
      throw new EngineFault({
        ...reason,
        path: [...this.def.source, 'game', ...reason.path],
        context: { ...reason.context, id: this.handle.id, operation, tick: this.simulation.tick },
      })
    }
  }
  tick(manual: boolean) {
    this.execute('step', () => {
      while (this.inbox.length) {
        const input = this.inbox.shift()!
        this.simulation.send(input.event, input.value, input.target)
      }
      this.simulation.advanceToTick(this.clock.next)
      this.clock.commit(manual)
    })
  }
  snapshot() {
    return freeze({
      kind: 'everlight.world' as const,
      version: 1 as const,
      definition: this.def.spec.id,
      simulation: this.simulation.snapshot(),
      clock: this.clock.save(),
      inbox: this.inbox.map((input) => ({ ...input })),
      status: this.status,
    })
  }
  dispose() {
    this.inbox.length = 0
    this.outputs.clear()
    try {
      this.simulation.dispose()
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

export class WorldRuntime {
  readonly #instances = new Map<string, Instance>()
  readonly #issues: EngineIssue[] = []
  #generation = 0
  #busy = false
  #closed = false
  constructor(private readonly project: LinkedProject) {}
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
      this.#busy = false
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
    const stats = { worlds: this.#instances.size, subscriptions: 0, timers: 0, inputs: 0 }
    for (const world of this.#instances.values()) {
      stats.subscriptions += world.outputs.size
      const timers = world.simulation.timerQueue()
      if (!timers.ok) throw new EngineFault(timers.error)
      stats.timers += timers.value.length
      stats.inputs += world.inbox.length
    }
    return stats
  }
  #prepare(def: LinkedWorld, name: string, seed: number) {
    const handle = Object.freeze({ id: name, generation: ++this.#generation })
    try {
      return new Instance(def, handle, seed, (problem) => this.#report(problem))
    } catch (error) {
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
      pending: world.inbox.length,
      ...world.simulation.inspect(),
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
  start(handle: WorldHandle) {
    this.#mutate(() => {
      const world = this.#get(handle)
      world.require('start', 'ready')
      world.execute('start', () => world.simulation.advanceToTick(0))
      world.status = 'running'
    })
  }
  pause(handle: WorldHandle) {
    this.#idle()
    const world = this.#get(handle)
    world.require('pause', 'running')
    world.status = 'paused'
  }
  resume(handle: WorldHandle) {
    this.#idle()
    const world = this.#get(handle)
    world.require('resume', 'paused')
    world.status = 'running'
  }
  stop(handle: WorldHandle) {
    this.#idle()
    const world = this.#get(handle)
    world.require('stop', 'running', 'paused')
    world.status = 'stopped'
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
  advance(seconds: number, source: 'virtual' | 'realtime' = 'virtual') {
    return this.#mutate(() => {
      const delta = interval(seconds)
      const failures: EngineIssue[] = []
      for (const world of this.#instances.values()) {
        if (world.status !== 'running' || world.clock.policy.source !== source) continue
        try {
          world.clock.add(delta)
          let budget = 10000
          while (world.clock.due && budget-- > 0) world.tick(false)
        } catch (error) {
          const problem = asIssue(error)
          failures.push(problem)
          this.#report(problem)
        }
      }
      return failures
    })
  }
  dispose(handle: WorldHandle) {
    this.#mutate(() => {
      const world = this.#get(handle)
      this.#instances.delete(handle.id)
      world.dispose()
    })
  }
  close() {
    if (this.#closed) return
    this.#mutate(() => {
      this.#closed = true
      for (const world of this.#instances.values()) world.dispose()
      this.#instances.clear()
    })
  }
}
export type WorldSnapshot = ReturnType<WorldRuntime['snapshot']>
