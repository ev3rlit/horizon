import { z } from 'zod'
import {
  compileInspectorResult,
  fieldInspector,
  inspectorParts,
  inspectorResult,
  inspectorSchema,
  labels,
  readout,
  readoutSchema,
  readoutText,
  removeReadout,
  replaceReadout,
  selectionSchema,
  surfaceInspector,
  valueAt,
  type InspectorPart,
  type InspectorPlan,
} from './core-inspection.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, located, readOperand, source } from './input.js'
import { openInspection, readoutNames, rowIndex } from './inspection-plan.js'
import { overlaidSource } from './locations.js'
import { orderedOrigins, orderedParts } from './ordered-parts.js'
import { inputFile, unwrap } from './protocol.js'
import { operation, type Resource } from './registry.js'

const subject = z.strictObject({ ...source, passThrough })
const parts = orderedParts(inspectorParts.element, inspectorParts)
const operand = inputFile('Readout, replacement, removal, inspector or ordered list (- for stdin)')
const id = inspectorSchema.shape.id
function compile(name: string, prefix: InspectorPart[], additions: InspectorPart[]) {
  const declaration = unwrap(inspectorResult(name, prefix, additions))
  return unwrap(compileInspectorResult(declaration)).ir
}

export const inspectionRecipes = [
  operation({
    verb: 'create',
    id: 'required',
    effect: 'read',
    permissions: ['read'],
    argumentPermissions: { with: ['filesystem'] },
    summary: 'Start with an empty panel or a nested engine preset and append inspector parts',
    args: z.strictObject({
      base: z.enum(['field', 'surface']).optional(),
      with: operand.optional(),
      passThrough,
    }),
    result: inspectorSchema,
    async run({ env, command }, args) {
      const name = command.resource.id!
      const prefix = args.base ? [args.base === 'field' ? fieldInspector() : surfaceInspector()] : []
      if (!args.with) return compile(name, prefix, [])
      const extra = await readOperand(env, args.with, 'with')
      const additions = parts.read(extra)
      const diagnose = orderedOrigins('parts', extra, prefix.length, false, extra)
      return located(diagnose, () => compile(name, prefix, additions))
    },
  }),
  operation({
    ...readFile,
    verb: 'compose',
    summary: 'Append instructions or explicitly replace or remove one active readout',
    args: subject.extend({
      with: operand.optional(),
      replace: inputFile('Readout with the same ID as an active row (- for stdin)').optional(),
      remove: id.optional(),
    }),
    conditions: [
      {
        when: 'remove',
        then: { exclude: ['with', 'replace'] },
        otherwise: { oneOf: ['with', 'replace'] },
      },
    ],
    result: inspectorSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const {
        doc,
        plan: { ir },
      } = await openInspection(files, args)
      const count = ir.parts.length
      if (args.remove) return compile(ir.id, ir.parts, [removeReadout(args.remove)])
      if (args.replace) {
        const extra = await readOperand(files, args.replace, 'replace')
        const update = replaceReadout(extra.interpret(readoutSchema.parse))
        const diagnose = overlaidSource(doc.diagnose, ['parts', count, 'row'], extra.diagnose)
        return located(diagnose, () => compile(ir.id, ir.parts, [update]))
      }
      const extra = await readOperand(files, args.with!, 'with')
      // A nested inspector may refer to rows in the existing prefix. Resolve
      // the complete sequence only after joining the two declarations.
      const additions = parts.read(extra)
      const diagnose = orderedOrigins('parts', doc, count, false, extra)
      return located(diagnose, () => compile(ir.id, ir.parts, additions))
    },
  }),
]

// Follow the compiler's source path, including nested inspectors and replaced
// rows. The compiler alone determines which definitions survive and in what order.
function activeRow(plan: InspectorPlan, index: number) {
  let cursor: unknown = plan.ir
  for (const key of plan.rows[index].source) cursor = Reflect.get(cursor as object, key)
  return readoutSchema.parse(cursor)
}

export const readouts: Resource = {
  kind: 'readout',
  aliases: ['readouts'],
  summary: 'A reusable labeled row with literal text and scalar selections',
  schemas: { readout: readoutSchema, 'inspection-part': parts.schema, 'value-at': selectionSchema },
  identifier: id,
  identifiers: readoutNames,
  operations: [
    operation({
      verb: 'create',
      id: 'required',
      effect: 'read',
      permissions: ['read'],
      summary: 'Compose one labeled selector or an ordered mixture of text and selectors',
      args: z.strictObject({
        label: readoutSchema.shape.label,
        content: readoutSchema.shape.content
          .meta({ examples: [['Speed ', valueAt('status', 'speed')]] })
          .optional(),
        path: selectionSchema.shape.path.meta({ examples: [['gates', 0, 'open']] }).optional(),
        labels: selectionSchema.shape.labels.meta({ examples: [{ false: '닫힘', true: '열림' }] }),
        prefix: readoutText.optional(),
        suffix: readoutText.optional(),
        passThrough,
      }),
      conditions: [
        {
          when: 'content',
          then: { exclude: ['path', 'labels', 'prefix', 'suffix'] },
          otherwise: { require: ['path'] },
        },
      ],
      result: readoutSchema,
      run({ command }, args) {
        const name = command.resource.id!
        if (args.content) return readout(name, args.label, args.content)
        const point = valueAt(...args.path!)
        const selected = args.labels ? labels(point, args.labels) : point
        return readoutSchema.parse(
          readout(name, args.label, args.prefix ?? [], selected, args.suffix ?? []),
        )
      },
    }),
    operation({
      ...readFile,
      verb: 'get',
      summary: 'List the active readout declarations in their display order',
      args: subject,
      result: z.array(readoutSchema),
      async run({ env }, args) {
        const { plan } = await openInspection(env, args)
        return plan.rows.map((_, index) => activeRow(plan, index))
      },
    }),
    operation({
      ...readFile,
      verb: 'export',
      id: 'required',
      summary: 'Extract the latest definition of an active readout',
      args: subject,
      result: readoutSchema,
      async run({ env, command }, args) {
        const { plan } = await openInspection(env, args)
        const index = rowIndex(plan, command.resource.id!, ['resource', 'id'])
        return activeRow(plan, index)
      },
    }),
  ],
}
