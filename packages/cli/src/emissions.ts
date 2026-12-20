import { z } from 'zod'
import { emission, emissionSchema, space } from './core-vfx.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readSource, readOperand, source, type Source } from './input.js'
import { inputFile, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { checkEmission } from './vfx-plan.js'

const { space: frame, position, normal, seed } = emissionSchema.shape
const subject = z.strictObject({ ...source, passThrough })
const surfacePoint = emissionSchema.omit({ seed: true })
const point = inputFile('Sample from query surface, expressed in metres (- for stdin)').optional()
const coordinates = ['space', 'position', 'normal']

async function fromSurface(env: Environment, file: string, seed: number) {
  const doc = await readOperand(env, file, 'point')
  return doc.interpret((raw) => {
    const { space, position, normal } = surfacePoint.parse(raw)
    return checkEmission(emission(space, position, normal, seed)).input
  })
}
async function open(env: Environment, args: Source) {
  return (await readSource(env, args)).interpret(checkEmission)
}

export const emissions: Resource = {
  kind: 'emission',
  aliases: ['emissions'],
  summary: 'A repeatable particle launch at a position with a surface normal and seed',
  schemas: { emission: emissionSchema },
  operations: [
    operation({
      verb: 'create',
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { point: ['filesystem'] },
      summary: 'Build a launch from a surface sample or an explicit metre space and XYZ vectors',
      args: z.strictObject({
        point,
        seed,
        passThrough,
        space: frame.shape.id.optional(),
        position: position
          .meta({ examples: [[2, 0, -1]], description: 'XYZ position in metres' })
          .optional(),
        normal: normal.meta({ examples: [[0, 1, 0]], description: 'Nonzero surface normal' }).optional(),
      }),
      conditions: [
        { when: 'point', then: { exclude: coordinates }, otherwise: { require: coordinates } },
      ],
      result: emissionSchema,
      async run({ env }, args) {
        if (args.point) return fromSurface(env, args.point, args.seed)
        return checkEmission(emission(space(args.space!, 'm'), args.position!, args.normal!, args.seed))
          .input
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      summary: 'Move a launch to a sampled surface or change its seed',
      args: subject.extend({ point, seed: seed.optional() }),
      conditions: [{ when: 'point', otherwise: { require: ['seed'] } }],
      result: emissionSchema,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const doc = await readSource(files, args)
        const input = doc.interpret(emissionSchema.parse)
        const seed = args.seed ?? input.seed
        if (args.point) return fromSurface(files, args.point, seed)
        return doc.interpret(
          () => checkEmission(emission(input.space, input.position, input.normal, seed)).input,
        )
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check the launch input including the normal direction',
      args: subject,
      result: z.union([emissionSchema, z.strictObject({ valid: z.literal(true), space: frame, seed })]),
      async run({ env }, args) {
        const { input } = await open(env, args)
        return args.passThrough ? input : { valid: true, space: input.space, seed: input.seed }
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Show the declared input and the normalized direction used at launch',
      args: subject,
      result: z.strictObject({ input: emissionSchema, normal }),
      async run({ env }, args) {
        const { input, normal } = await open(env, args)
        return { input, normal }
      },
    }),
  ],
}
