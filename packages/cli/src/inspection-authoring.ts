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
import { activeMember } from './declaration-edits.js'
import { passThrough, readFile } from './contracts.js'
import { comparisonInputs, source } from './input.js'
import { openInspection, readoutNames, rowIndex } from './inspection-plan.js'
import { editChoice, orderedEditor, orderedParts } from './ordered-parts.js'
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

const editor = orderedEditor({
  read: parts.read,
  compile,
  field: 'row',
  replace: (extra) => replaceReadout(extra.interpret(readoutSchema.parse)),
  remove: removeReadout,
})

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
    run({ env, command }, args) {
      const prefix = args.base ? [args.base === 'field' ? fieldInspector() : surfaceInspector()] : []
      return editor.create(env, command.resource.id!, args.with, prefix)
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
    conditions: editChoice,
    result: inspectorSchema,
    async run({ env }, args) {
      const files = comparisonInputs(env)
      const {
        doc,
        plan: { ir: base },
      } = await openInspection(files, args)
      return editor.compose(files, args, doc, base)
    },
  }),
]

function activeRow(plan: InspectorPlan, index: number) {
  return activeMember(readoutSchema, plan.ir, plan.rows[index].source)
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
