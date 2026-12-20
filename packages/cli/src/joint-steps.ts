import { z } from 'zod'
import { measureResult, measureSchema, quantity } from './core.js'
import { drive, offset, skeletonSchema, slide, turn, type JointStep } from './core-animation.js'
import { passThrough } from './contracts.js'
import { readOperand } from './input.js'
import { inputFile, reject, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

const step = skeletonSchema.shape.joints.element.shape.steps.element
const [move, shift, rotate] = step.options
const [named, vector] = shift.shape.axis.options
const length = move.shape.unit
const angle = rotate.shape.value.options[0].shape.unit
const units = z.enum([...length.options, ...angle.options])
const triple = vector.meta({ examples: [[1, 0, 0]] })
const input = z.strictObject({
  mode: z.enum(step.options.map((op) => op.shape.kind.value)),
  unit: units.optional(),
  xyz: triple.describe('Offset in the given length unit, as [x,y,z]').optional(),
  axis: named.optional(),
  vector: triple.describe('Custom axis as [x,y,z]').optional(),
  value: z.number().optional(),
  drive: shift.shape.value.options[0].shape.id.describe('Channel id').optional(),
  measure: inputFile('Quantity or expression to retain in this step (- for stdin)').optional(),
  passThrough,
})

export const jointStep: Resource = {
  kind: 'joint-step',
  aliases: ['joint-steps'],
  summary: 'One local translation or rotation in an ordered joint declaration',
  schemas: { 'joint-step': step },
  operations: [
    operation({
      verb: 'create',
      effect: 'read',
      permissions: ['read'],
      argumentPermissions: { measure: ['filesystem'] },
      summary: 'Create an offset, slide or turn from a vector, constant, channel or typed measure',
      positional: ['mode'],
      args: input,
      conditions: [
        {
          when: 'mode',
          is: 'offset',
          then: { require: ['xyz'], exclude: ['axis', 'vector', 'drive', 'value', 'measure'] },
          otherwise: { exclude: ['xyz'], oneOf: ['axis', 'vector'] },
        },
        { when: 'mode', is: 'offset', otherwise: { oneOf: ['drive', 'value', 'measure'] } },
        {
          when: 'mode',
          is: 'turn',
          then: { choices: { unit: angle.options } },
          otherwise: { choices: { unit: length.options } },
        },
        { when: 'measure', then: { exclude: ['unit'] }, otherwise: { require: ['unit'] } },
      ],
      result: step,
      async run({ env }, args) {
        if (args.mode === 'offset') return offset(length.parse(args.unit), ...args.xyz!)
        const axis = args.axis ?? args.vector!
        const allowed = args.mode === 'turn' ? angle : length
        const unit = args.unit
        let value
        if (args.measure) {
          const doc = await readOperand(env, args.measure, 'measure')
          value = doc.interpret((raw) => {
            const source = measureSchema.parse(raw)
            const output = unwrap(measureResult(source))
            if (!allowed.safeParse(output.unit).success)
              reject(
                'unit.mismatch',
                source.kind === 'quantity' ? ['unit'] : [],
                '변환에 맞는 단위를 지정하세요.',
                { actual: output.unit, expected: allowed.options },
              )
            return source
          })
        } else {
          const selected = allowed.parse(unit)
          value = args.drive ? drive(args.drive, selected) : quantity(selected, args.value!)
        }
        // Only the evaluator brands expression units. Keep the original node
        // in the declaration after checking the unit on its evaluated result.
        return args.mode === 'turn'
          ? turn(axis, value as Extract<JointStep, { kind: 'turn' }>['value'])
          : slide(axis, value as Extract<JointStep, { kind: 'slide' }>['value'])
      },
    }),
  ],
}
