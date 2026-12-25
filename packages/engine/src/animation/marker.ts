import { z } from 'zod'
import { exactTicks } from '../chrono/ticks.js'
import { EngineFault, issue, type SourcePath } from '../result.js'
import {
  add,
  deadline,
  derive,
  maximum,
  multiply,
  ref,
  rule,
  when,
  type Part,
} from '../composition/dsl.js'
import { ruleSchema, timeUnit, type Effect, type Seconds } from '../composition/schema.js'

export const markerSchema = z.strictObject({
  kind: z.literal('marker'),
  at: timeUnit,
  effects: ruleSchema.shape.effects,
})
export type Marker = z.infer<typeof markerSchema>
export const marker = (at: Seconds, ...effects: Part<Effect>[]): Marker => ({
  kind: 'marker',
  at,
  effects: effects.flat(),
})

// A marker is a client of its clock. Direct writes could desynchronise the
// anchor and offset. Let the host issue a normal playback control instead.
const clockFields = new Set(['playing', 'origin', 'offset', 'elapsed', 'position'])
export const clockColumns = clockFields.size
function checkWrites(id: string, effects: Effect[], parent: SourcePath) {
  for (const [i, op] of effects.entries()) {
    const path = [...parent, 'effects', i]
    // The body belongs to the game and is not known here, so its writes
    // could reach the clock. Calls inside a value cannot write at all.
    if (op.kind === 'invoke')
      throw new EngineFault(
        issue('animation.functionCall', {
          kind: 'rejection',
          phase: 'compile',
          path: [...path, 'function'],
          context: { id, function: op.function },
        }),
      )
    if ('target' in op) {
      const target = op.target
      if (target.kind === 'ref' && (target.entity ?? id) === id && clockFields.has(target.component))
        throw new EngineFault(
          issue('animation.clockWrite', {
            kind: 'rejection',
            phase: 'compile',
            path: [...path, 'target'],
            context: { id, component: target.component },
          }),
        )
    }
    if ('effects' in op) checkWrites(id, op.effects, path)
    if (op.kind === 'recover')
      for (const [j, handler] of op.handlers.entries())
        checkWrites(id, handler.effects, [...path, 'handlers', j])
  }
}

export function compileMarker(id: string, item: Marker, index: number) {
  const path = ['markers', index]
  const tick = exactTicks(item.at)
  if (tick === undefined || tick === 0)
    throw new EngineFault(
      issue(tick === undefined ? 'animation.precision' : 'animation.markerTime', {
        phase: 'compile',
        path: [...path, 'at'],
        context: { time: item.at },
      }),
    )
  checkWrites(id, item.effects, path)
  // Only an anchor change can reschedule the mark. Seeking to or beyond
  // it yields a past/current tick, so no artificial crossing is generated.
  const remaining = maximum(0, add(tick, multiply(-1, ref('offset'))))
  const due = multiply(ref('playing'), add(ref('origin'), remaining))
  const slot = 'marker_' + index
  return [derive(slot, due), rule(slot, when(deadline(ref(slot)), item.effects))] as const
}
