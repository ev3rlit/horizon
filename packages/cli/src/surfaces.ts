import { z } from 'zod'
import { surfaceSummarySchema } from './core.js'
import { compileSurfaceResult, inspectSurface, spaceSchema, surfaceSchema } from './core-field.js'
import { surfaceRecipes } from './surface-authoring.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readSource, source, type Source } from './input.js'
import { unwrap, type Environment } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { columnReader, readPoint, spatialInputs } from './spatial-query.js'
import { spatialDetails, spatialInspection, spatialReport } from './spatial-inspection.js'

const input = z.strictObject({ ...source, passThrough })
const { kind, field, radius } = surfaceSchema.shape
const vector = z.tuple([z.number(), z.number(), z.number()])
const hit = z.strictObject({ space: spaceSchema, position: vector, normal: vector })
// Four numbers per position must fit in the portable response and remain
// usable as a complete input document for the next operation.
const maxPositions = 32_768
const route = columnReader(maxPositions)
const readings = z.strictObject({
  space: spaceSchema,
  heights: route.column,
  normals: z.array(z.number()).max(maxPositions * 3),
})

async function prepare(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return doc.interpret((raw) => unwrap(compileSurfaceResult(raw)))
}

export const surfaces: Resource = {
  kind: 'surface',
  aliases: ['surfaces'],
  summary: 'A height field with a measured radius for sampling positions and normals',
  schemas: {
    surface: surfaceSchema,
    'surface-summary': surfaceSummarySchema,
    'surface-point': hit,
    'surface-columns': route.columns,
    'surface-readings': readings,
  },
  operations: [
    ...surfaceRecipes,
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check the field and resolve a positive radius in the same length unit',
      args: input,
      result: z.union([
        surfaceSchema,
        z.strictObject({
          valid: z.literal(true),
          kind,
          unit: field.shape.unit,
          samples: z.int().positive(),
          radius: surfaceSummarySchema.shape.radius,
        }),
      ]),
      async run({ env }, args) {
        const { ir, radius } = await prepare(env, args)
        return args.passThrough
          ? ir
          : {
              valid: true,
              kind: ir.kind,
              unit: ir.field.unit,
              samples: ir.field.values.length,
              radius,
            }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return the reusable source grid and original radius expression',
      args: input,
      result: surfaceSchema,
      async run({ env }, args) {
        return (await prepare(env, args)).ir
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      summary: 'Extract the original field or its radius expression',
      args: input.extend({ emit: z.enum(['field', 'radius']) }),
      result: z.union([field, radius]),
      async run({ env }, args) {
        return (await prepare(env, args)).ir[args.emit]
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Describe the readable lattice, elevation bounds and evaluated sampling radius',
      ...spatialInspection,
      result: spatialReport({ kind, surface: surfaceSummarySchema }, hit),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const plan = await prepare(files, args)
        const surface = inspectSurface(plan)
        return {
          kind: plan.ir.kind,
          surface,
          ...(await spatialDetails(files, args, surface, plan.read)),
        }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Return the position and upward normal at one point, or ordered heights and XYZ normals',
      args: input.extend(spatialInputs),
      conditions: [{ when: 'columns', then: { exclude: ['point'] }, otherwise: { require: ['point'] } }],
      result: z.union([hit, readings]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const plan = await prepare(files, args)
        if (args.columns === undefined) return (await readPoint(files, args.point!, plan.read)).value
        const { space, heights, normals } = await route.sample(files, args.columns, plan.readMany)
        return { space, heights: Array.from(heights), normals: Array.from(normals) }
      },
    }),
  ],
}
