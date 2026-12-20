import { z } from 'zod'
import { compileSignalsResult, gameSchema, signalsResult, signalsSchema, wiringSchema } from './core.js'
import { wireResult } from './core-signals.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source, type Source } from './input.js'
import { overlaidSource } from './locations.js'
import { inputFile, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { readBindings } from './signal-authoring.js'

const link = z.strictObject({
  ...source,
  game: inputFile('The game that publishes the referenced ports (- for stdin)'),
  passThrough,
})

// A wiring document is reusable before its game exists. Resolve names,
// compatible clocks, ranges and unique writers only with a concrete game.
async function resolve(env: Environment, args: Source & { game: string }) {
  const files = comparisonInputs(env)
  const main = await readSource(files, args)
  const wiring = main.interpret(wiringSchema.parse)
  const other = await readOperand(files, args.game, 'game')
  const game = other.interpret(gameSchema.parse)
  const plan = located(overlaidSource(main.diagnose, ['game'], other.diagnose), () => {
    const doc = unwrap(signalsResult(wiring.id, game, wiring.bindings))
    return unwrap(compileSignalsResult(doc))
  })
  return { wiring, plan }
}

export const wiringResource: Resource = {
  kind: 'wiring',
  summary: 'A reusable group of bindings, linked only when a game is supplied',
  identifier: wiringSchema.shape.id,
  schemas: { wiring: wiringSchema },
  operations: [
    operation({
      ...readFile,
      verb: 'create',
      id: 'required',
      summary: 'Group bindings under one controller name before linking to a game',
      args: z.strictObject({ ...source, passThrough }),
      result: wiringSchema,
      async run({ env, command }, args) {
        const bindings = readBindings(await readSource(env, args), true)
        return unwrap(wireResult(command.resource.id!, bindings))
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Append one or more bindings in declaration order',
      args: z.strictObject({
        ...source,
        with: inputFile('Binding or list of bindings (- for stdin)'),
        passThrough,
      }),
      result: wiringSchema,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const base = (await readSource(files, args)).interpret(wiringSchema.parse)
        const additions = readBindings(await readOperand(files, args.with, 'with'), false)
        return unwrap(wireResult(base, additions))
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check a complete set of bindings against a game',
      args: link,
      result: z.union([
        wiringSchema,
        z.strictObject({
          kind: z.literal('wiring'),
          id: wiringSchema.shape.id,
          valid: z.literal(true),
          links: z.int().nonnegative(),
        }),
      ]),
      async run({ env }, args) {
        const { wiring, plan } = await resolve(env, args)
        return args.passThrough
          ? wiring
          : { kind: 'wiring', id: wiring.id, valid: true, links: plan.links.length }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Link wiring to a game and return game IR or a reusable signals document',
      args: link.extend({ emit: z.enum(['game', 'signals']).optional() }),
      result: z.union([gameSchema, signalsSchema]),
      async run({ env }, args) {
        const { plan } = await resolve(env, args)
        return args.emit === 'signals' ? plan.ir : plan.game.ir
      },
    }),
  ],
}
