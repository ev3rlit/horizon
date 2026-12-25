import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { id, type Entity, type Expression } from '../composition/schema.js'
import { magnitude, squareRoot } from '../composition/algebra.js'
import {
  above,
  add,
  and,
  below,
  bounds,
  component,
  emit,
  entity,
  equals,
  guard,
  maximum,
  multiply,
  not,
  or,
  ref,
  rule,
  set,
  when,
} from '../composition/dsl.js'
import { frequencyOf } from '../composition/frequency.js'
import {
  cadenceSchema,
  inlet,
  signal,
  type Signal,
  type Inlet,
  type Cadence,
} from '../signals/schema.js'
import { expose } from '../signals/ports.js'
import {
  measureSchema,
  measureResult,
  normalized,
  type MeasureNode,
  quantity,
  rangeSchema,
  type Measure,
  type Range,
  type Unit,
} from '../units/index.js'
import { checkRange, checkUnit, checkWithin } from '../units/range.js'

export const floorSchema = z.strictObject({
  kind: z.literal('floor'),
  height: measureSchema,
  accepts: rangeSchema,
  impact: id.optional(),
})
export const motionSchema = z.strictObject({
  kind: z.literal('verticalBody'),
  version: z.literal(1),
  id,
  clock: cadenceSchema,
  height: measureSchema,
  velocity: measureSchema,
  gravity: measureSchema,
  accepts: rangeSchema,
  floor: floorSchema.optional(),
})
export const motionOptions = motionSchema
  .omit({ kind: true, version: true })
  .extend({ velocity: measureSchema.default(quantity('m/s', 0)) })
export type Motion<C extends Cadence = Cadence> = z.infer<typeof motionSchema> & { clock: C }

export type Floor = { kind: 'floor'; height: Measure<'m'>; accepts: Range<'m'>; impact?: string }
export function floorAt(height: Measure<'m'>, accepts: Range<'m'>, impact?: string): Floor {
  return { kind: 'floor', height, accepts, ...(impact !== undefined && { impact }) }
}
export type SupportedMotion<C extends Cadence = Cadence> = Motion<C> & {
  floor: z.infer<typeof floorSchema>
}
export function withFloor<C extends Cadence>(body: Motion<C>, floor: Floor): SupportedMotion<C> {
  return { ...body, floor }
}

/** Project only generated ECS paths. Arithmetic during integration belongs
 * to the position or velocity being advanced, never to the other assignment. */
export function motionSource(path: SourcePath): SourcePath {
  if (path[0] !== 'entities' || path[1] !== 0) return path
  if (path[2] === 'components' && typeof path[3] === 'number') {
    if (path[4] === 'port' && path[5] === 'clock') return ['clock', ...path.slice(6)]
    if (path[3] === 3) return ['floor', 'height']
    return [['height', 'velocity', 'gravity', 'floor', 'floor'][path[3]] ?? 'id']
  }
  if (path[2] === 'rules' && path[3] === 0) {
    if (path[4] !== 'effects') return ['clock']
    if (path[6] === 'condition') return ['height']
    if (path[6] === 'effects') {
      if (path[5] === 0) return path[7] === 3 ? ['floor', 'impact'] : ['floor', 'height']
      return [path[7] === 1 ? 'velocity' : 'height']
    }
    return [path[5] === 0 ? 'height' : 'velocity']
  }
  return ['id']
}
export type VerticalOptions = {
  height: Measure<'m'>
  velocity?: Measure<'m/s'>
  gravity: Measure<'m/s2'>
  accepts: Range<'m/s2'>
}
export function verticalBody<C extends Cadence>(
  id: string,
  clock: C,
  { height, velocity = quantity('m/s', 0), gravity, accepts }: VerticalOptions,
): Motion<C> {
  return { kind: 'verticalBody', version: 1, id, clock, height, velocity, gravity, accepts }
}
function initial(source: MeasureNode, unit: Unit, ...path: string[]) {
  const r = measureResult(source)
  if (!r.ok) throw new EngineFault({ ...r.error, path: [...path, ...r.error.path] })
  checkUnit(r.value.unit, unit, path)
  return r.value.value
}

