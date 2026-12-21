import { z } from 'zod'
import { explainOperation } from './plan-explanations.js'
import { expressionSchema, gameSchema, conditionSchema, errorCode, errorKind } from './core.js'
import {
  atomic,
  cancel,
  dispel,
  chance,
  guard,
  immuneWhen,
  P,
  emit,
  increment,
  parallel,
  reasons,
  scoped,
  sequence,
  set,
  wait,
  onError,
  recover,
  type Handler,
} from './core-rules.js'
import { ability, cooldown, damage, spend } from './core-gameplay.js'
import { fieldOperand, fieldOptions } from './field-operand.js'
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
const guarded = { guard, 'immune-when': immuneWhen }
const changes = { set, increment, spend, damage }
const removals = { cancel, dispel }
const captureModes = scoped ? (['with-value'] as const) : ([] as const)
const refusalModes = reasons ? (['ensure', 'reject', 'fail'] as const) : ([] as const)

// The public engine exports Handler as a type. Use the same selectors and
// rule effect list for detached fragments. Binding happens in compileGame.
const handler = z.strictObject({
  code: errorCode,
  kind: errorKind.optional(),
  effects: list.meta({ 'x-everlight-binds': 'error' }),
}) satisfies z.ZodType<Handler>
const handlerList = z.array(handler).min(1).max(64)
const handlerParts = orderedParts(handler, handlerList)
const alternatives = inputFile('One handler or a list in selection order (- for stdin)')

export const handlers: Resource = {
  kind: 'handler',
  aliases: ['handlers'],
  summary: 'Effects selected by an error code and optional kind',
  schemas: { handler, handlers: handlerParts.schema },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      id: 'required',
      identifier: errorCode.describe('Code to handle'),
      summary: 'Handle a matching error with one effect or an ordered list',
      args: z.strictObject({
        ...source,
        kind: errorKind.exclude(['invariant']).describe('Match only this recoverable kind').optional(),
        passThrough,
      }),
      result: handler,
      async run({ env, command }, args) {
        const actions = effectParts.read(await readSource(env, args))
        return onError({ code: command.resource.id!, kind: args.kind }, actions)
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Append handlers without reordering the first match',
      args: z.strictObject({ ...source, with: alternatives, passThrough }),
      result: handlerList,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const left = handlerParts.read(await readSource(files, args))
        const extra = await readOperand(files, args.with, 'with')
        const right = handlerParts.read(extra)
        return extra.interpret(() => handlerList.parse([...left, ...right]))
      },
    }),
  ],
}

