import { z } from 'zod'
import { isDuration, ticks, lastSimulationTick } from '../chrono/ticks.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { durationTicks } from '../composition/algebra.js'
import { columnOf } from '../composition/model.js'
import {
  add,
  bounds,
  component,
  derive,
  divide,
  entity,
  equals,
  gameTick,
  guard,
  minimum,
  multiply,
  ref,
  rule,
  set,
  when,
  type Part,
} from '../composition/dsl.js'
import { withParts, type ResultPart } from '../composition/parts.js'
import {
  expressionSchema,
  id,
  maxEntityComponents,
  maxEntityRules,
  ruleSchema,
  type Expression,
  type Trigger,
  type Effect,
} from '../composition/schema.js'
import { frequencyOf } from '../composition/frequency.js'
import { eventContracts } from '../composition/fields.js'
import { expose } from '../signals/ports.js'
import { signal } from '../signals/schema.js'
import { normalized, range } from '../units/range.js'
import { clockColumns, compileMarker, markerSchema, type Marker } from './marker.js'

const trigger = ruleSchema.shape.trigger
export const controlSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['play', 'pause', 'resume', 'stop']), trigger }),
  z.strictObject({ kind: z.literal('seek'), trigger, seconds: expressionSchema }),
])
export const playheadOptions = z.strictObject({
  id,
  controls: z.array(controlSchema).min(1).max(maxEntityRules),
  markers: z
    .array(markerSchema)
    .min(1)
    .max(maxEntityComponents - clockColumns)
    .optional(),
})
export const playheadSchema = playheadOptions.extend({
  kind: z.literal('playhead'),
  version: z.literal(1),
})
export type Playhead = z.infer<typeof playheadSchema>
export type Control = z.infer<typeof controlSchema>

export const playWhen = (trigger: Trigger) => ({ kind: 'play' as const, trigger })
export const pauseWhen = (trigger: Trigger) => ({ kind: 'pause' as const, trigger })
export const resumeWhen = (trigger: Trigger) => ({ kind: 'resume' as const, trigger })
export const stopWhen = (trigger: Trigger) => ({ kind: 'stop' as const, trigger })
export const seekWhen = (trigger: Trigger, seconds: Expression) => ({
  kind: 'seek' as const,
  trigger,
  seconds,
})

type PlayheadPart = Control | Marker
export function playhead(base: string | Playhead, ...parts: Part<PlayheadPart>[]): Playhead {
  const result: Playhead =
    typeof base === 'string'
      ? { kind: 'playhead', version: 1, id: base, controls: [] }
      : {
          ...base,
          controls: base.controls.slice(),
          ...(base.markers && { markers: base.markers.slice() }),
        }
  for (const part of parts.flat()) {
    if (part.kind === 'marker') (result.markers ??= []).push(part)
    else result.controls.push(part)
  }
  return result
}
export function playheadResult(
  base: string | Playhead | Result<Playhead>,
  ...parts: ResultPart<PlayheadPart>[]
) {
  return withParts<string | Playhead | PlayheadPart, Playhead>([base, ...parts], ([first, ...rest]) =>
    playheadSchema.parse(playhead(first as string | Playhead, rest as PlayheadPart[])),
  )
}

// A periodic trigger is identified by its reduced integer microseconds per
// occurrence. 2/second, 4/two seconds and every 500 ms share an edge.
function clockKey(trigger: Trigger, path: SourcePath, id: string): [string, string] | undefined {
  switch (trigger.kind) {
    case 'changed': {
      const ref = trigger.source
      const owner = ref.kind === 'ref' ? (ref.entity ?? id) : '@' + ref.relation
      return ['changed:' + trigger.direction + ':' + owner + '.' + columnOf(ref), 'source']
    }
    case 'deadline': {
      const ref = trigger.tick
      const owner = ref.kind === 'ref' ? (ref.entity ?? id) : '@' + ref.relation
      return ['deadline:' + owner + '.' + columnOf(ref), 'tick']
    }
    case 'event':
      return ['event:' + trigger.name, 'name']
    case 'at':
      return ['at:' + ticks(trigger.time), 'time']
    case 'every':
      return ['rate:' + ticks(trigger.period) + '/1', 'period']
    case 'frequency': {
      const { count, window } = frequencyOf(trigger, path)
      let a = window,
        b = count
      while (b !== 0) [a, b] = [b, a % b]
      return ['rate:' + window / a + '/' + count / a, 'count']
    }
  }
}
function checkControls(controls: Control[], id: string) {
  const declareEvent = eventContracts()
  const clocks = new Map<string, number>()
  const conditions: number[] = []
  for (const [i, current] of controls.entries()) {
    const where = ['controls', i]
    const key = clockKey(current.trigger, [...where, 'trigger'], id)
    const first = key
      ? clocks.get(key[0])
      : conditions.find((j) => sameData(controls[j].trigger, current.trigger))
    if (first !== undefined)
      throw new EngineFault(
        issue('animation.controlConflict', {
          phase: 'compile',
          path: [...where, 'trigger', key?.[1] ?? 'kind'],
          context: { first },
        }),
      )
    if (key) clocks.set(key[0], i)
    else conditions.push(i)
    declareEvent(current.trigger, where)
    if (current.kind === 'seek' && typeof current.seconds === 'number' && !isDuration(current.seconds))
      throw new EngineFault(
        issue('time.duration', {
          kind: 'rejection',
          phase: 'compile',
          path: [...where, 'seconds'],
          context: { seconds: current.seconds },
        }),
      )
  }
}