// The floor is held for this step. A rising floor projects the starting
// position up, but does not itself supply any kinetic energy.
function contact(dy: Expression, endSpeed: Expression, impact?: string) {
  const y = ref('height'),
    v = ref('velocity'),
    g = ref('gravity'),
    floor = ref('floor')
  const start = maximum(y, floor)
  const gap = add(start, multiply(-1, floor))
  const remaining = add(gap, dy)
  // Quantize the crossing to the same microsecond precision as the scheduler.
  // Evaluate the extra distance on the descending branch, including acceleration.
  const half = 0.5e-6
  const reach = add(multiply(-half, endSpeed), multiply((half * half) / 2, g))
  const hit = and(not(above(endSpeed, 0)), or(not(above(remaining, 0)), below(remaining, reach)))
  // sqrt(v² + 2 g h) at the crossing, not the end-of-step speed.
  const speed = magnitude(v, multiply(Math.SQRT2, multiply(squareRoot(g), squareRoot(gap))))
  return [
    guard(
      hit,
      set('height', floor),
      set('velocity', 0),
      set('grounded', 1),
      impact ? [guard(or(above(gap, 0), not(equals(v, 0))), emit(impact, speed))] : [],
    ),
    guard(not(hit), set('height', add(start, dy)), set('velocity', endSpeed), set('grounded', 0)),
  ]
}

/** One vertical, upward-positive axis. For each fixed step acceleration is
 * constant. Both assignments read the incoming velocity, including on restore. */
export function compileMotion<C extends Cadence>(source: SupportedMotion<C>): SupportedPlan<C>
export function compileMotion<C extends Cadence>(source: Motion<C>): MotionPlan<C>
export function compileMotion(source: unknown): MotionPlan
export function compileMotion(source: unknown): MotionPlan {
  checkTree(source)
  const ir = freeze(motionSchema.parse(source))
  const { id, clock, accepts } = ir
  const interval = frequencyOf(clock.trigger, ['clock', 'trigger'])
  const dt = interval.window / (1e6 * interval.count)
  const height = initial(ir.height, 'm', 'height')
  const velocity = initial(ir.velocity, 'm/s', 'velocity')
  const gravity = initial(ir.gravity, 'm/s2', 'gravity')
  checkRange(accepts, ['accepts'])
  checkUnit(accepts.unit, 'm/s2', ['accepts', 'unit'])
  if (accepts.min < 0)
    throw new EngineFault(
      issue('motion.magnitude', {
        phase: 'compile',
        path: ['accepts', 'min'],
        context: { min: accepts.min },
      }),
    )
  checkWithin(gravity, accepts, ['gravity'])
  const dv = multiply(ref('gravity'), -dt)
  const dy = multiply(dt, add(ref('velocity'), multiply(0.5, dv)))
  const endSpeed = add(ref('velocity'), dv)
  const state = [
    component('height', height),
    component('velocity', velocity),
    component('gravity', gravity, bounds(accepts.min, accepts.max)),
  ]
  const input = inlet(ref(id, 'gravity'), { ...accepts, unit: 'm/s2' }, clock)
  if (!ir.floor) {
    const body = entity(
      id,
      state,
      rule(
        'integrate',
        when(clock.trigger, set('height', add(ref('height'), dy)), set('velocity', endSpeed)),
      ),
    )
    return freeze({ ir, entity: expose(body, input), gravity: input })
  }
  const floor = initial(ir.floor.height, 'm', 'floor', 'height')
  const range = ir.floor.accepts
  checkRange(range, ['floor', 'accepts'])
  checkUnit(range.unit, 'm', ['floor', 'accepts', 'unit'])
  checkWithin(floor, range, ['floor', 'height'])
  if (height < floor)
    throw new EngineFault(
      issue('motion.penetration', {
        phase: 'compile',
        path: ['height'],
        context: { height, floor },
      }),
    )
  const surface = inlet(ref(id, 'floor'), { ...range, unit: 'm' }, clock)
  const grounded = signal(ref(id, 'grounded'), normalized(), clock)
  const body = entity(
    id,
    state,
    component('floor', floor, bounds(range.min, range.max)),
    component('grounded', height === floor && velocity === 0 ? 1 : 0, bounds(0, 1)),
    rule('integrate', when(clock.trigger, contact(dy, endSpeed, ir.floor.impact))),
  )
  return freeze({
    ir,
    entity: expose(body, input, surface, grounded),
    gravity: input,
    floor: surface,
    grounded,
  })
}
export function compileMotionResult<C extends Cadence>(
  source: SupportedMotion<C>,
): Result<SupportedPlan<C>>
export function compileMotionResult<C extends Cadence>(source: Motion<C>): Result<MotionPlan<C>>
export function compileMotionResult(source: unknown): Result<MotionPlan>
export function compileMotionResult(source: unknown) {
  return attempt(() => compileMotion(source), 'compile', 'motion.invalid')
}
export type MotionPlan<C extends Cadence = Cadence> = Readonly<{
  ir: Motion<C>
  entity: Entity
  gravity: Inlet<'m/s2', C>
  floor?: Inlet<'m', C>
  grounded?: Signal<'normalized', C>
}>
export type SupportedPlan<C extends Cadence = Cadence> = MotionPlan<C> &
  Readonly<{
    ir: SupportedMotion<C>
    floor: Inlet<'m', C>
    grounded: Signal<'normalized', C>
  }>
