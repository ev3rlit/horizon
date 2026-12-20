import { z } from 'zod'
import { bounds, component, derive, expressionSchema, gameSchema, ref } from './core.js'
import { related } from './core-rules.js'
import { passThrough } from './contracts.js'
import { readOperand } from './input.js'
import { inputFile, parse, reject } from './protocol.js'
import { operation } from './registry.js'

const entity = gameSchema.shape.entities.element
const column = entity.shape.components.element
const stored = column.options[0].shape
const limit = stored.bounds.unwrap().shape

export const qualifiedComponent = z
  .templateLiteral([entity.shape.id, '.', stored.id])
  .describe('Entity.component')

export function componentLocation(value: string, via?: string, path = ['arguments', 'operand']) {
  if (!value.includes('.')) {
    const name = parse(stored.id, value, path)
    return via ? related(via, name) : ref(name)
  }
  const [owner, name] = parse(qualifiedComponent, value, path).split('.')
  if (via)
    reject(
      'input.conflict',
      ['arguments', 'via'],
      '관계 이름과 엔티티 이름을 동시에 지정할 수 없습니다.',
    )
  return ref(owner, name)
}

export const createComponent = operation({
  effect: 'read',
  permissions: ['read'],
  argumentPermissions: { expression: ['filesystem'] },
  verb: 'create',
  id: 'required',
  identifier: stored.id.describe('Local component name'),
  summary: 'Declare a stored number or derive a value from a game expression',
  args: z.strictObject({
    initial: stored.initial.describe('Initial value of a writable component').optional(),
    min: limit.min.describe('Inclusive minimum').optional(),
    max: limit.max.describe('Inclusive maximum').optional(),
    expression: inputFile('Expression for a read-only component (- for stdin)').optional(),
    passThrough,
  }),
  conditions: [
    {
      when: 'expression',
      then: { exclude: ['initial', 'min', 'max'] },
      otherwise: { require: ['initial'] },
    },
    { when: 'min', then: { require: ['max'] }, otherwise: { exclude: ['max'] } },
  ],
  result: column,
  async run({ env, command }, args) {
    const id = command.resource.id!
    if (args.expression) {
      const source = await readOperand(env, args.expression, 'expression')
      return derive(id, source.interpret(expressionSchema.parse))
    }
    // Linking bounds and references belongs to the same game compiler as
    // authored entity templates. No temporary owner is invented here.
    const limits = args.min === undefined ? undefined : bounds(args.min, args.max!)
    return component(id, args.initial!, limits)
  },
})
