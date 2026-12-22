import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { maxDurationSeconds, ticks } from '../chrono/ticks.js'
import { id, replaySchema, type GameInput, type Ref } from '../composition/schema.js'
import { integerInput, numberInput } from '../composition/argument.js'
import {
  atomic,
  component,
  cue,
  entity,
  event,
  field,
  microseconds,
  payload,
  ref,
  set,
  targeted,
  when,
} from '../composition/dsl.js'
import { absoluteZero, isTemperature } from '../units/catalog.js'
import {
  changesSchema,
  contextKey,
  invalid,
  set as assign,
  type ContextValue,
} from '../context/schema.js'
import type { ContextPlan } from '../context/index.js'
import { network, replicate, serverOnly } from './schema.js'

export const contextReplicationSchema = z.strictObject({
  entity: id,
  event: id,
  fields: z
    .array(z.strictObject({ key: contextKey, component: id }))
    .min(1)
    .max(32),
})
export const contextScheduleSchema = z
  .array(
    z.strictObject({
      tick: z
        .int()
        .min(0)
        .max(maxDurationSeconds * 1e6),
      changes: changesSchema.min(1),
    }),
  )
  .max(4096)
export type ContextReplication = z.infer<typeof contextReplicationSchema>
export type ContextSchedule = z.infer<typeof contextScheduleSchema>
type Source = { readonly tick: number; read(signal: Ref): number | undefined }

/** Lower a server's numeric settings into ordinary typed columns, an atomic
 * game event and server-only replication. The simulation input cursor is the
 * only durable clock; neither a second timer nor a callback is serialized. */
export function replicatedContexts(
  plan: ContextPlan,
  declaration: ContextReplication,
  host: { authority?: string } = {},
) {
  checkTree(declaration)
  const ir = freeze(contextReplicationSchema.parse(declaration))
  const role = host.authority ?? 'user'
  const fields = new Map([...plan.ir.inputs, ...plan.ir.derived].map((spec) => [spec.id, spec]))
  const known = new Set<string>()
  const names = new Set<string>()
  const columns = ir.fields.map(({ key, component: name }, i) => {
    const spec = fields.get(key)
    const path = ['fields', i, 'key']
    if (!spec) invalid('missing', path, { key })
    if (spec.boundary !== 'tick') invalid('presentationRead', path, { key })
    if (!('default' in spec) || spec.mutable === false) invalid('readOnly', path, { key })
    if (spec.persistence !== 'simulation') invalid('persistence', path, { key })
    if (spec.type !== 'number' || typeof spec.default !== 'number' || spec.unit === 'px')
      invalid('type', path, { key })
    if (spec.authority && !spec.authority.includes('server')) invalid('authority', path, { key })
    if (spec.scopes && !spec.scopes.includes('game')) invalid('scopeKind', path, { key })
    if (known.has(key)) invalid('duplicate', path, { key })
    if (names.has(name)) invalid('duplicate', ['fields', i, 'component'], { name })
    known.add(key)
    names.add(name)
    const { unit, integer } = spec
    let min = spec.min ?? -Number.MAX_VALUE,
      max = spec.max ?? Number.MAX_VALUE
    if (unit === 'normalized') {
      min = Math.max(min, 0)
      max = Math.min(max, 1)
    }
    if (unit && isTemperature(unit)) min = Math.max(min, absoluteZero(unit))
    if (integer) {
      min = Math.max(Number.MIN_SAFE_INTEGER, Math.ceil(min))
      max = Math.min(Number.MAX_SAFE_INTEGER, Math.floor(max))
    }
    const input = field(name, integer ? integerInput(min, max) : numberInput(min, max))
    const data = component(name, {
      type: integer ? 'integer' : 'number',
      default: spec.default,
      min,
      max,
      ...(unit && { unit }),
    })
    return { key, name, input, data, signal: ref(ir.entity, name) }
  })
  const rule = when(
    targeted(
      event(
        ir.event,
        columns.map((c) => c.input),
      ),
    ),
    atomic(columns.map((c) => set(c.name, payload(c.input)))),
  )
  const fragment = freeze(
    network(
      entity(
        ir.entity,
        columns.map((c) => c.data),
        rule,
      ),
      columns.map((c) => replicate(c.signal, serverOnly())),
    ),
  )
  const projection = plan.simulation([...known])
  const visible = new Set([...known, ...projection.ir.derived.map((spec) => spec.id)])
  function bound(key: string) {
    if (!visible.has(key) && fields.get(key)?.boundary === 'tick')
      invalid('unbound', ['replica', key], { key }, 'runtime')
    return key
  }
  function signal(key: string) {
    const column = columns.find((c) => c.key === key)
    if (!column)
      invalid(
        fields.has(key) && fields.get(key)!.boundary !== 'tick' ? 'presentationRead' : 'unbound',
        ['key'],
        { key },
      )
    return freeze(column.signal)
  }
  function replay(schedule: ContextSchedule, recording: readonly GameInput[] = []): GameInput[] {
    checkTree([schedule, recording])
    const changes = contextScheduleSchema.parse(schedule)
    const inputs = replaySchema.parse(recording)
    for (const [i, item] of inputs.entries())
      if (item.event === ir.event) invalid('reserved', ['inputs', i, 'event'], { event: item.event })
    const live = projection.create({ authority: role })
    try {
      const scope = live.open({ id: ir.entity, kind: 'game' })
      const commands: GameInput[] = []
      let previous = -1
      for (const [i, { tick, changes: batch }] of changes.entries()) {
        if (tick <= previous) invalid('tick', ['schedule', i, 'tick'], { tick })
        previous = tick
        for (const [j, change] of batch.entries()) {
          if (known.has(change.key)) continue
          const code =
            fields.has(change.key) && fields.get(change.key)!.boundary !== 'tick'
              ? 'boundary'
              : 'unbound'
          invalid(code, ['schedule', i, 'changes', j, 'key'], { key: change.key })
        }
        const result = scope.apply(batch, { tick })
        if (!result.scopes.some((s) => s.changed.length)) continue
        const values = Object.fromEntries(columns.map((c) => [c.name, scope.read(c.key) as number]))
        commands.push(cue(microseconds(tick), ir.event, values, ir.entity))
      }
      // Stable ordering preserves the author's order within a tick. Settings
      // precede recorded player inputs at that tick, after the engine's timers.
      return freeze(
        replaySchema.parse([...commands, ...inputs].sort((a, b) => ticks(a.at) - ticks(b.at))),
      )
    } finally {
      live.dispose()
    }
  }
  // Only consume already accepted network state. There is deliberately no
  // mutation API on a peer's local view of a server-owned rule.
  function mirror(source: Source) {
    const sample = () =>
      columns.map(({ key, signal }) => {
        const value = source.read(signal)
        if (value === undefined) invalid('unbound', ['replica', key], { key }, 'runtime')
        return assign(key, value)
      })
    const live = projection.create({ authority: 'server' })
    const scope = live.open({ id: ir.entity, kind: 'game' })
    const sync = () => scope.apply(sample(), { tick: source.tick })
    try {
      sync()
    } catch (error) {
      live.dispose()
      throw error
    }
    return Object.freeze({
      sync,
      read: (key: string) => scope.read(bound(key)),
      inspect: (key: string) => scope.inspect(bound(key)),
      subscribe: (key: string, listener: (value: ContextValue, previous: ContextValue) => void) =>
        scope.subscribe(bound(key), listener),
      dispose: live.dispose,
    })
  }
  return Object.freeze({ ir, fragment, ref: signal, replay, mirror })
}
