import { z } from 'zod'
import { fieldSummarySchema, quantitySchema, signalSchema, unitSchema } from './core.js'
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
import { createField } from './field-authoring.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readOperand, readSource, source, type Source } from './input.js'
import { inputFile, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const subject = z.strictObject({ ...source, passThrough })
const kind = fieldSchema.shape.kind
// Two coordinate columns and their result remain below the declaration
// tree budget. Typed arrays never cross the portable command boundary.
const column = z.array(z.number()).max(65_536)
const columns = z.strictObject({ space: spaceSchema, x: column, z: column })
const readings = z.strictObject({ unit: unitSchema, values: column })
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
    'field-columns': columns,
    'field-readings': readings,
    'field-window': windowSchema,
    sample: sampleSchema,
  },
  operations: [
    createField,
    operation({
      ...readFile,
      verb: 'connect',
      summary: 'Sample a field from two position signals and return a reusable scalar signal',
      args: subject.extend({
        x: inputFile('Signal supplying the X position (- for stdin)'),
        z: inputFile('Signal supplying the Z position (- for stdin)'),
      }),
      result: signalSchema,
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const { ir: field } = await prepare(files, args)
        const axis = await readOperand(files, args.x, 'x')
        const x = axis.interpret(signalSchema.parse)
        const z = (await readOperand(files, args.z, 'z')).interpret(signalSchema.parse)
        // The public wire format carries no phantom output types. The linker
        // resolves unit, space and clock on both axes when given a game.
        return axis.interpret(() =>
          signalSchema.parse({ ...x, steps: [...x.steps, { kind: 'lookup', field, z }] }),
        )
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      summary: 'Export the source lattice or all stored readings, including any padding',
      args: subject.extend({ emit: z.enum(['lattice', 'readings']) }),
      result: z.union([fieldSchema.shape.lattice, fieldSchema.pick({ unit: true, values: true })]),
      async run({ env }, args) {
        const { ir } = await prepare(env, args)
        return args.emit === 'lattice' ? ir.lattice : { unit: ir.unit, values: ir.values }
      },
    }),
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
      summary: 'Read one point or an ordered pair of coordinate columns',
      args: subject.extend({
        point: inputFile('Point in the grid coordinate system (- for stdin)').optional(),
        columns: inputFile('Coordinate system and equal-length x and z arrays (- for stdin)').optional(),
        emit: z.enum(['quantity', 'measure']).optional(),
      }),
      conditions: [
        {
          when: 'columns',
          then: { exclude: ['point', 'emit'] },
          otherwise: { require: ['point'] },
        },
      ],
      result: z.union([quantitySchema, sampleSchema, readings]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const plan = await prepare(files, args)
        if (args.columns !== undefined) {
          const doc = await readOperand(files, args.columns, 'columns')
          return doc.interpret((raw) => {
            const { space, x, z } = columns.parse(raw)
            const result = unwrap(plan.readMany(space, Float64Array.from(x), Float64Array.from(z)))
            return { unit: result.unit, values: Array.from(result.values) }
          })
        }
        const location = await readOperand(files, args.point!, 'point')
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
