import { captureValue } from '../composition/fields.js'
import { unknownEvent } from '../composition/input.js'
import type { EventValue } from '../composition/schema.js'
import type { Output, Simulation } from '../composition/simulation.js'
import { freeze } from '../declarations.js'
import { asIssue, EngineFault, issue, type EngineIssue } from '../result.js'
import { receivers } from '../subscription.js'
import type { ContextScope } from '../context/index.js'
import { overrides } from './contexts.js'
import {
  atSaveField,
  requirePortable,
  policyOf,
  type WorldInput,
  type WorldSnapshot,
} from './snapshot.js'
import { Requests, type Journal } from './replay.js'
import { Profile } from './profile.js'
import { WorldClock } from './clock.js'
import type { LinkedProject, LinkedWorld } from './definition.js'

import type { Router } from './routes.js'
import { Placements, type Placement } from './placements.js'

export type WorldHandle = Readonly<{ id: string; generation: number }>
export type WorldEntity = Readonly<{ world: WorldHandle; id: string; generation: number }>
export type WorldOutput = Readonly<{ world: WorldHandle; scene?: Placement; output: Output }>
export type WorldStatus = 'ready' | 'running' | 'paused' | 'stopped' | 'failed'
export function reject(code: string, handle?: WorldHandle, operation?: string): never {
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

// Hosted commands are opaque to the world. Only the binding that admitted
// them can interpret them, in the same FIFO and time slot as ordinary posts.
type InboxItem = WorldInput | { command: unknown; scene?: never }

export class Instance {
  readonly requests?: Requests
  recording?: Journal
  capture?: { commit(): void; invalidate(): void }
  readonly profile: Profile
  readonly placements: Placements
  readonly outputs = receivers<[WorldOutput]>()
  readonly clock: WorldClock
  readonly simulation: Simulation
  readonly inbox: InboxItem[] = []
  inputs?: {
    consume(command: unknown, simulation: Simulation): void
    commit(point: { steps: number; positionUs: number }): void
    fail(): void
    close(): void
  }
  private deferred?: WorldOutput[]
  status: WorldStatus = 'ready'
  constructor(
    public def: LinkedWorld,
    readonly handle: WorldHandle,
    seed: number,
    readonly project: LinkedProject,
    readonly context: ContextScope,
    router: Router,
    private report: (problem: EngineIssue) => void,
    saved?: WorldSnapshot,
  ) {
    if (saved?.mode === 'prediction') this.requests = new Requests()
    this.profile = new Profile(handle)
    this.clock = new WorldClock(def.spec.clock)
    const onEmit = (output: Output, scene?: Placement) => {
      this.profile.record(this.simulation.tick, 'output', output.name, scene?.id)
      const value = Object.freeze({ ...output })
      if (this.recording || this.requests) {
        const row = Object.freeze({ output: value, ...(scene && { scene: scene.id }) })
        this.recording?.requests.add(row)
        if (this.requests) {
          this.requests.add(row)
          return
        }
      }
      const message = Object.freeze({ world: handle, ...(scene && { scene }), output: value })
      // A bound manual step has no routes. Hold every output, including
      // timers and placed scenes, before any receiver can see it.
      if (this.deferred) {
        this.deferred.push(message)
        return
      }
      if (!scene) router.publish(handle, output)
      this.deliver(message)
    }
    this.simulation = saved
      ? atSaveField(['simulation'], () => def.plan.restore(saved.simulation, { onEmit }))
      : def.plan.prepare({ seed, onEmit })
    this.placements = new Placements(handle, seed, project, onEmit, (simulation) =>
      this.release(simulation),
    )
    try {
      if (saved) {
        Object.assign(this.clock, saved.clock, { position: saved.simulation.tick })
        this.placements.restore(saved.scenes)
        for (const [index, { event, value, target, scene }] of saved.inbox.entries()) {
          atSaveField(['inbox', index], () =>
            this.post(
              event,
              value,
              target ? { world: handle, ...target } : undefined,
              scene ? this.placements.find(scene).handle : undefined,
              true,
            ),
          )
        }
        this.transition(saved.status)
      } else {
        this.placements.install(def)
        this.transition('ready')
      }
    } catch (error) {
      this.dispose()
      throw error
    }
  }
  private deliver(message: WorldOutput) {
    try {
      this.outputs.deliver(message)
    } catch (error) {
      this.observerFailure(error, message.scene)
    }
  }
  observerFailure(error: unknown, scene?: Placement) {
    this.report(
      issue('world.observer', {
        phase: 'effect',
        context: { ...this.handle, ...(scene && { placement: scene.id }), committed: true },
        cause: asIssue(error, 'effect'),
      }),
    )
  }
  live(operation: string) {
    if (this.requests) reject('isolated', this.handle, operation)
    // A new placement can emit immediately and unloading removes pending
    // inputs. Keep the bound step's publishers and FIFO positions stable.
    if (this.inputs && (operation === 'connect' || operation === 'place' || operation === 'unload'))
      reject('unsupported', this.handle, operation)
    return this
  }
  transition(status: WorldStatus) {
    this.status = status
    this.profile.record(this.simulation.tick, 'lifecycle', status)
    if (status === 'stopped') this.capture?.invalidate()
  }
  require(operation: string, ...allowed: WorldStatus[]) {
    if (!allowed.includes(this.status)) reject('transition', this.handle, operation)
  }
  post(event: string, value: EventValue, target?: WorldEntity, scene?: Placement, restoring = false) {
    if (scene) this.placements.get(scene)
    const plan = scene ? this.project.scene(scene.scene) : this.def.plan
    this.require('post', 'ready', 'running', 'paused')
    if (target && (target.world !== this.handle || !this.simulation.alive(target)))
      reject('stale', this.handle, 'post')
    if (this.inbox.length >= this.def.spec.capacity) reject('capacity', this.handle, 'post')
    if (!plan.accepts(event, target?.id)) unknownEvent(plan, event, target?.id)
    const data = captureValue(plan.fieldsFor(event), value, event, target?.id)
    if (!restoring) this.profile.record(this.simulation.tick, 'input', event, scene?.id)
    const input: WorldInput = {
      event,
      ...(scene && { scene: scene.id }),
      value: data,
      ...(target && { target: { id: target.id, generation: target.generation } }),
    }
    this.inbox.push(input)
    this.recording?.post(this.clock.steps, input)
  }
  enqueue(command: unknown) {
    this.require('post', 'running', 'paused')
    if (!this.inputs || this.recording) reject('unsupported', this.handle, 'post')
    if (!this.clock.canStep(1)) reject('time', this.handle, 'post')
    if (this.inbox.length >= this.def.spec.capacity) reject('capacity', this.handle, 'post')
    this.profile.record(this.simulation.tick, 'input', 'command')
    return { step: this.clock.steps + 1, order: this.inbox.push({ command }) }
  }
  unbindInputs() {
    if (!this.inputs) return
    this.inputs.close()
    this.inputs = undefined
    // A policy change may leave the host's original world running. Never
    // let old command slots execute under a replacement binding.
    let kept = 0
    for (const input of this.inbox) if ('event' in input) this.inbox[kept++] = input
    this.inbox.length = kept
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
      this.deferred = undefined
      this.inputs?.fail()
      const reason = asIssue(error)
      this.profile.record(this.simulation.tick, 'error', reason.code)
      throw new EngineFault({
        ...reason,
        path: reason.path[0] === 'scenes' ? reason.path : [...this.def.source, 'game', ...reason.path],
        context: { ...reason.context, ...this.handle, operation, tick: this.simulation.tick },
      })
    }
  }
  tick(manual: boolean) {
    const start = performance.now()
    const inputs = this.inputs
    if (inputs) this.deferred = []
    this.execute('step', () => {
      // The router publishes new mail only after this dispatch boundary.
      // Consume once, keeping any unprocessed suffix after an execution fault.
      let consumed = 0
      try {
        for (const input of this.inbox) {
          consumed++
          if (!('event' in input)) {
            if (!inputs) reject('stale', this.handle, 'step')
            inputs.consume(input.command, this.simulation)
            continue
          }
          const place = input.scene ? this.placements.find(input.scene) : undefined
          const simulation = place?.simulation ?? this.simulation
          const sent = simulation.trySend(input.event, input.value, input.target)
          if (sent.ok) continue
          const problem = place
            ? this.placements.problem(place.handle, sent.error, simulation.tick)
            : sent.error
          if (problem.kind !== 'rejection' || problem.context.committed === true)
            throw new EngineFault(problem)
          this.report(
            issue(problem.code, {
              ...problem,
              context: { ...problem.context, ...this.handle, event: input.event, consumed: true },
            }),
          )
        }
      } finally {
        if (consumed) this.inbox.splice(0, consumed)
      }
      this.simulation.advanceToTick(this.clock.target(manual))
      this.placements.advance(this.simulation.tick)
      this.clock.commit(manual)
      inputs?.commit({ steps: this.clock.steps, positionUs: this.clock.position })
      this.profile.ticks.record(start)
    })
    this.capture?.commit()
    // Observer errors are diagnostics after commit. The runtime stays busy
    // through delivery, including between two steps in the same call.
    if (this.deferred) {
      const messages = this.deferred
      this.deferred = undefined
      for (const message of messages) this.deliver(message)
    }
  }
  snapshot(): WorldSnapshot {
    if (this.status === 'failed') reject('transition', this.handle, 'snapshot')
    requirePortable(this.project, this.def.plan, [...this.def.source, 'game'])
    for (const placement of this.placements.list())
      requirePortable(this.project, this.project.scene(placement.scene), [
        'scenes',
        placement.scene,
        'game',
      ])
    return freeze<WorldSnapshot>({
      profile: 'composition-v1',
      mode: this.requests ? 'prediction' : 'live',
      policy: policyOf(this.def),
      kind: 'everlight.world' as const,
      version: 1 as const,
      definition: this.def.spec.id,
      context: overrides(this.context, this.project.ir.contexts.inputs),
      simulation: this.simulation.snapshot(),
      scenes: this.placements.state(),
      clock: this.clock.save(),
      inbox: this.inbox.map((input) => {
        if (!('event' in input)) reject('unsupported', this.handle, 'snapshot')
        return { ...input }
      }),
      status: this.status,
    })
  }
  dispose() {
    this.capture?.invalidate()
    this.recording = undefined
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
          context: { ...this.handle, committed: true },
          cause: asIssue(error, 'effect'),
        }),
      )
    }
  }
}
