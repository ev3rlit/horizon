import { z } from 'zod'
import { fieldSummarySchema, quantitySchema, signalSchema, unitSchema } from './core.js'
import {
  compileFieldResult,
  fieldSchema,
  inspectField,
  sample,
  sampleSchema,
  windowSchema,
} from './core-field.js'
import { createField } from './field-authoring.js'
import { columnReader, readPoint, spatialInputs } from './spatial-query.js'
import { spatialDetails, spatialInspection, spatialReport } from './spatial-inspection.js'
import { extendSignal } from './connection.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readOperand, readSource, source, type Source } from './input.js'
import { inputFile, unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'

const subject = z.strictObject({ ...source, passThrough })
const kind = fieldSchema.shape.kind
// Two coordinate columns and their result remain below the declaration
// tree budget. Typed arrays never cross the portable command boundary.
const { column, columns, sample: readColumns } = columnReader(65_536)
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
        const extend = extendSignal(await readOperand(files, args.x, 'x'))
        const z = (await readOperand(files, args.z, 'z')).interpret(signalSchema.parse)
        return extend([{ kind: 'lookup', field, z }])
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
      ...spatialInspection,
      result: spatialReport({ kind, field: fieldSummarySchema }, quantitySchema),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const plan = await prepare(files, args)
        const field = inspectField(plan)
        return { kind: plan.ir.kind, field, ...(await spatialDetails(files, args, field, plan.read)) }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Read one point or an ordered pair of coordinate columns',
      args: subject.extend({
        ...spatialInputs,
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
          const result = await readColumns(files, args.columns, plan.readMany)
          return { unit: result.unit, values: Array.from(result.values) }
        }
        // Reject invalid coordinates even when forwarding a deferred measurement.
        const { at, value } = await readPoint(files, args.point!, plan.read)
        return args.emit === 'measure' ? sample(plan.ir, at) : value
      },
    }),
  ],
}
