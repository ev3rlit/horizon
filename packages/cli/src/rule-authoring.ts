import { z } from 'zod'
import { gameSchema } from './core.js'
import { rule, when } from './core-rules.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { inputFile } from './protocol.js'
import { operation } from './registry.js'

const declaration = gameSchema.shape.entities.element.shape.rules.element
const { id, trigger, effects, ports } = declaration.shape
export const effectParts = orderedParts(effects.element, effects)
const actions = inputFile('One effect or a nonempty ordered list (- for stdin)')

export const ruleRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    id: 'optional',
    identifier: id.unwrap().describe('Local rule name, omitted for anonymous rules'),
    summary: 'Pair a trigger with ordered effects and optional port contracts',
    args: z.strictObject({
      ...source,
      effects: actions,
      ports: inputFile('List of port contracts from export rule --emit ports').optional(),
      passThrough,
    }),
    result: declaration,
    async run({ env, command }, args) {
      const files = comparisonInputs(env)
      const start = (await readSource(files, args)).interpret(trigger.parse)
      const steps = effectParts.read(await readOperand(files, args.effects, 'effects'))
      const body = when(start, steps)
      const name = command.resource.id
      const item = name ? rule(name, body) : body
      if (!args.ports) return item
      const required = (await readOperand(files, args.ports, 'ports')).interpret(ports.unwrap().parse)
      return { ...item, ports: required }
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append effects without changing the trigger, name or port contracts',
    args: z.strictObject({ ...source, with: actions, passThrough }),
    result: declaration,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const base = await readSource(files, args)
      const current = base.interpret(declaration.parse)
      const extra = await readOperand(files, args.with, 'with')
      const steps = effectParts.read(extra)
      const diagnose = orderedOrigins('effects', base, current.effects.length, false, extra)
      const body = when(current.trigger, current.effects, steps)
      return located(diagnose, () => declaration.parse({ ...current, ...body }))
    },
  }),
  operation({
    ...readFile,
    verb: 'validate',
    summary: 'Check one rule declaration before binding it to an entity or system',
    args: z.strictObject({ ...source, passThrough }),
    result: z.union([
      declaration,
      z.strictObject({
        valid: z.literal(true),
        id,
        trigger: z.string(),
        effects: z.int().positive(),
        ports: z.int().nonnegative(),
      }),
    ]),
    async run({ env }, args) {
      const value = (await readSource(env, args)).interpret(declaration.parse)
      return args.passThrough
        ? value
        : {
            valid: true,
            ...(value.id && { id: value.id }),
            trigger: value.trigger.kind,
            effects: value.effects.length,
            ports: value.ports?.length ?? 0,
          }
    },
  }),
]
