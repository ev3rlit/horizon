import { WorldRuntime } from '../worlds/runtime.js'
import { freeze } from '../declarations.js'
import type {
  WorldHandle,
  WorldHost,
  WorldPlan,
  WorldSnapshot,
  ClockPolicy,
  WorldOutput,
} from '../worlds/index.js'
import { linked, planFor, type IR, type Desired, type Plan } from './compiler.js'
import { invalid } from './data.js'
import type { WorldRef } from './schema.js'

/** Host capabilities never travel through JSON. A session owns its own mutable
 * state and is neither the execution plan nor a handle to a particular world. */
declare const sessionType: unique symbol
export type Session<T = unknown> = Readonly<{ [sessionType]: T }>

// A declaration can specialize a definition clock per instance. A detached
// fork inherits the checkpoint clock, including a mid-run frequency change.
export class Replica<T = unknown> extends WorldRuntime<T> {
  protected override definitionFor(definition: string, name: string, clock?: ClockPolicy) {
    const base = super.definitionFor(definition, name)
    return clock
      ? Object.freeze({ ...base, spec: Object.freeze({ ...base.spec, clock: freeze(clock) }) })
      : base
  }
}

export class Live<T = unknown> extends Replica<T> {
  ir: IR
  revision = 0
  readonly initial = new Map<string, WorldHandle>()
  readonly slots = new Map<string, WorldSnapshot>()
  constructor(
    readonly plan: Plan,
    readonly library: WorldPlan,
    host: WorldHost<T>,
  ) {
    super(library, host)
    this.ir = plan.ir
  }
  protected override definitionFor(definition: string, name: string, saved?: ClockPolicy) {
    const spec = Object.hasOwn(this.ir.instances, name) ? this.ir.instances[name] : undefined
    return super.definitionFor(definition, name, spec?.definition === definition ? spec.clock : saved)
  }
  protected override isolated() {
    return new Replica(this.library, {})
  }
  // External checkpoints must pass the same checks as a real restore,
  // including game layout, timer queues, placed scenes and input contracts.
  verify(saved: WorldSnapshot) {
    const probe = this.isolated()
    try {
      probe.restore(saved, 'probe')
    } finally {
      probe.close()
    }
  }
  metadata(handle: WorldHandle) {
    return {
      ...this.describeInstance(handle),
      placements: this.scenes(handle).map(({ scene, id, generation }) => ({ scene, id, generation })),
    }
  }
  commit(instances: IR['instances'], edits: Desired[]) {
    const updated = this.reconcile(
      edits.map(({ id, state, clock }) => ({
        handle: this.initial.get(id) ?? invalid('instance', ['instances', id], id),
        state,
        clock,
      })),
    )
    if (instances !== this.ir.instances) {
      this.ir = Object.freeze({ ...this.ir, instances: Object.freeze(instances) })
      this.revision++
    }
    return freeze({ revision: this.revision, updated })
  }
  override close() {
    super.close()
    this.initial.clear()
    this.slots.clear()
  }
}
const sessions = new WeakMap<object, Live>()
const closed = new WeakSet<object>()
export function current<T>(session: Session<T>): Live<T> {
  const live = sessions.get(session)
  if (!live) invalid(closed.has(session) ? 'closed' : 'session', [])
  return live as Live<T>
}
export type Host<T> = WorldHost<T> & { onOutput?: (message: WorldOutput) => void }
export function run<T = unknown>(input: unknown, host: Host<T> = {}): Session<T> {
  const plan = planFor(input)
  const live = new Live(plan, linked(plan), host)
  try {
    const instances = Object.values(plan.ir.instances)
    for (const { definition, id, seed } of instances)
      live.initial.set(id, live.instantiate(definition, id, seed))
    if (host.onOutput) for (const handle of live.initial.values()) live.subscribe(handle, host.onOutput)
    // Connect every edge before any time-zero rule runs, including cycles.
    for (const edge of plan.ir.routes)
      live.connect(edge.id, live.initial.get(edge.from.world.id)!, live.initial.get(edge.to.world.id)!)
    for (const { id, state } of instances) {
      const handle = live.initial.get(id)!
      live.start(handle)
      if (state === 'paused') live.pause(handle)
    }
    const session = Object.freeze({}) as Session<T>
    sessions.set(session, live as Live)
    return session
  } catch (error) {
    live.close()
    throw error
  }
}

export function close(session: Session) {
  if (closed.has(session)) return
  current(session).close()
  sessions.delete(session)
  closed.add(session)
}
export function resolve(live: Live, target: WorldRef) {
  const handle =
    live.list().find((item) => item.id === target.id) ?? invalid('instance', ['target', 'id'], target.id)
  if (target.generation !== undefined && target.generation !== handle.generation)
    invalid('stale', ['target', 'generation'], target.id)
  return handle
}
