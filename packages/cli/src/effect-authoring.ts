import { z } from 'zod'
import { expressionSchema, gameSchema, conditionSchema } from './core.js'
import { atomic, emit, increment, parallel, reasons, sequence, set, wait } from './core-rules.js'
import { componentLocation } from './component-authoring.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { elapsed, entityId } from './program.js'
import { inputFile, parse, text } from './protocol.js'
import { operation, type Resource } from './registry.js'

const list = gameSchema.shape.entities.element.shape.rules.element.shape.effects
const item = list.element
export const effectParts = orderedParts(item, list)
const operand = ['arguments', 'operand']
const groups = { sequence, parallel, atomic }
const changes = { set, increment }
const refusalModes = reasons ? (['ensure', 'reject', 'fail'] as const) : ([] as const)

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
      summary: reasons
        ? 'Group actions, or bind a reason to a refusal, failure or checked predicate'
        : 'Group actions with explicit sequence, parallel or atomic semantics',
      args: z.strictObject({
        ...source,
        mode: z.enum(['sequence', 'parallel', 'atomic', ...refusalModes]),
        with: inputFile(
          reasons
            ? 'Predicate for ensure, or more actions for a group (- for stdin)'
            : 'Additional effect or ordered list (- for stdin)',
        ).optional(),
        passThrough,
      }),
      conditions: reasons
        ? [
            { when: 'mode', is: 'ensure', then: { require: ['with'] } },
            ...['reject', 'fail'].map((is) => ({ when: 'mode', is, then: { exclude: ['with'] } })),
          ]
        : undefined,
      result: item,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const base = await readSource(files, args)
        if (args.mode === 'ensure' || args.mode === 'reject' || args.mode === 'fail') {
          const why = base.interpret(reasons!.reasonSchema.parse)
          if (args.mode !== 'ensure') return reasons![args.mode](why)
          const condition = await readOperand(files, args.with!, 'with')
          return reasons!.ensure(condition.interpret(conditionSchema.parse), why)
        }
        const actions = effectParts.read(base)
        const extra = args.with ? await readOperand(files, args.with, 'with') : undefined
        const rest = extra ? effectParts.read(extra) : []
        const diagnose = orderedOrigins('effects', base, actions.length, true, extra)
        const group = groups[args.mode]
        return located(diagnose, () => item.parse(group(actions, rest)))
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
