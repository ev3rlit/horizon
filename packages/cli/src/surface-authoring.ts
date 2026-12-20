import { z } from 'zod'
import { compileSurfaceResult, surfaceResult, surfaceSchema, type Surface } from './core-field.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  located,
  readOperand,
  readSource,
  source,
  type SourceDocument,
} from './input.js'
import { mapSources } from './locations.js'
import { inputFile, unwrap } from './protocol.js'
import { operation } from './registry.js'

const radiusFile = inputFile('Positive radius measurement in the coordinate unit (- for stdin)')
const gridFile = inputFile('Replacement height field in a length unit (- for stdin)')
const input = z.strictObject({ ...source, passThrough })
const { field, radius } = surfaceSchema.shape

function join(
  doc: SourceDocument,
  grid: Surface['field'],
  expression: z.output<typeof radius> | Surface['radius'],
  gridDoc?: SourceDocument,
  radiusDoc?: SourceDocument,
) {
  const diagnose = mapSources(doc.diagnose, ([key, ...path]) => {
    const source = key === 'field' ? gridDoc : key === 'radius' ? radiusDoc : undefined
    if (source) return { diagnose: source.diagnose, path }
  })
  return located(diagnose, () => {
    // The wire format has no unit brand. The compiler verifies the actual
    // dimension and positivity while preserving the original expression.
    const built = unwrap(surfaceResult(grid, expression as Surface['radius']))
    return unwrap(compileSurfaceResult(built)).ir
  })
}

export const surfaceRecipes = [
  operation({
    ...readFile,
    verb: 'create',
    summary: 'Build a surface from a height field and a measured sampling radius',
    args: input.extend({ radius: radiusFile }),
    result: surfaceSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const doc = await readSource(files, args)
      const grid = doc.interpret(field.parse)
      const measurement = await readOperand(files, args.radius, 'radius')
      return join(doc, grid, measurement.interpret(radius.parse), doc, measurement)
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Replace the field, the radius expression or both and check the whole surface',
    args: input.extend({ field: gridFile.optional(), radius: radiusFile.optional() }),
    conditions: [{ when: 'field', otherwise: { require: ['radius'] } }],
    result: surfaceSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const doc = await readSource(files, args)
      const base = doc.interpret((value) => unwrap(compileSurfaceResult(value))).ir
      const gridDoc = args.field ? await readOperand(files, args.field, 'field') : undefined
      const grid = gridDoc?.interpret(field.parse) ?? base.field
      const radiusDoc = args.radius ? await readOperand(files, args.radius, 'radius') : undefined
      const expression = radiusDoc?.interpret(radius.parse) ?? base.radius
      return join(doc, grid, expression, gridDoc, radiusDoc)
    },
  }),
]
