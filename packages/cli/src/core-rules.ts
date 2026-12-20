// Public composition builders for authoring rule fragments without a running game.
import * as composition from '../../../src/engine/composition/index.js'

// A consumer may still link the preceding core package. Never register a
// trigger that its engine cannot construct and execute.
export const deadline =
  typeof composition.deadline === 'function' &&
  composition.gameSchema.shape.entities.element.shape.rules.element.shape.trigger.options[0].options.some(
    (schema) => schema.shape.kind.value === 'deadline',
  )
    ? composition.deadline
    : undefined
export const deadlineModes = deadline ? (['deadline'] as const) : ([] as const)
export {
  at,
  atomic,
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
