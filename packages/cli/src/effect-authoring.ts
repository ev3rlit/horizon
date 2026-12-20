import { z } from 'zod'
import { expressionSchema, gameSchema, ref } from './core.js'
import { atomic, emit, increment, parallel, related, sequence, set, wait } from './core-rules.js'
import { qualifiedComponent } from './component-authoring.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { elapsed, entityId } from './program.js'
import { inputFile, parse, reject, text } from './protocol.js'
import { operation, type Resource } from './registry.js'

const list = gameSchema.shape.entities.element.shape.rules.element.shape.effects
const item = list.element
export const effectParts = orderedParts(item, list)
const operand = ['arguments', 'operand']
const groups = { sequence, parallel, atomic }
const changes = { set, increment }

export function componentLocation(value: string, via?: string, path = operand) {
  if (!value.includes('.')) {
    const name = parse(entityId, value, path)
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

export const effects: Resource = {
  kind: 'effect',
  aliases: ['effects'],
  summary: 'A typed rule action or an explicit group of actions',
  schemas: { effect: item, effects: effectParts.schema },
  operations: [
    operation({
      verb: 'create',
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { expression: ['filesystem'] },
      summary: 'Declare an assignment, increment, output or wait',
      positional: ['mode', 'operand'],
      args: z.strictObject({
        mode: z.enum(['set', 'increment', 'emit', 'wait']),
        operand: text.describe('Component, Entity.component, event output name or wait duration'),
        via: entityId.describe('Relation to a component on another entity').optional(),
        value: z.number().describe('Constant for a write or output').optional(),
        expression: inputFile('Expression for a write or output (- for stdin)').optional(),
        passThrough,
      }),
      conditions: [
        {
          when: 'mode',
          is: 'wait',
          then: { exclude: ['value', 'expression', 'via'] },
          otherwise: { oneOf: ['value', 'expression'] },
        },
        { when: 'mode', is: 'emit', then: { exclude: ['via'] } },
      ],
      result: item,
      async run({ env }, args) {
        if (args.mode === 'wait')
          return parse(item, wait(elapsed(args.operand, undefined, operand)), operand)
        const action =
          args.mode === 'emit'
            ? emit.bind(null, parse(entityId, args.operand, operand))
            : changes[args.mode].bind(null, componentLocation(args.operand, args.via))
        if (!args.expression) return action(args.value!)
        const doc = await readOperand(env, args.expression, 'expression')
        return action(doc.interpret(expressionSchema.parse))
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      positional: ['mode'],
      summary: 'Group actions with explicit sequence, parallel or atomic semantics',
      args: z.strictObject({
        ...source,
        mode: z.enum(['sequence', 'parallel', 'atomic']),
        with: inputFile('Additional effect or ordered list (- for stdin)').optional(),
        passThrough,
      }),
      result: item,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const base = await readSource(files, args)
        const actions = effectParts.read(base)
        const extra = args.with ? await readOperand(files, args.with, 'with') : undefined
        const rest = extra ? effectParts.read(extra) : []
        const diagnose = orderedOrigins('effects', base, actions.length, true, extra)
        return located(diagnose, () => item.parse(groups[args.mode](actions, rest)))
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check an effect or ordered list before rule binding',
      args: z.strictObject({ ...source, passThrough }),
      result: z.union([
        effectParts.schema,
        z.strictObject({ valid: z.literal(true), kinds: z.array(z.string()) }),
      ]),
      async run({ env }, args) {
        const doc = await readSource(env, args)
        const actions = effectParts.read(doc)
        if (args.passThrough) return Array.isArray(doc.value) ? actions : actions[0]
        return { valid: true, kinds: actions.map((item) => item.kind) }
      },
    }),
  ],
}
