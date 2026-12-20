import { z } from 'zod'
import { fieldSummarySchema, quantitySchema, unitSchema } from './core.js'
import {
  compileFieldResult,
  fieldSchema,
  inspectField,
  pointSchema,
  sample,
  sampleSchema,
  spaceSchema,
  windowSchema,
} from './core-field.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readOperand, readSource, source, type Source } from './input.js'
import { inputFile, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const subject = z.strictObject({ ...source, passThrough })
const kind = fieldSchema.shape.kind
async function prepare(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return doc.interpret((data) => unwrap(compileFieldResult(data)))
}

export const field: Resource = {
  kind: 'field',
  aliases: ['fields', 'scalar-field'],
  summary: 'A sampled scalar grid with spatial coordinates and units',
  schemas: {
    field: fieldSchema,
    'field-summary': fieldSummarySchema,
    'field-window': windowSchema,
    lattice: fieldSchema.shape.lattice,
    point: pointSchema,
    sample: sampleSchema,
    space: spaceSchema,
  },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check axes, sample counts, physical limits and interpolation',
      args: subject,
      result: z.union([
        fieldSchema,
        z.strictObject({ valid: z.literal(true), kind, unit: unitSchema, samples: z.int().positive() }),
      ]),
      async run({ env }, args) {
        const { ir } = await prepare(env, args)
        return args.passThrough
          ? ir
          : { valid: true, kind: ir.kind, unit: ir.unit, samples: ir.values.length }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return the checked grid including the source lattice and any padding',
      args: subject,
      result: fieldSchema,
      async run({ env }, args) {
        return (await prepare(env, args)).ir
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Describe the readable lattice and value bounds without the sample array',
      args: subject,
      result: z.strictObject({ kind, field: fieldSummarySchema }),
      async run({ env }, args) {
        const plan = await prepare(env, args)
        return { kind: plan.ir.kind, field: inspectField(plan) }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Read a point as a quantity or reuse its measurement in another expression',
      args: subject.extend({
        point: inputFile('Point in the grid coordinate system (- for stdin)'),
        emit: z.enum(['quantity', 'measure']).optional(),
      }),
      result: z.union([quantitySchema, sampleSchema]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const plan = await prepare(files, args)
        const location = await readOperand(files, args.point, 'point')
        return location.interpret((raw) => {
          const at = pointSchema.parse(raw)
          // Reject invalid coordinates even when forwarding a deferred measurement.
          const value = unwrap(plan.read(at))
          return args.emit === 'measure' ? sample(plan.ir, at) : value
        })
      },
    }),
  ],
}
