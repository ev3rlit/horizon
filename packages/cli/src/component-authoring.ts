import { z } from 'zod'
import {
  bounds,
  component,
  derive,
  expressionSchema,
  gameSchema,
  signalKeySchema,
  ref,
  valueTypeSchema,
  values,
  valuesSchema,
} from './core.js'
import { related } from './core-rules.js'
import { fieldRef } from './field-address.js'
import { passThrough, readFile } from './contracts.js'
import { readOperand, readSource, source } from './input.js'
import { inputFile, parse, reject } from './protocol.js'
import { operation, type Resource } from './registry.js'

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
  const target = fieldRef(parse(signalKeySchema, value, path))
  if (via)
    reject(
      'input.conflict',
      ['arguments', 'via'],
      '관계 이름과 엔티티 이름을 동시에 지정할 수 없습니다.',
    )
  return target
}

export const createComponent = operation({
  effect: 'read',
  permissions: ['read'],
  argumentPermissions: { expression: ['filesystem'], type: ['filesystem'] },
  verb: 'create',
  id: 'required',
  identifier: stored.id.describe('Local component name'),
  summary: 'Declare a typed component, a stored number or a derived expression',
  args: z.strictObject({
    initial: stored.initial.describe('Initial value of a writable component').optional(),
    min: limit.min.describe('Inclusive minimum').optional(),
    max: limit.max.describe('Inclusive maximum').optional(),
    type: inputFile('Component value type with fields or tag (- for stdin)').optional(),
    expression: inputFile('Expression for a read-only component (- for stdin)').optional(),
    passThrough,
  }),
  conditions: [
    {
      when: 'initial',
      then: { exclude: ['expression', 'type'] },
      otherwise: { oneOf: ['expression', 'type'], exclude: ['min', 'max'] },
    },
    { when: 'min', then: { require: ['max'] }, otherwise: { exclude: ['max'] } },
  ],
  result: column,
  async run({ env, command }, args) {
    const id = command.resource.id!
    if (args.type) {
      const input = await readOperand(env, args.type, 'type')
      return component(id, input.interpret(valueTypeSchema.parse))
    }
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

export const valueResource: Resource = {
  kind: 'value',
  aliases: ['values'],
  summary: 'Creation inputs supplied by a template or individual placement',
  schemas: { 'value-type': valueTypeSchema, values: valuesSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      id: 'required',
      identifier: valuesSchema.shape.component.describe('Local component name'),
      summary: 'Supply an initial component value for entity composition',
      args: z.strictObject({ ...source, passThrough }),
      result: valuesSchema,
      async run({ env, command }, args) {
        const input = await readSource(env, args)
        return values(command.resource.id!, input.interpret(valuesSchema.shape.value.parse))
      },
    }),
  ],
}
