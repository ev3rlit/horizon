import { z } from 'zod'
import { expressionSchema } from './core.js'
import { reasons } from './core-rules.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, readSource, source } from './input.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { inputFile } from './protocol.js'
import { operation, type Resource } from './registry.js'

export function reasonResources(): Resource[] {
  if (!reasons) return []
  const { detail, reason, detailSchema, reasonSchema } = reasons
  const entries = orderedParts(detailSchema, reasonSchema.shape.details.unwrap())
  const withDetails = inputFile('One detail or an ordered list (- for stdin)')
  const fields: Resource = {
    kind: 'detail',
    aliases: ['details'],
    summary: 'A named expression evaluated only on a refusal or failure',
    schemas: { detail: detailSchema, details: entries.schema },
    operations: [
      operation({
        verb: 'create',
        effect: 'read',
        permissions: ['read'],
        argumentPermissions: { expression: ['filesystem'] },
        id: 'required',
        identifier: detailSchema.shape.id.describe('Name of the captured value'),
        summary: 'Capture a constant or a formula at the point of failure',
        args: z.strictObject({
          value: z.number().describe('Numeric constant').optional(),
          expression: inputFile('Formula to evaluate at failure (- for stdin)').optional(),
          passThrough,
        }),
        conditions: [
          { when: 'expression', then: { exclude: ['value'] }, otherwise: { require: ['value'] } },
        ],
        result: detailSchema,
        async run({ env, command }, args) {
          const value = args.expression
            ? (await readOperand(env, args.expression, 'expression')).interpret(expressionSchema.parse)
            : args.value!
          return detail(command.resource.id!, value)
        },
      }),
    ],
  }
  const codes: Resource = {
    kind: 'reason',
    aliases: ['reasons'],
    summary: 'An error code with ordered observations of the failing operation',
    schemas: { reason: reasonSchema },
    operations: [
      operation({
        verb: 'create',
        effect: 'read',
        permissions: ['read'],
        argumentPermissions: { with: ['filesystem'] },
        id: 'required',
        identifier: reasonSchema.shape.code.describe('Error code for ensure, reject or fail'),
        summary: 'Declare a reason with optional observations',
        args: z.strictObject({ with: withDetails.optional(), passThrough }),
        result: reasonSchema,
        async run({ env, command }, args) {
          const items = args.with ? entries.read(await readOperand(env, args.with, 'with')) : []
          return reason(command.resource.id!, items)
        },
      }),
      operation({
        ...readFile,
        verb: 'compose',
        summary: 'Append observations in evaluation order, keeping the same error code',
        args: z.strictObject({ ...source, with: withDetails, passThrough }),
        result: reasonSchema,
        async run({ env }, args) {
          const files = comparisonInputs(env)
          const doc = await readSource(files, args)
          const { code, details = [] } = doc.interpret(reasonSchema.parse)
          const more = await readOperand(files, args.with, 'with')
          const additions = entries.read(more)
          const diagnose = orderedOrigins('details', doc, details.length, false, more)
          return located(diagnose, () => reasonSchema.parse(reason(code, details, additions)))
        },
      }),
    ],
  }
  return [fields, codes]
}
