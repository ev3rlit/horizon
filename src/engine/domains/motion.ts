import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { id, type Entity } from '../composition/schema.js'
import { add, bounds, component, entity, multiply, ref, rule, set, when } from '../composition/dsl.js'
import { frequencyOf } from '../composition/frequency.js'
import { cadenceSchema, inlet, type Inlet, type Cadence } from '../signals/schema.js'
import { expose } from '../signals/ports.js'
import {
  measureSchema,
  measureResult,
  quantity,
  rangeSchema,
  type Measure,
  type Range,
  type Unit,
} from '../units/index.js'
import { checkRange, checkUnit, checkWithin } from '../units/range.js'

export const motionSchema = z.strictObject({
  kind: z.literal('verticalBody'),
  version: z.literal(1),
  id,
  clock: cadenceSchema,
  height: measureSchema,
  velocity: measureSchema,
  gravity: measureSchema,
  accepts: rangeSchema,
})
export const motionOptions = motionSchema
  .omit({ kind: true, version: true })
  .extend({ velocity: measureSchema.default(quantity('m/s', 0)) })
export type Motion<C extends Cadence = Cadence> = z.infer<typeof motionSchema> & { clock: C }

/** Project only generated ECS paths. Arithmetic during integration belongs
 * to the position or velocity being advanced, never to the other assignment. */
export function motionSource(path: SourcePath): SourcePath {
  if (path[0] !== 'entities' || path[1] !== 0) return path
  if (path[2] === 'components' && typeof path[3] === 'number')
    return [['height', 'velocity', 'gravity'][path[3]] ?? 'id']
  if (path[2] === 'rules' && path[3] === 0) {
    if (path[4] === 'effects') return [path[5] === 0 ? 'height' : 'velocity']
    return ['clock']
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
function initial(body: Motion, name: 'height' | 'velocity' | 'gravity', unit: Unit) {
  const r = measureResult(body[name])
  if (!r.ok) throw new EngineFault({ ...r.error, path: [name, ...r.error.path] })
  checkUnit(r.value.unit, unit, [name])
  return r.value.value
}

/** One vertical, upward-positive axis. For each fixed step acceleration is
 * constant. Both assignments read the incoming velocity, including on restore. */
export function compileMotion<C extends Cadence>(source: Motion<C>): MotionPlan<C>
export function compileMotion(source: unknown): MotionPlan
export function compileMotion(source: unknown): MotionPlan {
  checkTree(source)
  const ir = freeze(motionSchema.parse(source))
  const { id, clock, accepts } = ir
  const interval = frequencyOf(clock.trigger, ['clock', 'trigger'])
  const dt = interval.window / (1e6 * interval.count)
  const height = initial(ir, 'height', 'm')
  const velocity = initial(ir, 'velocity', 'm/s')
  const gravity = initial(ir, 'gravity', 'm/s2')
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
  const body = entity(
    id,
    component('height', height),
    component('velocity', velocity),
    component('gravity', gravity, bounds(accepts.min, accepts.max)),
    rule(
      'integrate',
      when(
        clock.trigger,
        set('height', add(ref('height'), dy)),
        set('velocity', add(ref('velocity'), dv)),
      ),
    ),
  )
  const input = inlet(ref(id, 'gravity'), { ...accepts, unit: 'm/s2' }, clock)
  return freeze({ ir, entity: expose(body, input), gravity: input })
}
export function compileMotionResult<C extends Cadence>(source: Motion<C>): Result<MotionPlan<C>>
export function compileMotionResult(source: unknown): Result<MotionPlan>
export function compileMotionResult(source: unknown) {
  return attempt(() => compileMotion(source), 'compile', 'motion.invalid')
}
export type MotionPlan<C extends Cadence = Cadence> = Readonly<{
  ir: Motion<C>
  entity: Entity
  gravity: Inlet<'m/s2', C>
}>
