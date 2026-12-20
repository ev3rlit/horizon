import { z } from 'zod'
import { conditionSchema, expressionSchema } from './core.js'
import {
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
  payload,
  reported,
  safeInteger,
  scoped,
  sine,
  squareRoot,
} from './core-rules.js'
import { count } from './core-queries.js'
import { edge } from './related.js'
import { fieldOperand, fieldOptions } from './field-operand.js'
import { affords, ready, remainingTicks, gameplayColumn } from './core-gameplay.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source, type Source } from './input.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { elapsed, entityId } from './program.js'
import { inputFile, parse, text, type Environment } from './protocol.js'
import { operation } from './registry.js'

const operand = ['arguments', 'operand']
const localModes = scoped ? (['local'] as const) : ([] as const)
const recoveryModes = reported ? (['reported'] as const) : ([] as const)
const create = operation({
  verb: 'create',
  effect: 'read',
  permissions: ['read'],
  argumentPermissions: reported ? { fallback: ['filesystem'] } : undefined,
  summary:
    'Declare a reference, relation count, literal, payload, clock or sine wave' +
    (reported ? ', caught value' : '') +
    (scoped ? ', local value' : ''),
  positional: ['mode', 'operand'],
  args: z.strictObject({
    mode: z.enum([
      'ref',
      'count',
      'literal',
      'payload',
      'game-time',
      'game-tick',
      'sine',
      ...recoveryModes,
      ...localModes,
    ]),
    operand: text
      .describe(
        'Component, Entity.component, relation name, payload field or sine period' +
          (reported ? ', detail name' : '') +
          (scoped ? ', local name' : ''),
      )
      .optional(),
    ...fieldOptions,
    entity: entityId.describe('Entity to count links from (defaults to the current entity)').optional(),
    where: edge.shape.fields
      .describe('JSON object of exact link field values to match')
      .meta({ examples: [{ slot: 1 }] }),
    value: z
      .number()
      .describe(reported ? 'Numeric literal or fallback for a missing detail' : 'Numeric literal')
      .optional(),
    ...(reported && {
      fallback: inputFile('Formula used only for a missing detail (- for stdin)').optional(),
    }),
    phase: z.number().describe('Sine phase in radians (default 0)').optional(),
    passThrough,
  }),
  conditions: [
    { when: 'mode', is: 'ref', then: { require: ['operand'] }, otherwise: { exclude: ['via', 'path'] } },
    {
      when: 'mode',
      is: 'count',
      then: { require: ['operand'] },
      otherwise: { exclude: ['entity', 'where'] },
    },
    ...localModes.map((is) => ({ when: 'mode', is, then: { require: ['operand'] } })),
    { when: 'mode', is: 'sine', then: { require: ['operand'] }, otherwise: { exclude: ['phase'] } },
    {
      when: 'mode',
      is: 'literal',
      then: { require: ['value'], exclude: ['operand'] },
    },
    { when: 'value', then: { choices: { mode: ['literal', ...recoveryModes] } } },
    ...(reported
      ? [
          {
            when: 'mode',
            is: 'reported',
            then: { require: ['operand'] },
            otherwise: { exclude: ['fallback'] },
          },
          { when: 'fallback', then: { exclude: ['value'] } },
        ]
      : []),
    ...['game-time', 'game-tick'].map((is) => ({ when: 'mode', is, then: { exclude: ['operand'] } })),
  ],
  result: expressionSchema,
  async run({ env }, args) {
    switch (args.mode) {
      case 'ref':
        return fieldOperand(args.operand!, args)
      case 'count':
        return count(parse(edge.shape.relation, args.operand, operand), {
          ...(args.entity && { entity: args.entity }),
          ...(args.where && { where: args.where }),
        })
      case 'literal':
        return args.value!
      case 'payload':
        return payload(args.operand === undefined ? undefined : parse(entityId, args.operand, operand))
      case 'local':
        return scoped!.local(parse(entityId, args.operand, operand))
      case 'reported': {
        const id = parse(reported!.id, args.operand, operand)
        const fallback =
          typeof args.fallback === 'string'
            ? (await readOperand(env, args.fallback, 'fallback')).interpret(expressionSchema.parse)
            : args.value
        return reported!.build(id, fallback)
      }
      case 'game-time':
        return gameTime()
      case 'game-tick':
        return gameTick()
      case 'sine':
        return parse(
          expressionSchema,
          sine(elapsed(args.operand!, undefined, operand), args.phase),
          operand,
        )
    }
  },
})
const arithmetic = { add, multiply, divide, min: minimum, max: maximum, magnitude }
const comparison = { above, below, equals, 'at-least': atLeast }
const right = {
  with: inputFile('Right-hand formula (- for stdin)').optional(),
  value: z.number().describe('Right-hand numeric literal').optional(),
}
function operandModes<const B extends string, const U extends string>(
  binary: readonly B[],
  unary: readonly U[],
) {
  return {
    mode: z.enum([...binary, ...unary]),
    conditions: [
      // The right operand is exclusive even before a mode is selected.
      { when: 'with', then: { exclude: ['value'] } },
      ...binary.map((is) => ({ when: 'mode', is, then: { oneOf: ['with', 'value'] } })),
      ...unary.map((is) => ({ when: 'mode', is, then: { exclude: ['with', 'value'] } })),
    ],
  }
}
const calculations = operandModes(
  ['add', 'multiply', 'divide', 'min', 'max', 'magnitude'],
  ['square-root', 'remaining-ticks'],
)
const comparisons = operandModes(
  ['above', 'below', 'equals', 'at-least', 'affords'],
  ['ready', ...(safeInteger ? (['safe-integer'] as const) : [])],
)
async function operands<S extends z.ZodType>(
  env: Environment,
  args: Source & { with?: string; value?: number },
  schema: S,
) {
  const files = comparisonInputs(env)
  const left = (await readSource(files, args)).interpret((value) => schema.parse(value))
  // Reading the same file twice in a single expression uses the same bytes.
  const right = args.with
    ? (await readOperand(files, args.with, 'with')).interpret(expressionSchema.parse)
    : args.value
  return { left, right }
}
const calculate = operation({
  ...readFile,
  verb: 'compose',
  positional: ['mode'],
  summary: 'Combine formulas or read remaining-ticks from a cooldown component reference',
  args: z.strictObject({
    ...source,
    mode: calculations.mode,
    ...right,
    passThrough,
  }),
  conditions: calculations.conditions,
  result: expressionSchema,
  async run({ env }, args) {
    if (args.mode === 'remaining-ticks') {
      const { left } = await operands(env, args, gameplayColumn)
      return remainingTicks(left)
    }
    const { left, right } = await operands(env, args, expressionSchema)
    return args.mode === 'square-root' ? squareRoot(left) : arithmetic[args.mode](left, right!)
  },
})
const compare = operation({
  ...readFile,
  verb: 'create',
  positional: ['mode'],
  summary: safeInteger
    ? 'Compare formulas or check a balance, a deadline or a safe integer'
    : 'Compare formulas or check a balance or deadline',
  args: z.strictObject({
    ...source,
    mode: comparisons.mode,
    ...right,
    passThrough,
  }),
  conditions: comparisons.conditions,
  result: conditionSchema,
  async run({ env }, args) {
    if (args.mode === 'ready' || args.mode === 'affords') {
      const { left, right } = await operands(env, args, gameplayColumn)
      return args.mode === 'ready' ? ready(left) : affords(left, right!)
    }
    const { left, right } = await operands(env, args, expressionSchema)
    return args.mode === 'safe-integer' ? safeInteger!(left) : comparison[args.mode](left, right!)
  },
})
const predicates = orderedParts(conditionSchema)
const combine = operation({
  ...readFile,
  verb: 'compose',
  positional: ['mode'],
  summary: 'Negate a predicate or combine predicates in declaration order',
  args: z.strictObject({
    ...source,
    mode: z.enum(['and', 'or', 'not']),
    with: inputFile('Additional predicate or list (- for stdin)').optional(),
    passThrough,
  }),
  conditions: [{ when: 'mode', is: 'not', then: { exclude: ['with'] } }],
  result: conditionSchema,
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const input = await readSource(files, args)
    if (args.mode === 'not') return not(input.interpret(conditionSchema.parse))
    const left = predicates.read(input)
    const extra = args.with ? await readOperand(files, args.with, 'with') : undefined
    const right = extra ? predicates.read(extra) : []
    const group = args.mode === 'and' ? and : or
    const diagnose = orderedOrigins('conditions', input, left.length, true, extra)
    return located(diagnose, () => conditionSchema.parse(group(left, right)))
  },
})

export function authorObservations(kind: 'formula' | 'predicate') {
  const schema = kind === 'formula' ? expressionSchema : conditionSchema
  const validate = operation({
    ...readFile,
    verb: 'validate',
    summary: 'Check the structure of a ' + kind + ' before linking it to a game',
    args: z.strictObject({ ...source, passThrough }),
    result: z.union([schema, z.strictObject({ valid: z.literal(true), kind: z.literal(kind) })]),
    async run({ env }, args) {
      const input = await readSource(env, args)
      const ir = input.interpret((value) => schema.parse(value))
      return args.passThrough ? ir : { valid: true, kind }
    },
  })
  return kind === 'formula' ? [create, calculate, validate] : [compare, combine, validate]
}
