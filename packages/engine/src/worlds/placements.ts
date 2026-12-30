import type { Output, Simulation } from '../composition/simulation.js'
import { id } from '../identifier.js'
import { EngineFault, issue, asIssue, type EngineIssue } from '../result.js'
import type { LinkedProject, LinkedWorld } from './definition.js'
import { atSaveField, type WorldSnapshot } from './snapshot.js'
import type { WorldHandle } from './runtime.js'

export type Placement = Readonly<{ world: WorldHandle; id: string; scene: string; generation: number }>
type Instance = { handle: Placement; simulation: Simulation; origin: number }

function fail(code: string): never {
  throw new EngineFault(issue('world.' + code, { kind: 'rejection' }))
}

/** Each placement has local entity names and a local time origin. Only the
 * owning world advances it. Two copies of the same declaration share one plan. */
export class Placements {
  private entries = new Map<string, Instance>()
  private sequence = 0
  constructor(
    private owner: WorldHandle,
    private seed: number,
    private project: LinkedProject,
    private emit: (output: Output, scene: Placement) => void,
    private release: (simulation: Simulation) => void,
  ) {}
  list() {
    return [...this.entries.values()].map((item) => item.handle)
  }
  get(handle: Placement) {
    const entry = this.entries.get(handle.id)
    if (!entry || entry.handle !== handle) fail('stale')
    return entry
  }
  find(key: string) {
    return this.entries.get(key) ?? fail('stale')
  }
  problem(handle: Placement, reason: EngineIssue, sceneTick: number): EngineIssue {
    const index = this.project.ir.scenes.findIndex((spec) => spec.id === handle.scene)
    return issue(reason.code, {
      ...reason,
      path: ['scenes', index, 'game', ...reason.path],
      context: {
        ...reason.context,
        id: this.owner.id,
        generation: this.owner.generation,
        scene: handle.scene,
        placement: handle.id,
        placementGeneration: handle.generation,
        sceneTick,
      },
    })
  }
  checkpoint() {
    return { sequence: this.sequence, generations: this.list().map((h) => h.generation) }
  }
  restoreGenerations(saved: ReturnType<Placements['checkpoint']>) {
    if (saved.generations.length !== this.entries.size) fail('snapshot')
    this.sequence = saved.sequence
    let index = 0
    for (const entry of this.entries.values()) {
      const generation = saved.generations[index++]
      if (!Number.isSafeInteger(generation) || generation < 1 || generation > this.sequence)
        fail('snapshot')
      entry.handle = Object.freeze({ ...entry.handle, generation })
    }
  }
  restore(scenes: WorldSnapshot['scenes']) {
    for (const [index, { id, scene, origin, simulation: saved }] of scenes.entries()) {
      const handle = Object.freeze({ world: this.owner, id, scene, generation: ++this.sequence })
      const simulation = atSaveField(['scenes', index, 'simulation'], () =>
        this.project.scene(scene).restore(saved, {
          broadcastBytes: this.project.broadcastBytes,
          onEmit: (output) => this.emit(output, this.entries.get(id)?.handle ?? handle),
        }),
      )
      this.entries.set(id, { simulation, handle, origin })
    }
  }
  install(def: LinkedWorld) {
    for (const spec of def.spec.scenes) this.place(spec.scene, spec.id, 0, false)
  }
  place(scene: string, name: string, origin: number, started: boolean, replace?: Placement) {
    if (!id.safeParse(name).success) fail('name')
    const previous = this.entries.get(name)
    if (replace && previous?.handle !== replace) fail('stale')
    if (previous && !replace) fail('duplicate')
    const plan = this.project.scene(scene)
    const handle = Object.freeze({ world: this.owner, id: name, scene, generation: ++this.sequence })
    // Initial output is visible only after preparation and time-zero both succeed.
    let pending: Output[] | undefined = []
    let simulation: Simulation | undefined
    try {
      simulation = plan.prepare({
        broadcastBytes: this.project.broadcastBytes,
        seed: this.seed,
        onEmit: (output) => {
          if (pending) pending.push(output)
          else this.emit(output, handle)
        },
      })
      if (started) simulation.advanceToTick(0)
    } catch (error) {
      const problem = this.problem(handle, asIssue(error), simulation?.tick ?? 0)
      if (simulation) this.release(simulation)
      throw new EngineFault({
        ...problem,
        context: { ...problem.context, operation: 'place', tick: origin, committed: false },
      })
    }
    this.entries.set(name, { simulation, origin, handle })
    if (previous) this.release(previous.simulation)
    for (const output of pending) this.emit(output, handle)
    pending = undefined
    return handle
  }
  advance(tick: number) {
    for (const { simulation, origin, handle } of this.entries.values()) {
      try {
        simulation.advanceToTick(tick - origin)
      } catch (error) {
        throw new EngineFault(this.problem(handle, asIssue(error), simulation.tick))
      }
    }
  }
  state(): WorldSnapshot['scenes'] {
    return [...this.entries.values()].map(({ handle, simulation, origin }) => ({
      id: handle.id,
      scene: handle.scene,
      origin,
      simulation: simulation.snapshot(),
    }))
  }
  inspect() {
    return [...this.entries.values()].map(({ handle, simulation }) => ({
      handle,
      ...simulation.inspect(),
    }))
  }
  unload(handle: Placement) {
    const old = this.get(handle)
    this.entries.delete(handle.id)
    this.release(old.simulation)
  }
  clear() {
    for (const item of this.entries.values()) this.release(item.simulation)
    this.entries.clear()
  }
}