export const effects: Resource = {
  kind: 'effect',
  aliases: ['effects'],
  summary: 'A typed rule action or an explicit group of actions',
  schemas: { effect: item, effects: effectParts.schema },
  operations: [
    explainOperation(
      'effects',
      'Inspect possible effects, failures and recovery paths in a linked game',
    ),
    operation({
      verb: 'create',
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { expression: ['filesystem'] },
      summary: 'Declare a write, output, wait, cost, cooldown, damage or boost removal',
      positional: ['mode', 'operand'],
      args: z.strictObject({
        mode: z.enum([
          'set',
          'increment',
          'emit',
          'wait',
          'spend',
          'damage',
          'cooldown',
          'cancel',
          'dispel',
        ]),
        operand: text.describe('Component, Entity.component, event output name or wait duration'),
        ...fieldOptions,
        duration: text.describe('Cooldown interval, e.g. 250ms').optional(),
        group: entityId.describe('Named boost group for cancel or dispel').optional(),
        value: z.number().describe('Constant for a write, output, cost or damage').optional(),
        expression: inputFile('Formula for a write, output, cost or damage (- for stdin)').optional(),
        passThrough,
      }),
      conditions: [
        {
          when: 'mode',
          is: 'wait',
          then: { exclude: ['value', 'expression', 'via', 'path', 'group'] },
          otherwise: { oneOf: ['value', 'expression', 'duration', 'group'] },
        },
        {
          when: 'mode',
          is: 'cooldown',
          then: { require: ['duration'] },
          otherwise: { exclude: ['duration'] },
        },
        { when: 'group', then: { choices: { mode: Object.keys(removals) } } },
        ...Object.keys(removals).map((is) => ({ when: 'mode', is, then: { require: ['group'] } })),
        { when: 'mode', is: 'emit', then: { exclude: ['via', 'path'] } },
      ],
      result: item,
      async run({ env }, args) {
        if (args.mode === 'wait')
          return parse(item, wait(elapsed(args.operand, undefined, operand)), operand)
        if (args.mode === 'cancel' || args.mode === 'dispel')
          return removals[args.mode](fieldOperand(args.operand, args), args.group!)
        if (args.mode === 'cooldown')
          return cooldown(
            fieldOperand(args.operand, args),
            elapsed(args.duration!, undefined, ['arguments', 'duration']),
          )
        const action =
          args.mode === 'emit'
            ? emit.bind(null, parse(entityId, args.operand, operand))
            : changes[args.mode].bind(null, fieldOperand(args.operand, args))
        if (!args.expression) return action(args.value!)
        const doc = await readOperand(env, args.expression, 'expression')
        return action(doc.interpret(expressionSchema.parse))
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      positional: scoped ? ['mode', 'operand'] : ['mode'],
      summary:
        'Group actions, branch on a predicate or probability, attach handlers' +
        (reasons ? ', check a reason' : '') +
        (scoped ? ', or bind a local value' : ''),
      args: z.strictObject({
        ...source,
        mode: z.enum([
          'sequence',
          'parallel',
          'atomic',
          'recover',
          'ability',
          'guard',
          'immune-when',
          'chance',
          ...refusalModes,
          ...captureModes,
        ]),
        ...(scoped && {
          operand: entityId.describe('Local name introduced by with-value').optional(),
          value: z.number().describe('Number bound on entry to the effect').optional(),
          expression: inputFile(
            'Formula evaluated once on entry to the effect (- for stdin)',
          ).optional(),
        }),
        probability: z.number().min(0).max(1).describe('Fraction from 0 to 1 for chance').optional(),
        with: inputFile('Predicate, recovery handlers or additional actions (- for stdin)').optional(),
        passThrough,
      }),
      conditions: [
        ...captureModes.map((is) => ({
          when: 'mode',
          is,
          then: { require: ['operand'], oneOf: ['expression', 'value'] },
          otherwise: { exclude: ['operand', 'expression', 'value'] },
        })),
        {
          when: 'mode',
          is: 'chance',
          then: { require: ['probability'] },
          otherwise: { exclude: ['probability'] },
        },
        ...['recover', ...Object.keys(guarded)].map((is) => ({
          when: 'mode',
          is,
          then: { require: ['with'] },
        })),
        ...(reasons
          ? [
              { when: 'mode', is: 'ensure', then: { require: ['with'] } },
              ...['reject', 'fail'].map((is) => ({ when: 'mode', is, then: { exclude: ['with'] } })),
            ]
          : []),
      ],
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
        if (args.mode === 'recover') return recover(actions, handlerParts.read(extra!))
        if (args.mode === 'guard' || args.mode === 'immune-when')
          return guarded[args.mode](extra!.interpret(conditionSchema.parse), actions)
        const rest = extra ? effectParts.read(extra) : []
        if (args.mode === 'ability' || args.mode === 'with-value' || args.mode === 'chance') {
          // Validate the combined list before wrapping so an overflow points at --with.
          const steps = extra ? extra.interpret(() => list.parse([...actions, ...rest])) : actions
          if (args.mode === 'ability') return ability(steps)
          if (args.mode === 'chance') return chance(P(args.probability!), steps)
          const name = parse(entityId, args.operand, operand)
          const value =
            typeof args.expression === 'string'
              ? (await readOperand(files, args.expression, 'expression')).interpret(
                  expressionSchema.parse,
                )
              : parse(z.number(), args.value, ['arguments', 'value'])
          return scoped!.bind(name, value, steps)
        }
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
