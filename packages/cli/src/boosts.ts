import { z } from 'zod'
import { expressionSchema, gameSchema } from './core.js'
import { boost, effect, ownedBy, refresh, replace, stack } from './core-rules.js'
import { componentLocation, qualifiedComponent } from './component-authoring.js'
import { passThrough, readFile } from './contracts.js'
import { readOperand, readSource, source } from './input.js'
import { elapsed, entityId } from './program.js'
import { inputFile, parse, text } from './protocol.js'
import { operation, type Resource } from './registry.js'

// Narrow the public effect union without duplicating its duration, expression,
// target or policy validation. A boost can also be an ordinary rule effect.
const action = gameSchema.shape.entities.element.shape.rules.element.shape.effects.element
const boostEffect = z.intersection(action, z.looseObject({ kind: z.literal('boost') }))
const durationPath = ['arguments', 'duration']

export const boosts: Resource = {
  kind: 'boost',
  aliases: ['boosts'],
  summary: 'A temporary change to a numeric component',
  schemas: { boost: boostEffect },
  operations: [
    operation({
      verb: 'create',
      id: 'required',
      identifier: z
        .templateLiteral([z.union([entityId, qualifiedComponent])])
        .describe('Component or Entity.component'),
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { expression: ['filesystem'] },
      summary: 'Declare a temporary additive effect with a hold or pulse curve',
      args: z.strictObject({
        via: entityId.describe('Relation to the target entity').optional(),
        duration: text.describe('Positive duration of at least 1ms'),
        curve: z
          .enum(['hold', 'pulse'])
          .describe('Constant or smooth rise and fall (default hold)')
          .optional(),
        value: z.number().describe('Signed change at full strength').optional(),
        expression: inputFile('Amount evaluated on application (- for stdin)').optional(),
        passThrough,
      }),
      conditions: [
        { when: 'expression', then: { exclude: ['value'] }, otherwise: { require: ['value'] } },
      ],
      result: boostEffect,
      async run({ command, env }, args) {
        const target = componentLocation(command.resource.id!, args.via, ['resource', 'id'])
        const duration = elapsed(args.duration, undefined, durationPath)
        const value = args.expression
          ? (await readOperand(env, args.expression, 'expression')).interpret(expressionSchema.parse)
          : args.value!
        return parse(boostEffect, boost(target, value, duration, args.curve), ['arguments'])
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      id: 'required',
      identifier: entityId.describe('Group name on the target component'),
      summary: 'Name a boost and compose stacking, replacement, refresh and ownership policies',
      args: z.strictObject({
        ...source,
        mode: z
          .enum(['stack', 'replace', 'refresh'])
          .describe('Keep existing policy if omitted (default replace)')
          .optional(),
        limit: z.int().min(1).max(16384).describe('Maximum simultaneous layers for stack').optional(),
        owner: z
          .enum(['source', 'target'])
          .describe('Lifetime of the source or target entity (default source)')
          .optional(),
        passThrough,
      }),
      conditions: [
        { when: 'mode', is: 'stack', then: { require: ['limit'] }, otherwise: { exclude: ['limit'] } },
      ],
      result: boostEffect,
      async run({ command, env }, args) {
        const base = (await readSource(env, args)).interpret(boostEffect.parse)
        const modes = { refresh, replace, stack: () => stack(args.limit!) }
        const mode = args.mode && modes[args.mode]()
        return effect(
          command.resource.id!,
          base,
          mode ? [mode] : [],
          args.owner ? [ownedBy(args.owner)] : [],
        )
      },
    }),
  ],
}
