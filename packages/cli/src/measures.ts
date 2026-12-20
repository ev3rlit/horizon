import { z } from 'zod'
import {
  measureResult,
  measureSchema,
  quantity,
  quantitySchema,
  rangeSchema,
  unitSchema,
} from './core.js'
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
import { inputFile, reject, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

export const ranges = z.strictObject({ from: rangeSchema, to: rangeSchema })
const operators = z.enum(['sum', 'difference', 'times', 'per', 'convert', 'remap'])
type Operator = z.output<typeof operators>
const subject = z.strictObject({ ...source, passThrough })
const compose = subject.extend({
  op: operators.describe('Operation on the input expression'),
  with: inputFile('Right operand or a measure-ranges document for remap (- for stdin)').optional(),
  to: unitSchema.describe('Destination unit for convert').optional(),
})

// Keep the engine's expression path while mapping each operand back to the
// document that supplied it. A conversion flag and an arithmetic overflow at
// the new root have no byte range in either source.
function validateComposition(
  op: Operator,
  expression: unknown,
  first: SourceDocument,
  other?: SourceDocument,
) {
  const locate = mapSources(first.diagnose, ([key, ...rest]) => {
    if (key === 'left' || key === 'source') return { diagnose: first.diagnose, path: rest }
    if (other && key === 'right') return { diagnose: other.diagnose, path: rest }
    if (other && op === 'remap' && (key === 'from' || key === 'to'))
      return { diagnose: other.diagnose, path: [key, ...rest] }
  })
  return located(
    (error) => (error.path.length && !(op === 'convert' && error.path[0] === 'to') ? locate(error) : []),
    () => {
      unwrap(measureResult(expression))
      return expression
    },
  )
}

export const measure: Resource = {
  kind: 'measure',
  aliases: ['measures'],
  summary: 'Typed quantities, arithmetic and explicit unit conversions',
  schemas: {
    measure: measureSchema,
    quantity: quantitySchema,
    unit: unitSchema,
    'measure-ranges': ranges,
  },
  operations: [
    operation({
      verb: 'create',
      effect: 'read',
      permissions: ['read'],
      summary: 'Make a finite quantity in one engine unit',
      args: z.strictObject({ unit: unitSchema, value: quantitySchema.shape.value, passThrough }),
      result: quantitySchema,
      run(_, args) {
        return unwrap(measureResult(quantity(args.unit, args.value)))
      },
    }),
    operation({
      ...readFile,
      verb: 'compose',
      positional: ['op'],
      summary: 'Compose and check an expression, preserving its operands for reuse',
      args: compose,
      result: measureSchema,
      async run({ env }, args) {
        const { op, to } = args
        if (op === 'convert') {
          if (args.with !== undefined)
            reject('input.conflict', ['arguments', 'with'], 'convert에는 --to만 지정하세요.')
          if (!to) reject('input.required', ['arguments', 'to'], '변환할 단위를 --to로 지정하세요.')
          const doc = await readSource(env, args)
          return validateComposition(op, { kind: op, source: doc.value, to }, doc)
        }
        if (to !== undefined)
          reject('input.conflict', ['arguments', 'to'], '--to는 convert에만 쓸 수 있습니다.')
        if (!args.with)
          reject('input.required', ['arguments', 'with'], '두 번째 문서를 --with로 지정하세요.')
        const shared = comparisonInputs(env)
        const first = await readSource(shared, args)
        const other = await readOperand(shared, args.with, 'with')
        const expression =
          op === 'remap'
            ? { kind: op, source: first.value, ...other.interpret(ranges.parse) }
            : { kind: op, left: first.value, right: other.value }
        return validateComposition(op, expression, first, other)
      },
    }),
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Check the expression, compatible units and numeric ranges',
      args: subject,
      result: z.union([measureSchema, z.strictObject({ valid: z.literal(true), unit: unitSchema })]),
      async run({ env }, args) {
        const doc = await readSource(env, args)
        const { unit } = doc.interpret((value) => unwrap(measureResult(value)))
        return args.passThrough ? doc.value : { valid: true, unit }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Evaluate an expression and return its quantity',
      args: subject,
      result: quantitySchema,
      async run({ env }, args) {
        return (await readSource(env, args)).interpret((value) => unwrap(measureResult(value)))
      },
    }),
  ],
}
