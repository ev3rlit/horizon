import { z } from 'zod'
import { measureResult } from './core.js'
import {
  alignToNormal,
  constraintSchema,
  drive,
  footIK,
  projectionSchema,
  projectOn,
  type Projected,
  type Projection,
} from './core-animation.js'
import { compileSurfaceResult, type Space } from './core-field.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, readOperand, readSource, source, type SourceDocument } from './input.js'
import { inputFile, reject, unwrap } from './protocol.js'
import { operation } from './registry.js'

const { clearance, alignment } = projectionSchema.shape
const [named, vector] = alignment.unwrap().shape.axis.options
const projected = constraintSchema.extend({ projection: projectionSchema })

function distance(doc: SourceDocument, expected: Space['unit']) {
  return doc.interpret((raw) => {
    const declaration = clearance.parse(raw)
    const measured = declaration.kind === 'drive' ? declaration : unwrap(measureResult(declaration))
    if (measured.unit !== expected)
      reject(
        'unit.mismatch',
        declaration.kind === 'quantity' || declaration.kind === 'drive' ? ['unit'] : [],
        '지면 좌표와 간격에 같은 길이 단위를 사용하세요.',
        { expected, actual: measured.unit },
      )
    // The evaluated unit is a type brand, not part of the wire expression.
    return declaration as Projection['clearance']
  })
}

export const projectConstraint = operation({
  ...readFile,
  verb: 'compose',
  summary: 'Project a reach onto a surface or align an already projected tip to the ground normal',
  args: z.strictObject({
    ...source,
    passThrough,
    surface: inputFile('Height surface used to sample the target (- for stdin)').optional(),
    clearance: inputFile(
      'Distance measure or channel declaration in the surface unit (- for stdin)',
    ).optional(),
    drive: clearance.options[0].shape.id.describe('Distance channel in the surface unit').optional(),
    alignToNormal: named.describe('Local tip axis to align to the surface normal').optional(),
    vector: vector
      .meta({ examples: [[0, 1, 0]] })
      .describe('Local tip direction as [x,y,z]')
      .optional(),
  }),
  conditions: [
    {
      when: 'surface',
      then: { oneOf: ['clearance', 'drive'] },
      otherwise: { exclude: ['clearance', 'drive'], oneOf: ['alignToNormal', 'vector'] },
    },
    { when: 'alignToNormal', then: { exclude: ['vector'] } },
  ],
  result: projected,
  async run({ env }, args) {
    const files = comparisonInputs(env)
    const doc = await readSource(files, args)
    const aim = doc.interpret(constraintSchema.parse)
    const axis = args.alignToNormal ?? args.vector
    if (!args.surface) {
      if (!aim.projection)
        reject('constraint.projection', ['arguments', 'surface'], '먼저 지면과 간격을 지정하세요.')
      // Only alignment changes. The original references and measurements
      // stay open until the constraint is linked to an actual rig.
      return alignToNormal(aim as Projected, axis!)
    }
    const terrain = await readOperand(files, args.surface, 'surface')
    const plan = terrain.interpret((raw) => unwrap(compileSurfaceResult(raw)))
    const unit = plan.lattice.space.unit
    const height = args.drive
      ? drive(args.drive, unit)
      : distance(await readOperand(files, args.clearance!, 'clearance'), unit)
    const up = axis ?? aim.projection?.alignment?.axis
    return up ? footIK(aim, plan.ir, height, up) : projectOn(aim, plan.ir, height)
  },
})
