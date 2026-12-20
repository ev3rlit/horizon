import { z } from 'zod'
import { compileInspectorResult, inspectorSchema, type InspectorPlan } from './core-inspection.js'
import { passThrough, readFile } from './contracts.js'
import {
  comparisonInputs,
  readSource,
  readOperand,
  source,
  type Source,
  type SourceDocument,
} from './input.js'
import { locationSchema } from './locations.js'
import { inputFile, reject, unwrap, type Environment } from './protocol.js'
import { operation, type IdentifierQuery, type Resource } from './registry.js'

const id = inspectorSchema.shape.id
const path = locationSchema.shape.source
const span = locationSchema.pick({ source: true, start: true, end: true, file: true })
const row = z.strictObject({ id, label: z.string(), source: path, reads: z.array(path) })
const step = z.strictObject({
  id,
  kind: z.enum(['add', 'replace', 'remove']),
  source: path,
  previous: path.optional(),
})
const reading = z.strictObject({ id, label: z.string(), value: z.string() })
const values = z.array(reading)
const report = z.strictObject({
  id,
  rows: z.array(row),
  steps: z.array(step),
  values: values.optional(),
})
const locatedReport = report.omit({ rows: true }).extend({
  steps: z.array(step.extend({ source: span, previous: span.optional() })),
})
const input = inputFile('Input data to read with the compiled inspection (- for stdin)')
const subject = z.strictObject({ ...source, passThrough })

export function prepareInspection(doc: SourceDocument) {
  return doc.interpret((raw) => unwrap(compileInspectorResult(raw)))
}
async function open(env: Environment, args: Source) {
  const doc = await readSource(env, args)
  return { doc, plan: prepareInspection(doc) }
}
export async function readoutNames({ env, file }: IdentifierQuery) {
  if (!file || file === '-') return []
  return (await open(env, { file })).plan.rows.map((row) => row.id)
}
export function inspectRows(doc: SourceDocument, plan: InspectorPlan, data?: { value: unknown }) {
  const { ir, rows, steps } = plan
  // A selector belongs to the inspection file. The operand was parsed independently.
  const values = data && doc.interpret(() => unwrap(plan.read(data.value)))
  return { id: ir.id, rows, steps, ...(values && { values }) }
}
async function inspect(env: Environment, args: Source & { input?: string }) {
  const files = comparisonInputs(env)
  const { doc, plan } = await open(files, args)
  const data = args.input ? await readOperand(files, args.input, 'input') : undefined
  return { doc, report: inspectRows(doc, plan, data) }
}

// The optional workspace resource "inspector" owns tool windows. This
// portable reader remains available with or without that extension.
export const inspection: Resource = {
  kind: 'inspection',
  aliases: ['inspections', 'readout-panel'],
  summary: 'Reusable inspector declarations for reading values from structured data',
  schemas: { inspector: inspectorSchema, 'inspection-report': report },
  suggestions: { row: readoutNames },
  operations: [
    operation({
      ...readFile,
      verb: 'validate',
      summary: 'Validate the declaration and resolve additions, replacements and removals in order',
      args: subject,
      result: z.union([
        inspectorSchema,
        z.strictObject({
          valid: z.literal(true),
          id,
          rows: z.int().nonnegative(),
          steps: z.int().nonnegative(),
        }),
      ]),
      async run({ env }, args) {
        const { plan } = await open(env, args)
        return args.passThrough
          ? plan.ir
          : { valid: true, id: plan.ir.id, rows: plan.rows.length, steps: plan.steps.length }
      },
    }),
    operation({
      ...readFile,
      verb: 'compile',
      summary: 'Return the reusable inspector IR, final rows or ordered edits',
      args: subject.extend({ emit: z.enum(['ir', 'rows', 'steps']).optional() }),
      result: z.union([inspectorSchema, report.shape.rows, report.shape.steps]),
      async run({ env }, args) {
        return (await open(env, args)).plan[args.emit ?? 'ir']
      },
    }),
    operation({
      ...readFile,
      verb: 'inspect',
      summary: 'Show active selectors, edit history and optionally all readings',
      args: subject.extend({ input: input.optional() }),
      result: z.strictObject({ kind: inspectorSchema.shape.kind, inspection: report }),
      async run({ env }, args) {
        return { kind: 'inspector', inspection: (await inspect(env, args)).report }
      },
    }),
    operation({
      ...readFile,
      verb: 'query',
      summary: 'Read the entire input atomically and return all rows or one selected row',
      args: subject.extend({ input, row: id.optional() }),
      result: z.union([reading, values]),
      async run({ env }, args) {
        const files = comparisonInputs(env)
        const { doc, plan } = await open(files, args)
        const index =
          args.row === undefined ? undefined : plan.rows.findIndex((row) => row.id === args.row)
        if (index === -1)
          reject('readout.missing', ['arguments', 'row'], '현재 검사 도구에 이 행이 없습니다.', {
            id: args.row!,
          })
        const data = await readOperand(files, args.input, 'input')
        const rows = doc.interpret(() => unwrap(plan.read(data.value)))
        return index === undefined ? rows : rows[index]
      },
    }),
    operation({
      ...readFile,
      verb: 'explain',
      summary: 'Locate every edited row and its previous definition in the inspector source',
      args: subject.extend({ input: input.optional() }),
      result: locatedReport,
      async run({ env }, args) {
        const { doc, report } = await inspect(env, args)
        const steps = report.steps.map(({ kind, id, source, previous }) => ({
          kind,
          id,
          source: unwrap(doc.span(source)),
          ...(previous && { previous: unwrap(doc.span(previous)) }),
        }))
        return { id: report.id, steps, ...(report.values && { values: report.values }) }
      },
    }),
  ],
}