// The anchor and offset are only written at the control edge. Parallel
// effects capture position before changing the playing bit or origin.
function effects(control: Control): Effect[] {
  const anchor = set('origin', gameTick())
  switch (control.kind) {
    case 'play':
      return [set('offset', 0), anchor, set('playing', 1)]
    case 'pause':
      return [
        guard(equals(ref('playing'), 1), set('offset', ref('position')), anchor, set('playing', 0)),
      ]
    case 'resume':
      return [guard(equals(ref('playing'), 0), anchor, set('playing', 1))]
    case 'stop':
      return [set('offset', 0), anchor, set('playing', 0)]
    case 'seek':
      return [set('offset', durationTicks(control.seconds)), anchor]
  }
}
export function playheadSource(path: SourcePath, index = 0, count = 0): SourcePath {
  if (path[0] !== 'entities' || path[1] !== index) return path
  if (path[2] === 'id') return ['id']
  if (
    path[2] === 'components' &&
    typeof path[3] === 'number' &&
    path[3] >= clockColumns &&
    path[3] < clockColumns + count
  )
    return ['markers', path[3] - clockColumns, 'at']
  if (path[2] !== 'rules' || typeof path[3] !== 'number') return []
  if (path[3] < count) return ['markers', path[3], ...(path[4] === 'effects' ? path.slice(4) : ['at'])]
  const i = path[3] - count,
    base = ['controls', i]
  if (path[4] === 'trigger') return [...base, ...path.slice(4)]
  // Only seek evaluates an authored value in its first assignment.
  if (path[4] === 'effects' && path[5] === 0 && path[6] === 'value') {
    const nested = path[7] === 'args' && path[8] === 0 ? path.slice(9) : []
    return [...base, 'seconds', ...nested]
  }
  return base
}

export function compilePlayhead(input: unknown) {
  checkTree(input)
  const ir = freeze(playheadSchema.parse(input))
  const { id, controls, markers = [] } = ir
  if (markers.length + controls.length > maxEntityRules)
    throw new EngineFault(
      issue('animation.ruleLimit', {
        phase: 'compile',
        path: ['markers', maxEntityRules - controls.length],
        context: { controls: controls.length, markers: markers.length, limit: maxEntityRules },
      }),
    )
  checkControls(controls, id)
  // At the last safe integer the nearest double in seconds rounds up to
  // an unsafe microsecond. Keep the exact position; bound its seconds port.
  const cap = (Number.MAX_SAFE_INTEGER - 1) / 1e6
  const time = signal(ref(id, 'elapsed'), range('s', 0, cap), 'simulation')
  const playing = signal(ref(id, 'playing'), normalized(), 'simulation')
  const delta = add(gameTick(), multiply(-1, ref('origin')))
  const body = entity(
    id,
    component('playing', 0, bounds(0, 1)),
    component('origin', 0, bounds(0, lastSimulationTick)),
    component('offset', 0, bounds(0, Number.MAX_SAFE_INTEGER)),
    derive('position', add(ref('offset'), multiply(ref('playing'), delta))),
    derive('elapsed', minimum(cap, divide(ref('position'), 1e6))),
    // At a natural arrival, deliver markers before a pause or restart
    // scheduled for that same instant. Each group retains authored order.
    markers.flatMap((item, i) => compileMarker(id, item, i)),
    controls.map((c, i) => rule(c.kind + '_' + i, when(c.trigger, effects(c)))),
  )
  return freeze({
    ir,
    entity: expose(body, time, playing),
    time,
    playing,
    position: ref(id, 'position'),
    sourcePath: (path: SourcePath, index = 0) => playheadSource(path, index, markers.length),
  })
}
export type PlayheadPlan = ReturnType<typeof compilePlayhead>
export const compilePlayheadResult = (input: unknown) =>
  attempt(() => compilePlayhead(input), 'compile', 'animation.invalid')
