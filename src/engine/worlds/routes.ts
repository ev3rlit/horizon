import { z } from 'zod'
import type { EventValue } from '../composition/schema.js'
import type { Output, Simulation } from '../composition/simulation.js'
import { id } from '../identifier.js'
import { asIssue, EngineFault, issue, type EngineIssue } from '../result.js'
import type { LinkedWorld } from './definition.js'
import type { WorldHandle, WorldEntity } from './runtime.js'

export const routeSchema = z.strictObject({
  id,
  from: id,
  to: id,
  output: id,
  event: id,
  target: id.optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  integer: z.boolean().default(false),
  scale: z.number().default(1),
  offset: z.number().default(0),
  field: id.optional(),
})
export type WorldRoute = z.input<typeof routeSchema>
type Route = z.output<typeof routeSchema>
export type Connection = Readonly<{ route: string; from: WorldHandle; to: WorldHandle }>
type Receiver = {
  handle: WorldHandle
  def: LinkedWorld
  simulation: Simulation
  post(event: string, value: EventValue, target?: WorldEntity): void
}
type Binding = { route: Route; receiver: Receiver; target?: WorldEntity }
function denied(key: string): never {
  throw new EngineFault(issue('world.' + key, { kind: 'rejection', context: { committed: false } }))
}

/** Routes grant one named output the right to request one validated input.
 * A connection binds actual lifetimes, never mutable labels or a global bus. */
export class Router {
  private readonly bindings = new Map<Connection, Binding>()
  private readonly staged = new Map<Receiver, { edge: Connection; value: EventValue }[]>()
  constructor(private readonly report: (problem: EngineIssue) => void) {}
  get size() {
    return this.bindings.size
  }
  list() {
    return [...this.bindings.keys()]
  }
  connect(route: Route | undefined, sender: Receiver, receiver: Receiver) {
    if (!route || route.from !== sender.def.spec.id || route.to !== receiver.def.spec.id)
      denied('permission')
    const from = sender.handle,
      to = receiver.handle
    for (const edge of this.bindings.keys())
      if (edge.route === route.id && edge.from === from && edge.to === to) denied('duplicate')
    const edge = Object.freeze({ route: route.id, from, to })
    const target = route.target
      ? Object.freeze({ world: to, ...receiver.simulation.handle(route.target) })
      : undefined
    this.bindings.set(edge, { route, receiver, target })
    return edge
  }
  disconnect(edge: Connection) {
    if (!this.bindings.delete(edge)) denied('stale')
  }
  detach(world: WorldHandle) {
    for (const edge of this.bindings.keys())
      if (edge.from === world || edge.to === world) this.bindings.delete(edge)
  }
  private failed(edge: Connection, code: string, cause?: EngineIssue) {
    this.report(
      issue(code, {
        phase: 'effect',
        context: {
          route: edge.route,
          from: edge.from.id,
          fromGeneration: edge.from.generation,
          to: edge.to.id,
          toGeneration: edge.to.generation,
          committed: true,
          delivered: false,
        },
        ...(cause && { cause }),
      }),
    )
  }
  publish(sender: WorldHandle, output: Output) {
    for (const [edge, { route, receiver }] of this.bindings) {
      if (edge.from !== sender || route.output !== output.name) continue
      const input = output.value * route.scale + route.offset
      if (
        !Number.isFinite(input) ||
        input < (route.min ?? -Infinity) ||
        input > (route.max ?? Infinity) ||
        (route.integer && !Number.isSafeInteger(input))
      ) {
        this.failed(edge, 'world.payload')
        continue
      }
      let queue = this.staged.get(receiver)
      if (!queue) this.staged.set(receiver, (queue = []))
      if (queue.length >= receiver.def.spec.capacity) this.failed(edge, 'world.capacity')
      else queue.push({ edge, value: route.field ? { [route.field]: input } : input })
    }
  }
  /** Flush after one host operation, even if the sender subsequently failed.
   * Already posted commands belong to the recipient. A cycle can cross only
   * one edge per advance/step, regardless of how many ticks it catches up. */
  flush() {
    for (const [receiver, queue] of this.staged) {
      for (const { edge, value } of queue) {
        const binding = this.bindings.get(edge)
        if (!binding) continue
        try {
          receiver.post(binding.route.event, value, binding.target)
        } catch (error) {
          const cause = asIssue(error)
          this.failed(edge, cause.code, cause)
        }
      }
    }
    this.staged.clear()
  }
}
