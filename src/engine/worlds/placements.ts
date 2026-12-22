import type { Output, Simulation } from '../composition/simulation.js'
import { id } from '../identifier.js'
import { EngineFault, issue } from '../result.js'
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
    private lookup: LinkedProject['scene'],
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
  restore(scenes: WorldSnapshot['scenes']) {
    for (const [index, { id, scene, origin, simulation: saved }] of scenes.entries()) {
      const handle = Object.freeze({ world: this.owner, id, scene, generation: ++this.sequence })
      const simulation = atSaveField(['scenes', index, 'simulation'], () =>
        this.lookup(scene).restore(saved, {
          onEmit: (output) => this.emit(output, handle),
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
    const plan = this.lookup(scene)
    const handle = Object.freeze({ world: this.owner, id: name, scene, generation: ++this.sequence })
    // Initial output is visible only after preparation and time-zero both succeed.
    let pending: Output[] | undefined = []
    const simulation = plan.prepare({
      seed: this.seed,
      onEmit: (output) => {
        if (pending) pending.push(output)
        else this.emit(output, handle)
      },
    })
    try {
      if (started) simulation.advanceToTick(0)
    } catch (error) {
      this.release(simulation)
      throw error
    }
    this.entries.set(name, { simulation, origin, handle })
    if (previous) this.release(previous.simulation)
    for (const output of pending) this.emit(output, handle)
    pending = undefined
    return handle
  }
  advance(tick: number) {
    for (const { simulation, origin } of this.entries.values()) simulation.advanceToTick(tick - origin)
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
