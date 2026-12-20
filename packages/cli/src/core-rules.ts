// Public composition builders for authoring rule fragments without a running game.
import { z } from 'zod'
import * as composition from '../../../src/engine/composition/index.js'

// Only engine-approved numeric captures belong to a failure location or
// the human-readable summary. Arbitrary context remains in the wire error.
export const captured =
  typeof composition.errorDetails === 'function' && composition.errorDetailSchema
    ? {
        read: composition.errorDetails,
        schema: z
          .record(composition.errorDetailSchema.shape.id, z.number())
          .refine((values) => Object.keys(values).length <= composition.errorDetailLimit)
          .meta({ maxProperties: composition.errorDetailLimit }),
      }
    : undefined

// Local references cannot be linked without a matching effect scope.
export const scoped =
  typeof composition.local === 'function' && typeof composition.withValue === 'function'
    ? { local: composition.local, bind: composition.withValue }
    : undefined

export const safeInteger =
  typeof composition.isSafeInteger === 'function' ? composition.isSafeInteger : undefined

export const reported =
  typeof composition.reported === 'function' && composition.errorDetailSchema
    ? { build: composition.reported, id: composition.errorDetailSchema.shape.id }
    : undefined

export const reasons =
  composition.reasonSchema &&
  composition.errorDetailSchema &&
  [
    composition.detail,
    composition.reason,
    composition.ensure,
    composition.reject,
    composition.fail,
  ].every((fn) => typeof fn === 'function')
    ? {
        detailSchema: composition.errorDetailSchema,
        reasonSchema: composition.reasonSchema,
        detail: composition.detail,
        reason: composition.reason,
        ensure: composition.ensure,
        reject: composition.reject,
        fail: composition.fail,
      }
    : undefined

// A consumer may still link the preceding core package. Never register a
// trigger that its engine cannot construct and execute.
const triggers =
  composition.gameSchema.shape.entities.element.shape.rules.element.shape.trigger.options[0].options
const named = triggers.find((schema) => schema.shape.kind.value === 'event')
export const targeted =
  named && 'target' in named.shape && typeof composition.targeted === 'function'
    ? {
        build: composition.targeted,
        shape: { target: z.enum([named.shape.target.unwrap().value]).optional() },
      }
    : undefined
export const deadline =
  typeof composition.deadline === 'function' &&
  triggers.some((schema) => schema.shape.kind.value === 'deadline')
    ? composition.deadline
    : undefined
export const deadlineModes = deadline ? (['deadline'] as const) : ([] as const)

const transition = triggers.find(
  (item): item is Extract<(typeof triggers)[number], { shape: { direction: unknown } }> =>
    item.shape.kind.value === 'changed',
)
const builders = {
  any: composition.changed,
  increase: composition.increased,
  decrease: composition.decreased,
}
export const change =
  transition && Object.values(builders).every((fn) => typeof fn === 'function')
    ? { directions: transition.shape.direction, builders }
    : undefined
export const changeModes = change ? (['changed'] as const) : ([] as const)
export {
  above,
  add,
  and,
  atLeast,
  below,
  divide,
  equals,
  gameTick,
  gameTime,
  magnitude,
  maximum,
  minimum,
  multiply,
  not,
  or,
  onError,
  recover,
  type Handler,
  payload,
  sine,
  squareRoot,
  at,
  atomic,
  boost,
  cancel,
  dispel,
  effect,
  ownedBy,
  refresh,
  replace,
  stack,
  chance,
  guard,
  immuneWhen,
  P,
  emit,
  event,
  every,
  field,
  increment,
  integerInput,
  numberInput,
  parallel,
  related,
  rule,
  sequence,
  set,
  wait,
  when,
} from '../../../src/engine/composition/index.js'
