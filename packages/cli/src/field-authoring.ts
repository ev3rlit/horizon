import { z } from 'zod'
import {
  axis,
  compileFieldResult,
  fieldSchema,
  lattice,
  point,
  pointSchema,
  scalarField,
  space,
  spaceSchema,
} from './core-field.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { remapSource } from './locations.js'
import { inputFile, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

const grid = fieldSchema.shape.lattice
const frame = { unit: spaceSchema.shape.unit, passThrough }
const make = { effect: 'read', permissions: ['read'], verb: 'create', id: 'required' } as const

export const coordinates: Resource[] = [
  {
    kind: 'point',
    aliases: ['points'],
    summary: 'One position in a named coordinate system',
    identifier: spaceSchema.shape.id,
    schemas: { point: pointSchema, space: spaceSchema },
    operations: [
      operation({
        ...make,
        summary: 'Declare a point by space name, length unit and coordinates',
        args: z.strictObject({ ...frame, x: pointSchema.shape.x, z: pointSchema.shape.z }),
        result: pointSchema,
        run({ command }, { unit, x, z }) {
          return point(space(command.resource.id!, unit), x, z)
        },
      }),
    ],
  },
  {
    kind: 'lattice',
    aliases: ['lattices'],
    summary: 'An ordered pair of sample axes in a named space',
    identifier: spaceSchema.shape.id,
    schemas: { lattice: grid, axis: grid.shape.x },
    operations: [
      operation({
        ...make,
        summary: 'Declare axes for reuse, checking the sampling geometry when a field is built',
        args: z.strictObject({ ...frame, x: grid.shape.x, z: grid.shape.z }),
        result: grid,
        run({ command }, { unit, x, z }) {
          return lattice(
            space(command.resource.id!, unit),
            axis(x.min, x.max, x.count),
            axis(z.min, z.max, z.count),
          )
        },
      }),
    ],
  },
]

const readings = fieldSchema.pick({ unit: true, values: true })
const { filter, edge, padding, window } = fieldSchema.shape
export const createField = operation({
  ...readFile,
  verb: 'create',
  summary: 'Link readings in X-major order to a lattice and check the resulting field',
  args: z.strictObject({
    ...source,
    passThrough,
    lattice: inputFile('Lattice declaration (- for stdin)'),
    filter: filter.optional(),
    edge: edge.optional(),
    padding,
    window,
  }),
  result: fieldSchema,
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const frame = await readOperand(files, args.lattice, 'lattice')
    const sites = frame.interpret(grid.parse)
    const data = await readSource(files, args)
    const { unit, values } = data.interpret(readings.parse)
    const input = scalarField(sites, unit, values, {
      filter: args.filter,
      edge: args.edge,
      window: args.window,
      padding: args.padding,
    })
    const diagnose = remapSource(data.diagnose, frame.diagnose, ([key, ...tail]) =>
      key === 'lattice' ? tail : undefined,
    )
    // A window or padding supplied as an argument has no source range in
    // either declaration.
    return located(
      (error) => (['lattice', 'values', 'unit'].includes(String(error.path[0])) ? diagnose(error) : []),
      () => unwrap(compileFieldResult(input)).ir,
    )
  },
})
